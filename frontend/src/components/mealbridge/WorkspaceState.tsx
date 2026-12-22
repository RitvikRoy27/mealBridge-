import type { ReactNode } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';

export function LoadingState({ message = 'Loading…' }: { message?: string }) {
  return (
    <div className="bg-night-surface border border-night-border rounded-xl p-10 flex flex-col items-center justify-center gap-3 text-center">
      <div className="w-7 h-7 rounded-full border-2 border-night-border border-t-emerald-bright animate-spin" />
      <p className="text-sm text-night-muted">{message}</p>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="bg-night-surface border border-night-border rounded-xl p-10 flex flex-col items-center justify-center gap-2 text-center">
      {icon && <div className="text-night-muted mb-1">{icon}</div>}
      <p className="text-sm font-medium text-night-text">{title}</p>
      {description && <p className="text-xs text-night-muted max-w-sm">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
  retryLabel = 'Retry',
}: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div className="bg-red-950/30 border border-red-800/50 rounded-xl p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
      <div className="flex items-start gap-3">
        <AlertCircle className="w-5 h-5 text-red-300 shrink-0 mt-0.5" />
        <div>
          <p className="text-sm font-medium text-red-200">Unable to load data</p>
          <p className="text-xs text-red-300/80 mt-0.5">{message}</p>
        </div>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-night-surface border border-night-border text-xs font-medium text-night-text hover:bg-night-surface-high transition-colors shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>{retryLabel}</span>
        </button>
      )}
    </div>
  );
}
