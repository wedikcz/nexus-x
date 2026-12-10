import React, { useEffect } from 'react';
import { Download, Trash2, X } from 'lucide-react';
import type { ArtifactItem } from '../shared/types.ts';
import { downloadArtifactMarkdown } from './ArtifactCard.tsx';
import { MarkdownRenderer } from './MarkdownRenderer.tsx';

export function ArtifactDialog({
  artifact,
  onClose,
  onDelete,
}: {
  artifact: ArtifactItem | null;
  onClose: () => void;
  onDelete?: (id: string) => void;
}) {
  useEffect(() => {
    if (!artifact) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [artifact, onClose]);

  if (!artifact) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="artifact-dialog-title"
    >
      <div className="nexus-surface bg-[var(--bg-elevated)] w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-[var(--border-hairline)]">
          <div className="min-w-0">
            <div className="text-xs text-[var(--text-muted)] font-mono-tabular">
              {artifact.kind} · {artifact._id}
            </div>
            <h2 id="artifact-dialog-title" className="text-base font-semibold text-[var(--text-primary)] truncate">
              {artifact.title}
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => downloadArtifactMarkdown(artifact)}
              className="nexus-btn-secondary px-3 py-1.5 text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Stáhnout .md
            </button>
            {onDelete && (
              <button
                type="button"
                onClick={() => {
                  onDelete(artifact._id);
                  onClose();
                }}
                className="nexus-btn-secondary px-3 py-1.5 text-xs text-[var(--status-err)] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Smazat
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Zavřít náhled artefaktu"
              className="nexus-btn-secondary p-1.5"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {artifact.imageUrl && (
            <img
              src={artifact.imageUrl}
              alt={artifact.title}
              referrerPolicy="no-referrer"
              className="max-h-96 mx-auto rounded-lg border border-[var(--border-hairline)]"
            />
          )}
          {artifact.audioUrl && (
            <audio
              controls
              src={artifact.audioUrl}
              className="w-full rounded-lg border border-[var(--border-hairline)]"
            />
          )}
          {artifact.videoUrl && (
            <video
              controls
              src={artifact.videoUrl}
              className="max-h-96 mx-auto rounded-lg border border-[var(--border-hairline)]"
            />
          )}
          <MarkdownRenderer content={artifact.body} />
        </div>
      </div>
    </div>
  );
}
