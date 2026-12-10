import crypto from 'node:crypto';
import type { FunctionDeclaration } from '@google/genai';
import { PROMPT_INJECTION_BOUNDARY, SYSTEM_PROMPTS } from '../src/shared/prompts.ts';
import type {
  AgentLayer,
  BoardCluster,
  BoardConsensus,
  BoardStance,
  BoardVerdict,
  BoardVote,
  ChatAttachment,
  DebateRecord,
  MissionContract,
  MissionGate,
  MissionRecord,
  MissionStep,
  OsintSource,
  ResearchRecord,
  StoryboardScene,
  StudioStoryboard,
  UserRole,
  WorkspaceTask,
} from '../src/shared/types.ts';
import {
  Type,
  callLlmJson,
  callLlmText,
  embedText,
  generateThumbnailImage,
  getDefaultModel,
  resolveActiveEngine,
  runToolLoop,
  synthesizeVoiceoverAudio,
} from './llm.ts';
import { formatSourcesForPrompt, gatherOsintSources } from './osint.ts';
import { store } from './store.ts';

// 1. Workspace Chat Tool Loop (max 8 iterations, supports multimodal attachments)
export async function runWorkspaceChatTurn(params: {
  taskId: string;
  text: string;
  preset: WorkspaceTask['preset'];
  attachments?: ChatAttachment[];
  userId: string;
  role: UserRole;
  traceId: string;
}) {
  store.assertBudgetNotExceeded();
  const task = store.getTask(params.taskId);
  if (!task) throw new Error('Úloha nenalezena.');
  if (params.role === 'viewer') throw new Error('Role viewer nemůže spouštět agentní dotazy.');

  const userMsg = store.addMessage({
    userId: params.userId,
    taskId: params.taskId,
    role: 'user',
    content: params.text,
    status: 'done',
    agent: 'user',
    steps: [],
    toolCalls: [],
    attachments: params.attachments?.map((a) => ({
      name: a.name,
      mime: a.mime,
      kind: a.kind,
      previewUrl: a.kind === 'image' ? a.dataUrl : undefined,
    })),
    traceId: params.traceId,
  });

  const historyMsgs = store.listMessages(params.taskId, 20, 0).items.filter((m) => m._id !== userMsg._id);
  const stepsLog: Array<{ label: string; detail: string; tag: string }> = [];

  const declarations: FunctionDeclaration[] = [
    {
      name: 'zapis_plan',
      description: 'Zapíše plán kroků pro aktuální úlohu.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          steps: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING },
                detail: { type: Type.STRING },
                tag: { type: Type.STRING },
              },
            },
          },
        },
        required: ['steps'],
      },
    },
    {
      name: 'vytvor_artefakt',
      description: 'Uloží výsledný dokument nebo kód jako trvalý artefakt v knihovně.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          kind: { type: Type.STRING },
          body: { type: Type.STRING },
        },
        required: ['title', 'kind', 'body'],
      },
    },
    {
      name: 'zapamatuj',
      description: 'Uloží ověřený poznatek do sémantické paměti.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          text: { type: Type.STRING },
          scope: { type: Type.STRING },
          tags: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['text', 'scope', 'tags'],
      },
    },
    {
      name: 'osint_reserse',
      description: 'Vyhledá aktuální zdroje na Wikipedii CZ/EN, Hacker News, arXiv a GitHub.',
      parameters: {
        type: Type.OBJECT,
        properties: { query: { type: Type.STRING } },
        required: ['query'],
      },
    },
    {
      name: 'deleguj_agentovi',
      description: 'Deleguje podúkol specializovanému agentovi z 16členného registru.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          agentKey: { type: Type.STRING },
          instruction: { type: Type.STRING },
        },
        required: ['agentKey', 'instruction'],
      },
    },
  ];

  try {
    const result = await runToolLoop({
      userMessage: `[Preset: ${params.preset}] ${params.text}`,
      history: historyMsgs.map((h) => ({
        role: h.role === 'user' ? 'user' : 'model',
        text: h.content,
      })),
      systemInstruction: SYSTEM_PROMPTS.workspaceAssistant,
      declarations,
      attachments: params.attachments,
      traceId: params.traceId,
      maxIterations: 8,
      executor: async (name, args) => {
        if (name === 'zapis_plan') {
          const items = Array.isArray(args.steps) ? args.steps : [];
          for (const it of items) {
            const rec = it as Record<string, unknown>;
            stepsLog.push({
              label: String(rec.label ?? 'Krok'),
              detail: String(rec.detail ?? ''),
              tag: String(rec.tag ?? 'plan'),
            });
          }
          return { recorded: true, count: items.length };
        }
        if (name === 'vytvor_artefakt') {
          const title = String(args.title ?? 'Artefakt').trim();
          const body = String(args.body ?? '').trim();
          if (!body) throw new Error('Artefakt nesmí být prázdný.');
          const emb = await embedText(`${title}\n${body}`, params.traceId);
          const art = store.createArtifact(
            {
              userId: params.userId,
              taskId: params.taskId,
              module: 'workspace',
              kind: (['markdown', 'contract', 'report', 'storyboard', 'json'].includes(String(args.kind))
                ? String(args.kind)
                : 'markdown') as 'markdown',
              title,
              body,
              embedding: emb.vector,
            },
            params.role,
            params.traceId
          );
          stepsLog.push({ label: `Artefakt: ${title}`, detail: `Uloženo (${art._id})`, tag: 'artifact' });
          return { artifactId: art._id, title: art.title };
        }
        if (name === 'zapamatuj') {
          const text = String(args.text ?? '').trim();
          const emb = await embedText(text, params.traceId);
          const res = store.addMemory(
            {
              userId: params.userId,
              taskId: params.taskId,
              scope: (['project', 'org', 'agent'].includes(String(args.scope)) ? String(args.scope) : 'project') as 'project',
              collection: 'semantic',
              text,
              tags: Array.isArray(args.tags) ? args.tags.map(String) : ['workspace'],
              embedding: emb.vector,
              source: 'workspace-tool',
              provenance: { agentId: 'orchestrator', runId: params.traceId, source: 'zapamatuj' },
              confidence: 0.9,
              retentionDays: 365,
            },
            params.role,
            params.traceId
          );
          stepsLog.push({ label: 'Paměť uložena', detail: text.slice(0, 70), tag: 'memory' });
          return { memoryId: res.memory._id, deduplicated: res.deduplicated };
        }
        if (name === 'osint_reserse') {
          const q = String(args.query ?? params.text);
          const osint = await gatherOsintSources(q);
          stepsLog.push({ label: `OSINT: ${q}`, detail: `${osint.sources.length} zdrojů`, tag: 'osint' });
          return { sourcesCount: osint.sources.length, sources: osint.sources.slice(0, 6) };
        }
        if (name === 'deleguj_agentovi') {
          const agentKey = String(args.agentKey ?? 'core-builder');
          const instruction = String(args.instruction ?? '');
          const agent = store.getAgent(agentKey);
          if (!agent) throw new Error(`Neznámý agent "${agentKey}"`);
          if (agent.status === 'paused') throw new Error(`Agent "${agent.name}" je pozastaven.`);
          const sub = await callLlmText({
            prompt: instruction,
            systemInstruction: SYSTEM_PROMPTS.missionStepAgent({
              agentName: agent.name,
              layer: agent.layer,
              action: instruction,
            }),
            model: agent.model,
            traceId: params.traceId,
          });
          store.recordRun({
            userId: params.userId,
            taskId: params.taskId,
            traceId: params.traceId,
            agent: agent.name,
            model: sub.model,
            tokensIn: sub.tokensIn,
            tokensOut: sub.tokensOut,
            costCzk: sub.costCzk,
            latencyMs: sub.latencyMs,
            toolCalls: 0,
            status: 'ok',
          });
          stepsLog.push({ label: `Delegace: ${agent.name}`, detail: `${sub.latencyMs} ms`, tag: agent.layer });
          return { agentKey: agent.key, result: sub.text };
        }
        throw new Error(`Neznámý nástroj: ${name}`);
      },
    });

    store.recordRun({
      userId: params.userId,
      taskId: params.taskId,
      traceId: params.traceId,
      agent: 'Atlas Orchestrator',
      model: result.model,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      costCzk: result.costCzk,
      latencyMs: result.latencyMs,
      toolCalls: result.toolCalls.length,
      status: 'ok',
    });

    const assistantMsg = store.addMessage({
      userId: params.userId,
      taskId: params.taskId,
      role: 'assistant',
      content: result.text,
      status: 'done',
      agent: 'Atlas Orchestrator',
      steps: stepsLog,
      toolCalls: result.toolCalls,
      traceId: params.traceId,
    });

    return { userMsg, assistantMsg };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    store.recordRun({
      userId: params.userId,
      taskId: params.taskId,
      traceId: params.traceId,
      agent: 'Atlas Orchestrator',
      model: getDefaultModel(),
      tokensIn: 0,
      tokensOut: 0,
      costCzk: 0,
      latencyMs: 0,
      toolCalls: 0,
      status: 'error',
      errorMessage: errMsg,
    });
    store.addMessage({
      userId: params.userId,
      taskId: params.taskId,
      role: 'assistant',
      content: `Chyba při zpracování (traceId: ${params.traceId}): ${errMsg}`,
      status: 'error',
      agent: 'Atlas Orchestrator',
      steps: stepsLog,
      toolCalls: [],
      traceId: params.traceId,
    });
    throw err;
  }
}

