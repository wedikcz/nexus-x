import React, { useEffect, useState } from 'react';
import { formatCzk, formatDateTime, t } from '../shared/i18n.ts';
import { TOOL_REGISTRY } from '../shared/registry.ts';
import type { ArtifactItem, MemoryRecord, RunTelemetry } from '../shared/types.ts';
import { useNexus } from '../context/NexusContext.tsx';

type InspectorTab = 'outputs' | 'agents' | 'ops' | 'tools' | 'memory';

export function RunPanel({ taskId, refreshNonce = 0 }: { taskId?: string; refreshNonce?: number }) {
  const { locale, agents, setSelectedArtifact, apiFetch } = useNexus();
  const [tab, setTab] = useState<InspectorTab>('outputs');
  const [artifacts, setArtifacts] = useState<ArtifactItem[]>([]);
  const [runs, setRuns] = useState<RunTelemetry[]>([]);
  const [memories, setMemories] = useState<MemoryRecord[]>([]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const [a, r, m] = await Promise.all([
          apiFetch<{ items: ArtifactItem[] }>(`/api/artifacts?limit=20${taskId ? `&taskId=${encodeURIComponent(taskId)}` : ''}`),
          apiFetch<{ items: RunTelemetry[] }>('/api/runs?limit=20'),
          apiFetch<{ items: MemoryRecord[] }>('/api/memory?limit=20'),
        ]);
        if (!active) return;
        setArtifacts(a.items ?? []);
        setRuns(r.items ?? []);
        setMemories(m.items ?? []);
      } catch {
        // inspector handles quietly
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [taskId, refreshNonce, apiFetch]);

  const tabs: Array<{ id: InspectorTab; label: string }> = [
    { id: 'outputs', label: t(locale, 'tabOutputs') },
    { id: 'agents', label: t(locale, 'tabAgents') },
    { id: 'ops', label: t(locale, 'tabOps') },
    { id: 'tools', label: t(locale, 'tabTools') },
    { id: 'memory', label: t(locale, 'tabMemory') },
  ];

  return (
    <aside
      aria-label="Inspektor běhu"
      className="w-full lg:w-80 xl:w-96 shrink-0 border-t lg:border-t-0 lg:border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] flex flex-col h-96 lg:h-full overflow-hidden"
    >
      <div className="flex items-center gap-1 p-2 border-b border-[var(--border-hairline)] overflow-x-auto" role="tablist">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
              tab === item.id
                ? 'bg-[var(--bg-elevated)] text-[var(--accent-lime)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {tab === 'outputs' && (
          <>
            {artifacts.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] py-4">Zatím žádné výstupy pro tuto úlohu.</p>
            ) : (
              artifacts.map((art) => (
                <button
                  key={art._id}
                  type="button"
                  onClick={() => setSelectedArtifact(art)}
                  className="w-full text-left p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] transition-colors space-y-1"
                >
                  <div className="text-[11px] font-mono-tabular text-[var(--text-muted)]">
                    {art.kind} · {formatDateTime(art.createdAt, locale)}
                  </div>
                  <div className="text-xs font-semibold text-[var(--text-primary)] truncate">{art.title}</div>
                  <div className="text-xs text-[var(--text-secondary)] line-clamp-2">{art.body}</div>
                </button>
              ))
            )}
          </>
        )}

        {tab === 'agents' && (
          <div className="divide-y divide-[var(--border-hairline)]">
            {agents.map((ag) => (
              <div key={ag.key} className="py-2 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-[var(--text-primary)] truncate">{ag.name}</div>
                  <div className="text-[11px] text-[var(--text-muted)] truncate">
                    {ag.layer} · váha {ag.weight} {ag.veto ? '· veto' : ''}
                  </div>
                </div>
                <span
                  className={`font-mono-tabular text-[11px] shrink-0 ${
                    ag.status === 'active' ? 'text-[var(--status-ok)]' : 'text-[var(--status-warn)]'
                  }`}
                >
                  {ag.status}
                </span>
              </div>
            ))}
          </div>
        )}

        {tab === 'ops' && (
          <>
            {runs.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] py-4">Žádné záznamy běhů LLM.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                      <th className="py-1.5 font-medium">Agent</th>
                      <th className="py-1.5 font-medium text-right">Tokeny</th>
                      <th className="py-1.5 font-medium text-right">Cena</th>
                      <th className="py-1.5 font-medium text-right">Latence</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {runs.map((r) => (
                      <tr key={r._id}>
                        <td className="py-1.5 pr-2 truncate max-w-[110px] text-[var(--text-primary)]">{r.agent}</td>
                        <td className="py-1.5 text-right font-mono-tabular text-[var(--text-secondary)]">
                          {r.tokensIn + r.tokensOut}
                        </td>
                        <td className="py-1.5 text-right font-mono-tabular text-[var(--text-secondary)]">
                          {formatCzk(r.costCzk, locale)}
                        </td>
                        <td className="py-1.5 text-right font-mono-tabular text-[var(--text-muted)]">
                          {r.latencyMs} ms
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {tab === 'tools' && (
          <div className="divide-y divide-[var(--border-hairline)]">
            {TOOL_REGISTRY.map((tool) => (
              <div key={tool.id} className="py-2 space-y-0.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-tabular font-medium text-[var(--text-primary)]">{tool.name}</span>
                  <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                    {tool.transport} · {tool.tier}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-secondary)]">{tool.description}</p>
              </div>
            ))}
          </div>
        )}

        {tab === 'memory' && (
          <div className="space-y-2">
            {memories.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] py-4">Paměť je prázdná.</p>
            ) : (
              memories.map((m) => (
                <div key={m._id} className="p-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-1">
                  <div className="text-[11px] font-mono-tabular text-[var(--text-muted)]">
                    {m.collection} · {m.scope} · {m.provenance.agentId}
                  </div>
                  <p className="text-xs text-[var(--text-secondary)]">{m.text}</p>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
