import React, { useEffect, useState } from 'react';
import { Play, ShieldCheck } from 'lucide-react';
import type { A2AIntent } from '../shared/types.ts';
import { useNexus } from '../context/NexusContext.tsx';
import { ErrorState, LoadingState } from '../components/States.tsx';

type DocsTab = 'openapi' | 'tryit' | 'bridge' | 'registries' | 'manus';

export function DocsPage() {
  const { apiFetch } = useNexus();
  const [tab, setTab] = useState<DocsTab>('openapi');
  const [openApi, setOpenApi] = useState<Record<string, unknown> | null>(null);
  const [ecosystem, setEcosystem] = useState<Record<string, unknown> | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState('');

  // Try-It Console
  const [tryMethod, setTryMethod] = useState<'GET' | 'POST'>('GET');
  const [tryPath, setTryPath] = useState('/api/agents');
  const [tryBody, setTryBody] = useState('{"objective": "Ověření kontraktu přes Try-It"}');
  const [tryOutput, setTryOutput] = useState('');

  // A2A Bridge Tester
  const [fromAgent, setFromAgent] = useState('orchestrator');
  const [toAgent, setToAgent] = useState('appsec-sentinel');
  const [intent, setIntent] = useState<A2AIntent>('delegate');
  const [envelopeJson, setEnvelopeJson] = useState(
    JSON.stringify(
      {
        id: 'env_unsigned_demo',
        from: 'orchestrator',
        to: 'appsec-sentinel',
        intent: 'delegate',
        payload: { task: 'Audit A2A bridge' },
        createdAt: new Date().toISOString(),
        signature: '',
      },
      null,
      2
    )
  );
  const [bridgeResult, setBridgeResult] = useState<{ status: number; body: unknown } | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const [spec, eco] = await Promise.all([
          apiFetch<Record<string, unknown>>('/api/openapi.json'),
          apiFetch<Record<string, unknown>>('/api/ecosystem'),
        ]);
        if (!active) return;
        setOpenApi(spec);
        setEcosystem(eco);
        setState('ready');
      } catch (err) {
        if (!active) return;
        setErrorMsg(err instanceof Error ? err.message : String(err));
        setState('error');
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [apiFetch]);

  const handleTryIt = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const resp = await fetch(tryPath, {
        method: tryMethod,
        headers: { 'Content-Type': 'application/json' },
        body: tryMethod === 'POST' ? tryBody : undefined,
      });
      const txt = await resp.text();
      setTryOutput(`HTTP ${resp.status}\n${txt}`);
    } catch (err) {
      setTryOutput(String(err));
    }
  };

  const handleSignEnvelope = async () => {
    try {
      const signed = await apiFetch<Record<string, unknown>>('/api/bridge/sign-sample', {
        method: 'POST',
        body: JSON.stringify({
          from: fromAgent,
          to: toAgent,
          intent,
          payload: { task: 'Ověření Ed25519 podpisu', nonce: Date.now() },
        }),
      });
      setEnvelopeJson(JSON.stringify(signed, null, 2));
      setBridgeResult(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSendBridge = async () => {
    try {
      const resp = await fetch('/api/bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: envelopeJson,
      });
      const json = await resp.json();
      setBridgeResult({ status: resp.status, body: json });
    } catch (err) {
      setBridgeResult({ status: 0, body: { error: String(err) } });
    }
  };

  const handleRunDag = async (wfId: string) => {
    try {
      const res = await apiFetch<unknown>(`/api/workflows/${wfId}/execute`, { method: 'POST' });
      setTryOutput(JSON.stringify(res, null, 2));
      setTab('tryit');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-5 max-w-6xl min-w-0" data-testid="docs-page" data-state={state}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[var(--text-primary)]">Dokumentace & Kontrakty</h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Živý OpenAPI 3.1.0 · Try-It konzole · Ed25519 A2A Bridge tester · Registry & Manus Contract
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
          {(
            [
              ['openapi', 'OpenAPI 3.1'],
              ['tryit', 'Try-It Konzole'],
              ['bridge', 'Ed25519 Bridge'],
              ['registries', 'Registry & DAG'],
              ['manus', 'Manus Contract'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                tab === id
                  ? 'bg-[var(--bg-elevated)] text-[var(--accent-lime)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {errorMsg && <ErrorState message={errorMsg} />}

      {state === 'loading' ? (
        <LoadingState label="Načítám živé registry a OpenAPI 3.1..." />
      ) : (
        <>
          {tab === 'openapi' && openApi && (
            <div className="nexus-surface p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono-tabular text-[var(--accent-lime)]">
                  GET /api/openapi.json · OpenAPI {String(openApi.openapi)}
                </span>
                <a
                  href="/api/openapi.json"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="nexus-btn-secondary px-3 py-1 text-xs"
                >
                  Otevřít raw JSON
                </a>
              </div>
              <pre className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular text-[var(--text-secondary)] max-h-[560px] overflow-auto">
                {JSON.stringify(openApi, null, 2)}
              </pre>
            </div>
          )}

          {tab === 'tryit' && (
            <div className="nexus-surface p-5 space-y-4">
              <form onSubmit={(e) => void handleTryIt(e)} className="flex flex-col sm:flex-row gap-2">
                <select
                  aria-label="HTTP metoda"
                  value={tryMethod}
                  onChange={(e) => setTryMethod(e.target.value as 'GET' | 'POST')}
                  className="nexus-input px-3 py-2 text-sm"
                >
                  <option value="GET">GET</option>
                  <option value="POST">POST</option>
                </select>
                <input
                  type="text"
                  aria-label="API cesta"
                  value={tryPath}
                  onChange={(e) => setTryPath(e.target.value)}
                  className="nexus-input flex-1 px-3 py-2 text-sm font-mono-tabular"
                />
                <button type="submit" className="nexus-btn-primary px-4 py-2 text-sm inline-flex items-center gap-1.5">
                  <Play className="w-4 h-4" aria-hidden="true" />
                  Odeslat požadavek
                </button>
              </form>
              {tryMethod === 'POST' && (
                <textarea
                  rows={4}
                  value={tryBody}
                  onChange={(e) => setTryBody(e.target.value)}
                  aria-label="JSON tělo požadavku"
                  className="nexus-input w-full p-3 text-xs font-mono-tabular"
                />
              )}
              {tryOutput && (
                <pre className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular text-[var(--text-secondary)] max-h-96 overflow-auto">
                  {tryOutput}
                </pre>
              )}
            </div>
          )}

          {tab === 'bridge' && (
            <div className="nexus-surface p-5 space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={fromAgent}
                  onChange={(e) => setFromAgent(e.target.value)}
                  aria-label="Odesílající agent"
                  className="nexus-input px-3 py-1.5 text-xs font-mono-tabular"
                />
                <span className="text-xs text-[var(--text-muted)]">→</span>
                <input
                  type="text"
                  value={toAgent}
                  onChange={(e) => setToAgent(e.target.value)}
                  aria-label="Cílový agent"
                  className="nexus-input px-3 py-1.5 text-xs font-mono-tabular"
                />
                <select
                  value={intent}
                  onChange={(e) => setIntent(e.target.value as A2AIntent)}
                  aria-label="Intent obálky"
                  className="nexus-input px-3 py-1.5 text-xs font-mono-tabular"
                >
                  <option value="delegate">delegate</option>
                  <option value="critique">critique</option>
                  <option value="vote">vote</option>
                  <option value="escalate">escalate</option>
                  <option value="result">result</option>
                </select>
                <button type="button" onClick={() => void handleSignEnvelope()} className="nexus-btn-secondary px-3 py-1.5 text-xs">
                  Podepsat Ed25519
                </button>
                <button type="button" onClick={() => void handleSendBridge()} className="nexus-btn-primary px-3 py-1.5 text-xs inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  Odeslat na /api/bridge
                </button>
              </div>

              <textarea
                rows={11}
                value={envelopeJson}
                onChange={(e) => setEnvelopeJson(e.target.value)}
                aria-label="A2A JSON obálka"
                className="nexus-input w-full p-3 text-xs font-mono-tabular"
              />

              {bridgeResult && (
                <div className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular space-y-1">
                  <div className={bridgeResult.status === 202 ? 'text-[var(--status-ok)]' : 'text-[var(--status-err)]'}>
                    HTTP {bridgeResult.status}
                  </div>
                  <pre className="text-[var(--text-secondary)] overflow-auto">
                    {JSON.stringify(bridgeResult.body, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          )}

          {tab === 'registries' && ecosystem && (
            <div className="space-y-4">
              <div className="nexus-surface p-4 space-y-3">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">Spustitelné DAG Workflows</h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {((ecosystem.workflows as Array<{ id: string; name: string; description: string; steps: unknown[] }>) ?? []).map(
                    (wf) => (
                      <div key={wf.id} className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-2">
                        <div className="text-xs font-mono-tabular text-[var(--accent-lime)]">{wf.id}</div>
                        <div className="text-sm font-semibold text-[var(--text-primary)]">{wf.name}</div>
                        <p className="text-xs text-[var(--text-secondary)]">{wf.description}</p>
                        <button
                          type="button"
                          onClick={() => void handleRunDag(wf.id)}
                          className="nexus-btn-secondary px-3 py-1.5 text-xs"
                        >
                          Spustit DAG ({wf.steps.length} kroků)
                        </button>
                      </div>
                    )
                  )}
                </div>
              </div>

              <div className="nexus-surface p-4">
                <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-2">Živý katalog registrů</h3>
                <pre className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular text-[var(--text-secondary)] max-h-96 overflow-auto">
                  {JSON.stringify(ecosystem, null, 2)}
                </pre>
              </div>
            </div>
          )}

          {tab === 'manus' && ecosystem && (
            <div className="nexus-surface p-4 space-y-2">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">x-manus-contract</h3>
              <pre className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular text-[var(--text-secondary)] overflow-auto">
                {JSON.stringify(ecosystem.manusContract, null, 2)}
              </pre>
            </div>
          )}
        </>
      )}
    </div>
  );
}
