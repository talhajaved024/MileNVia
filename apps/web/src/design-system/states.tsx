import { AlertTriangle, Construction, Inbox, Lock, RefreshCw, SearchX, ServerCrash, WifiOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { describeError, isApiError } from '@/api/errors';
import { cn } from '@/lib/cn';
import { Button } from './button';

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('animate-pulse rounded-md bg-surface-3 motion-reduce:animate-none', className)} />;
}

/** Row skeletons for list/table loading, with a polite status for assistive tech. */
export function ListSkeleton({ rows = 6, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-row items-center gap-3 border-b border-border px-cell">
          <Skeleton className="h-3 w-14" />
          <Skeleton className="h-3 flex-1" />
          <Skeleton className="h-5 w-20 rounded-full" />
        </div>
      ))}
    </div>
  );
}

function StateFrame({ icon, title, children, action, className, compact }: { icon: ReactNode; title: string; children?: ReactNode; action?: ReactNode; className?: string; compact?: boolean }) {
  return (
    <div className={cn('flex flex-col items-center justify-center text-center', compact ? 'gap-2 px-4 py-8' : 'gap-3 px-6 py-16', className)}>
      <div className="flex size-10 items-center justify-center rounded-full bg-surface-2 text-muted [&_svg]:size-5">{icon}</div>
      <div className="max-w-md">
        <h2 className="text-lg font-semibold">{title}</h2>
        {children ? <div className="mt-1 text-base text-muted">{children}</div> : null}
      </div>
      {action ? <div className="mt-1 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}

export function EmptyState({ title, children, action, icon, compact }: { title: string; children?: ReactNode; action?: ReactNode; icon?: ReactNode; compact?: boolean }) {
  return (
    <StateFrame icon={icon ?? <Inbox aria-hidden="true" />} title={title} action={action} compact={compact}>
      {children}
    </StateFrame>
  );
}

/** Maps API failures to safe, actionable states (401/403/404/409/429/503/network). */
export function ErrorState({ error, onRetry, compact }: { error: unknown; onRetry?: () => void; compact?: boolean }) {
  const { title, message } = describeError(error);
  const icon = isApiError(error, 'network') ? <WifiOff aria-hidden="true" /> : isApiError(error, 'forbidden') ? <Lock aria-hidden="true" /> : isApiError(error, 'not_found') ? <SearchX aria-hidden="true" /> : isApiError(error, 'server') ? <ServerCrash aria-hidden="true" /> : <AlertTriangle aria-hidden="true" />;
  const retryable = !isApiError(error, 'forbidden') && !isApiError(error, 'not_found');
  return (
    <div role="alert">
      <StateFrame
        icon={icon}
        title={title}
        compact={compact}
        action={
          onRetry && retryable ? (
            <Button size="sm" onClick={onRetry}>
              <RefreshCw aria-hidden="true" /> Try again
            </Button>
          ) : undefined
        }
      >
        {message}
        {isApiError(error) && error.requestId ? <p className="mt-2 font-mono text-xs">Request ID: {error.requestId}</p> : null}
      </StateFrame>
    </div>
  );
}

/**
 * Visible "not yet available" state (spec §00: missing behavior is a visible blocker, never simulated).
 * `tracking` is a roadmap slice (FE-…, UI integration pending) or a handoff request (HR-…, contract gap);
 * see docs/frontend/status.md. These must all be gone before the release gate.
 */
export function BlockedState({ feature, tracking, needs, compact }: { feature: string; tracking: string; needs: string; compact?: boolean }) {
  return (
    <StateFrame icon={<Construction aria-hidden="true" />} title={`${feature} is not available yet`} compact={compact}>
      <p>{needs}</p>
      <p className="mt-2 text-xs">
        {tracking.startsWith('HR-') ? 'Waiting on API contract' : 'Not yet integrated in this build'} · <span className="font-mono">{tracking}</span>
      </p>
    </StateFrame>
  );
}

export function LoadMore({ hasMore, loading, onLoadMore, label = 'Load more' }: { hasMore: boolean; loading: boolean; onLoadMore: () => void; label?: string }) {
  if (!hasMore) return null;
  return (
    <div className="flex justify-center py-3">
      <Button size="sm" variant="ghost" loading={loading} onClick={onLoadMore}>
        {label}
      </Button>
    </div>
  );
}
