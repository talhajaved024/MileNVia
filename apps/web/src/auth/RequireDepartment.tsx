import { Lock } from 'lucide-react';
import { Link, Navigate, Outlet, useLocation } from 'react-router';
import { Button } from '@/design-system/button';
import { EmptyState } from '@/design-system/states';
import { useAccess } from './access';

/**
 * Department gate for a group of routes (contract 0.9.0). Navigation only: the server rejects every request from the
 * wrong department anyway. A marketing-only account that opens a software route (e.g. "/" after sign-in, or an old
 * bookmark) lands on its tracker; an account without marketing access sees a safe "not available" state.
 *
 * Contract 0.20.0: a Bug Reporter has only the Bugs workspace, so every software or marketing URL (a deep link, a
 * bookmark, a `next` destination) lands on Bugs, and nothing of those screens is rendered or requested first.
 */
export function RequireDepartment({ department }: { department: 'software' | 'marketing' | 'bugs' }) {
  const access = useAccess();
  const { pathname } = useLocation();
  if (department !== 'bugs' && access.bugs) return <Navigate to="/bugs" replace />;
  if (department === 'software' && !access.software) {
    // Analytics exists in both workspaces: a marketing-only account gets its own.
    const target = pathname === '/analytics' ? '/marketing/analytics' : '/marketing';
    return <Navigate to={access.marketing ? target : '/settings'} replace />;
  }
  if (department === 'marketing' && !access.marketing) {
    return (
      <div className="p-6">
        <EmptyState title="Not available" icon={<Lock />} action={<Button asChild variant="primary"><Link to="/">Go home</Link></Button>}>
          The marketing tracker is not part of your workspace.
        </EmptyState>
      </div>
    );
  }
  if (department === 'bugs' && !access.bugs) {
    return (
      <div className="p-6">
        <EmptyState title="Not available" icon={<Lock />} action={<Button asChild variant="primary"><Link to="/">Go home</Link></Button>}>
          Bug reporting is a separate workspace for Bug Reporter accounts. Reported bugs appear in each project's backlog.
        </EmptyState>
      </div>
    );
  }
  return <Outlet />;
}
