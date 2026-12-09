import { useQueries } from '@tanstack/react-query';
import { Activity as ActivityIcon } from 'lucide-react';
import { Link } from 'react-router';
import { useActivity } from '@/api/account';
import { api } from '@/api/client';
import { flattenPages } from '@/api/queries';
import { qk } from '@/api/query-keys';
import { EmptyState, ErrorState, ListSkeleton, LoadMore } from '@/design-system/states';
import { formatRelative } from '@/lib/format';
import { describeEvent } from '../tasks/meta';
import { useTaskHref } from '../tasks/shared';

/** Recent activity on the user's visible work (/me/activity); task titles via the visibility-scoped task API. */
export function ActivityFeed() {
  const activity = useActivity(15);
  const items = flattenPages(activity.data);
  const ids = [...new Set(items.map((a) => a.taskId))];
  const tasks = useQueries({
    queries: ids.map((id) => ({
      queryKey: qk.tasks.detail(id),
      queryFn: ({ signal }: { signal: AbortSignal }) => api.get('/tasks/{task}', { path: { task: id }, signal }),
      staleTime: 60_000,
      retry: false,
    })),
  });
  const byId = new Map(ids.map((id, i) => [id, tasks[i]?.data]));
  const href = useTaskHref();

  if (activity.isPending) return <ListSkeleton rows={3} label="Loading activity" />;
  if (activity.isError) return <ErrorState compact error={activity.error} onRetry={() => void activity.refetch()} />;
  if (items.length === 0) return <EmptyState compact icon={<ActivityIcon aria-hidden="true" />} title="No recent activity">Changes on your tasks and projects appear here.</EmptyState>;
  return (
    <>
      <ol className="divide-y divide-border">
        {items.map((a) => {
          const task = byId.get(a.taskId);
          return (
            <li key={a.id} className="flex flex-col gap-0.5 px-4 py-2.5">
              <span className="text-sm">{describeEvent(a.type)}</span>
              <Link to={href(a.taskId)} preventScrollReset className="truncate text-sm font-medium hover:underline">
                {task ? `${task.projectKey}-${task.number} ${task.title}` : 'Open task'}
              </Link>
              <time className="text-xs text-muted" dateTime={new Date(a.occurredAt).toISOString()}>{formatRelative(a.occurredAt)}</time>
            </li>
          );
        })}
      </ol>
      <LoadMore hasMore={Boolean(activity.hasNextPage)} loading={activity.isFetchingNextPage} onLoadMore={() => void activity.fetchNextPage()} label="Older activity" />
    </>
  );
}
