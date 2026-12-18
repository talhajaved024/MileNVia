import { useEffect, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router';
import { useAccess } from '@/auth/access';
import { useIdentity } from '@/auth/session';

/** `bugs` (contract 0.20.0) belongs to Bug Reporters alone; nobody switches into or out of it. */
export type Workspace = 'software' | 'marketing' | 'bugs';
/** The two department workspaces the CEO can switch between. */
export type DepartmentWorkspace = Exclude<Workspace, 'bugs'>;

/** Routes that belong to both departments; they keep the workspace the person came from. */
const SHARED = ['/settings', '/admin'];

/** Last non-shared workspace, per account: switching accounts never inherits the previous person's choice. */
let last: { userId: string; workspace: DepartmentWorkspace } | null = null;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const read = () => last;

export function workspaceForPath(pathname: string): Workspace | 'shared' {
  if (pathname === '/bugs' || pathname.startsWith('/bugs/')) return 'bugs';
  if (pathname === '/marketing' || pathname.startsWith('/marketing/')) return 'marketing';
  if (SHARED.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return 'shared';
  return 'software';
}

/**
 * The workspace whose navigation is shown. Marketing-only and software-only accounts always get their own; the CEO
 * gets the workspace of the current route, and on shared routes (Settings, Admin) the one they last used.
 */
export function useWorkspace(): Workspace {
  const access = useAccess();
  const { id: userId } = useIdentity();
  const { pathname } = useLocation();
  const remembered = useSyncExternalStore(subscribe, read, read);
  const fromPath = workspaceForPath(pathname);

  useEffect(() => {
    if (fromPath !== 'shared' && fromPath !== 'bugs' && (last?.userId !== userId || last.workspace !== fromPath)) {
      last = { userId, workspace: fromPath };
      listeners.forEach((l) => l());
    }
  }, [fromPath, userId]);

  if (access.bugs) return 'bugs';
  if (!access.software) return 'marketing';
  if (!access.marketing) return 'software';
  if (fromPath === 'software' || fromPath === 'marketing') return fromPath;
  return remembered?.userId === userId ? remembered.workspace : 'software';
}

/** Test helper: forget the remembered workspace between tests. */
export function resetWorkspaceMemory() {
  last = null;
}
