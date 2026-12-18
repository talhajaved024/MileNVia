import { type UseInfiniteQueryResult, type InfiniteData, useQueries } from '@tanstack/react-query';
import { type Catalog, useCatalog } from '@/api/lookups';
import { Bell, BellOff } from 'lucide-react';
import { Popover } from 'radix-ui';
import { type ReactNode, useId, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useNotifications, useReadNotification } from '@/api/account';
import { api } from '@/api/client';
import type { MarketingNotification, Notification } from '@/api/contract';
import { useFallbackInterval, useLiveState } from '@/api/live';
import { useMarketingNotifications, useReadMarketingNotification } from '@/api/marketing';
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

/** What happened to a marketing task or brand (contract 0.14.0), as a verb phrase after the actor's name. */
export function describeMarketingEvent(n: Pick<MarketingNotification, 'type' | 'status'>, catalog: Catalog): string {
  switch (n.type) {
    case 'task_created':
      return 'created a task';
    case 'task_assigned':
      return 'changed who owns a task';
    case 'status_changed':
      return n.status ? `moved a task to ${catalog.label('marketingStatuses', n.status)}` : 'cleared the status of a task';
    case 'task_updated':
      return 'updated a task';
    case 'task_deleted':
      return 'deleted a task';
    case 'brand_assigned':
      return 'made you the manager of a brand';
  }
}

const LIVE_COPY ={ live: 'Live updates on', connecting: 'Connecting to live updates…', polling: 'Live updates unavailable; refreshing every minute' } as const;

type Department = 'software' | 'marketing';
type Feed<T> = UseInfiniteQueryResult<InfiniteData<{ items: T[]; hasMore: boolean; nextCursor: string | null }>>;

function FeedState<T>({ feed, items, empty, children }: { feed: Feed<T>; items: T[]; empty: string; children: ReactNode }) {
  if (feed.isPending) return <div className="flex flex-col gap-2 p-4"><Skeleton className="h-10" /><Skeleton className="h-10" /></div>;
  if (feed.isError) return <ErrorState compact error={feed.error} onRetry={() => void feed.refetch()} />;
  if (items.length === 0) return <EmptyState compact title="You're all caught up" icon={<BellOff />}>{empty}</EmptyState>;
  return <>{children}</>;
}

function Row({ unread, onClick, line1, line2, when }: { unread: boolean; onClick: () => void; line1: ReactNode; line2: ReactNode; when: number }) {
  return (
    <li>
      <button type="button" onClick={onClick} className={cn('flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-surface-2', unread && 'bg-accent-soft/40')}>
        <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', unread ? 'bg-accent' : 'bg-transparent')} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm">{line1}{unread ? <span className="sr-only"> (unread)</span> : ''}</span>
          <span className="block truncate text-sm font-medium">{line2}</span>
          <span className="block text-xs text-muted">{formatRelative(when)}</span>
        </span>
      </button>
    </li>
  );
}

/** Software task notifications; task titles resolve through the (visibility-scoped) task API while the menu is open. */
function SoftwareFeed({ feed, items, open, onOpen }: { feed: Feed<Notification>; items: Notification[]; open: boolean; onOpen: (n: Notification) => void }) {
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
  return (
    <FeedState feed={feed} items={items} empty="Updates on tasks you own, review or watch appear here.">
      <ul className="divide-y divide-border">
        {items.map((n) => {
          const task = titles.get(n.taskId);
          return (
            <Row
              key={n.id}
              unread={!n.read}
              onClick={() => onOpen(n)}
              line1={<><span className="font-medium">{actorLabel(n)}</span> {describeEvent(n.type)}</>}
              line2={task ? `${task.projectKey}-${task.number} ${task.title}` : open ? 'Task' : ''}
              when={n.createdAt}
            />
          );
        })}
      </ul>
    </FeedState>
  );
}

/** Marketing tracker notifications (0.14.0): the server sends the task code, title and brand with each item. */
function MarketingFeed({ feed, items, onOpen }: { feed: Feed<MarketingNotification>; items: MarketingNotification[]; onOpen: (n: MarketingNotification) => void }) {
  const catalog = useCatalog();
  return (
    <FeedState feed={feed} items={items} empty="Updates on marketing tasks you own, created or manage appear here.">
      <ul className="divide-y divide-border">
        {items.map((n) => (
          <Row
            key={n.id}
            unread={!n.read}
            onClick={() => onOpen(n)}
            line1={<><span className="font-medium">{actorLabel(n)}</span> {describeMarketingEvent(n, catalog)}</>}
            line2={n.taskCode ? `${n.taskCode} ${n.taskTitle ?? ''} · ${n.brandName}` : n.brandName}
            when={n.createdAt}
          />
        ))}
      </ul>
    </FeedState>
  );
}

