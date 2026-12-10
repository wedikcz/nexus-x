import JSZip from 'jszip';
import {
  MANUS_CONTRACT,
  MEMORY_COLLECTIONS_SPEC,
  MODEL_PRICING,
  PROTOCOL_REGISTRY,
  TOOL_REGISTRY,
  WORKFLOW_SPECS,
} from '../src/shared/registry.ts';
import { buildOpenApiSpec } from './openapi.ts';
import { store } from './store.ts';

export async function buildWorkspaceZip(baseUrl: string): Promise<Buffer> {
  const zip = new JSZip();
  const snapshot = store.exportSnapshot();
  const openApi = buildOpenApiSpec(baseUrl);

  zip.file('contracts/openapi-3.1.json', JSON.stringify(openApi, null, 2));
  zip.file('contracts/manus-contract.json', JSON.stringify(MANUS_CONTRACT, null, 2));
  zip.file('registries/agents.json', JSON.stringify(store.listAgents(), null, 2));
  zip.file('registries/models.json', JSON.stringify(MODEL_PRICING, null, 2));
  zip.file('registries/tools.json', JSON.stringify(TOOL_REGISTRY, null, 2));
  zip.file('registries/workflows.json', JSON.stringify(WORKFLOW_SPECS, null, 2));
  zip.file('registries/memory-collections.json', JSON.stringify(MEMORY_COLLECTIONS_SPEC, null, 2));
  zip.file('registries/protocols.json', JSON.stringify(PROTOCOL_REGISTRY, null, 2));
  zip.file('data/snapshot.json', JSON.stringify(snapshot, null, 2));

  for (const art of snapshot.artifacts) {
    const slug = art.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    zip.file(`artifacts/${art._id}_${slug || 'artifact'}.md`, `# ${art.title}\n\n${art.body}`);
  }

  for (const m of snapshot.missions) {
    zip.file(`missions/${m._id}.md`, formatMissionMarkdown(m));
  }

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export function formatMissionMarkdown(mission: ReturnType<typeof store.getMission>): string {
  if (!mission) return '';
  const lines: string[] = [
    `# Mise: ${mission.contract?.title || mission.objective}`,
    '',
    `- **ID**: \`${mission._id}\``,
    `- **Stav**: \`${mission.status}\``,
    `- **Trace ID**: \`${mission.traceId}\``,
    `- **Vytvořeno**: ${new Date(mission.createdAt).toISOString()}`,
    '',
    '## Cíl',
    mission.objective,
    '',
  ];
  if (mission.contract) {
    lines.push('## Kontrakt', mission.contract.summary, '', '### Akceptační kritéria');
    mission.contract.acceptanceCriteria.forEach((c, i) => lines.push(`${i + 1}. ${c}`));
    lines.push('');
  }
  lines.push('## Kroky agentů');
  for (const step of mission.steps) {
    lines.push(`### ${step.agentName} (${step.layer}) — ${step.action}`, '', step.output || '_Bez výstupu_', '');
  }
  if (mission.gate) {
    lines.push(
      '## Quality Gate',
      `- **Verdikt**: \`${mission.gate.decision}\``,
      `- **Skóre**: ${mission.gate.score}/100`,
      ...mission.gate.notes.map((n) => `- ${n}`)
    );
  }
  return lines.join('\n');
}

export function buildRegistriesCsv(): string {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [
    ['type', 'id', 'name', 'layer_or_provider', 'detail', 'status'].map(esc).join(','),
    ...store.listAgents().map((a) => [esc('agent'), esc(a.key), esc(a.name), esc(a.layer), esc(a.role), esc(a.status)].join(',')),
    ...MODEL_PRICING.map((m) =>
      [esc('model'), esc(m.id), esc(m.label), esc(m.provider), esc(`${m.inputCzkPer1k}/${m.outputCzkPer1k} CZK`), esc(m.pricingStatus)].join(',')
    ),
    ...TOOL_REGISTRY.map((t) =>
      [esc('tool'), esc(t.id), esc(t.name), esc(t.transport), esc(t.auth), esc(t.tier)].join(',')
    ),
  ];
  return rows.join('\n');
}
