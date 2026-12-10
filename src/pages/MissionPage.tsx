import React, { useCallback, useEffect, useState } from 'react';
import { Download, Play, Trash2 } from 'lucide-react';
import { formatDateTime } from '../shared/i18n.ts';
import type { MissionRecord } from '../shared/types.ts';
import { useNexus } from '../context/NexusContext.tsx';
import { MarkdownRenderer } from '../components/MarkdownRenderer.tsx';
import { EmptyState, ErrorState, LoadingState } from '../components/States.tsx';

export function MissionPage() {
  const { locale, apiFetch, refreshGlobal } = useNexus();
  const [missions, setMissions] = useState<MissionRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [objective, setObjective] = useState('');
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const loadMissions = useCallback(async () => {
    try {
      const res = await apiFetch<{ items: MissionRecord[] }>('/api/missions?limit=25');
      setMissions(res.items ?? []);
      if (!selectedId && res.items?.[0]) setSelectedId(res.items[0]._id);
      setState('ready');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setState('error');
    }
  }, [apiFetch, selectedId]);

  useEffect(() => {
    void loadMissions();
  }, [loadMissions]);

  const active = missions.find((m) => m._id === selectedId) ?? missions[0] ?? null;

  useEffect(() => {
    if (!active || active.status !== 'running') return;
    const timer = setInterval(() => {
      void loadMissions();
    }, 2000);
    return () => clearInterval(timer);
  }, [active, loadMissions]);

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (objective.trim().length < 5 || running) return;
    setRunning(true);
    setErrorMsg('');
    try {
      const res = await apiFetch<{ missionId: string }>('/api/missions', {
        method: 'POST',
        body: JSON.stringify({ objective: objective.trim(), async: true }),
      });
      setObjective('');
      setSelectedId(res.missionId);
      await Promise.all([loadMissions(), refreshGlobal()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiFetch(`/api/missions/${id}`, { method: 'DELETE' });
      setSelectedId('');
      await loadMissions();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-6 max-w-6xl" data-testid="mission-page" data-state={state}>
      <section className="nexus-surface p-5 space-y-3">
        <div>
          <h2 className="text-lg font-semibold text-[var(--text-primary)]">Mission Control</h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Cíl → Kontrakt mise → Delegace 3–5 kroků → Artefakty → Quality Gate (approve | revise | block)
          </p>
        </div>

        <form onSubmit={(e) => void handleStart(e)} className="flex flex-col sm:flex-row gap-3">
          <label htmlFor="mission-objective" className="sr-only">
            Cíl mise
          </label>
          <input
            id="mission-objective"
            type="text"
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            placeholder="Např. Navrhnout a ověřit architekturu nulové důvěry pro interní API bránu"
            className="nexus-input flex-1 px-3 py-2 text-sm"
          />
          <button
            type="submit"
            disabled={running || objective.trim().length < 5}
            className="nexus-btn-primary px-4 py-2 text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
          >
            <Play className="w-4 h-4" aria-hidden="true" />
            {running ? 'Zakládám misi...' : 'Spustit misi'}
          </button>
        </form>
      </section>

      {errorMsg && <ErrorState message={errorMsg} onRetry={() => void loadMissions()} />}

      {state === 'loading' ? (
        <LoadingState label="Načítám mise..." />
      ) : missions.length === 0 ? (
        <EmptyState
          title="Zatím žádné mise"
          description="Zadejte cíl výše. Orchestrátor vytvoří kontrakt, rozdělí kroky a na konci provede Quality Gate."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 space-y-2">
            {missions.map((m) => (
              <button
                key={m._id}
                type="button"
                onClick={() => setSelectedId(m._id)}
                className={`w-full text-left p-3.5 rounded-lg border transition-colors space-y-1 ${
                  active?._id === m._id
                    ? 'bg-[var(--bg-elevated)] border-[var(--accent-lime)]'
                    : 'bg-[var(--bg-surface)] border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="text-xs font-mono-tabular text-[var(--text-muted)]">
                  {m.status} · {m.gate ? `gate: ${m.gate.decision}` : m.stage}
                </div>
                <div className="text-sm font-medium text-[var(--text-primary)] line-clamp-2">
                  {m.contract?.title || m.objective}
                </div>
                <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                  {formatDateTime(m.createdAt, locale)}
                </div>
              </button>
            ))}
          </div>

          {active && (
            <div className="lg:col-span-8 space-y-4">
              <div className="nexus-surface p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-mono-tabular text-[var(--text-muted)]">
                      {active._id} · trace {active.traceId} · {active.status}
                    </div>
                    <h3 className="text-base font-semibold text-[var(--text-primary)]">
                      {active.contract?.title || active.objective}
                    </h3>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={`/api/missions/${active._id}/markdown`}
                      className="nexus-btn-secondary px-3 py-1.5 text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      Export .md
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleDelete(active._id)}
                      aria-label={`Smazat misi ${active._id}`}
                      className="nexus-btn-secondary px-2.5 py-1.5 text-xs text-[var(--status-err)]"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {active.error && <ErrorState message={active.error} />}

                {active.contract && (
                  <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2">
                    <div className="text-xs font-semibold text-[var(--text-primary)]">Kontrakt & akceptační kritéria</div>
                    <p className="text-sm text-[var(--text-secondary)]">{active.contract.summary}</p>
                    <ol className="list-decimal pl-5 space-y-1 text-xs text-[var(--text-secondary)]">
                      {active.contract.acceptanceCriteria.map((c, idx) => (
                        <li key={idx}>{c}</li>
                      ))}
                    </ol>
                  </div>
                )}
              </div>

              {active.steps.length > 0 && (
                <div className="space-y-3">
                  {active.steps.map((step) => (
                    <div key={step.id} className="nexus-surface p-4 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[var(--text-primary)]">
                          {step.agentName} ({step.layer}) — {step.action}
                        </span>
                        <span className="font-mono-tabular text-[var(--text-muted)]">
                          {step.status} · {step.latencyMs} ms · {step.chars} zn.
                        </span>
                      </div>
                      {step.output && <MarkdownRenderer content={step.output} />}
                    </div>
                  ))}
                </div>
              )}

              {active.gate && (
                <div className="nexus-surface p-5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-[var(--text-primary)]">Quality Gate Verdikt</h4>
                    <span
                      className={`font-mono-tabular text-xs font-semibold ${
                        active.gate.decision === 'approve'
                          ? 'text-[var(--status-ok)]'
                          : active.gate.decision === 'revise'
                            ? 'text-[var(--status-warn)]'
                            : 'text-[var(--status-err)]'
                      }`}
                    >
                      {active.gate.decision.toUpperCase()} · {active.gate.score}/100
                    </span>
                  </div>
                  <ul className="list-disc pl-5 space-y-1 text-xs text-[var(--text-secondary)]">
                    {active.gate.notes.map((n, i) => (
                      <li key={i}>{n}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
