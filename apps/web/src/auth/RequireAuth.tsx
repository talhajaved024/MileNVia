import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { onUnauthorized } from '@/api/client';
import { qk } from '@/api/query-keys';
import { sessionInstance } from '@/api/session-instance';
import { Button } from '@/design-system/button';
import { Spinner } from '@/design-system/spinner';
import { ErrorState } from '@/design-system/states';
import { endSessionLocally, pendingSignOutDestination, useSession } from './session';

/**
 * Gate for authenticated routes. Any session-ending 401 anywhere drops the session and routes to sign-in;
 * `SESSION_REPLACED` (0.13.0) additionally marks the tab displaced, so sign-in explains why.
 */
export function RequireAuth() {
  const session = useSession();
  const queryClient = useQueryClient();
  const location = useLocation();

  useEffect(
    () =>
      onUnauthorized((error) => {
        const replaced = error.code === 'SESSION_REPLACED';
        // Only react to a session that expired/was revoked. The bootstrap /auth/me 401 is the normal
        // "signed out" answer; clearing the cache there would cancel and refetch it in a loop.
        if (!queryClient.getQueryData(qk.session())) {
          if (replaced) sessionInstance.markDisplaced();
          return;
        }
        endSessionLocally(queryClient, replaced ? 'replaced' : 'ended');
      }),
    [queryClient],
  );

  if (session.isPending) {
    return (
      <div className="flex min-h-dvh items-center justify-center text-muted">
        <Spinner label="Checking your session" />
      </div>
    );
  }
  // A failed background recheck keeps the current identity; only a failed first bootstrap shows the error.
  if (session.isError && !session.data) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <ErrorState error={session.error} onRetry={() => void session.refetch()} />
      </div>
    );
  }
  if (!session.data) {
    const next = location.pathname + location.search;
    return <Navigate to={pendingSignOutDestination() ?? (next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}`)} replace />;
  }
  return <Outlet />;
}

export function RetryButton({ onClick }: { onClick: () => void }) {
  return <Button onClick={onClick}>Try again</Button>;
}