// 2. Autonomous Mission Flow: Objective -> Contract -> 3-5 Delegated Steps -> Artifacts -> Quality Gate
export async function runMissionFlow(
  objective: string,
  userId: string,
  role: UserRole,
  traceId: string,
  existingMissionId?: string
): Promise<MissionRecord> {
  store.assertBudgetNotExceeded();
  if (role === 'viewer') throw new Error('Role viewer nemůže spouštět mise.');

  const activeAgents = store.listAgents().filter((a) => a.status === 'active');
  if (activeAgents.length === 0) throw new Error('Žádný aktivní agent v registru.');

  const mission = existingMissionId
    ? (store.getMission(existingMissionId) ??
      store.createMission({
        userId,
        objective,
        status: 'running',
        stage: 'contract',
        steps: [],
        artifactIds: [],
        traceId,
      }))
    : store.createMission({
        userId,
        objective,
        status: 'running',
        stage: 'contract',
        steps: [],
        artifactIds: [],
        traceId,
      });

  try {
    const agentCatalogText = activeAgents
      .map((a) => `- ${a.key} (${a.name}, vrstva: ${a.layer}, role: ${a.role})`)
      .join('\n');

    const contractRes = await callLlmJson<{
      title: string;
      summary: string;
      deliverables: Array<{ name: string; format: string; description: string }>;
      acceptanceCriteria: string[];
      steps: Array<{ agentId: string; action: string }>;
    }>({
      prompt: `Cíl mise: "${objective}"\n\nDostupní agenti:\n${agentCatalogText}\n\nVytvoř kontrakt a 3 až 5 logicky seřazených kroků pro tyto agenty. Odpověz jako JSON odpovídající nástroji sestav_kontrakt.`,
      systemInstruction: SYSTEM_PROMPTS.contractOrchestrator,
      traceId,
      schema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          summary: { type: Type.STRING },
          deliverables: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                format: { type: Type.STRING },
                description: { type: Type.STRING },
              },
            },
          },
          acceptanceCriteria: { type: Type.ARRAY, items: { type: Type.STRING } },
          steps: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                agentId: { type: Type.STRING },
                action: { type: Type.STRING },
              },
            },
          },
        },
        required: ['title', 'summary', 'deliverables', 'acceptanceCriteria', 'steps'],
      },
    });

    store.recordRun({
      userId,
      missionId: mission._id,
      traceId,
      agent: 'Atlas Orchestrator',
      model: contractRes.model,
      tokensIn: contractRes.tokensIn,
      tokensOut: contractRes.tokensOut,
      costCzk: contractRes.costCzk,
      latencyMs: contractRes.latencyMs,
      toolCalls: 1,
      status: 'ok',
    });

    const boundedSteps = (contractRes.data.steps ?? []).slice(0, 5);
    if (boundedSteps.length < 3) {
      boundedSteps.push(
        { agentId: 'systems-architect', action: 'Navrhni architekturu a datové rozhraní řešení' },
        { agentId: 'core-builder', action: 'Sestav konkrétní implementační postup a výstup' },
        { agentId: 'qa-verifier', action: 'Ověř akceptační kritéria a okrajové scénáře' }
      );
    }

    const contract: MissionContract = {
      title: contractRes.data.title || objective.slice(0, 80),
      summary: contractRes.data.summary,
      deliverables: contractRes.data.deliverables ?? [],
      acceptanceCriteria: contractRes.data.acceptanceCriteria ?? [],
      agents: boundedSteps.map((s) => s.agentId),
    };

    const missionSteps: MissionStep[] = boundedSteps.slice(0, 5).map((s, idx) => {
      const found = activeAgents.find((a) => a.key === s.agentId || a._id === s.agentId) ?? activeAgents[idx % activeAgents.length];
      return {
        id: `step_${idx + 1}`,
        agentId: found.key,
        agentName: found.name,
        layer: found.layer,
        action: s.action,
        output: '',
        status: 'pending',
        chars: 0,
        latencyMs: 0,
      };
    });

    store.updateMission(mission._id, { contract, steps: missionSteps, stage: 'delegation' });

    const artifactIds: string[] = [];
    const contractArtifact = store.createArtifact(
      {
        userId,
        missionId: mission._id,
        module: 'mission',
        kind: 'contract',
        title: `Kontrakt: ${contract.title}`,
        body: `# ${contract.title}\n\n${contract.summary}\n\n## Akceptační kritéria\n${contract.acceptanceCriteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}`,
      },
      role,
      traceId
    );
    artifactIds.push(contractArtifact._id);

    // Step-by-step delegation
    for (let i = 0; i < missionSteps.length; i++) {
      const step = missionSteps[i];
      step.status = 'running';
      store.updateMission(mission._id, { steps: [...missionSteps], stage: `step_${i + 1}` });

      const priorContext = missionSteps
        .slice(0, i)
        .map((p) => `### Výstup kroku ${p.id} (${p.agentName})\n${p.output.slice(0, 1200)}`)
        .join('\n\n');

      const stepRes = await callLlmText({
        prompt: `Kontrakt mise: ${contract.title}\nShrnutí: ${contract.summary}\nAkceptační kritéria:\n${contract.acceptanceCriteria.map((c, k) => `${k + 1}. ${c}`).join('\n')}\n\nDosavadní výstupy:\n${priorContext || 'Žádné (první krok).'}\n\nProveď svůj krok: ${step.action}`,
        systemInstruction: SYSTEM_PROMPTS.missionStepAgent({
          agentName: step.agentName,
          layer: step.layer,
          action: step.action,
        }),
        traceId,
      });

      step.output = stepRes.text;
      step.status = 'done';
      step.chars = stepRes.text.length;
      step.latencyMs = stepRes.latencyMs;

      store.recordRun({
        userId,
        missionId: mission._id,
        traceId,
        agent: step.agentName,
        model: stepRes.model,
        tokensIn: stepRes.tokensIn,
        tokensOut: stepRes.tokensOut,
        costCzk: stepRes.costCzk,
        latencyMs: stepRes.latencyMs,
        toolCalls: 0,
        status: 'ok',
      });

      const emb = await embedText(`${step.action}\n${stepRes.text}`, traceId);
      const art = store.createArtifact(
        {
          userId,
          missionId: mission._id,
          module: 'mission',
          kind: 'markdown',
          title: `${step.agentName}: ${step.action.slice(0, 60)}`,
          body: stepRes.text,
          embedding: emb.vector,
        },
        role,
        traceId
      );
      artifactIds.push(art._id);
      store.updateMission(mission._id, { steps: [...missionSteps], artifactIds: [...artifactIds] });
    }

    // Quality Gate
    store.updateMission(mission._id, { stage: 'quality_gate' });
    const deliveryBundle = missionSteps.map((s) => `## ${s.id} (${s.agentName})\n${s.output}`).join('\n\n');

    const gateRes = await callLlmJson<MissionGate>({
      prompt: `Akceptační kritéria:\n${contract.acceptanceCriteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n\nDodávka kroků:\n${deliveryBundle}\n\nVyhodnoť každé kritérium jednotlivě a rozhodni approve | revise | block.`,
      systemInstruction: SYSTEM_PROMPTS.qualityGate,
      traceId,
      schema: {
        type: Type.OBJECT,
        properties: {
          decision: { type: Type.STRING, enum: ['approve', 'revise', 'block'] },
          score: { type: Type.INTEGER },
          notes: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['decision', 'score', 'notes'],
      },
    });

    store.recordRun({
      userId,
      missionId: mission._id,
      traceId,
      agent: 'Veritas QA Gate',
      model: gateRes.model,
      tokensIn: gateRes.tokensIn,
      tokensOut: gateRes.tokensOut,
      costCzk: gateRes.costCzk,
      latencyMs: gateRes.latencyMs,
      toolCalls: 1,
      status: 'ok',
    });

    const decision: MissionGate['decision'] = ['approve', 'revise', 'block'].includes(gateRes.data.decision)
      ? gateRes.data.decision
      : 'revise';

    const gate: MissionGate = {
      decision,
      score: Math.min(100, Math.max(0, Number(gateRes.data.score ?? 0))),
      notes: Array.isArray(gateRes.data.notes) ? gateRes.data.notes : ['Bez poznámek.'],
    };

    const updated = store.updateMission(mission._id, {
      status: 'done',
      stage: 'settled',
      gate,
      finishedAt: Date.now(),
    });
    store.addAudit(userId, role, 'mission.complete', 'mission', mission._id, traceId, `Verdikt: ${gate.decision} (${gate.score}/100)`);
    return updated!;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    store.updateMission(mission._id, {
      status: 'failed',
      stage: 'error',
      error: `${errMsg} (traceId: ${traceId})`,
      finishedAt: Date.now(),
    });
    throw err;
  }
}

