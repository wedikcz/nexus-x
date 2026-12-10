import React, { useCallback, useEffect, useState } from 'react';
import { Download, KeyRound, RefreshCw, Trash2 } from 'lucide-react';
import { formatCzk, formatDateTime } from '../shared/i18n.ts';
import type {
  AgentKeyRecord,
  ApiCallRecord,
  ApiKeyRecord,
  AuditLogRecord,
  ProviderMode,
  RunTelemetry,
  UserRole,
} from '../shared/types.ts';
import { useNexus } from '../context/NexusContext.tsx';
import { ErrorState, LoadingState } from '../components/States.tsx';

interface SettingsPayload {
  settings: {
    monthlyBudgetCzk: number;
    locale: 'cs' | 'en';
    activeRole: UserRole;
    providerMode: ProviderMode;
    localLlmUrl: string;
    openWeightModel: string;
    visionModel: string;
    localImageUrl: string;
    localTtsUrl: string;
  };
  budget: { spentCzk: number; limitCzk: number; remainingCzk: number; exceeded: boolean };
  rateLimits: Record<string, { limit: number; label: string }>;
  apiKeys: ApiKeyRecord[];
  agentKeys: AgentKeyRecord[];
  apiCalls: ApiCallRecord[];
  auditLogs: AuditLogRecord[];
}

