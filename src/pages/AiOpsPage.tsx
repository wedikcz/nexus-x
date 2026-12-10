import React, { useState } from 'react';
import { Activity, FileSearch, Lock, ShieldCheck } from 'lucide-react';
import { useNexus } from '../context/NexusContext.tsx';
import { ErrorState } from '../components/States.tsx';

interface PostureResult {
  url: string;
  hostname: string;
  resolvedIp: string;
  httpStatus: number;
  tls: { protocol: string | null; subjectCN: string; issuer: string; daysRemaining: number } | null;
  score: number;
  headers: Array<{ header: string; label: string; present: boolean; value: string | null; weight: number }>;
  artifactId: string;
}

interface SbomResult {
  scannedCount: number;
  vulnerableCount: number;
  findings: Array<{ name: string; version: string; ecosystem: string; vulnIds: string[]; vulnerable: boolean }>;
  artifactId: string;
}

interface TriageResult {
  severity: 'critical' | 'high' | 'medium' | 'low';
  totalLines: number;
  errorCount: number;
  warningCount: number;
  authSignalCount: number;
  playbookSteps: Array<{ step: string; detail: string }>;
  signedEnvelope: { id: string; signature: string };
  artifactId: string;
}

export function AiOpsPage() {
  const { apiFetch, refreshGlobal } = useNexus();
  const [targetUrl, setTargetUrl] = useState('https://en.wikipedia.org');
  const [posture, setPosture] = useState<PostureResult | null>(null);
  const [sbom, setSbom] = useState<SbomResult | null>(null);
  const [logsText, setLogsText] = useState(
    '2026-12-10T06:10:01Z ERROR upstream Ollama timeout after 4500ms traceId=tr_991\n2026-12-10T06:10:04Z WARN HTTP 429 rate-limit triggered on /api/missions\n2026-12-10T06:10:09Z ERROR HTTP 422 invalid Ed25519 signature on /api/bridge'
  );
  const [triage, setTriage] = useState<TriageResult | null>(null);
  const [busy, setBusy] = useState<'posture' | 'sbom' | 'triage' | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const handlePosture = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetUrl.trim() || busy) return;
    setBusy('posture');
    setErrorMsg('');
    try {
      const res = await apiFetch<PostureResult>('/api/aiops/posture', {
        method: 'POST',
        body: JSON.stringify({ url: targetUrl.trim() }),
      });
      setPosture(res);
      await refreshGlobal();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleSbomScan = async () => {
    if (busy) return;
    setBusy('sbom');
    setErrorMsg('');
    try {
      const res = await apiFetch<SbomResult>('/api/aiops/sbom', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setSbom(res);
      await refreshGlobal();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleTriage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!logsText.trim() || busy) return;
    setBusy('triage');
    setErrorMsg('');
    try {
      const res = await apiFetch<TriageResult>('/api/aiops/triage', {
        method: 'POST',
        body: JSON.stringify({ logs: logsText }),
      });
      setTriage(res);
      await refreshGlobal();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6 max-w-6xl min-w-0" data-testid="aiops-page">
      <section className="nexus-surface p-5 space-y-2">
        <h2 className="text-lg font-semibold text-[var(--text-primary)]">
          AIOps, ITAIOps &amp; Blue-Team SecOps
        </h2>
        <p className="text-xs text-[var(--text-secondary)]">
          Obranný audit veřejné TLS/HTTP konfigurace (SSRF blokace), bezklíčový CVE/SBOM sken přes OSV.dev a triage logů s Ed25519 pečetí.
        </p>
      </section>

      {errorMsg && <ErrorState message={errorMsg} />}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="nexus-surface p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-[var(--accent-lime)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Defensive Public Posture Audit (DNS / TLS / Headers)
            </h3>
          </div>
          <form onSubmit={(e) => void handlePosture(e)} className="flex flex-wrap gap-2">
            <label htmlFor="aiops-url" className="sr-only">
              Veřejná HTTPS adresa pro obranný audit
            </label>
            <input
              id="aiops-url"
              type="url"
              value={targetUrl}
              onChange={(e) => setTargetUrl(e.target.value)}
              placeholder="https://example.org"
              className="nexus-input flex-1 min-w-0 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              disabled={busy !== null}
              className="nexus-btn-primary px-4 py-2 text-sm whitespace-nowrap shrink-0"
            >
              {busy === 'posture' ? 'Kontroluji...' : 'Auditovat'}
            </button>
          </form>

          {posture && (
            <div className="space-y-3 text-xs border-t border-[var(--border-hairline)] pt-3">
              <div className="flex items-center justify-between font-mono-tabular">
                <span className="text-[var(--text-secondary)]">
                  {posture.hostname} ({posture.resolvedIp}) · HTTP {posture.httpStatus}
                </span>
                <span className="text-[var(--accent-lime)] font-semibold">
                  Skóre: {posture.score}/100
                </span>
              </div>
              {posture.tls && (
                <div className="p-2.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] font-mono-tabular text-[var(--text-secondary)]">
                  TLS {posture.tls.protocol} · {posture.tls.issuer} · platnost zbývá {posture.tls.daysRemaining} dnů
                </div>
              )}
              <ul className="space-y-1.5">
                {posture.headers.map((h) => (
                  <li
                    key={h.header}
                    className="flex items-center justify-between gap-2 p-2 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)]"
                  >
                    <span className="text-[var(--text-primary)]">{h.label}</span>
                    <span
                      className={`font-mono-tabular ${
                        h.present ? 'text-[var(--status-ok)]' : 'text-[var(--status-warn)]'
                      }`}
                    >
                      {h.present ? 'OK' : 'CHYBÍ'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <section className="nexus-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[var(--accent-lime)]" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                OSV.dev Zero-Key SBOM &amp; CVE Scanner
              </h3>
            </div>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleSbomScan()}
              className="nexus-btn-secondary px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
            >
              {busy === 'sbom' ? 'Skenuji OSV.dev...' : 'Skenovat package.json'}
            </button>
          </div>
          <p className="text-xs text-[var(--text-muted)]">
            Dotazuje veřejné otevřené API OSV.dev (bez API klíčů) pro závislosti aktuálního projektu.
          </p>

          {sbom && (
            <div className="space-y-2 text-xs border-t border-[var(--border-hairline)] pt-3">
              <div className="flex items-center justify-between font-mono-tabular">
                <span className="text-[var(--text-secondary)]">Zkontrolováno balíčků: {sbom.scannedCount}</span>
                <span className={sbom.vulnerableCount > 0 ? 'text-[var(--status-warn)]' : 'text-[var(--status-ok)]'}>
                  Nálezy: {sbom.vulnerableCount}
                </span>
              </div>
              <div className="max-h-64 overflow-y-auto space-y-1.5">
                {sbom.findings.map((f) => (
                  <div
                    key={`${f.name}@${f.version}`}
                    className="flex items-center justify-between gap-2 p-2 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] font-mono-tabular"
                  >
                    <span className="truncate text-[var(--text-primary)]">
                      {f.name}@{f.version}
                    </span>
                    <span className={f.vulnerable ? 'text-[var(--status-warn)]' : 'text-[var(--status-ok)]'}>
                      {f.vulnerable ? f.vulnIds.join(', ') : 'OK'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      <section className="nexus-surface p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-[var(--accent-lime)]" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            Incident Log Triage &amp; Ed25519 Remediation Playbook
          </h3>
        </div>
        <form onSubmit={(e) => void handleTriage(e)} className="space-y-3">
          <label htmlFor="aiops-logs" className="sr-only">
            Systémové nebo aplikační logy k analýze
          </label>
          <textarea
            id="aiops-logs"
            rows={4}
            value={logsText}
            onChange={(e) => setLogsText(e.target.value)}
            className="nexus-input w-full p-3 text-xs font-mono-tabular"
          />
          <button
            type="submit"
            disabled={busy !== null}
            className="nexus-btn-primary px-4 py-2 text-xs inline-flex items-center gap-1.5"
          >
            <FileSearch className="w-3.5 h-3.5" aria-hidden="true" />
            {busy === 'triage' ? 'Analyzuji...' : 'Spustit Triage & Playbook'}
          </button>
        </form>

        {triage && (
          <div className="space-y-3 border-t border-[var(--border-hairline)] pt-3 text-xs">
            <div className="flex flex-wrap gap-3 font-mono-tabular">
              <span className="px-2 py-1 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--accent-lime)]">
                Závažnost: {triage.severity.toUpperCase()}
              </span>
              <span className="px-2 py-1 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-secondary)]">
                Řádků: {triage.totalLines} · Chyb: {triage.errorCount} · Varování: {triage.warningCount}
              </span>
              <span className="px-2 py-1 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--status-ok)]">
                Ed25519 pečeť: {triage.signedEnvelope.id}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {triage.playbookSteps.map((p) => (
                <div key={p.step} className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-1">
                  <div className="font-semibold text-[var(--text-primary)]">{p.step}</div>
                  <div className="text-[var(--text-muted)]">{p.detail}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