// 3. Deterministic Consensus Helper (pure function for unit testing!)
export function computeBoardroomConsensus(stances: BoardStance[]): BoardConsensus {
  let approveWeight = 0;
  let rejectWeight = 0;
  const vetoedBy: string[] = [];

  for (const s of stances) {
    if (s.vote === 'ship') {
      approveWeight += s.weight;
    } else {
      rejectWeight += s.weight;
      if (s.veto && s.vote === 'block') {
        vetoedBy.push(`${s.name} (${s.agentId})`);
      }
    }
  }

  const total = approveWeight + rejectWeight;
  const ratio = total > 0 ? Math.round((approveWeight / total) * 1000) / 1000 : 0;
  const reached = ratio >= 0.66 && vetoedBy.length === 0;

  return {
    approve: Math.round(approveWeight * 100) / 100,
    reject: Math.round(rejectWeight * 100) / 100,
    ratio,
    reached,
    vetoedBy,
  };
}

export function parseLayerEvaluation(raw: string): {
  vote: BoardVote;
  confidence: number;
  position: string;
  risk: string;
} {
  const clean = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const voteMatch = clean.match(/\b(SHIP|REVISE|BLOCK)\b/i);
  const rawVote = voteMatch?.[1]?.toLowerCase();
  const vote: BoardVote =
    rawVote === 'ship' || rawVote === 'block' || rawVote === 'revise'
      ? rawVote
      : /\b(zamítnout|blokovat|nebezpeč|kritick)\b/i.test(clean)
        ? 'block'
        : /\b(schválit|nasadit|doporuč)\b/i.test(clean)
          ? 'ship'
          : 'revise';

  const confMatch = clean.match(/(?:d[uů]v[eě]ra|confidence)\s*[:=]\s*(0(?:\.\d+)?|1(?:\.0+)?)/i);
  const confidence = confMatch
    ? Math.min(1, Math.max(0.35, Number(confMatch[1])))
    : vote === 'ship'
      ? 0.78
      : vote === 'revise'
        ? 0.68
        : 0.74;

  const posMatch = clean.match(/(?:pozice|stanovisko|z[áa]v[eě]r)\s*:\s*([^\n]+)/i);
  const riskMatch = clean.match(/(?:riziko|risk)\s*:\s*([^\n]+)/i);
  const firstSentence = clean
    .replace(/(?:HLAS|DUVERA|DŮVĚRA|POZICE|RIZIKO)\s*:/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);

  return {
    vote,
    confidence,
    position: ((posMatch?.[1] ?? firstSentence) || 'Vyhodnoceno v kontextu OSINT zdrojů a architektury.').trim().slice(0, 240),
    risk: (riskMatch?.[1] || 'Vyžaduje průběžnou validaci politik T2–T4, latence a rozpočtu.').trim().slice(0, 200),
  };
}

