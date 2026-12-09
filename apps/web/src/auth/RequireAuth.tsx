import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { onUnauthorized } from '@/api/client';
import { qk } from '@/api/query-keys';
import { Button } from '@/design-system/button';
import { Spinner } from '@/design-system/spinner';
import { ErrorState } from '@/design-system/states';
import { useSession } from './session';

/** Gate for authenticated routes. Any 401 anywhere drops the session and routes to sign-in. */
export function RequireAuth() {
  const session = useSession();
  const queryClient = useQueryClient();
  const location = useLocation();

  useEffect(
    () =>
      onUnauthorized(() => {
        // Only react to a session that expired/was revoked. The bootstrap /auth/me 401 is the normal
        // "signed out" answer; clearing the cache there would cancel and refetch it in a loop.
        if (!queryClient.getQueryData(qk.session())) return;
        void queryClient.cancelQueries();
        queryClient.clear();
        queryClient.setQueryData(qk.session(), null);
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
  if (session.isError) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <ErrorState error={session.error} onRetry={() => void session.refetch()} />
      </div>
    );
  }
  if (!session.data) {
    const next = location.pathname + location.search;
    return <Navigate to={next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}`} replace />;
  }
  return <Outlet />;
}

export function RetryButton({ onClick }: { onClick: () => void }) {
  return <Button onClick={onClick}>Try again</Button>;
}
