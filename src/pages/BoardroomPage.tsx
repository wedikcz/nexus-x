import React, { useCallback, useEffect, useState } from 'react';
import { ShieldAlert, Users } from 'lucide-react';
import { formatDateTime } from '../shared/i18n.ts';
import type { DebateRecord } from '../shared/types.ts';
import { useNexus } from '../context/NexusContext.tsx';
import { EmptyState, ErrorState, LoadingState } from '../components/States.tsx';

export function BoardroomPage() {
  const { locale, apiFetch } = useNexus();
  const [debates, setDebates] = useState<DebateRecord[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [question, setQuestion] = useState('');
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const loadDebates = useCallback(async () => {
    try {
      const res = await apiFetch<{ items: DebateRecord[] }>('/api/debates?limit=25');
      setDebates(res.items ?? []);
      if (!selectedId && res.items?.[0]) setSelectedId(res.items[0]._id);
      setState('ready');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setState('error');
    }
  }, [apiFetch, selectedId]);

  useEffect(() => {
    void loadDebates();
  }, [loadDebates]);

  const active = debates.find((d) => d._id === selectedId) ?? debates[0] ?? null;

  useEffect(() => {
    if (!active || active.status !== 'running') return;
    const timer = setInterval(() => void loadDebates(), 2000);
    return () => clearInterval(timer);
  }, [active, loadDebates]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (question.trim().length < 5 || submitting) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      const res = await apiFetch<{ debateId: string }>('/api/debates', {
        method: 'POST',
        body: JSON.stringify({ question: question.trim(), async: true }),
      });
      setQuestion('');
      setSelectedId(res.debateId);
      await loadDebates();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-6xl" data-testid="boardroom-page" data-state={state}>
      <section className="nexus-surface p-5 space-y-3">
        <div>
          <h2 className="text-lg font-semibold text-[var(--text-primary)]">Boardroom 16 agentů</h2>
          <p className="text-xs text-[var(--text-secondary)]">
            4 vlny po 4 agentech · 5 posudků vrstev · vážený konsensus 0.66 · veto override · web grounding
          </p>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col sm:flex-row gap-3">
          <label htmlFor="boardroom-question" className="sr-only">
            Otázka pro radu
          </label>
          <input
            id="boardroom-question"
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Např. Máme nasadit přímý gRPC bridge bez fallback HTTP brány do produkce?"
            className="nexus-input flex-1 px-3 py-2 text-sm"
          />
          <button
            type="submit"
            disabled={submitting || question.trim().length < 5}
            className="nexus-btn-primary px-4 py-2 text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
          >
            <Users className="w-4 h-4" aria-hidden="true" />
            {submitting ? 'Svolávám radu...' : 'Svolat Boardroom'}
          </button>
        </form>
      </section>

      {errorMsg && <ErrorState message={errorMsg} onRetry={() => void loadDebates()} />}

      {state === 'loading' ? (
        <LoadingState label="Načítám jednání Boardroomu..." />
      ) : debates.length === 0 ? (
        <EmptyState
          title="Zatím žádné zasedání"
          description="Položte strategické nebo architektonické rozhodnutí 16členné radě."
        />
      ) : (
        <div className="space-y-5">
          <div className="flex gap-2 overflow-x-auto pb-1">
            {debates.map((d) => (
              <button
                key={d._id}
                type="button"
                onClick={() => setSelectedId(d._id)}
                className={`px-3 py-2 rounded-lg border text-left text-xs shrink-0 max-w-xs ${
                  active?._id === d._id
                    ? 'bg-[var(--bg-elevated)] border-[var(--accent-lime)] text-[var(--text-primary)]'
                    : 'bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
                }`}
              >
                <div className="font-medium truncate">{d.question}</div>
                <div className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                  {d.status} · {d.stances.length}/16 hlasů · {formatDateTime(d.createdAt, locale)}
                </div>
              </button>
            ))}
          </div>

          {active && (
            <div className="space-y-5">
              {active.error && <ErrorState message={active.error} />}

              {/* Consensus & Verdict */}
              <div className="nexus-surface p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-semibold text-[var(--text-primary)]">{active.question}</h3>
                  <span className="font-mono-tabular text-xs text-[var(--accent-lime)]">
                    Kolo {active.round}/3 · {active.stage}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-[var(--border-hairline)] text-xs">
                  <div>
                    <div className="text-[var(--text-muted)]">Vážený poměr (práh 0.66)</div>
                    <div className="font-mono-tabular text-base font-semibold text-[var(--text-primary)]">
                      {(active.consensus.ratio * 100).toFixed(1)} %
                    </div>
                  </div>
                  <div>
                    <div className="text-[var(--text-muted)]">Pro / Proti váha</div>
                    <div className="font-mono-tabular text-base font-semibold text-[var(--text-primary)]">
                      {active.consensus.approve} / {active.consensus.reject}
                    </div>
                  </div>
                  <div>
                    <div className="text-[var(--text-muted)]">Konsensus</div>
                    <div className="font-mono-tabular text-base font-semibold text-[var(--text-primary)]">
                      {active.consensus.reached ? 'Dosažen' : 'Nedosažen'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[var(--text-muted)]">Veto</div>
                    <div className="font-mono-tabular text-base font-semibold text-[var(--status-err)]">
                      {active.consensus.vetoedBy.length > 0 ? active.consensus.vetoedBy.join(', ') : 'Žádné'}
                    </div>
                  </div>
                </div>

                {active.verdict && (
                  <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2.5">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <ShieldAlert className="w-4 h-4 text-[var(--accent-lime)]" aria-hidden="true" />
                      <span>
                        Verdikt: {active.verdict.decision.toUpperCase()} — {active.verdict.headline}
                      </span>
                    </div>
                    <p className="text-sm text-[var(--text-secondary)]">{active.verdict.rationale}</p>
                    {active.verdict.conditions?.length > 0 && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1 text-xs">
                        <div className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-1">
                          <div className="font-semibold text-[var(--text-primary)]">Podmínky</div>
                          <ul className="list-disc pl-4 space-y-0.5 text-[var(--text-secondary)]">
                            {active.verdict.conditions.map((c, idx) => (
                              <li key={idx}>{c}</li>
                            ))}
                          </ul>
                        </div>
                        {active.verdict.nextSteps?.length > 0 && (
                          <div className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-1">
                            <div className="font-semibold text-[var(--text-primary)]">Další kroky</div>
                            <ul className="list-disc pl-4 space-y-0.5 text-[var(--text-secondary)]">
                              {active.verdict.nextSteps.map((n, idx) => (
                                <li key={idx}>{n}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 5 Layer Cross-Reviews */}
              {active.clusters.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {active.clusters.map((c, idx) => (
                    <div key={idx} className="nexus-surface p-4 space-y-1.5 text-xs">
                      <div className="font-mono-tabular text-[var(--accent-lime)]">{c.layer}</div>
                      <div className="text-sm font-semibold text-[var(--text-primary)]">{c.headline}</div>
                      <div className="text-[var(--text-secondary)]">Shoda: {c.consensus}</div>
                      <div className="text-[var(--text-muted)]">Konflikt: {c.conflict}</div>
                    </div>
                  ))}
                </div>
              )}

              {/* 16 Agent Stances Table */}
              {active.stances.length > 0 && (
                <div className="nexus-surface overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                        <th className="p-3 font-medium">Agent</th>
                        <th className="p-3 font-medium">Vrstva</th>
                        <th className="p-3 font-medium">Hlas</th>
                        <th className="p-3 font-medium text-right">Váha</th>
                        <th className="p-3 font-medium text-right">Důvěra</th>
                        <th className="p-3 font-medium">Stanovisko a riziko</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {active.stances.map((s) => (
                        <tr key={s.agentId}>
                          <td className="p-3 font-medium text-[var(--text-primary)] whitespace-nowrap">
                            {s.name} {s.veto ? '· VETO' : ''}
                          </td>
                          <td className="p-3 font-mono-tabular text-[var(--text-muted)]">{s.layer}</td>
                          <td className="p-3 font-mono-tabular font-semibold">{s.vote}</td>
                          <td className="p-3 text-right font-mono-tabular">{s.weight}</td>
                          <td className="p-3 text-right font-mono-tabular">{s.confidence.toFixed(2)}</td>
                          <td className="p-3 text-[var(--text-secondary)]">
                            <div>{s.position}</div>
                            <div className="text-[11px] text-[var(--text-muted)]">Riziko: {s.risk}</div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
