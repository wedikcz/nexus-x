import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronRight, FileText, Image as ImageIcon, Paperclip, Send, X } from 'lucide-react';
import { formatDateTime } from '../shared/i18n.ts';
import type { ChatAttachment, WorkspaceMessage, WorkspaceTask } from '../shared/types.ts';
import { useNexus } from '../context/NexusContext.tsx';
import { MarkdownRenderer } from '../components/MarkdownRenderer.tsx';
import { RunPanel } from '../components/RunPanel.tsx';
import { EmptyState, ErrorState, LoadingState } from '../components/States.tsx';

export function WorkspacePage() {
  const { tasks, locale, health, apiFetch, refreshGlobal } = useNexus();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedTaskId = searchParams.get('taskId') || tasks[0]?._id || '';

  const [messages, setMessages] = useState<WorkspaceMessage[]>([]);
  const [preset, setPreset] = useState<WorkspaceTask['preset']>('balanced');
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [refreshNonce, setRefreshNonce] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadMessages = useCallback(async () => {
    if (!selectedTaskId) {
      setMessages([]);
      setState('ready');
      return;
    }
    setState('loading');
    try {
      const res = await apiFetch<{ items: WorkspaceMessage[] }>(`/api/tasks/${encodeURIComponent(selectedTaskId)}/messages?limit=50`);
      setMessages(res.items ?? []);
      setState('ready');
      setErrorMsg('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setState('error');
    }
  }, [selectedTaskId, apiFetch]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages]);

  const handleAttachFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const next: ChatAttachment[] = [];
    for (const file of Array.from(files).slice(0, 4 - attachments.length)) {
      if (file.size > 2_000_000) {
        setErrorMsg(`Soubor ${file.name} překračuje limit 2 MB.`);
        continue;
      }
      if (file.type.startsWith('image/')) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ''));
          reader.onerror = () => reject(new Error('Chyba čtení obrázku.'));
          reader.readAsDataURL(file);
        });
        next.push({ name: file.name, mime: file.type, kind: 'image', dataUrl, sizeBytes: file.size });
      } else {
        const textContent = await file.text();
        next.push({
          name: file.name,
          mime: file.type || 'text/plain',
          kind: 'text',
          textContent: textContent.slice(0, 20_000),
          sizeBytes: file.size,
        });
      }
    }
    setAttachments((prev) => [...prev, ...next].slice(0, 4));
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || sending) return;

    setSending(true);
    setErrorMsg('');
    try {
      let targetTaskId = selectedTaskId;
      if (!targetTaskId) {
        const created = await apiFetch<WorkspaceTask>('/api/tasks', {
          method: 'POST',
          body: JSON.stringify({ goal: text.slice(0, 120), preset }),
        });
        targetTaskId = created._id;
        setSearchParams({ taskId: targetTaskId });
      }
      await apiFetch('/api/chat/send', {
        method: 'POST',
        body: JSON.stringify({
          taskId: targetTaskId,
          text,
          preset,
          attachments: attachments.length > 0 ? attachments : undefined,
        }),
      });
      setInput('');
      setAttachments([]);
      setRefreshNonce((n) => n + 1);
      await Promise.all([loadMessages(), refreshGlobal()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      await loadMessages();
    } finally {
      setSending(false);
    }
  };

  const engineBadge = health?.runtime?.ollamaOnline
    ? `Ollama (${health.defaultModel})`
    : `Open-Weight ONNX (${health?.runtime?.embeddedTextModel?.split('/').pop() || 'Qwen2.5-0.5B'}) · 0 Kč`;

  return (
    <div className="flex flex-col lg:flex-row gap-6 min-h-full lg:h-full min-w-0" data-testid="workspace-page" data-state={state}>
      <div className="flex-1 min-w-0 min-h-[420px] lg:min-h-0 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[var(--text-primary)]">Pracovní prostor agenta</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Tool-loop až 8 iterací · multimodální vstupy · {engineBadge}
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <span>Preset:</span>
            <select
              value={preset}
              onChange={(e) => setPreset(e.target.value as WorkspaceTask['preset'])}
              aria-label="Výběr presetu agenta"
              className="nexus-input px-2.5 py-1.5 text-xs"
            >
              <option value="balanced">Balanced</option>
              <option value="deep-research">Deep Research</option>
              <option value="delivery">Delivery</option>
              <option value="security">Security Audit</option>
            </select>
          </label>
        </div>

        {errorMsg && <ErrorState message={errorMsg} onRetry={() => void loadMessages()} />}

        <div className="flex-1 overflow-y-auto space-y-3 pr-1">
          {state === 'loading' ? (
            <LoadingState label="Načítám historii konverzace..." />
          ) : messages.length === 0 ? (
            <EmptyState
              title="Zadejte první zadání"
              description="Agent pracuje bez API klíčů na open-weight modelech, může analyzovat obrázky/soubory a ukládat artefakty."
            />
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === 'user';
              const toolsOpen = Boolean(expandedTools[msg._id]);
              return (
                <article
                  key={msg._id}
                  className={`nexus-surface p-4 space-y-2.5 ${
                    isUser ? 'bg-[var(--bg-elevated)]' : 'bg-[var(--bg-surface)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                    <span className="font-medium text-[var(--text-primary)]">
                      {isUser ? 'Operátor' : msg.agent}
                    </span>
                    <span className="font-mono-tabular">
                      {msg.status} · {formatDateTime(msg.createdAt, locale)}
                    </span>
                  </div>

                  {msg.attachments && msg.attachments.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {msg.attachments.map((att, idx) =>
                        att.kind === 'image' && att.previewUrl ? (
                          <img
                            key={idx}
                            src={att.previewUrl}
                            alt={att.name}
                            className="h-20 w-20 object-cover rounded border border-[var(--border-hairline)]"
                          />
                        ) : (
                          <span
                            key={idx}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular text-[var(--text-secondary)]"
                          >
                            <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                            {att.name}
                          </span>
                        )
                      )}
                    </div>
                  )}

                  <MarkdownRenderer content={msg.content} />

                  {msg.steps.length > 0 && (
                    <div className="pt-2 border-t border-[var(--border-hairline)] space-y-1">
                      {msg.steps.map((s, idx) => (
                        <div key={idx} className="text-xs text-[var(--text-secondary)] flex items-center gap-2">
                          <span className="font-mono-tabular text-[var(--accent-lime)]">{s.tag}</span>
                          <span className="text-[var(--text-primary)]">{s.label}</span>
                          {s.detail && <span className="text-[var(--text-muted)]">· {s.detail}</span>}
                        </div>
                      ))}
                    </div>
                  )}

                  {msg.toolCalls.length > 0 && (
                    <div className="pt-2 border-t border-[var(--border-hairline)]">
                      <button
                        type="button"
                        onClick={() => setExpandedTools((p) => ({ ...p, [msg._id]: !p[msg._id] }))}
                        aria-expanded={toolsOpen}
                        className="text-xs font-mono-tabular text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1"
                      >
                        {toolsOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                        Tool calls ({msg.toolCalls.length})
                      </button>
                      {toolsOpen && (
                        <div className="mt-2 space-y-2">
                          {msg.toolCalls.map((tc, i) => (
                            <div
                              key={i}
                              className="p-2.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular space-y-1"
                            >
                              <div className="flex items-center justify-between text-[var(--accent-lime)]">
                                <span>{tc.name}</span>
                                <span>{tc.durationMs} ms</span>
                              </div>
                              <pre className="text-[11px] text-[var(--text-secondary)] overflow-x-auto">
                                {JSON.stringify({ input: tc.input, output: tc.output }, null, 2)}
                              </pre>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>

        <form onSubmit={(e) => void handleSend(e)} className="nexus-surface p-3 space-y-2">
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {attachments.map((att, idx) => (
                <div
                  key={idx}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)]"
                >
                  {att.kind === 'image' ? (
                    <ImageIcon className="w-3.5 h-3.5 text-[var(--accent-lime)]" aria-hidden="true" />
                  ) : (
                    <FileText className="w-3.5 h-3.5 text-[var(--accent-lime)]" aria-hidden="true" />
                  )}
                  <span className="truncate max-w-[140px]">{att.name}</span>
                  <button
                    type="button"
                    aria-label={`Odebrat přílohu ${att.name}`}
                    onClick={() => setAttachments((p) => p.filter((_, i) => i !== idx))}
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,.txt,.md,.json,.ts,.tsx,.py,.csv"
              onChange={(e) => {
                void handleAttachFiles(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
              aria-label="Připojit obrázek nebo soubor"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Připojit obrázek nebo soubor"
              className="nexus-btn-secondary px-3 py-2 text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Paperclip className="w-4 h-4" aria-hidden="true" />
              Soubor / Obraz
            </button>

            <label htmlFor="workspace-composer" className="sr-only">
              Zadání pro agenta
            </label>
            <textarea
              id="workspace-composer"
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Popište cíl, rešerši, analýzu obrázku nebo architektonický úkol..."
              className="nexus-input flex-1 px-3 py-2 text-sm resize-none"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="nexus-btn-primary px-4 py-2 text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
              {sending ? 'Zpracovávám...' : 'Odeslat'}
            </button>
          </div>
        </form>
      </div>

      <div className="-mx-4 md:-mx-6 lg:-my-6 lg:mr-[-24px] min-w-0">
        <RunPanel taskId={selectedTaskId} refreshNonce={refreshNonce} />
      </div>
    </div>
  );
}