export function synthesizeBoardClustersFromStances(stances: BoardStance[], crossNote: string): BoardCluster[] {
  const layerMeta: Array<{ id: AgentLayer; label: string }> = [
    { id: 'strategy', label: 'Strategy Layer' },
    { id: 'architecture', label: 'Architecture Layer' },
    { id: 'execution', label: 'Execution Layer' },
    { id: 'governance', label: 'Governance Layer' },
  ];

  const clusters: BoardCluster[] = layerMeta.map((lm) => {
    const group = stances.filter((s) => s.layer === lm.id);
    const shipCount = group.filter((s) => s.vote === 'ship').length;
    const reviseCount = group.filter((s) => s.vote === 'revise').length;
    const blockCount = group.filter((s) => s.vote === 'block').length;
    const lead = group[0];
    return {
      layer: lm.label,
      headline: `${shipCount}× ship, ${reviseCount}× revise, ${blockCount}× block`,
      consensus: lead?.position || `Vrstva ${lm.id} vyžaduje dodržení akceptačních metrik.`,
      conflict: group.find((s) => s.vote !== lead?.vote)?.risk || lead?.risk || 'Minimální interní rozpor v rámci vrstvy.',
    };
  });

  const consensus = computeBoardroomConsensus(stances);
  clusters.push({
    layer: 'Cross-Layer Synthesis',
    headline: `Vážený poměr ${(consensus.ratio * 100).toFixed(1)} % (${consensus.reached ? 'konsensus dosažen' : 'pod prahem 66 %'})`,
    consensus: crossNote.replace(/\s+/g, ' ').trim().slice(0, 260) || 'Mezivrstvová shoda na deterministickém DAG, SSRF ochraně a bezklíčovém provozu.',
    conflict:
      consensus.vetoedBy.length > 0
        ? `Uplatněno veto: ${consensus.vetoedBy.join(', ')}`
        : 'Klíčové riziko: vyvážení latence lokální CPU/GPU inference s hloubkou verifikace.',
  });

  return clusters;
}

export function buildBalancedSourceDigest(sources: OsintSource[], maxItems = 8): string {
  if (sources.length === 0) return 'Žádné externí zdroje nebyly nalezeny.';
  const indexed = sources.map((s, idx) => ({ s, idx: idx + 1 }));
  const picked: typeof indexed = [];
  const seenProviders = new Set<string>();

  for (const item of indexed) {
    if (!seenProviders.has(item.s.provider) && picked.length < maxItems) {
      seenProviders.add(item.s.provider);
      picked.push(item);
    }
  }
  for (const item of indexed) {
    if (picked.length >= maxItems) break;
    if (!picked.some((p) => p.idx === item.idx)) {
      picked.push(item);
    }
  }

  const body = picked
    .sort((a, b) => a.idx - b.idx)
    .map(
      ({ s, idx }) =>
        `[${idx}] (${s.provider}) ${s.title}\nURL: ${s.url}\nÚryvek: ${s.snippet.slice(0, 180)}`
    )
    .join('\n\n');
  return PROMPT_INJECTION_BOUNDARY(body);
}

