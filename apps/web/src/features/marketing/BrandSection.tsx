import { ExternalLink, MoreHorizontal, Pencil, Plus } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import type { MarketingBrand, MarketingTask } from '@/api/contract';
import { useBrandTasks } from '@/api/marketing';
import { flattenPages } from '@/api/queries';
import { MarketingPriorityChip, MarketingStatusChip } from '@/design-system/badge';
import { Button, IconButton } from '@/design-system/button';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/design-system/menu';
import { EmptyState, ErrorState, LoadMore, Skeleton } from '@/design-system/states';
import { cellDate, cellProgress, ownerNames, safeHref } from './model';

/**
 * One brand group of the tracker (the owner's BRAND MATRIX sheet groups rows by brand). Wide containers get the
 * full spreadsheet columns in a horizontally scrollable, focusable region; narrow ones get cards.
 */
export function BrandSection({ brand, onAddTask, onEdit }: { brand: MarketingBrand; onAddTask: () => void; onEdit: () => void }) {
  const tasks = useBrandTasks(brand.id);
  const rows = flattenPages(tasks.data);
  const headingId = `brand-${brand.id}`;

  return (
    <section aria-labelledby={headingId} className="@container rounded-xl border border-border bg-surface">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 id={headingId} className="flex flex-wrap items-baseline gap-x-2 text-lg font-semibold">
            <span className="truncate">{brand.name}</span>{' '}
            <span className="font-mono text-sm font-medium text-muted">{brand.code}</span>
          </h2>
          <p className="text-sm text-muted">Managed by {brand.manager.name}</p>
        </div>
        {brand.canManage ? (
          <div className="flex items-center gap-1.5">
            <Button size="sm" onClick={onAddTask}><Plus aria-hidden="true" /> Add task</Button>
            <Menu>
              <MenuTrigger asChild><IconButton size="sm" label={`More actions for ${brand.name}`} icon={<MoreHorizontal />} /></MenuTrigger>
              <MenuContent>
                <MenuItem onSelect={onEdit}><Pencil aria-hidden="true" /> Edit brand…</MenuItem>
              </MenuContent>
            </Menu>
          </div>
        ) : null}
      </header>

      {tasks.isPending ? (
        <div className="flex flex-col gap-2 p-4" role="status" aria-label={`Loading ${brand.name} tasks`}>
          <Skeleton className="h-9" />
          <Skeleton className="h-9" />
        </div>
      ) : tasks.isError ? (
        <ErrorState compact error={tasks.error} onRetry={() => void tasks.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState compact title="No tasks yet" action={brand.canManage ? <Button size="sm" onClick={onAddTask}><Plus aria-hidden="true" /> Add task</Button> : undefined}>
          {brand.canManage ? 'Add the first task for this brand.' : 'There is nothing assigned to you in this brand.'}
        </EmptyState>
      ) : (
        <>
          <TrackerTable brand={brand} rows={rows} />
          <TrackerCards rows={rows} />
        </>
      )}
      <LoadMore hasMore={Boolean(tasks.hasNextPage)} loading={tasks.isFetchingNextPage} onLoadMore={() => void tasks.fetchNextPage()} label={`More ${brand.name} tasks`} />
    </section>
  );
}

/** `?task=` link that keeps every other search param (and the scroll position) of the tracker. */
function useTaskHref() {
  const [params] = useSearchParams();
  return (id: string) => {
    const next = new URLSearchParams(params);
    next.set('task', id);
    return `?${next.toString()}`;
  };
}

const th = 'h-9 whitespace-nowrap px-3 text-left font-medium';
const td = 'px-3 py-2 align-top';

function TrackerTable({ brand, rows }: { brand: MarketingBrand; rows: MarketingTask[] }) {
  const href = useTaskHref();
  return (
    <div className="relative hidden overflow-x-auto @4xl:block" role="region" aria-label={`${brand.name} tasks table`} tabIndex={0}>
      <table className="w-full min-w-[1280px] text-sm">
        <caption className="sr-only">{brand.name} tasks. Select a task code to open it.</caption>
        <thead className="border-b border-border bg-surface-2 text-xs text-muted">
          <tr>
            <th scope="col" className={`${th} sticky left-0 z-[1] bg-surface-2`}>Task ID</th>
            <th scope="col" className={th}>Task title</th>
            <th scope="col" className={th}>Task description</th>
            <th scope="col" className={th}>Assigned date</th>
            <th scope="col" className={th}>Deadline</th>
            <th scope="col" className={`${th} text-right`}>Current progress</th>
            <th scope="col" className={th}>Status</th>
            <th scope="col" className={th}>Priority</th>
            <th scope="col" className={th}>Assigned by</th>
            <th scope="col" className={th}>Assigned to / owner</th>
            <th scope="col" className={th}>Completion date</th>
            <th scope="col" className={th}>Remarks / latest update</th>
            <th scope="col" className={th}>Link</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((t) => {
            const link = safeHref(t.link);
            return (
              <tr key={t.id} className="hover:bg-surface-2/60">
                {/* The code stays pinned while the 13 columns scroll, so every row remains identifiable. */}
                <th scope="row" className={`${td} sticky left-0 z-[1] whitespace-nowrap bg-surface font-mono font-medium shadow-[1px_0_0_var(--color-border)]`}>
                  <Link to={href(t.id)} preventScrollReset className="rounded text-accent hover:underline" aria-label={`${t.taskCode} ${t.title}`}>{t.taskCode}</Link>
                </th>
                <td className={`${td} min-w-40 font-medium`}>{t.title}</td>
                <td className={`${td} min-w-56 max-w-80`}><span className="line-clamp-3 whitespace-pre-wrap">{t.description}</span></td>
                <td className={`${td} whitespace-nowrap`}>{cellDate(t.assignedDate)}</td>
                <td className={`${td} whitespace-nowrap`}>{cellDate(t.deadline)}</td>
                <td className={`${td} tabular whitespace-nowrap text-right`}><ProgressCell progress={t.progress} /></td>
                <td className={td}>{t.status ? <MarketingStatusChip status={t.status} /> : null}</td>
                <td className={td}>{t.priority ? <MarketingPriorityChip priority={t.priority} /> : null}</td>
                <td className={`${td} whitespace-nowrap`}>{t.assignedBy?.name ?? ''}</td>
                <td className={`${td} min-w-36`}>{ownerNames(t.owners)}</td>
                <td className={`${td} whitespace-nowrap`}>{cellDate(t.completionDate)}</td>
                <td className={`${td} min-w-56 max-w-80`}><span className="line-clamp-3 whitespace-pre-wrap">{t.remarks}</span></td>
                <td className={td}>
                  {link ? (
                    <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded text-accent hover:underline">
                      Open <ExternalLink className="size-3.5" aria-hidden="true" /><span className="sr-only"> link for {t.taskCode} (opens in a new tab)</span>
                    </a>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Text is the value; the bar is decorative. Null stays blank, an explicit 0% is shown. */
function ProgressCell({ progress }: { progress: number | null }) {
  if (progress === null) return null;
  return (
    <span className="inline-flex items-center justify-end gap-2">
      <span className="hidden h-1.5 w-12 overflow-hidden rounded-full bg-surface-3 @5xl:block" aria-hidden="true">
        <span className="block h-full rounded-full bg-accent" style={{ width: `${progress}%` }} />
      </span>
      {cellProgress(progress)}
    </span>
  );
}

function TrackerCards({ rows }: { rows: MarketingTask[] }) {
  const href = useTaskHref();
  return (
    <ul className="divide-y divide-border @4xl:hidden">
      {rows.map((t) => (
        <li key={t.id}>
          <Link to={href(t.id)} preventScrollReset className="flex flex-col gap-1.5 px-4 py-3 hover:bg-surface-2">
            <span className="flex items-baseline gap-2">
              <span className="font-mono text-sm text-muted">{t.taskCode}</span>
              <span className="min-w-0 flex-1 font-medium">{t.title}</span>
            </span>
            {t.status || t.priority || t.progress !== null ? (
              <span className="flex flex-wrap items-center gap-1.5">
                {t.status ? <MarketingStatusChip status={t.status} /> : null}
                {t.priority ? <MarketingPriorityChip priority={t.priority} /> : null}
                {t.progress !== null ? <span className="tabular text-sm">{cellProgress(t.progress)}</span> : null}
              </span>
            ) : null}
            <span className="flex flex-wrap gap-x-4 gap-y-0.5 text-sm text-muted">
              {t.deadline ? <span>Deadline {cellDate(t.deadline)}</span> : null}
              {t.owners.length ? <span>Owners: {ownerNames(t.owners)}</span> : null}
            </span>
            {t.remarks ? <span className="line-clamp-2 text-sm">{t.remarks}</span> : null}
          </Link>
        </li>
      ))}
    </ul>
  );
}
