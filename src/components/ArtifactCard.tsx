import React from 'react';
import { Download, Eye, Trash2 } from 'lucide-react';
import { formatDateTime } from '../shared/i18n.ts';
import type { ArtifactItem, Locale } from '../shared/types.ts';

export function downloadArtifactMarkdown(art: ArtifactItem) {
  const md = `# ${art.title}\n\n${art.body}`;
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${art.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || art._id}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

export function ArtifactCard({
  artifact,
  locale,
  onPreview,
  onDelete,
}: {
  artifact: ArtifactItem;
  locale: Locale;
  onPreview: (art: ArtifactItem) => void;
  onDelete?: (id: string) => void;
}) {
  return (
    <article className="nexus-surface p-4 flex flex-col justify-between gap-3">
      <div className="space-y-1.5 min-w-0">
        <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
          <span className="font-mono-tabular">{artifact.kind}</span>
          {artifact.module && (
            <>
              <span aria-hidden="true">·</span>
              <span>{artifact.module}</span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{formatDateTime(artifact.createdAt, locale)}</span>
        </div>
        <h3 className="text-sm font-semibold text-[var(--text-primary)] truncate">{artifact.title}</h3>
        {artifact.imageUrl && (
          <img
            src={artifact.imageUrl}
            alt={artifact.title}
            referrerPolicy="no-referrer"
            className="w-full h-36 object-cover rounded-md border border-[var(--border-hairline)]"
          />
        )}
        <p className="text-xs text-[var(--text-secondary)] line-clamp-3">{artifact.body}</p>
      </div>

      <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)]">
        <button
          type="button"
          onClick={() => onPreview(artifact)}
          className="nexus-btn-secondary px-2.5 py-1.5 text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
          Náhled
        </button>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => downloadArtifactMarkdown(artifact)}
            aria-label={`Stáhnout ${artifact.title} jako Markdown`}
            className="nexus-btn-secondary px-2.5 py-1.5 text-xs inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            .md
          </button>
          {onDelete && (
            <button
              type="button"
              onClick={() => onDelete(artifact._id)}
              aria-label={`Smazat ${artifact.title}`}
              className="nexus-btn-secondary px-2.5 py-1.5 text-xs text-[var(--status-err)] inline-flex items-center whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