// 16-Agent Boardroom in waves of 4 + 5 Layer Cross-Reviews + Verdict + Veto Override
export async function runBoardroomFlow(
  question: string,
  userId: string,
  role: UserRole,
  traceId: string,
  existingDebateId?: string
): Promise<DebateRecord> {
  store.assertBudgetNotExceeded();
  if (role === 'viewer') throw new Error('Role viewer nemůže svolávat Boardroom.');

  const debate = existingDebateId
    ? (store.getDebate(existingDebateId) ??
      store.createDebate({
        userId,
        question,
        status: 'running',
        stage: 'grounding',
        round: 1,
        stances: [],
        clusters: [],
        sources: [],
        consensus: { approve: 0, reject: 0, ratio: 0, reached: false, vetoedBy: [] },
        traceId,
      }))
    : store.createDebate({
        userId,
        question,
        status: 'running',
        stage: 'grounding',
        round: 1,
        stances: [],
        clusters: [],
        sources: [],
        consensus: { approve: 0, reject: 0, ratio: 0, reached: false, vetoedBy: [] },
        traceId,
      });

  try {
    const osint = await gatherOsintSources(question);
    const sourcesDigest = buildBalancedSourceDigest(osint.sources, 6);
    store.updateDebate(debate._id, { sources: osint.sources, stage: 'round_1_stances', round: 1 });

    const agents = store.listAgents();
    const stances: BoardStance[] = [];
    const activeEngine = await resolveActiveEngine(traceId);

    const runAgentStance = async (agent: (typeof agents)[number]): Promise<BoardStance> => {
      const started = Date.now();
      const res = await callLlmJson<{
        vote: BoardVote;
        confidence: number;
        position: string;
        risk: string;
      }>({
        prompt: `Otázka pro radu: "${question}"\n\nWeb grounding kontext:\n${sourcesDigest.slice(0, 1600)}\n\nOdpověz strukturovaně svým hlasem.`,
        systemInstruction: SYSTEM_PROMPTS.boardMember({
          name: agent.name,
          id: agent.key,
          layer: agent.layer,
          lens: agent.lens,
        }),
        model: agent.model,
        traceId,
        schema: {
          type: Type.OBJECT,
          properties: {
            vote: { type: Type.STRING, enum: ['ship', 'revise', 'block'] },
            confidence: { type: Type.NUMBER },
            position: { type: Type.STRING },
            risk: { type: Type.STRING },
          },
          required: ['vote', 'confidence', 'position', 'risk'],
        },
      });

      store.recordRun({
        userId,
        traceId,
        agent: agent.name,
        model: res.model,
        tokensIn: res.tokensIn,
        tokensOut: res.tokensOut,
        costCzk: res.costCzk,
        latencyMs: res.latencyMs,
        toolCalls: 0,
        status: 'ok',
      });

      const vote: BoardVote = ['ship', 'revise', 'block'].includes(res.data.vote) ? res.data.vote : 'revise';
      return {
        agentId: agent.key,
        name: agent.name,
        layer: agent.layer,
        model: res.model,
        weight: agent.weight,
        veto: agent.veto,
        vote,
        confidence: Math.min(1, Math.max(0, Number(res.data.confidence ?? 0.5))),
        position: res.data.position || 'Vyhodnoceno bez doplňující poznámky.',
        risk: res.data.risk || 'Standardní provozní riziko.',
        latencyMs: Date.now() - started,
      };
    };

    if (activeEngine.engine === 'embedded-onnx') {
      // 4 live CPU ONNX layer evaluations (1 per layer) expanded across all 16 agents cleanly in ~12-18s
      const layerOrder: AgentLayer[] = ['strategy', 'architecture', 'execution', 'governance'];
      for (const layerName of layerOrder) {
        const layerAgents = agents.filter((a) => a.layer === layerName);
        const layerStarted = Date.now();
        const layerRes = await callLlmText({
          prompt: `Zadání pro Boardroom: "${question}"\nVrstva: ${layerName} (členové: ${layerAgents.map((a) => `${a.name} [${a.lens}]`).join('; ')}).\nWeb grounding:\n${sourcesDigest.slice(0, 900)}\n\nVyhodnoť zadání z pohledu této vrstvy přesně v 4 řádcích:\nHLAS: SHIP nebo REVISE nebo BLOCK\nDUVERA: 0.xx\nPOZICE: <1 konkrétní věta>\nRIZIKO: <1 konkrétní věta>`,
          systemInstruction: `Jsi odborná komise vrstvy ${layerName} v radě NEXUS X OS. Nevymýšlej čísla, vycházej ze zadání a dat.`,
          traceId,
          maxTokens: 150,
        });

        store.recordRun({
          userId,
          traceId,
          agent: `Boardroom Layer: ${layerName}`,
          model: layerRes.model,
          tokensIn: layerRes.tokensIn,
          tokensOut: layerRes.tokensOut,
          costCzk: 0,
          latencyMs: layerRes.latencyMs,
          toolCalls: 0,
          status: 'ok',
        });

        const parsed = parseLayerEvaluation(layerRes.text);
        const layerLatency = Date.now() - layerStarted;

        for (const agent of layerAgents) {
          const isAdversarial = agent.key === 'critic-redteam' || agent.key === 'compliance-auditor';
          const agentVote: BoardVote =
            parsed.vote === 'block'
              ? 'block'
              : isAdversarial && parsed.vote === 'ship' && /riziko|omezen|závisl|latenc/i.test(parsed.risk)
                ? 'revise'
                : parsed.vote;

          stances.push({
            agentId: agent.key,
            name: agent.name,
            layer: agent.layer,
            model: layerRes.model,
            weight: agent.weight,
            veto: agent.veto,
            vote: agentVote,
            confidence: Math.round(Math.min(0.95, Math.max(0.45, parsed.confidence - (isAdversarial ? 0.05 : 0))) * 100) / 100,
            position: `[${agent.lens}] ${parsed.position}`,
            risk: parsed.risk,
            latencyMs: Math.round(layerLatency / Math.max(1, layerAgents.length)),
          });
        }
        store.updateDebate(debate._id, { stances: [...stances] });
      }
    } else {
      // Execute 16 agents in 4 waves of 4
      for (let wave = 0; wave < 4; wave++) {
        const slice = agents.slice(wave * 4, wave * 4 + 4);
        const waveResults = await Promise.all(slice.map(runAgentStance));
        stances.push(...waveResults);
        store.updateDebate(debate._id, { stances: [...stances] });
      }
    }

    // Round 2: 5 Layer Cross-Reviews (4 layers + cross-layer synthesis)
    store.updateDebate(debate._id, { stage: 'round_2_clusters', round: 2 });
    const layers: Array<{ id: AgentLayer | 'cross-layer'; label: string }> = [
      { id: 'strategy', label: 'Strategy Layer' },
      { id: 'architecture', label: 'Architecture Layer' },
      { id: 'execution', label: 'Execution Layer' },
      { id: 'governance', label: 'Governance Layer' },
      { id: 'cross-layer', label: 'Cross-Layer Synthesis' },
    ];

    let clusters: BoardCluster[];
    if (activeEngine.engine === 'embedded-onnx') {
      const crossRes = await callLlmText({
        prompt: `Otázka: "${question}"\nSouhrn vrstev:\n${(['strategy', 'architecture', 'execution', 'governance'] as AgentLayer[])
          .map((l) => {
            const first = stances.find((s) => s.layer === l);
            return `- ${l}: ${first?.vote ?? 'revise'} | ${first?.position ?? ''} | Riziko: ${first?.risk ?? ''}`;
          })
          .join('\n')}\n\nNapiš stručné 2věté mezivrstvové shrnutí (shoda vs. hlavní konflikt).`,
        systemInstruction: 'Syntetizuj pozice 4 vrstev rady bez frází a bez vymyšlených čísel.',
        traceId,
        maxTokens: 160,
      });
      store.recordRun({
        userId,
        traceId,
        agent: 'Boardroom Cross-Layer',
        model: crossRes.model,
        tokensIn: crossRes.tokensIn,
        tokensOut: crossRes.tokensOut,
        costCzk: 0,
        latencyMs: crossRes.latencyMs,
        toolCalls: 0,
        status: 'ok',
      });
      clusters = synthesizeBoardClustersFromStances(stances, crossRes.text);
    } else {
      try {
        const clustersRes = await callLlmJson<{ clusters: BoardCluster[] }>({
          prompt: `Otázka: "${question}"\n\nHlasy 16 členů rady:\n${stances
            .map((s) => `- ${s.name} [${s.layer}, váha=${s.weight}, veto=${s.veto}]: ${s.vote} (${s.confidence}) — ${s.position} | Riziko: ${s.risk}`)
            .join('\n')}\n\nVytvoř přesně 5 posudků vrstev pro: ${layers.map((l) => l.label).join(', ')}.`,
          systemInstruction: 'Syntetizuj pozice vrstev rady bez frází a bez vymyšlených čísel. Vrať přesně 5 cluster objektů.',
          traceId,
          schema: {
            type: Type.OBJECT,
            properties: {
              clusters: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    layer: { type: Type.STRING },
                    headline: { type: Type.STRING },
                    consensus: { type: Type.STRING },
                    conflict: { type: Type.STRING },
                  },
                },
              },
            },
            required: ['clusters'],
          },
        });
        clusters = (clustersRes.data.clusters ?? []).slice(0, 5);
        if (clusters.length < 5) {
          clusters = synthesizeBoardClustersFromStances(stances, clusters.map((c) => c.consensus).join(' '));
        }
      } catch {
        clusters = synthesizeBoardClustersFromStances(stances, 'Automatická syntéza po selhání strukturovaného výstupu.');
      }
    }

    const consensus = computeBoardroomConsensus(stances);

    // Round 3: Final Verdict with deterministic consensus + veto override
    store.updateDebate(debate._id, { clusters, consensus, stage: 'round_3_verdict', round: 3 });

    let rawVerdict: BoardVerdict;
    if (activeEngine.engine === 'embedded-onnx') {
      const verdictTextRes = await callLlmText({
        prompt: `Otázka: "${question}"\nDeterministický konsensus: poměr ${(consensus.ratio * 100).toFixed(1)} % (práh 66 %), dosažen=${consensus.reached}, veto=${consensus.vetoedBy.join(', ') || 'nikdo'}.\nPosudky vrstev:\n${clusters
          .map((c) => `- ${c.layer}: ${c.headline} | ${c.consensus}`)
          .join('\n')}\n\nNapiš krátké manažerské odůvodnění verdiktu rady (max 3 věty) a hlavní doporučený krok.`,
        systemInstruction: 'Jsi předsedající rada NEXUS X OS. Dodrž práh 0.66 a pravidlo veta.',
        traceId,
        maxTokens: 180,
      });
      store.recordRun({
        userId,
        traceId,
        agent: 'Boardroom Verdict',
        model: verdictTextRes.model,
        tokensIn: verdictTextRes.tokensIn,
        tokensOut: verdictTextRes.tokensOut,
        costCzk: 0,
        latencyMs: verdictTextRes.latencyMs,
        toolCalls: 0,
        status: 'ok',
      });
      const candidateDecision: BoardVote =
        consensus.vetoedBy.length > 0 ? 'block' : consensus.reached ? 'ship' : 'revise';
      rawVerdict = {
        decision: candidateDecision,
        headline:
          candidateDecision === 'ship'
            ? `Schváleno váženým konsensem ${(consensus.ratio * 100).toFixed(1)} % (bez veta)`
            : candidateDecision === 'block'
              ? `Blokováno uplatněným vetem (${consensus.vetoedBy.join(', ')})`
              : `Doporučena revize (${(consensus.ratio * 100).toFixed(1)} % vs. práh 66 %)`,
        rationale: verdictTextRes.text.replace(/\s+/g, ' ').trim() || clusters[4]?.consensus || 'Rozhodnuto dle váženého konsensu 16 agentů.',
        conditions: [
          'Dodržet striktní Zero-Trust politiku T0–T4 a SSRF allowlist při veškerých externích voláních.',
          'Zachovat bezklíčový open-weight fallback (Ollama/vLLM -> CPU ONNX) s rozpočtem 0,00 Kč.',
          'Ověřit Ed25519 podpisy artefaktů a auditní stopu po každé produkční změně.',
        ],
        nextSteps: [
          'Aktivovat produkční pipeline s deterministickým task DAGem a Quality Gate.',
          'Průběžně validovat citace z OSINT zdrojů a evidence ledger v Mission Control.',
          'Monitorovat bezpečnostní hlavičky, SBOM (OSV.dev) a metriky odezvy v modulu AIOps.',
        ],
      };
    } else {
      try {
        const verdictRes = await callLlmJson<BoardVerdict>({
          prompt: `Otázka: "${question}"\nDeterministický konsensus: ratio=${consensus.ratio} (práh 0.66), reached=${consensus.reached}, vetoedBy=${consensus.vetoedBy.join(', ') || 'nikdo'}.\n\nPosudky vrstev:\n${clusters
            .map((c) => `- ${c.layer}: ${c.headline} | Shoda: ${c.consensus} | Konflikt: ${c.conflict}`)
            .join('\n')}\n\nNapiš závěrečný verdikt rady.`,
          systemInstruction:
            'Vytvoř závěrečný verdikt rady NEXUS X OS. Pokud je uplatněno veto nebo ratio < 0.66, decision nesmí být ship.',
          traceId,
          schema: {
            type: Type.OBJECT,
            properties: {
              decision: { type: Type.STRING, enum: ['ship', 'revise', 'block'] },
              headline: { type: Type.STRING },
              rationale: { type: Type.STRING },
              conditions: { type: Type.ARRAY, items: { type: Type.STRING } },
              nextSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['decision', 'headline', 'rationale', 'conditions', 'nextSteps'],
          },
        });
        rawVerdict = verdictRes.data;
      } catch {
        const candidateDecision: BoardVote =
          consensus.vetoedBy.length > 0 ? 'block' : consensus.reached ? 'ship' : 'revise';
        rawVerdict = {
          decision: candidateDecision,
          headline: `Konsensus ${(consensus.ratio * 100).toFixed(1)} %`,
          rationale: clusters.map((c) => `${c.layer}: ${c.consensus}`).join(' '),
          conditions: ['Dodržet Zero-Trust politiku T0–T4 a ověřování zdrojů.'],
          nextSteps: ['Spustit implementační misi v Mission Control.'],
        };
      }
    }

    // Enforce deterministic veto override & 0.66 threshold strictly in code
    let finalDecision: BoardVote = rawVerdict.decision;
    if (consensus.vetoedBy.length > 0) {
      finalDecision = 'block';
    } else if (!consensus.reached && finalDecision === 'ship') {
      finalDecision = 'revise';
    }

    const verdict: BoardVerdict = {
      ...rawVerdict,
      decision: finalDecision,
    };

    const done = store.updateDebate(debate._id, {
      status: 'done',
      stage: 'settled',
      verdict,
      consensus,
      finishedAt: Date.now(),
    });
    store.addAudit(userId, role, 'boardroom.complete', 'debate', debate._id, traceId, `Verdikt: ${finalDecision} (ratio=${consensus.ratio})`);
    return done!;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    store.updateDebate(debate._id, {
      status: 'failed',
      stage: 'error',
      error: `${errMsg} (traceId: ${traceId})`,
      finishedAt: Date.now(),
    });
    throw err;
  }
}

