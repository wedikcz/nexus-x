import React, { useCallback, useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import type { ArtifactItem } from '../shared/types.ts';
import { useNexus } from '../context/NexusContext.tsx';
import { ArtifactCard } from '../components/ArtifactCard.tsx';
import { EmptyState, ErrorState, LoadingState } from '../components/States.tsx';

export function LibraryPage() {
  const { locale, setSelectedArtifact, apiFetch } = useNexus();
  const [items, setItems] = useState<ArtifactItem[]>([]);
  const [query, setQuery] = useState('');
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState('');

  const loadArtifacts = useCallback(
    async (q = '') => {
      setState('loading');
      setErrorMsg('');
      try {
        const url = q.trim()
          ? `/api/artifacts?q=${encodeURIComponent(q.trim())}&limit=30`
          : '/api/artifacts?limit=30';
        const res = await apiFetch<{ items: ArtifactItem[] }>(url);
        setItems(res.items ?? []);
        setState('ready');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
        setState('error');
      }
    },
    [apiFetch]
  );

  useEffect(() => {
    void loadArtifacts('');
  }, [loadArtifacts]);

  const handleDelete = async (id: string) => {
    try {
      await apiFetch(`/api/artifacts/${id}`, { method: 'DELETE' });
      await loadArtifacts(query);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-5 max-w-6xl" data-testid="library-page" data-state={state}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[var(--text-primary)]">Knihovna artefaktů</h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Sémantické RAG vyhledávání · náhled obrázků a videí · stažení v Markdownu
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void loadArtifacts(query);
          }}
          className="flex items-center gap-2 w-full sm:w-auto"
        >
          <label htmlFor="library-search" className="sr-only">
            Sémantické vyhledávání v knihovně
          </label>
          <input
            id="library-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Hledat sémanticky (RAG)..."
            className="nexus-input px-3 py-1.5 text-sm w-full sm:w-64"
          />
          <button type="submit" className="nexus-btn-secondary px-3 py-1.5 text-xs inline-flex items-center gap-1.5">
            <Search className="w-3.5 h-3.5" aria-hidden="true" />
            Hledat
          </button>
        </form>
      </div>

      {errorMsg && <ErrorState message={errorMsg} onRetry={() => void loadArtifacts(query)} />}

      {state === 'loading' ? (
        <LoadingState label="Načítám knihovnu artefaktů..." />
      ) : items.length === 0 ? (
        <EmptyState
          title="Knihovna je prázdná"
          description="Artefakty vznikají automaticky při práci v Workspace, Mission Control, OSINT Rešerších a Video Studiu."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {items.map((art) => (
            <ArtifactCard
              key={art._id}
              artifact={art}
              locale={locale}
              onPreview={setSelectedArtifact}
              onDelete={(id) => void handleDelete(id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
