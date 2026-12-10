import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SEEDED_AGENTS } from '../src/shared/registry.ts';
import type {
  AgentKeyRecord,
  AgentRecord,
  ApiCallRecord,
  ApiKeyRecord,
  ArtifactItem,
  AuditLogRecord,
  DebateRecord,
  Locale,
  MemoryRecord,
  MissionRecord,
  ProviderMode,
  RenderJob,
  ResearchRecord,
  RunTelemetry,
  UserRole,
  WorkspaceMessage,
  WorkspaceTask,
} from '../src/shared/types.ts';
import { generateEd25519Keypair, sha256Hex } from './crypto.ts';

export interface NexusDatabase {
  tasks: WorkspaceTask[];
  messages: WorkspaceMessage[];
  artifacts: ArtifactItem[];
  agents: AgentRecord[];
  runs: RunTelemetry[];
  memories: MemoryRecord[];
  research: ResearchRecord[];
  debates: DebateRecord[];
  missions: MissionRecord[];
  apiKeys: ApiKeyRecord[];
  apiCalls: ApiCallRecord[];
  agentKeys: AgentKeyRecord[];
  auditLogs: AuditLogRecord[];
  renderJobs: RenderJob[];
  settings: {
    monthlyBudgetCzk: number;
    locale: Locale;
    activeRole: UserRole;
    activeUserId: string;
    providerMode: ProviderMode;
    localLlmUrl: string;
    openWeightModel: string;
    visionModel: string;
    localImageUrl: string;
    localTtsUrl: string;
  };
}

