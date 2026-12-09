import { Lock } from 'lucide-react';
import { Link, Navigate, Outlet, useLocation } from 'react-router';
import { Button } from '@/design-system/button';
import { EmptyState } from '@/design-system/states';
import { useAccess } from './access';

/**
 * Department gate for a group of routes (contract 0.9.0). Navigation only: the server rejects every request from the
 * wrong department anyway. A marketing-only account that opens a software route (e.g. "/" after sign-in, or an old
 * bookmark) lands on its tracker; an account without marketing access sees a safe "not available" state.
 */
export function RequireDepartment({ department }: { department: 'software' | 'marketing' }) {
  const access = useAccess();
  const { pathname } = useLocation();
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
  return <Outlet />;
}
