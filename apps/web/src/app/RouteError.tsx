import { isRouteErrorResponse, Link, useRouteError } from 'react-router';
import { Button } from '@/design-system/button';
import { EmptyState, ErrorState } from '@/design-system/states';

export function RouteError() {
  const error = useRouteError();
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFound />;
  // Chunk load failures after a deploy: a reload fetches the new build.
  const chunk = error instanceof Error && /dynamically imported module|Failed to fetch/i.test(error.message);
  return (
    <div className="p-6">
      {chunk ? (
        <EmptyState title="A new version is available" action={<Button variant="primary" onClick={() => window.location.reload()}>Reload</Button>}>
          The app was updated. Reload to continue.
        </EmptyState>
      ) : (
        <ErrorState error={error} onRetry={() => window.location.reload()} />
      )}
    </div>
  );
}

export function NotFound() {
  return (
    <div className="p-6">
      <EmptyState title="Page not found" action={<Button asChild variant="primary"><Link to="/">Go home</Link></Button>}>
        The page you are looking for does not exist or has moved.
      </EmptyState>
    </div>
  );
}