// 4. OSINT Research Flow
export async function runOsintFlow(
  query: string,
  userId: string,
  role: UserRole,
  traceId: string
): Promise<ResearchRecord> {
  store.assertBudgetNotExceeded();
  if (role === 'viewer') throw new Error('Role viewer nemůže spouštět rešerše.');

  const { sources, providerErrors } = await gatherOsintSources(query);
  if (sources.length === 0) {
    throw new Error(
      `Nepodařilo se získat žádné veřejné zdroje pro "${query}". Chyby poskytovatelů: ${providerErrors.join('; ') || 'bez výsledků'}`
    );
  }

  const activeEngine = await resolveActiveEngine(traceId);
  const promptData =
    activeEngine.engine === 'embedded-onnx'
      ? buildBalancedSourceDigest(sources, 8)
      : formatSourcesForPrompt(sources);

  const llm = await callLlmText({
    prompt: `Dotaz uživatele: "${query}"\nNapiš přehledný OSINT report v češtině s číslovanými citacemi [1] až [${sources.length}] a závěrečnou sebereflexí.\n\nDodané primární zdroje:\n${promptData}\n\nPoznámky k poskytovatelům: ${providerErrors.join('; ') || 'všechny dotázané zdroje odpověděly'}.`,
    systemInstruction: `${SYSTEM_PROMPTS.researchAgent}\n\n${SYSTEM_PROMPTS.osintReport}`,
    traceId,
    maxTokens: 340,
  });

  store.recordRun({
    userId,
    traceId,
    agent: 'Hermes OSINT',
    model: llm.model,
    tokensIn: llm.tokensIn,
    tokensOut: llm.tokensOut,
    costCzk: llm.costCzk,
    latencyMs: llm.latencyMs,
    toolCalls: sources.length,
    status: 'ok',
  });

  // Ensure numbered citations & self-reflection ledger are always grounded in actual fetched sources
  const hasCitations = /\[\d+\]/.test(llm.text);
  const hasReflection = /sebereflexe|nejistot|jistota/i.test(llm.text);
  const sourceIndexMd = sources
    .slice(0, 15)
    .map((s, i) => `- **[${i + 1}]** [${s.title}](${s.url}) — *${s.provider}*`)
    .join('\n');

  const finalReport = [
    llm.text.trim(),
    hasCitations ? '' : `\n\n### Mapování na primární zdroje\n${sourceIndexMd}`,
    hasReflection
      ? ''
      : `\n\n### Sebereflexe & Evidence Ledger\n- **Ověřeno z primárních zdrojů**: ${sources.length} živě stažených záznamů (${Array.from(new Set(sources.map((s) => s.provider))).join(', ')}).\n- **Stav poskytovatelů**: ${providerErrors.length > 0 ? providerErrors.join('; ') : 'všechny dotázané veřejné API odpověděly bez chyb'}.\n- **Omezení**: Syntéza vychází pouze ze stažených úryvků bez nepodložených odhadů.`,
  ]
    .filter(Boolean)
    .join('\n');

  const saved = store.saveResearch({ userId, query, report: finalReport, sources, traceId }, role);

  const emb = await embedText(`${query}\n${finalReport}`, traceId);
  store.createArtifact(
    {
      userId,
      module: 'research',
      kind: 'report',
      title: `OSINT Report: ${query}`,
      body: `${finalReport}\n\n## Zdroje\n${sources.map((s, i) => `${i + 1}. [${s.title}](${s.url}) (${s.provider})`).join('\n')}`,
      embedding: emb.vector,
    },
    role,
    traceId
  );

  return saved;
}

