import React, { useState } from 'react';
import type { AgentLayer } from '../shared/types.ts';
import { useNexus } from '../context/NexusContext.tsx';
import { ErrorState } from '../components/States.tsx';

export function AgentsPage() {
  const { agents, apiFetch, refreshGlobal } = useNexus();
  const [layerFilter, setLayerFilter] = useState<AgentLayer | 'all'>('all');
  const [errorMsg, setErrorMsg] = useState('');

  const visible = layerFilter === 'all' ? agents : agents.filter((a) => a.layer === layerFilter);

  const handleToggle = async (key: string) => {
    setErrorMsg('');
    try {
      await apiFetch(`/api/agents/${encodeURIComponent(key)}/toggle`, { method: 'POST' });
      await refreshGlobal();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-5 max-w-6xl" data-testid="agents-page" data-state="ready">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[var(--text-primary)]">Registr 16 agentů</h2>
          <p className="text-xs text-[var(--text-secondary)]">
            4 vrstvy · váhy rozhodování · veto práva · nástroje · aktivace a pozastavení
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
          {(['all', 'strategy', 'architecture', 'execution', 'governance'] as const).map((layer) => (
            <button
              key={layer}
              type="button"
              onClick={() => setLayerFilter(layer)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                layerFilter === layer
                  ? 'bg-[var(--bg-elevated)] text-[var(--accent-lime)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {layer === 'all' ? 'Všechny (16)' : layer}
            </button>
          ))}
        </div>
      </div>

      {errorMsg && <ErrorState message={errorMsg} />}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {visible.map((ag) => (
          <article key={ag.key} className="nexus-surface p-4 flex flex-col justify-between gap-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs font-mono-tabular text-[var(--text-muted)]">
                <span>
                  {ag.layer} · {ag.key}
                </span>
                <span>
                  váha {ag.weight} {ag.veto ? '· VETO' : ''}
                </span>
              </div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                {ag.name} — <span className="text-[var(--text-secondary)] font-normal">{ag.role}</span>
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">{ag.mission}</p>
              <div className="text-[11px] font-mono-tabular text-[var(--text-muted)]">
                Model: {ag.model} · Nástroje: {ag.tools.join(', ')}
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-[var(--border-hairline)]">
              <span
                className={`text-xs font-mono-tabular ${
                  ag.status === 'active' ? 'text-[var(--status-ok)]' : 'text-[var(--status-warn)]'
                }`}
              >
                {ag.status === 'active' ? 'Aktivní' : 'Pozastaven'}
              </span>
              <button
                type="button"
                onClick={() => void handleToggle(ag.key)}
                className="nexus-btn-secondary px-3 py-1.5 text-xs whitespace-nowrap"
              >
                {ag.status === 'active' ? 'Pozastavit' : 'Aktivovat'}
              </button>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
