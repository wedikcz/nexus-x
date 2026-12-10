import React from 'react';
import { AlertTriangle, Inbox, Loader2 } from 'lucide-react';

export function LoadingState({ label = 'Načítání dat...', testId = 'loading-state' }: { label?: string; testId?: string }) {
  return (
    <div
      data-testid={testId}
      data-state="loading"
      role="status"
      aria-live="polite"
      className="nexus-surface p-6 flex items-center gap-3 text-sm text-[var(--text-secondary)]"
    >
      <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-lime)] shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  testId = 'empty-state',
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
  testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      data-state="ready"
      className="nexus-surface p-8 text-center flex flex-col items-center gap-3"
    >
      <Inbox className="w-7 h-7 text-[var(--text-muted)]" aria-hidden="true" />
      <h3 className="text-base font-semibold text-[var(--text-primary)]">{title}</h3>
      <p className="text-sm text-[var(--text-secondary)] max-w-md">{description}</p>
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
  testId = 'error-state',
}: {
  message: string;
  onRetry?: () => void;
  testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      data-state="error"
      role="alert"
      className="p-4 rounded-lg border border-[var(--status-err)] bg-[var(--status-err-bg)] flex items-start justify-between gap-4"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="w-4 h-4 text-[var(--status-err)] mt-0.5 shrink-0" aria-hidden="true" />
        <div className="text-sm text-[var(--text-primary)] break-words">{message}</div>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="nexus-btn-secondary px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
        >
          Opakovat
        </button>
      )}
    </div>
  );
}