function createInitialDb(): NexusDatabase {
  const agentKeys: AgentKeyRecord[] = SEEDED_AGENTS.map((a) => generateEd25519Keypair(a.key, 1));
  const now = Date.now();
  return {
    tasks: [
      {
        _id: 'task_welcome',
        userId: 'owner_default',
        title: 'Onboarding NEXUS X OS Control Room',
        goal: 'Zmapovat připravenost 16 agentů, Ed25519 bridge a OSINT rešerší.',
        preset: 'balanced',
        status: 'ready',
        createdAt: now - 120_000,
        updatedAt: now - 60_000,
      },
    ],
    messages: [
      {
        _id: 'msg_welcome_user',
        userId: 'owner_default',
        taskId: 'task_welcome',
        role: 'user',
        content: 'Ověř připravenost operačního systému NEXUS X OS a vypiš aktivní vrstvy agentů.',
        status: 'done',
        agent: 'user',
        steps: [],
        toolCalls: [],
        createdAt: now - 120_000,
      },
      {
        _id: 'msg_welcome_assistant',
        userId: 'owner_default',
        taskId: 'task_welcome',
        role: 'assistant',
        content:
          'NEXUS X OS Control Room je inicializován.\n\n- **Registr agentů**: 16 specializovaných agentů rozdělených do 4 vrstev (`strategy`, `architecture`, `execution`, `governance`).\n- **A2A Kryptografie**: Každý agent má vygenerovaný pár klíčů Ed25519 v tabulce `agentKeys`.\n- **Veřejné API**: OpenAPI 3.1.0 specifikace se dynamicky generuje na `/api/openapi.json`.\n\nZadejte nový úkol v composeru nebo přejděte do modulu **Mise**, **Boardroom**, **OSINT Rešerše** či **Video Studio**.',
        status: 'done',
        agent: 'Atlas Orchestrator',
        steps: [
          { label: 'Registrace 16 agentů', detail: '4 vrstvy aktivní', tag: 'registry' },
          { label: 'Ed25519 klíče', detail: '16 klíčových párů vygenerováno', tag: 'crypto' },
        ],
        toolCalls: [],
        traceId: 'boot_init_01',
        createdAt: now - 60_000,
      },
    ],
    artifacts: [],
    agents: SEEDED_AGENTS.map((a) => ({ ...a })),
    runs: [],
    memories: [
      {
        _id: 'mem_boot_01',
        userId: 'owner_default',
        scope: 'org',
        collection: 'governance',
        text: 'Pravidlo nulové fabrikace: Každé faktické tvrzení musí mít doložený zdroj [n] nebo označení "odhad k potvrzení".',
        tags: ['governance', 'grounding', 'policy'],
        source: 'MANUS_CONTRACT',
        provenance: { agentId: 'policy-auditor', runId: 'boot_init_01', source: 'system-seed' },
        confidence: 1,
        retentionDays: 1095,
        createdAt: now - 100_000,
      },
    ],
    research: [],
    debates: [],
    missions: [],
    apiKeys: [],
    apiCalls: [],
    agentKeys,
    auditLogs: [],
    renderJobs: [],
    settings: {
      monthlyBudgetCzk: Number(process.env.NEXUS_MONTHLY_BUDGET_CZK || 500),
      locale: 'cs',
      activeRole: 'owner',
      activeUserId: 'owner_default',
      providerMode: (['open-weight', 'ollama', 'embedded-onnx', 'gemini'].includes(
        process.env.NEXUS_PROVIDER_MODE || ''
      )
        ? process.env.NEXUS_PROVIDER_MODE
        : 'open-weight') as ProviderMode,
      localLlmUrl: process.env.LOCAL_LLM_BASE_URL?.trim() || 'http://127.0.0.1:11434/v1',
      openWeightModel: process.env.OPEN_WEIGHT_TEXT_MODEL?.trim() || 'qwen3:8b',
      visionModel: process.env.OPEN_WEIGHT_VISION_MODEL?.trim() || 'qwen2.5-vl:7b',
      localImageUrl: process.env.LOCAL_IMAGE_URL?.trim() || '',
      localTtsUrl: process.env.LOCAL_TTS_URL?.trim() || '',
    },
  };
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

export class NexusStore {
  private db: NexusDatabase;
  private filePath: string;

  constructor(dataDir = path.resolve(process.cwd(), '.data')) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, 'nexus-db.json');
    if (fs.existsSync(this.filePath)) {
      try {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<NexusDatabase>;
        const init = createInitialDb();
        const mergedAgents =
          parsed.agents && parsed.agents.length === 16
            ? parsed.agents.map((ag) => {
                const seed = init.agents.find((s) => s.key === ag.key);
                if (seed && ag.model.startsWith('gemini-')) {
                  return { ...ag, model: seed.model };
                }
                return ag;
              })
            : init.agents;
        this.db = {
          ...init,
          ...parsed,
          agents: mergedAgents,
          agentKeys: parsed.agentKeys && parsed.agentKeys.length >= 16 ? parsed.agentKeys : init.agentKeys,
          settings: { ...init.settings, ...(parsed.settings ?? {}) },
        };
      } catch {
        this.db = createInitialDb();
        this.persist();
      }
    } else {
      this.db = createInitialDb();
      this.persist();
    }
  }

  private persist(): void {
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.db, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  public paginate<T>(items: T[], limit = 25, offset = 0): { items: T[]; total: number; limit: number; offset: number; hasMore: boolean } {
    const safeLimit = Math.min(50, Math.max(1, Math.floor(limit)));
    const safeOffset = Math.max(0, Math.floor(offset));
    const slice = items.slice(safeOffset, safeOffset + safeLimit);
    return {
      items: slice,
      total: items.length,
      limit: safeLimit,
      offset: safeOffset,
      hasMore: safeOffset + safeLimit < items.length,
    };
  }

  public getSettings() {
    return { ...this.db.settings };
  }

  public updateSettings(patch: Partial<NexusDatabase['settings']>, actor: { userId: string; role: UserRole; traceId: string }) {
    if (patch.monthlyBudgetCzk !== undefined && actor.role !== 'owner') {
      throw new Error('Pouze role owner může měnit měsíční rozpočet.');
    }
    if (
      (patch.providerMode !== undefined ||
        patch.localLlmUrl !== undefined ||
        patch.openWeightModel !== undefined ||
        patch.visionModel !== undefined ||
        patch.localImageUrl !== undefined ||
        patch.localTtsUrl !== undefined) &&
      actor.role !== 'owner'
    ) {
      throw new Error('Pouze role owner může měnit konfiguraci modelů a lokálních endpointů.');
    }
    for (const urlField of ['localLlmUrl', 'localImageUrl', 'localTtsUrl'] as const) {
      const val = patch[urlField];
      if (val !== undefined && val !== '') {
        let parsed: URL;
        try {
          parsed = new URL(val);
        } catch {
          throw new Error(`Neplatná URL adresa pro ${urlField}.`);
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new Error(`Povolen je pouze protokol http:// nebo https:// pro ${urlField}.`);
        }
      }
    }
    this.db.settings = { ...this.db.settings, ...patch };
    this.addAudit(actor.userId, actor.role, 'settings.update', 'settings', 'global', actor.traceId, 'Aktualizace nastavení');
    this.persist();
    return this.getSettings();
  }

  public getBudgetStatus() {
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const startTs = monthStart.getTime();
    const spentCzk = this.db.runs
      .filter((r) => r.createdAt >= startTs)
      .reduce((acc, r) => acc + r.costCzk, 0);
    const limitCzk = this.db.settings.monthlyBudgetCzk;
    return {
      spentCzk: Math.round(spentCzk * 10000) / 10000,
      limitCzk,
      remainingCzk: Math.max(0, Math.round((limitCzk - spentCzk) * 10000) / 10000),
      exceeded: spentCzk >= limitCzk,
    };
  }

  public assertBudgetNotExceeded(): void {
    const budget = this.getBudgetStatus();
    if (budget.exceeded) {
      throw new Error(
        `Tvrdý stop rozpočtu: měsíční limit ${budget.limitCzk} CZK byl vyčerpán (utraceno ${budget.spentCzk} CZK).`
      );
    }
  }

  public addAudit(
    actorId: string,
    actorRole: UserRole,
    action: string,
    resourceType: string,
    resourceId: string,
    traceId: string,
    summary: string
  ): void {
    this.db.auditLogs.unshift({
      _id: `audit_${crypto.randomBytes(6).toString('hex')}`,
      actorId,
      actorRole,
      action,
      resourceType,
      resourceId,
      traceId,
      summary,
      createdAt: Date.now(),
    });
    if (this.db.auditLogs.length > 500) {
      this.db.auditLogs = this.db.auditLogs.slice(0, 500);
    }
  }

  public listAuditLogs(limit = 30, offset = 0) {
    return this.paginate(this.db.auditLogs, limit, offset);
  }

  // Tasks & Messages
  public listTasks(userId: string, limit = 25, offset = 0) {
    const filtered = this.db.tasks
      .filter((t) => t.userId === userId || userId === 'owner_default')
      .sort((a, b) => b.updatedAt - a.updatedAt);
    return this.paginate(filtered, limit, offset);
  }

  public getTask(taskId: string) {
    return this.db.tasks.find((t) => t._id === taskId) ?? null;
  }

  public createTask(userId: string, role: UserRole, goal: string, preset: WorkspaceTask['preset'], traceId: string): WorkspaceTask {
    if (role === 'viewer') throw new Error('Role viewer nemá oprávnění vytvářet úlohy.');
    const now = Date.now();
    const task: WorkspaceTask = {
      _id: `task_${crypto.randomBytes(6).toString('hex')}`,
      userId,
      title: goal.slice(0, 72),
      goal,
      preset,
      status: 'ready',
      createdAt: now,
      updatedAt: now,
    };
    this.db.tasks.unshift(task);
    this.addAudit(userId, role, 'task.create', 'task', task._id, traceId, `Vytvořena úloha: ${task.title}`);
    this.persist();
    return task;
  }

  public removeTask(taskId: string, userId: string, role: UserRole, traceId: string): boolean {
    if (role === 'viewer') throw new Error('Role viewer nemůže mazat úlohy.');
    const task = this.db.tasks.find((t) => t._id === taskId);
    if (!task) return false;
    if (task.userId !== userId && role !== 'owner') {
      throw new Error('Oprávnění odepřeno: nemůžete smazat cizí úlohu.');
    }
    this.db.tasks = this.db.tasks.filter((t) => t._id !== taskId);
    this.db.messages = this.db.messages.filter((m) => m.taskId !== taskId);
    this.addAudit(userId, role, 'task.delete', 'task', taskId, traceId, `Smazána úloha ${taskId}`);
    this.persist();
    return true;
  }

  public listMessages(taskId: string, limit = 50, offset = 0) {
    const filtered = this.db.messages.filter((m) => m.taskId === taskId).sort((a, b) => a.createdAt - b.createdAt);
    return this.paginate(filtered, limit, offset);
  }

  public addMessage(msg: Omit<WorkspaceMessage, '_id' | 'createdAt'>): WorkspaceMessage {
    const full: WorkspaceMessage = {
      ...msg,
      _id: `msg_${crypto.randomBytes(6).toString('hex')}`,
      createdAt: Date.now(),
    };
    this.db.messages.push(full);
    const task = this.db.tasks.find((t) => t._id === msg.taskId);
    if (task) {
      task.updatedAt = full.createdAt;
      task.status = msg.status === 'error' ? 'failed' : msg.status === 'thinking' ? 'running' : 'ready';
    }
    this.persist();
    return full;
  }

  public updateMessage(msgId: string, patch: Partial<WorkspaceMessage>): WorkspaceMessage | null {
    const target = this.db.messages.find((m) => m._id === msgId);
    if (!target) return null;
    Object.assign(target, patch);
    const task = this.db.tasks.find((t) => t._id === target.taskId);
    if (task) {
      task.updatedAt = Date.now();
      task.status = target.status === 'error' ? 'failed' : target.status === 'thinking' ? 'running' : 'ready';
    }
    this.persist();
    return target;
  }

  // Artifacts
  public listArtifacts(options: { taskId?: string; module?: string; limit?: number; offset?: number } = {}) {
    let list = [...this.db.artifacts].sort((a, b) => b.createdAt - a.createdAt);
    if (options.taskId) list = list.filter((a) => a.taskId === options.taskId);
    if (options.module) list = list.filter((a) => a.module === options.module);
    return this.paginate(list, options.limit ?? 30, options.offset ?? 0);
  }

  public createArtifact(input: Omit<ArtifactItem, '_id' | 'createdAt'>, role: UserRole, traceId: string): ArtifactItem {
    if (role === 'viewer') throw new Error('Role viewer nemá oprávnění zapisovat artefakty.');
    if (!input.body.trim() && !input.imageUrl && !input.videoUrl) {
      throw new Error('Prázdný artefakt není povolen.');
    }
    const art: ArtifactItem = {
      ...input,
      _id: `art_${crypto.randomBytes(6).toString('hex')}`,
      createdAt: Date.now(),
    };
    this.db.artifacts.unshift(art);
    this.addAudit(input.userId, role, 'artifact.create', 'artifact', art._id, traceId, `Artefakt: ${art.title}`);
    this.persist();
    return art;
  }

  public removeArtifact(artifactId: string, userId: string, role: UserRole, traceId: string): boolean {
    if (role === 'viewer') throw new Error('Role viewer nemá oprávnění mazat artefakty.');
    const found = this.db.artifacts.find((a) => a._id === artifactId);
    if (!found) return false;
    if (found.userId !== userId && role !== 'owner') {
      throw new Error('Oprávnění odepřeno: nemůžete smazat cizí artefakt.');
    }
    this.db.artifacts = this.db.artifacts.filter((a) => a._id !== artifactId);
    this.addAudit(userId, role, 'artifact.delete', 'artifact', artifactId, traceId, `Smazán artefakt ${found.title}`);
    this.persist();
    return true;
  }

  public searchArtifactsRag(queryVec: number[], textQuery: string, topK = 8) {
    const qLower = textQuery.toLowerCase();
    return this.db.artifacts
      .map((art) => {
        const vecScore = art.embedding ? cosineSimilarity(queryVec, art.embedding) : 0;
        const lexBoost =
          (art.title.toLowerCase().includes(qLower) ? 0.35 : 0) +
          (art.body.toLowerCase().includes(qLower) ? 0.25 : 0);
        return { artifact: art, score: Math.round((vecScore + lexBoost) * 1000) / 1000 };
      })
      .filter((x) => x.score > 0.05)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  }

  // Agents & Agent Keys
  public listAgents() {
    return this.db.agents;
  }

  public getAgent(idOrKey: string) {
    return this.db.agents.find((a) => a._id === idOrKey || a.key === idOrKey) ?? null;
  }

  public toggleAgent(key: string, userId: string, role: UserRole, traceId: string): AgentRecord | null {
    if (role === 'viewer') throw new Error('Role viewer nemůže měnit stav agentů.');
    const agent = this.db.agents.find((a) => a.key === key || a._id === key);
    if (!agent) return null;
    agent.status = agent.status === 'active' ? 'paused' : 'active';
    this.addAudit(userId, role, 'agent.toggle', 'agent', agent.key, traceId, `${agent.name} -> ${agent.status}`);
    this.persist();
    return agent;
  }

  public listAgentKeys(includePrivate = false) {
    return this.db.agentKeys.map((k) => ({
      ...k,
      privateKeyPem: includePrivate ? k.privateKeyPem : undefined,
    }));
  }

  public getActiveAgentKey(agentId: string): AgentKeyRecord | null {
    return this.db.agentKeys.find((k) => k.agentId === agentId && k.active) ?? null;
  }

  public rotateAgentKey(agentId: string, userId: string, role: UserRole, traceId: string): AgentKeyRecord {
    if (role !== 'owner') throw new Error('Pouze role owner může rotovat kryptografické klíče.');
    const current = this.db.agentKeys.filter((k) => k.agentId === agentId && k.active);
    let maxVer = 0;
    for (const c of current) {
      c.active = false;
      c.rotatedAt = Date.now();
      if (c.version > maxVer) maxVer = c.version;
    }
    const next = generateEd25519Keypair(agentId, maxVer + 1);
    this.db.agentKeys.unshift(next);
    this.addAudit(userId, role, 'agentKey.rotate', 'agentKey', next.keyId, traceId, `Rotace Ed25519 klíče pro ${agentId}`);
    this.persist();
    return next;
  }

  // Runs & ApiCalls
  public recordRun(run: Omit<RunTelemetry, '_id' | 'createdAt'>): RunTelemetry {
    const full: RunTelemetry = {
      ...run,
      _id: `run_${crypto.randomBytes(6).toString('hex')}`,
      createdAt: Date.now(),
    };
    this.db.runs.unshift(full);
    if (this.db.runs.length > 500) this.db.runs = this.db.runs.slice(0, 500);
    this.persist();
    return full;
  }

  public listRuns(limit = 30, offset = 0) {
    return this.paginate(this.db.runs, limit, offset);
  }

  public recordApiCall(call: Omit<ApiCallRecord, '_id' | 'createdAt'>): void {
    this.db.apiCalls.unshift({
      ...call,
      _id: `call_${crypto.randomBytes(6).toString('hex')}`,
      createdAt: Date.now(),
    });
    if (this.db.apiCalls.length > 500) this.db.apiCalls = this.db.apiCalls.slice(0, 500);
    this.persist();
  }

  public listApiCalls(limit = 30, offset = 0) {
    return this.paginate(this.db.apiCalls, limit, offset);
  }

  // Memories (append-only with deduplication + retention)
  public addMemory(input: Omit<MemoryRecord, '_id' | 'createdAt'>, role: UserRole, traceId: string): { memory: MemoryRecord; deduplicated: boolean } {
    if (role === 'viewer') throw new Error('Role viewer nemůže zapisovat do paměti.');
    const now = Date.now();
    // Retention cleanup
    this.db.memories = this.db.memories.filter((m) => now - m.createdAt < m.retentionDays * 86400_000);
    // Deduplication check
    if (input.embedding && input.embedding.length > 0) {
      const dup = this.db.memories.find(
        (m) => m.collection === input.collection && m.embedding && cosineSimilarity(m.embedding, input.embedding!) > 0.96
      );
      if (dup) {
        return { memory: dup, deduplicated: true };
      }
    }
    const existingText = this.db.memories.find(
      (m) => m.collection === input.collection && m.text.trim().toLowerCase() === input.text.trim().toLowerCase()
    );
    if (existingText) return { memory: existingText, deduplicated: true };

    const mem: MemoryRecord = {
      ...input,
      _id: `mem_${crypto.randomBytes(6).toString('hex')}`,
      createdAt: now,
    };
    this.db.memories.unshift(mem);
    this.addAudit(input.userId, role, 'memory.append', 'memory', mem._id, traceId, `Paměť (${mem.collection})`);
    this.persist();
    return { memory: mem, deduplicated: false };
  }

  public listMemories(limit = 30, offset = 0) {
    return this.paginate(this.db.memories, limit, offset);
  }

  // Research
  public saveResearch(rec: Omit<ResearchRecord, '_id' | 'createdAt'>, role: UserRole): ResearchRecord {
    if (role === 'viewer') throw new Error('Role viewer nemůže ukládat rešerše.');
    const full: ResearchRecord = {
      ...rec,
      _id: `res_${crypto.randomBytes(6).toString('hex')}`,
      createdAt: Date.now(),
    };
    this.db.research.unshift(full);
    this.addAudit(rec.userId, role, 'research.save', 'research', full._id, rec.traceId, `OSINT: ${rec.query}`);
    this.persist();
    return full;
  }

  public listResearch(limit = 25, offset = 0) {
    return this.paginate(this.db.research, limit, offset);
  }

  public removeResearch(id: string, userId: string, role: UserRole, traceId: string): boolean {
    if (role === 'viewer') throw new Error('Role viewer nemůže mazat rešerše.');
    const found = this.db.research.find((r) => r._id === id);
    if (!found) return false;
    if (found.userId !== userId && role !== 'owner') throw new Error('Nelze smazat cizí rešerši.');
    this.db.research = this.db.research.filter((r) => r._id !== id);
    this.addAudit(userId, role, 'research.delete', 'research', id, traceId, `Smazána rešerše ${id}`);
    this.persist();
    return true;
  }

  // Debates (Boardroom)
  public createDebate(debate: Omit<DebateRecord, '_id' | 'createdAt'>): DebateRecord {
    const full: DebateRecord = {
      ...debate,
      _id: `deb_${crypto.randomBytes(6).toString('hex')}`,
      createdAt: Date.now(),
    };
    this.db.debates.unshift(full);
    this.persist();
    return full;
  }

  public updateDebate(id: string, patch: Partial<DebateRecord>): DebateRecord | null {
    const found = this.db.debates.find((d) => d._id === id);
    if (!found) return null;
    Object.assign(found, patch);
    this.persist();
    return found;
  }

  public getDebate(id: string) {
    return this.db.debates.find((d) => d._id === id) ?? null;
  }

  public listDebates(limit = 25, offset = 0) {
    return this.paginate(this.db.debates, limit, offset);
  }

  public removeDebate(id: string, userId: string, role: UserRole, traceId: string): boolean {
    if (role === 'viewer') throw new Error('Role viewer nemůže mazat debaty.');
    const found = this.db.debates.find((d) => d._id === id);
    if (!found) return false;
    if (found.userId !== userId && role !== 'owner') throw new Error('Nelze smazat cizí debatu.');
    this.db.debates = this.db.debates.filter((d) => d._id !== id);
    this.addAudit(userId, role, 'debate.delete', 'debate', id, traceId, `Smazána debata ${id}`);
    this.persist();
    return true;
  }

  // Missions
  public createMission(mission: Omit<MissionRecord, '_id' | 'createdAt'>): MissionRecord {
    const full: MissionRecord = {
      ...mission,
      _id: `mis_${crypto.randomBytes(6).toString('hex')}`,
      createdAt: Date.now(),
    };
    this.db.missions.unshift(full);
    this.persist();
    return full;
  }

  public updateMission(id: string, patch: Partial<MissionRecord>): MissionRecord | null {
    const found = this.db.missions.find((m) => m._id === id);
    if (!found) return null;
    Object.assign(found, patch);
    this.persist();
    return found;
  }

  public getMission(id: string) {
    return this.db.missions.find((m) => m._id === id) ?? null;
  }

  public listMissions(limit = 25, offset = 0) {
    return this.paginate(this.db.missions, limit, offset);
  }

  public removeMission(id: string, userId: string, role: UserRole, traceId: string): boolean {
    if (role === 'viewer') throw new Error('Role viewer nemůže mazat mise.');
    const found = this.db.missions.find((m) => m._id === id);
    if (!found) return false;
    if (found.userId !== userId && role !== 'owner') throw new Error('Nelze smazat cizí misi.');
    this.db.missions = this.db.missions.filter((m) => m._id !== id);
    this.addAudit(userId, role, 'mission.delete', 'mission', id, traceId, `Smazána mise ${id}`);
    this.persist();
    return true;
  }

  // API Keys (SHA-256 hashed)
  public createApiKey(name: string, scopes: ApiKeyRecord['scopes'], userId: string, role: UserRole, traceId: string): { record: ApiKeyRecord; rawKey: string } {
    if (role !== 'owner' && scopes.includes('admin')) {
      throw new Error('Pouze role owner může vytvořit API klíč se scope admin.');
    }
    if (role === 'viewer') {
      throw new Error('Role viewer nemůže vytvářet API klíče.');
    }
    const rawKey = `nxk_${crypto.randomBytes(24).toString('hex')}`;
    const record: ApiKeyRecord = {
      _id: `key_${crypto.randomBytes(6).toString('hex')}`,
      userId,
      name,
      prefix: rawKey.slice(0, 10),
      hashedKey: sha256Hex(rawKey),
      scopes,
      createdAt: Date.now(),
    };
    this.db.apiKeys.unshift(record);
    this.addAudit(userId, role, 'apiKey.create', 'apiKey', record._id, traceId, `Vytvořen klíč ${name} (${scopes.join(',')})`);
    this.persist();
    return { record, rawKey };
  }

  public listApiKeys() {
    return this.db.apiKeys.map((k) => ({ ...k, hashedKey: `${k.hashedKey.slice(0, 12)}...` }));
  }

  public verifyBearerToken(rawKey: string): ApiKeyRecord | null {
    const hash = sha256Hex(rawKey);
    const match = this.db.apiKeys.find((k) => k.hashedKey === hash && !k.revokedAt);
    if (match) {
      match.lastUsedAt = Date.now();
      this.persist();
      return match;
    }
    return null;
  }

  public revokeApiKey(id: string, userId: string, role: UserRole, traceId: string): boolean {
    if (role === 'viewer') throw new Error('Role viewer nemůže revokovat klíče.');
    const found = this.db.apiKeys.find((k) => k._id === id);
    if (!found) return false;
    if (found.userId !== userId && role !== 'owner') throw new Error('Nelze revokovat cizí klíč.');
    found.revokedAt = Date.now();
    this.addAudit(userId, role, 'apiKey.revoke', 'apiKey', id, traceId, `Revokován klíč ${found.name}`);
    this.persist();
    return true;
  }

  // Render Jobs
  public upsertRenderJob(job: RenderJob): void {
    const idx = this.db.renderJobs.findIndex((j) => j.jobId === job.jobId);
    if (idx >= 0) this.db.renderJobs[idx] = job;
    else this.db.renderJobs.unshift(job);
    this.persist();
  }

  public getRenderJob(jobId: string): RenderJob | null {
    return this.db.renderJobs.find((j) => j.jobId === jobId) ?? null;
  }

  public exportSnapshot() {
    return {
      exportedAt: new Date().toISOString(),
      tasks: this.db.tasks,
      missions: this.db.missions,
      debates: this.db.debates,
      research: this.db.research,
      artifacts: this.db.artifacts.map(({ embedding: _e, ...rest }) => rest),
      memories: this.db.memories.map(({ embedding: _e, ...rest }) => rest),
      runs: this.db.runs,
      auditLogs: this.db.auditLogs,
    };
  }
}

export const store = new NexusStore();