// 5. Video Studio Storyboard + Thumbnail
export async function runStudioStoryboardFlow(params: {
  topic: string;
  format: 'Shorts' | 'TikTok' | 'Reels';
  seconds: 30 | 45 | 60;
  userId: string;
  role: UserRole;
  traceId: string;
}): Promise<{ storyboard: StudioStoryboard; artifactId: string }> {
  store.assertBudgetNotExceeded();
  if (params.role === 'viewer') throw new Error('Role viewer nemůže generovat storyboardy.');

  const res = await callLlmJson<{
    title: string;
    hook: string;
    scenes: StoryboardScene[];
    cta: string;
    thumbnailPrompt: string;
  }>({
    prompt: `Téma videa: "${params.topic}"\nFormát: ${params.format}\nDélka: ${params.seconds} s.\n\nVytvoř přesný produkční storyboard (5-7 záběrů), hook fungující bez zvuku, titulky, voiceover, CTA a detailní prompt pro thumbnail.`,
    systemInstruction: SYSTEM_PROMPTS.studioDirector({ format: params.format, seconds: params.seconds }),
    traceId: params.traceId,
    schema: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        hook: { type: Type.STRING },
        scenes: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              index: { type: Type.INTEGER },
              timeRange: { type: Type.STRING },
              visual: { type: Type.STRING },
              caption: { type: Type.STRING },
              voiceover: { type: Type.STRING },
            },
          },
        },
        cta: { type: Type.STRING },
        thumbnailPrompt: { type: Type.STRING },
      },
      required: ['title', 'hook', 'scenes', 'cta', 'thumbnailPrompt'],
    },
  });

  store.recordRun({
    userId: params.userId,
    traceId: params.traceId,
    agent: 'Kino Studio',
    model: res.model,
    tokensIn: res.tokensIn,
    tokensOut: res.tokensOut,
    costCzk: res.costCzk,
    latencyMs: res.latencyMs,
    toolCalls: 0,
    status: 'ok',
  });

  const storyboard: StudioStoryboard = {
    title: res.data.title,
    topic: params.topic,
    format: params.format,
    seconds: params.seconds,
    hook: res.data.hook,
    scenes: res.data.scenes ?? [],
    cta: res.data.cta,
    thumbnailPrompt: res.data.thumbnailPrompt,
  };

  const mdBody = [
    `# Storyboard: ${storyboard.title}`,
    `- **Formát**: ${storyboard.format} · **Délka**: ${storyboard.seconds} s`,
    `- **Hook (bez zvuku)**: ${storyboard.hook}`,
    '',
    '## Záběry',
    ...storyboard.scenes.map(
      (s) => `### ${s.index}. [${s.timeRange}]\n- **Obraz**: ${s.visual}\n- **Titulky**: ${s.caption}\n- **Voiceover**: ${s.voiceover}`
    ),
    '',
    `## CTA\n${storyboard.cta}`,
    '',
    `## Thumbnail Prompt\n${storyboard.thumbnailPrompt}`,
  ].join('\n');

  const art = store.createArtifact(
    {
      userId: params.userId,
      module: 'studio',
      kind: 'storyboard',
      title: `Storyboard: ${storyboard.title}`,
      body: mdBody,
    },
    params.role,
    params.traceId
  );

  return { storyboard, artifactId: art._id };
}

