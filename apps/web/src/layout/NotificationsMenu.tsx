import { useQueries } from '@tanstack/react-query';
import { Bell, BellOff } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useId, useState } from 'react';
import { useNavigate } from 'react-router';
import { useNotifications, useReadNotification } from '@/api/account';
import { api } from '@/api/client';
import type { Notification } from '@/api/contract';
import { useFallbackInterval, useLiveState } from '@/api/live';
import { flattenPages } from '@/api/queries';
import { qk } from '@/api/query-keys';
import { IconButton } from '@/design-system/button';
import { EmptyState, ErrorState, LoadMore, Skeleton } from '@/design-system/states';
import { cn } from '@/lib/cn';
import { formatRelative } from '@/lib/format';
import { describeEvent } from '@/features/tasks/meta';

/**
 * Who performed the event (contract 0.8.1 `actorName`: the actor's current display name), rendered as plain React text.
 * Every event phrase is a verb phrase ("moved the task", "commented"), so the name prefixes all of them.
 * The list is built on every render (even with the popover closed), so a producer older than 0.8.1 that omits the
 * field must not throw here: that crashed the whole shell. Missing, null or blank → "Someone".
 */
export function actorLabel(n: { actorName?: string | null }): string {
  return n.actorName?.trim() || 'Someone';
}

const LIVE_COPY ={ live: 'Live updates on', connecting: 'Connecting to live updates…', polling: 'Live updates unavailable; refreshing every minute' } as const;

/** Notification inbox: unread badge, read-on-open, task titles resolved through the (visibility-scoped) task API. */
export function NotificationsMenu() {
  const [open, setOpen] = useState(false);
  const headingId = useId();
  const live = useLiveState();
  const fallback = useFallbackInterval(60_000);
  const notifications = useNotifications(true, fallback);
  const read = useReadNotification();
  const navigate = useNavigate();
  const items = flattenPages(notifications.data);
  const unread = items.filter((n) => !n.read).length;
  // The visible badge text is part of the accessible name (WCAG 2.5.3 label in name).
  const shown = unread > 99 ? '99+' : String(unread);
  const taskIds = [...new Set(items.map((n) => n.taskId))].slice(0, 40);
  const tasks = useQueries({
    queries: taskIds.map((id) => ({
      queryKey: qk.tasks.detail(id),
      queryFn: ({ signal }: { signal: AbortSignal }) => api.get('/tasks/{task}', { path: { task: id }, signal }),
      enabled: open,
      staleTime: 60_000,
      retry: false,
    })),
  });
  const titles = new Map(taskIds.map((id, i) => [id, tasks[i]?.data]));

  const openItem = (n: Notification) => {
    if (!n.read) read.mutate(n.id);
    setOpen(false);
    navigate(`/tasks/${n.taskId}`);
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <IconButton
          label={unread ? `Notifications, ${shown} unread` : 'Notifications'}
          icon={
            <span className="relative inline-flex">
              <Bell />
              {unread ? (
                <span aria-hidden="true" className="tabular absolute -right-2 -top-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold leading-none text-white dark:text-[#10131a]">
                  {shown}
                </span>
              ) : null}
            </span>
          }
        />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content aria-labelledby={headingId} align="end" sideOffset={6} className="z-50 flex max-h-[min(560px,calc(100dvh-5rem))] w-[min(380px,calc(100vw-1rem))] flex-col rounded-xl border border-border bg-surface shadow-lg animate-scale-in focus:outline-none">
          <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4">
            <h2 id={headingId} className="flex-1 text-base font-semibold">Notifications</h2>
            <span className="flex items-center gap-1.5 text-xs text-muted" title={LIVE_COPY[live]}>
              <span className={cn('size-2 rounded-full', live === 'live' ? 'bg-success' : live === 'polling' ? 'bg-warning' : 'bg-border-strong')} aria-hidden="true" />
              <span className="sr-only">{LIVE_COPY[live]}</span>
              <span aria-hidden="true">{live === 'live' ? 'Live' : live === 'polling' ? 'Polling' : '…'}</span>
            </span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {notifications.isPending ? (
              <div className="flex flex-col gap-2 p-4"><Skeleton className="h-10" /><Skeleton className="h-10" /></div>
            ) : notifications.isError ? (
              <ErrorState compact error={notifications.error} onRetry={() => void notifications.refetch()} />
            ) : items.length === 0 ? (
              <EmptyState compact title="You're all caught up" icon={<BellOff />}>Updates on tasks you own, review or watch appear here.</EmptyState>
            ) : (
              <ul className="divide-y divide-border">
                {items.map((n) => {
                  const task = titles.get(n.taskId);
                  return (
                    <li key={n.id}>
                      <button type="button" onClick={() => openItem(n)} className={cn('flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-surface-2', !n.read && 'bg-accent-soft/40')}>
                        <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.read ? 'bg-transparent' : 'bg-accent')} aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm"><span className="font-medium">{actorLabel(n)}</span> {describeEvent(n.type)}{n.read ? '' : <span className="sr-only"> (unread)</span>}</span>
                          <span className="block truncate text-sm font-medium">{task ? `${task.projectKey}-${task.number} ${task.title}` : open ? 'Task' : ''}</span>
                          <span className="block text-xs text-muted">{formatRelative(n.createdAt)}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <LoadMore hasMore={Boolean(notifications.hasNextPage)} loading={notifications.isFetchingNextPage} onLoadMore={() => void notifications.fetchNextPage()} label="Older notifications" />
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