/**
 * Notification inbox: one bell with the unread total. Each department has its own inbox and the two never mix: a
 * software account sees task notifications, a marketing account sees tracker notifications, and the CEO switches
 * between the two with tabs (opening on the workspace they are in). Opening an item marks it read.
 */
export function NotificationsMenu({ software = true, marketingUserId = null }: { software?: boolean; marketingUserId?: string | null }) {
  const marketing = marketingUserId !== null;
  const both = software && marketing;
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Department>(software ? 'software' : 'marketing');
  const headingId = useId();
  const tabsId = useId();
  const live = useLiveState();
  const fallback = useFallbackInterval(60_000);
  const location = useLocation();
  const navigate = useNavigate();

  const softwareFeed = useNotifications(software, fallback);
  const marketingFeed = useMarketingNotifications(marketingUserId, fallback);
  const readSoftware = useReadNotification();
  const readMarketing = useReadMarketingNotification(marketingUserId ?? '');
  const softwareItems = software ? flattenPages(softwareFeed.data) : [];
  const marketingItems = marketing ? flattenPages(marketingFeed.data) : [];
  const softwareUnread = softwareItems.filter((n) => !n.read).length;
  const marketingUnread = marketingItems.filter((n) => !n.read).length;
  const unread = softwareUnread + marketingUnread;
  // The visible badge text is part of the accessible name (WCAG 2.5.3 label in name).
  const shown = unread > 99 ? '99+' : String(unread);
  const current: Department = both ? tab : software ? 'software' : 'marketing';

  const onOpenChange = (next: boolean) => {
    if (next && both) setTab(location.pathname.startsWith('/marketing') ? 'marketing' : 'software');
    setOpen(next);
  };
  const openSoftware = (n: Notification) => {
    if (!n.read) readSoftware.mutate(n.id);
    setOpen(false);
    navigate(`/tasks/${n.taskId}`);
  };
  const openMarketing = (n: MarketingNotification) => {
    if (!n.read) readMarketing.mutate(n.id);
    setOpen(false);
    // A deleted task, or one the person no longer owns, has no link: the tracker itself is the destination.
    navigate(n.taskId ? `/marketing?task=${encodeURIComponent(n.taskId)}` : '/marketing');
  };
  const tabButton = (department: Department, label: string, count: number) => (
    <button
      type="button"
      role="tab"
      id={`${tabsId}-${department}`}
      aria-selected={current === department}
      aria-controls={`${tabsId}-panel`}
      onClick={() => setTab(department)}
      className={cn('flex h-9 flex-1 items-center justify-center gap-1.5 border-b-2 text-sm font-medium', current === department ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink')}
    >
      {label}
      {count ? <span className="tabular rounded-full bg-accent-soft px-1.5 text-xs">{count > 99 ? '99+' : count}<span className="sr-only"> unread</span></span> : null}
    </button>
  );

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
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
          {both ? (
            <div role="tablist" aria-label="Department" className="flex shrink-0 border-b border-border px-2">
              {tabButton('software', 'Software', softwareUnread)}
              {tabButton('marketing', 'Marketing', marketingUnread)}
            </div>
          ) : null}
          <div
            id={`${tabsId}-panel`}
            role={both ? 'tabpanel' : undefined}
            aria-labelledby={both ? `${tabsId}-${current}` : undefined}
            className="min-h-0 flex-1 overflow-y-auto"
          >
            {current === 'software' ? (
              <>
                <SoftwareFeed feed={softwareFeed} items={softwareItems} open={open} onOpen={openSoftware} />
                <LoadMore hasMore={Boolean(softwareFeed.hasNextPage)} loading={softwareFeed.isFetchingNextPage} onLoadMore={() => void softwareFeed.fetchNextPage()} label="Older notifications" />
              </>
            ) : (
              <>
                <MarketingFeed feed={marketingFeed} items={marketingItems} onOpen={openMarketing} />
                <LoadMore hasMore={Boolean(marketingFeed.hasNextPage)} loading={marketingFeed.isFetchingNextPage} onLoadMore={() => void marketingFeed.fetchNextPage()} label="Older notifications" />
              </>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