export function SettingsPage() {
  const { locale, role, health, setLocale, setRole, apiFetch, refreshGlobal } = useNexus();
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [runs, setRuns] = useState<RunTelemetry[]>([]);
  const [budgetInput, setBudgetInput] = useState('500');
  const [providerMode, setProviderMode] = useState<ProviderMode>('open-weight');
  const [localLlmUrl, setLocalLlmUrl] = useState('http://127.0.0.1:11434/v1');
  const [openWeightModel, setOpenWeightModel] = useState('qwen3:8b');
  const [visionModel, setVisionModel] = useState('qwen2.5-vl:7b');
  const [localImageUrl, setLocalImageUrl] = useState('');
  const [localTtsUrl, setLocalTtsUrl] = useState('');
  const [savedNotice, setSavedNotice] = useState('');
  const [keyName, setKeyName] = useState('');
  const [newRawKey, setNewRawKey] = useState('');
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState('');

  const loadSettings = useCallback(async () => {
    try {
      const [s, r] = await Promise.all([
        apiFetch<SettingsPayload>('/api/settings'),
        apiFetch<{ items: RunTelemetry[] }>('/api/runs?limit=50'),
      ]);
      setData(s);
      setRuns(r.items ?? []);
      setBudgetInput(String(s.settings.monthlyBudgetCzk));
      setProviderMode(s.settings.providerMode ?? 'open-weight');
      setLocalLlmUrl(s.settings.localLlmUrl ?? 'http://127.0.0.1:11434/v1');
      setOpenWeightModel(s.settings.openWeightModel ?? 'qwen3:8b');
      setVisionModel(s.settings.visionModel ?? 'qwen2.5-vl:7b');
      setLocalImageUrl(s.settings.localImageUrl ?? '');
      setLocalTtsUrl(s.settings.localTtsUrl ?? '');
      setState('ready');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setState('error');
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    try {
      await apiFetch('/api/settings', {
        method: 'POST',
        body: JSON.stringify({ monthlyBudgetCzk: Number(budgetInput) }),
      });
      await Promise.all([loadSettings(), refreshGlobal()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveOpenWeight = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSavedNotice('');
    try {
      await apiFetch('/api/settings', {
        method: 'POST',
        body: JSON.stringify({
          providerMode,
          localLlmUrl: localLlmUrl.trim(),
          openWeightModel: openWeightModel.trim(),
          visionModel: visionModel.trim(),
          localImageUrl: localImageUrl.trim(),
          localTtsUrl: localTtsUrl.trim(),
        }),
      });
      setSavedNotice('Konfigurace Open-Weight runtime uložena.');
      await Promise.all([loadSettings(), refreshGlobal()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyName.trim()) return;
    setErrorMsg('');
    try {
      const res = await apiFetch<{ rawKeyOnce: string }>('/api/keys', {
        method: 'POST',
        body: JSON.stringify({ name: keyName.trim(), scopes: ['read', 'write'] }),
      });
      setNewRawKey(res.rawKeyOnce);
      setKeyName('');
      await loadSettings();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRevokeKey = async (id: string) => {
    setErrorMsg('');
    try {
      await apiFetch(`/api/keys/${id}`, { method: 'DELETE' });
      await loadSettings();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRotateAgentKey = async (agentId: string) => {
    setErrorMsg('');
    try {
      await apiFetch(`/api/agent-keys/${encodeURIComponent(agentId)}/rotate`, { method: 'POST' });
      await loadSettings();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const avgLatency = runs.length > 0 ? Math.round(runs.reduce((a, r) => a + r.latencyMs, 0) / runs.length) : 0;
  const errCount = runs.filter((r) => r.status === 'error').length;
  const errRate = runs.length > 0 ? Math.round((errCount / runs.length) * 100) : 0;
  const rt = health?.runtime;

  return (
    <div className="space-y-6 max-w-6xl min-w-0" data-testid="settings-page" data-state={state}>
      <div>
        <h2 className="text-lg font-semibold text-[var(--text-primary)]">Nastavení, Open-Weight Runtime & Kvóty</h2>
        <p className="text-xs text-[var(--text-secondary)]">
          Bezklíčový open-weight provoz (0 Kč) · Ollama / Embedded ONNX · RBAC · Bearer API klíče · Ed25519 · exporty
        </p>
      </div>

      {errorMsg && <ErrorState message={errorMsg} onRetry={() => void loadSettings()} />}

      {state === 'loading' || !data ? (
        <LoadingState label="Načítám nastavení..." />
      ) : (
        <>
          {/* Deployment & Zero-Key Runtime KPIs */}
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="nexus-surface p-4 space-y-1">
              <div className="text-xs text-[var(--text-muted)]">Open-Weight Engine</div>
              <div className="text-sm font-semibold font-mono-tabular text-[var(--accent-lime)]">
                {rt?.ollamaOnline
                  ? `Ollama (${rt.defaultModel})`
                  : `Built-in ONNX (${rt?.embeddedTextModel?.split('/').pop() || 'Qwen2.5-0.5B'})`}
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                {rt?.zeroKeyReady ? 'Bez API klíčů · 0,00 Kč' : 'Vyžaduje klíč'}
              </div>
            </div>
            <div className="nexus-surface p-4 space-y-1">
              <div className="text-xs text-[var(--text-muted)]">Multimodální Media Engine</div>
              <div className="text-sm font-semibold font-mono-tabular">
                {health?.pythonRenderOnline ? 'FastAPI + Diffusers' : health?.ffmpegAvailable ? 'FFmpeg Photo/Audio/MP4' : 'Nedostupný'}
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">Embeddings: MiniLM-L6-v2 (384d)</div>
            </div>
            <div className="nexus-surface p-4 space-y-1">
              <div className="text-xs text-[var(--text-muted)]">Průměrná latence / Chybovost</div>
              <div className="text-sm font-semibold font-mono-tabular">
                {avgLatency} ms · {errRate} %
              </div>
            </div>
            <div className="nexus-surface p-4 space-y-1">
              <div className="text-xs text-[var(--text-muted)]">Čerpání rozpočtu</div>
              <div className="text-sm font-semibold font-mono-tabular">
                {formatCzk(data.budget.spentCzk, locale)} / {formatCzk(data.budget.limitCzk, locale)}
              </div>
            </div>
          </section>

          {/* Open-Weight Provider & Local Endpoints */}
          <section className="nexus-surface p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  Open-Weight Multimodální Provider (0 API klíčů)
                </h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  Automaticky preferuje lokální Ollama/vLLM server a bez něj plynule běží na vestavěném ONNX + FFmpeg enginu.
                </p>
              </div>
              {savedNotice && <span className="text-xs text-[var(--status-ok)] font-mono-tabular">{savedNotice}</span>}
            </div>

            <form onSubmit={(e) => void handleSaveOpenWeight(e)} className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <label className="text-xs space-y-1">
                <span className="text-[var(--text-muted)] block">Provider režim</span>
                <select
                  value={providerMode}
                  onChange={(e) => setProviderMode(e.target.value as ProviderMode)}
                  aria-label="Provider režim"
                  className="nexus-input w-full px-3 py-2 text-sm"
                >
                  <option value="open-weight">open-weight (Auto: Ollama → Built-in ONNX)</option>
                  <option value="embedded-onnx">embedded-onnx (100% lokálně v Node CPU)</option>
                  <option value="ollama">ollama (vyžaduje Ollama / vLLM)</option>
                  <option value="gemini">gemini (volitelný cloud s klíčem)</option>
                </select>
              </label>

              <label className="text-xs space-y-1">
                <span className="text-[var(--text-muted)] block">Text / Tool model (Ollama)</span>
                <input
                  type="text"
                  value={openWeightModel}
                  onChange={(e) => setOpenWeightModel(e.target.value)}
                  className="nexus-input w-full px-3 py-2 text-sm font-mono-tabular"
                />
              </label>

              <label className="text-xs space-y-1">
                <span className="text-[var(--text-muted)] block">Vision model (Ollama)</span>
                <input
                  type="text"
                  value={visionModel}
                  onChange={(e) => setVisionModel(e.target.value)}
                  className="nexus-input w-full px-3 py-2 text-sm font-mono-tabular"
                />
              </label>

              <label className="text-xs space-y-1">
                <span className="text-[var(--text-muted)] block">Ollama / OpenAI-Compatible URL</span>
                <input
                  type="url"
                  value={localLlmUrl}
                  onChange={(e) => setLocalLlmUrl(e.target.value)}
                  placeholder="http://127.0.0.1:11434/v1"
                  className="nexus-input w-full px-3 py-2 text-xs font-mono-tabular"
                />
              </label>

              <label className="text-xs space-y-1">
                <span className="text-[var(--text-muted)] block">Volitelné Image URL (ComfyUI / A1111 FLUX)</span>
                <input
                  type="text"
                  value={localImageUrl}
                  onChange={(e) => setLocalImageUrl(e.target.value)}
                  placeholder="Prázdné = vestavěný FFmpeg 9:16 PNG engine"
                  className="nexus-input w-full px-3 py-2 text-xs font-mono-tabular"
                />
              </label>

              <label className="text-xs space-y-1">
                <span className="text-[var(--text-muted)] block">Volitelné TTS URL (Kokoro-82M / Piper)</span>
                <input
                  type="text"
                  value={localTtsUrl}
                  onChange={(e) => setLocalTtsUrl(e.target.value)}
                  placeholder="Prázdné = vestavěný FFmpeg WAV engine"
                  className="nexus-input w-full px-3 py-2 text-xs font-mono-tabular"
                />
              </label>

              <div className="md:col-span-3 flex justify-end">
                <button type="submit" className="nexus-btn-primary px-4 py-2 text-sm whitespace-nowrap shrink-0">
                  Uložit runtime konfiguraci
                </button>
              </div>
            </form>
          </section>

          {/* Preferences, RBAC, Budget & Exports */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="nexus-surface p-5 space-y-4">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Jazyk, RBAC Role & Měsíční rozpočet</h3>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-xs space-y-1">
                  <span className="text-[var(--text-muted)] block">Jazyk rozhraní</span>
                  <select
                    value={locale}
                    onChange={(e) => void setLocale(e.target.value as 'cs' | 'en')}
                    className="nexus-input w-full px-3 py-2 text-sm"
                  >
                    <option value="cs">Čeština (cs-CZ)</option>
                    <option value="en">English (en-US)</option>
                  </select>
                </label>

                <label className="text-xs space-y-1">
                  <span className="text-[var(--text-muted)] block">Aktivní RBAC role</span>
                  <select
                    value={role}
                    onChange={(e) => void setRole(e.target.value as UserRole)}
                    className="nexus-input w-full px-3 py-2 text-sm"
                  >
                    <option value="owner">owner (plná práva)</option>
                    <option value="member">member (čtení a tvorba)</option>
                    <option value="viewer">viewer (pouze čtení)</option>
                  </select>
                </label>
              </div>

              <form onSubmit={(e) => void handleSaveBudget(e)} className="flex items-end gap-2">
                <label className="text-xs space-y-1 flex-1">
                  <span className="text-[var(--text-muted)] block">Tvrdý měsíční strop (CZK)</span>
                  <input
                    type="number"
                    min={10}
                    max={100000}
                    value={budgetInput}
                    onChange={(e) => setBudgetInput(e.target.value)}
                    className="nexus-input w-full px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <button type="submit" className="nexus-btn-primary px-4 py-2 text-sm">
                  Uložit limit
                </button>
              </form>
            </div>

            <div className="nexus-surface p-5 space-y-4">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Exporty & Rate Limity</h3>
              <div className="flex flex-wrap gap-2">
                <a href="/api/export/zip" className="nexus-btn-primary px-3 py-2 text-xs inline-flex items-center gap-1.5">
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  ZIP projektu
                </a>
                <a href="/api/export/json" className="nexus-btn-secondary px-3 py-2 text-xs inline-flex items-center gap-1.5">
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  JSON data
                </a>
                <a href="/api/export/csv" className="nexus-btn-secondary px-3 py-2 text-xs inline-flex items-center gap-1.5">
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  CSV registrů
                </a>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2 border-t border-[var(--border-hairline)] text-xs">
                {Object.entries(data.rateLimits).map(([bucket, rule]) => (
                  <div key={bucket} className="font-mono-tabular">
                    <span className="text-[var(--text-muted)]">{bucket}: </span>
                    <span className="text-[var(--text-primary)]">{rule.label}</span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Bearer API Keys */}
          <section className="nexus-surface p-5 space-y-4">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Veřejné API klíče (SHA-256)</h3>
            <form onSubmit={(e) => void handleCreateKey(e)} className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={keyName}
                onChange={(e) => setKeyName(e.target.value)}
                placeholder="Název klíče (např. CI Runner nebo MCP Klient)"
                aria-label="Název nového API klíče"
                className="nexus-input flex-1 px-3 py-2 text-sm"
              />
              <button type="submit" className="nexus-btn-primary px-4 py-2 text-sm inline-flex items-center gap-1.5">
                <KeyRound className="w-4 h-4" aria-hidden="true" />
                Vytvořit klíč
              </button>
            </form>

            {newRawKey && (
              <div className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--accent-lime)] text-xs font-mono-tabular space-y-1">
                <div className="text-[var(--accent-lime)]">Uložte si klíč nyní — po zavření už nebude zobrazen:</div>
                <div className="break-all text-[var(--text-primary)]">{newRawKey}</div>
              </div>
            )}

            <div className="divide-y divide-[var(--border-hairline)] text-xs">
              {data.apiKeys.length === 0 ? (
                <p className="text-[var(--text-muted)] py-2">Zatím žádné vytvořené API klíče.</p>
              ) : (
                data.apiKeys.map((k) => (
                  <div key={k._id} className="py-2 flex items-center justify-between gap-2">
                    <div className="font-mono-tabular">
                      <span className="font-semibold text-[var(--text-primary)]">{k.name}</span> · {k.prefix}*** ·{' '}
                      {k.scopes.join(', ')} {k.revokedAt ? '· REVOKOVÁN' : ''}
                    </div>
                    {!k.revokedAt && (
                      <button
                        type="button"
                        onClick={() => void handleRevokeKey(k._id)}
                        aria-label={`Revokovat klíč ${k.name}`}
                        className="nexus-btn-secondary px-2.5 py-1 text-xs text-[var(--status-err)] inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                        Revokovat
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Ed25519 Agent Keys + Audit Log */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="nexus-surface p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Ed25519 klíče agentů</h3>
              <div className="max-h-72 overflow-y-auto divide-y divide-[var(--border-hairline)] text-xs">
                {data.agentKeys
                  .filter((k) => k.active)
                  .map((k) => (
                    <div key={k._id} className="py-2 flex items-center justify-between gap-2">
                      <div className="font-mono-tabular">
                        <span className="text-[var(--text-primary)]">{k.keyId}</span> · {k.algorithm}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRotateAgentKey(k.agentId)}
                        className="nexus-btn-secondary px-2.5 py-1 text-xs inline-flex items-center gap-1"
                      >
                        <RefreshCw className="w-3 h-3" aria-hidden="true" />
                        Rotovat
                      </button>
                    </div>
                  ))}
              </div>
            </div>

            <div className="nexus-surface p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Auditní log mutací</h3>
              <div className="max-h-72 overflow-y-auto divide-y divide-[var(--border-hairline)] text-xs">
                {data.auditLogs.length === 0 ? (
                  <p className="text-[var(--text-muted)] py-2">Zatím bez záznamů.</p>
                ) : (
                  data.auditLogs.map((a) => (
                    <div key={a._id} className="py-2 space-y-0.5">
                      <div className="font-mono-tabular text-[var(--text-primary)]">
                        {a.action} · {a.actorRole} · {formatDateTime(a.createdAt, locale)}
                      </div>
                      <div className="text-[var(--text-muted)]">
                        {a.summary} · trace {a.traceId}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