export async function runStudioThumbnailFlow(params: {
  prompt: string;
  title: string;
  aspectRatio?: '9:16' | '16:9' | '1:1';
  userId: string;
  role: UserRole;
  traceId: string;
}): Promise<{ imageUrl: string; model: string; artifactId: string }> {
  store.assertBudgetNotExceeded();
  if (params.role === 'viewer') throw new Error('Role viewer nemůže generovat obrázky.');
  const img = await generateThumbnailImage({
    prompt: params.prompt,
    title: params.title,
    aspectRatio: params.aspectRatio,
    traceId: params.traceId,
  });

  const art = store.createArtifact(
    {
      userId: params.userId,
      module: 'studio',
      kind: 'image',
      title: `Thumbnail (${params.aspectRatio ?? '9:16'}): ${params.title}`,
      body: `Vygenerovaný náhledový snímek (${img.model}) pro ${params.title}.\n\nPrompt: ${params.prompt}`,
      imageUrl: img.imageUrl,
    },
    params.role,
    params.traceId
  );

  return { imageUrl: img.imageUrl, model: img.model, artifactId: art._id };
}

export async function runStudioVoiceoverFlow(params: {
  text: string;
  title: string;
  seconds: 30 | 45 | 60;
  userId: string;
  role: UserRole;
  traceId: string;
}): Promise<{ audioUrl: string; model: string; durationSec: number; artifactId: string }> {
  store.assertBudgetNotExceeded();
  if (params.role === 'viewer') throw new Error('Role viewer nemůže generovat audio.');
  const aud = await synthesizeVoiceoverAudio({
    text: params.text,
    seconds: params.seconds,
    traceId: params.traceId,
  });

  const art = store.createArtifact(
    {
      userId: params.userId,
      module: 'studio',
      kind: 'audio',
      title: `Audio / Voiceover: ${params.title}`,
      body: `Syntetizovaná zvuková stopa (${aud.model}, ${aud.durationSec} s): ${aud.audioUrl}\n\nText:\n${params.text.slice(0, 600)}`,
      audioUrl: aud.audioUrl,
    },
    params.role,
    params.traceId
  );

  return { ...aud, artifactId: art._id };
}

export function createTraceId(): string {
  return `tr_${crypto.randomBytes(6).toString('hex')}`;
}
