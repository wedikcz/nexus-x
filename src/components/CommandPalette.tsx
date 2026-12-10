import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Search, X } from 'lucide-react';
import { useNexus } from '../context/NexusContext.tsx';

export const NAV_ITEMS = [
  { path: '/', labelCs: 'Workspace', labelEn: 'Workspace', hint: 'Chat & tool loop' },
  { path: '/mise', labelCs: 'Mise', labelEn: 'Missions', hint: 'Kontrakt & quality gate' },
  { path: '/boardroom', labelCs: 'Boardroom', labelEn: 'Boardroom', hint: '16 agentů & konsensus 0.66' },
  { path: '/vyzkum', labelCs: 'OSINT Rešerše', labelEn: 'OSINT Research', hint: 'Wikipedia, HN, arXiv, GitHub' },
  { path: '/studio', labelCs: 'Video Studio', labelEn: 'Video Studio', hint: 'Storyboard & MP4 render' },
  { path: '/aiops', labelCs: 'AIOps & SecOps', labelEn: 'AIOps & SecOps', hint: 'TLS/HTTP audit, OSV.dev CVE, triage' },
  { path: '/agenti', labelCs: 'Agenti', labelEn: 'Agents', hint: 'Registr 16 agentů' },
  { path: '/knihovna', labelCs: 'Knihovna', labelEn: 'Library', hint: 'Artefakty & RAG' },
  { path: '/dokumentace', labelCs: 'Dokumentace', labelEn: 'Docs & API', hint: 'OpenAPI 3.1, Try-It, Bridge' },
  { path: '/nastaveni', labelCs: 'Nastavení', labelEn: 'Settings', hint: 'Kvóty, klíče, exporty' },
];

export function CommandPalette() {
  const { commandOpen, setCommandOpen, tasks, locale } = useNexus();
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const navigate = useNavigate();

  const entries = useMemo(() => {
    const q = query.trim().toLowerCase();
    const mods = NAV_ITEMS.map((m) => ({
      id: m.path,
      title: locale === 'cs' ? m.labelCs : m.labelEn,
      subtitle: m.hint,
      action: () => navigate(m.path),
    }));
    const taskEntries = tasks.map((t) => ({
      id: `task:${t._id}`,
      title: t.title,
      subtitle: `Úloha · ${t.preset} · ${t.status}`,
      action: () => navigate(`/?taskId=${t._id}`),
    }));
    const all = [...mods, ...taskEntries];
    if (!q) return all;
    return all.filter(
      (item) => item.title.toLowerCase().includes(q) || item.subtitle.toLowerCase().includes(q)
    );
  }, [query, tasks, locale, navigate]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, commandOpen]);

  useEffect(() => {
    if (!commandOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCommandOpen(false);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((i) => Math.min(entries.length - 1, i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && entries[activeIdx]) {
        e.preventDefault();
        entries[activeIdx].action();
        setCommandOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [commandOpen, entries, activeIdx, setCommandOpen]);

  if (!commandOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-20 bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Paleta příkazů"
    >
      <div className="nexus-surface bg-[var(--bg-elevated)] w-full max-w-xl overflow-hidden">
        <div className="flex items-center gap-3 px-4 py-3 border-b border-[var(--border-hairline)]">
          <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Hledat modul nebo úlohu..."
            aria-label="Hledat modul nebo úlohu"
            className="w-full bg-transparent text-sm text-[var(--text-primary)] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setCommandOpen(false)}
            aria-label="Zavřít paletu příkazů"
            className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <ul className="max-h-80 overflow-y-auto divide-y divide-[var(--border-hairline)]" role="listbox">
          {entries.length === 0 ? (
            <li className="px-4 py-6 text-center text-sm text-[var(--text-muted)]">Nic nenalezeno.</li>
          ) : (
            entries.map((item, idx) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => {
                    item.action();
                    setCommandOpen(false);
                  }}
                  className={`w-full text-left px-4 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                    idx === activeIdx ? 'bg-[var(--bg-hover)]' : 'hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[var(--text-primary)] truncate">{item.title}</div>
                    <div className="text-xs text-[var(--text-muted)] truncate">{item.subtitle}</div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
