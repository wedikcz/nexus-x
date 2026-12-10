import React, { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Globe, Search, Trash2 } from 'lucide-react';
import { formatDateTime } from '../shared/i18n.ts';
import type { ResearchRecord } from '../shared/types.ts';
import { useNexus } from '../context/NexusContext.tsx';
import { MarkdownRenderer } from '../components/MarkdownRenderer.tsx';
import { EmptyState, ErrorState, LoadingState } from '../components/States.tsx';

export function ResearchPage() {
  const { locale, apiFetch } = useNexus();
  const [items, setItems] = useState<ResearchRecord[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [query, setQuery] = useState('');
  const [crawlUrl, setCrawlUrl] = useState('');
  const [crawlResult, setCrawlResult] = useState<string>('');
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const loadResearch = useCallback(async () => {
    try {
      const res = await apiFetch<{ items: ResearchRecord[] }>('/api/research?limit=25');
      setItems(res.items ?? []);
      if (!selectedId && res.items?.[0]) setSelectedId(res.items[0]._id);
      setState('ready');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setState('error');
    }
  }, [apiFetch, selectedId]);

  useEffect(() => {
    void loadResearch();
  }, [loadResearch]);

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (query.trim().length < 2 || running) return;
    setRunning(true);
    setErrorMsg('');
    try {
      const rec = await apiFetch<ResearchRecord>('/api/research', {
        method: 'POST',
        body: JSON.stringify({ query: query.trim() }),
      });
      setQuery('');
      setSelectedId(rec._id);
      await loadResearch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleCrawl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!crawlUrl.trim()) return;
    setErrorMsg('');
    try {
      const res = await apiFetch<{ title: string; url: string; snippet: string; fetchedAt: string }>('/api/research/crawl', {
        method: 'POST',
        body: JSON.stringify({ url: crawlUrl.trim() }),
      });
      setCrawlResult(`${res.title} (${res.fetchedAt})\n${res.snippet}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiFetch(`/api/research/${id}`, { method: 'DELETE' });
      setSelectedId('');
      await loadResearch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const active = items.find((r) => r._id === selectedId) ?? items[0] ?? null;

  return (
    <div className="space-y-6 max-w-6xl" data-testid="research-page" data-state={state}>
      <section className="nexus-surface p-5 space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-[var(--text-primary)]">OSINT Rešerše</h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Živé dotazy do Wikipedie CZ/EN, Hacker News, arXiv a GitHub · číslované citace [n] · respektující crawler (robots.txt)
          </p>
        </div>

        <form onSubmit={(e) => void handleRun(e)} className="flex flex-col sm:flex-row gap-3">
          <label htmlFor="osint-query" className="sr-only">
            Rešeršní dotaz
          </label>
          <input
            id="osint-query"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Např. Ed25519 cryptography OR Model Context Protocol"
            className="nexus-input flex-1 px-3 py-2 text-sm"
          />
          <button
            type="submit"
            disabled={running || query.trim().length < 2}
            className="nexus-btn-primary px-4 py-2 text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
          >
            <Search className="w-4 h-4" aria-hidden="true" />
            {running ? 'Zkoumám zdroje...' : 'Spustit rešerši'}
          </button>
        </form>

        <form onSubmit={(e) => void handleCrawl(e)} className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-[var(--border-hairline)]">
          <label htmlFor="crawl-url" className="sr-only">
            Ověřené stažení URL (allowlist + robots.txt)
          </label>
          <input
            id="crawl-url"
            type="url"
            value={crawlUrl}
            onChange={(e) => setCrawlUrl(e.target.value)}
            placeholder="Respektující crawl (allowlist: en.wikipedia.org, arxiv.org, github.com...)"
            className="nexus-input flex-1 px-3 py-1.5 text-xs"
          />
          <button type="submit" className="nexus-btn-secondary px-3 py-1.5 text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
            <Globe className="w-3.5 h-3.5" aria-hidden="true" />
            Ověřit URL
          </button>
        </form>
        {crawlResult && (
          <pre className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)] whitespace-pre-wrap">
            {crawlResult}
          </pre>
        )}
      </section>

      {errorMsg && <ErrorState message={errorMsg} onRetry={() => void loadResearch()} />}

      {state === 'loading' ? (
        <LoadingState label="Načítám historii rešerší..." />
      ) : items.length === 0 ? (
        <EmptyState
          title="Zatím žádné OSINT reporty"
          description="Zadejte téma výše. Systém stáhne primární zdroje a sestaví report s číslovanými citacemi."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 space-y-2">
            {items.map((item) => (
              <button
                key={item._id}
                type="button"
                onClick={() => setSelectedId(item._id)}
                className={`w-full text-left p-3.5 rounded-lg border space-y-1 ${
                  active?._id === item._id
                    ? 'bg-[var(--bg-elevated)] border-[var(--accent-lime)]'
                    : 'bg-[var(--bg-surface)] border-[var(--border-hairline)]'
                }`}
              >
                <div className="text-sm font-medium text-[var(--text-primary)] truncate">{item.query}</div>
                <div className="text-xs font-mono-tabular text-[var(--text-muted)]">
                  {item.sources.length} zdrojů · {formatDateTime(item.createdAt, locale)}
                </div>
              </button>
            ))}
          </div>

          {active && (
            <div className="lg:col-span-8 space-y-4">
              <div className="nexus-surface p-5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-mono-tabular text-[var(--text-muted)]">
                      {active._id} · trace {active.traceId}
                    </div>
                    <h3 className="text-base font-semibold text-[var(--text-primary)]">{active.query}</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDelete(active._id)}
                    aria-label={`Smazat rešerši ${active.query}`}
                    className="nexus-btn-secondary px-2.5 py-1.5 text-xs text-[var(--status-err)]"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
                <MarkdownRenderer content={active.report} />
              </div>

              <div className="nexus-surface p-5 space-y-3">
                <h4 className="text-sm font-semibold text-[var(--text-primary)]">
                  Citované zdroje ({active.sources.length})
                </h4>
                <ol className="space-y-2.5">
                  {active.sources.map((src, idx) => (
                    <li key={idx} className="pb-2.5 border-b border-[var(--border-hairline)] last:border-b-0 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--text-primary)]">
                          [{idx + 1}] {src.title}
                        </span>
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[var(--accent-lime)] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                        >
                          {src.provider}
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      </div>
                      <p className="text-[var(--text-secondary)]">{src.snippet}</p>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
