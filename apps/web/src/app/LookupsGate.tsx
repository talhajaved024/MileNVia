import { LogOut, RotateCcw } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { describeError } from '@/api/errors';
import { buildCatalog, CatalogContext, useLookups } from '@/api/lookups';
import { useLogout } from '@/auth/session';
import { Button } from '@/design-system/button';
import { Spinner } from '@/design-system/spinner';
import { Logo } from '@/layout/Logo';

/**
 * Renders the signed-in app only once the database catalog has loaded (contract 0.21.0). While it loads, a status is
 * shown; if it fails, an alert explains it with Retry and Sign out, and no screen falls back to local lists. A later
 * refresh that fails keeps the last good catalog, so open drafts are never lost.
 */
export function LookupsGate({ children }: { children: ReactNode }) {
  const lookups = useLookups();
  const logout = useLogout();
  const catalog = useMemo(() => (lookups.data ? buildCatalog(lookups.data) : null), [lookups.data]);

  if (catalog) return <CatalogContext.Provider value={catalog}>{children}</CatalogContext.Provider>;
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4 py-10">
      <Logo />
      {lookups.isError ? (
        <div role="alert" className="flex w-full max-w-md flex-col items-center gap-3 rounded-xl border border-border bg-surface p-6 text-center">
          <h1 className="text-lg font-semibold">The workspace could not load its settings</h1>
          <p className="text-sm text-muted">{describeError(lookups.error).message} Lists and forms stay unavailable until this loads.</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="primary" loading={lookups.isFetching} onClick={() => void lookups.refetch()}>
              <RotateCcw aria-hidden="true" /> Retry
            </Button>
            <Button variant="ghost" loading={logout.isPending} onClick={() => logout.mutate()}>
              <LogOut aria-hidden="true" /> Sign out
            </Button>
          </div>
        </div>
      ) : (
        <Spinner label="Loading your workspace" />
      )}
    </div>
  );
}
