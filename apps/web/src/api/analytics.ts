/*
 * Workspace analytics (contract 0.11.0, BE-MKT-03): `GET /analytics/software` and `GET /marketing/analytics`. The
 * server scopes both by role. Pages are cached per identity, workspace and cursor; top-level totals repeat on every
 * page and are read from the newest page, so a refresh replaces them.
 */
import { useInfiniteQuery } from '@tanstack/react-query';
import { useIdentity } from '@/auth/session';
import { api } from './client';
import { qk } from './query-keys';

export type AnalyticsWorkspace = 'software' | 'marketing';
export const ANALYTICS_PAGE_SIZE = 25;

const first = undefined as string | undefined;

export function useWorkspaceAnalytics(workspace: AnalyticsWorkspace) {
  const { id } = useIdentity();
  return useInfiniteQuery({
    queryKey: qk.analytics.workspace(id, workspace),
    queryFn: ({ pageParam, signal }) => {
      const query = { limit: ANALYTICS_PAGE_SIZE, cursor: pageParam };
      return workspace === 'software' ? api.get('/analytics/software', { query, signal }) : api.get('/marketing/analytics', { query, signal });
    },
    initialPageParam: first,
    getNextPageParam: (last) => (last.hasMore && last.nextCursor ? last.nextCursor : undefined),
    refetchOnWindowFocus: true,
    staleTime: 15_000,
  });
}
