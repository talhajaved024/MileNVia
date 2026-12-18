import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCatalog, stateGroup } from '@/api/lookups';
import { useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { Task } from '@/api/contract';
import { flattenPages, useMembers, useTasks } from '@/api/queries';
import type { TaskFilters } from '@/api/query-keys';
import { stateLook } from '@/design-system/badge';
import { Button, IconButton } from '@/design-system/button';
import { EmptyState, ErrorState, Skeleton } from '@/design-system/states';
import { cn } from '@/lib/cn';
import { addDays, addMonths, diffDays, isOverdue, monthGrid, startOfWeek, todayIn } from '@/lib/dates';
import { formatDate } from '@/lib/format';
import { useTaskHref } from '../tasks/shared';
import { useProjectContext } from './ProjectHub';
import { FilterBar, useTaskFilters } from './TaskFilters';

/** ISO weekday code (1 = Monday … 7 = Sunday) of a YYYY-MM-DD date, the catalog's `weekdays` key. */
const isoWeekday = (day: string) => String(((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7) + 1);
const MAX_PAGES = 10;

/** Every task matching the filters inside a date window (pages fetched until exhausted, bounded). */
function useWindowTasks(projectId: string, filters: TaskFilters) {
  const query = useTasks(projectId, filters, { limit: 100 });
  const pages = query.data?.pages.length ?? 0;
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && pages < MAX_PAGES) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, pages, fetchNextPage]);
  return { query, items: flattenPages(query.data), truncated: Boolean(hasNextPage) && pages >= MAX_PAGES };
}

function useParam(name: string, fallback: string, valid: (v: string) => boolean) {
  const [params, setParams] = useSearchParams();
  const raw = params.get(name) ?? '';
  const value = valid(raw) ? raw : fallback;
  const set = (next: string | null) =>
    setParams((prev) => {
      const n = new URLSearchParams(prev);
      if (next) n.set(name, next);
      else n.delete(name);
      return n;
    }, { replace: true, preventScrollReset: true });
  return [value, set] as const;
}

function TaskChip({ task, projectKey, today, href }: { task: Task; projectKey: string; today: string; href: string }) {
  const overdue = isOverdue(task.dueDate, task.state, today);
  const done = task.state === 'done' || task.state === 'cancelled';
  const Icon = stateLook(task.state).icon;
  const catalog = useCatalog();
  return (
    <Link
      to={href}
      preventScrollReset
      className={cn(
        'flex min-w-0 items-center gap-1 rounded px-1.5 py-0.5 text-xs hover:bg-surface-3',
        overdue ? 'bg-danger-soft text-danger' : 'bg-surface-2',
        done && 'text-muted line-through',
      )}
    >
      <Icon className="size-3 shrink-0" aria-hidden="true" />
      <span className="sr-only">{projectKey}-{task.number}, {catalog.label(stateGroup(task.board), task.state)}{overdue ? ', overdue' : ''}: </span>
      <span className="truncate">{task.title}</span>
    </Link>
  );
}

/** Month calendar of tasks by due date (FE-S2-CALENDAR). Narrow containers get an agenda list instead. */
export function ProjectCalendar() {
  const { project } = useProjectContext();
  const today = todayIn(project.timezone);
  const [month, setMonth] = useParam('month', today.slice(0, 7), (v) => /^\d{4}-\d{2}$/.test(v));
  const [day, setDay] = useParam('day', '', (v) => /^\d{4}-\d{2}-\d{2}$/.test(v));
  const controls = useTaskFilters({ allowSort: false });
  const members = useMembers(project.id);
  const people = useMemo(() => flattenPages(members.data), [members.data]);
  const catalog = useCatalog();
  const grid = useMemo(() => monthGrid(`${month}-01`), [month]);
  const first = grid[0] ?? `${month}-01`;
  const last = grid[grid.length - 1] ?? `${month}-28`;
  const filters: TaskFilters = { ...controls.filters, dueFrom: first, dueTo: last, sort: 'due' };
  const { query, items, truncated } = useWindowTasks(project.id, filters);
  const href = useTaskHref();
  const byDay = useMemo(() => {
    const m = new Map<string, Task[]>();
    for (const t of items) if (t.dueDate) m.set(t.dueDate, [...(m.get(t.dueDate) ?? []), t]);
    return m;
  }, [items]);
  const label = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
  const go = (delta: number) => { setDay(null); setMonth(addMonths(`${month}-01`, delta).slice(0, 7)); };
  const agendaDays = [...byDay.keys()].filter((d) => d.startsWith(month)).sort();
  const selected = day && byDay.get(day);

  return (
    <div className="@container flex flex-col gap-3 p-4 md:p-6">
      <FilterBar projectId={project.id} members={people} controls={controls} show={{ state: true, sort: false, due: false }} />
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="min-w-40 text-lg font-semibold" aria-live="polite">{label}</h2>
        <IconButton label="Previous month" icon={<ChevronLeft />} onClick={() => go(-1)} />
        <IconButton label="Next month" icon={<ChevronRight />} onClick={() => go(1)} />
        <Button size="sm" onClick={() => { setDay(null); setMonth(today.slice(0, 7)); }} disabled={month === today.slice(0, 7)}>Today</Button>
        <span className="ml-auto text-sm text-muted">
          {query.isFetching ? 'Loading…' : `${items.length} task${items.length === 1 ? '' : 's'} due`}
          {truncated ? ' (showing the first 1,000; narrow the filters)' : ''}
        </span>
      </div>
      {query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : query.isPending ? (
        <Skeleton className="h-96" />
      ) : (
        <>
          <table className="hidden w-full table-fixed border-collapse overflow-hidden rounded-xl border border-border bg-surface @3xl:table">
            <caption className="sr-only">Tasks due in {label}</caption>
            <thead>
              <tr>{grid.slice(0, 7).map((d) => <th key={d} scope="col" className="border-b border-border bg-surface-2 py-1.5 text-xs font-medium text-muted">{catalog.label('weekdays', isoWeekday(d))}</th>)}</tr>
            </thead>
            <tbody>
              {Array.from({ length: 6 }, (_, w) => (
                <tr key={w}>
                  {grid.slice(w * 7, w * 7 + 7).map((d) => {
                    const tasks = byDay.get(d) ?? [];
                    const outside = !d.startsWith(month);
                    const isToday = d === today;
                    return (
                      <td key={d} className={cn('h-28 border border-border p-1 align-top', outside && 'bg-surface-2/50')}>
                        <div className="flex items-center justify-between px-1">
                          <span className={cn('tabular text-xs', outside ? 'text-muted' : 'font-medium', isToday && 'rounded-full bg-accent px-1.5 text-accent-ink')}>
                            {Number(d.slice(8))}{isToday ? <span className="sr-only"> (today)</span> : null}
                          </span>
                        </div>
                        <ul className="mt-1 flex flex-col gap-0.5">
                          {tasks.slice(0, 3).map((t) => <li key={t.id}><TaskChip task={t} projectKey={project.key} today={today} href={href(t.id)} /></li>)}
                        </ul>
                        {tasks.length > 3 ? (
                          <button type="button" className="mt-0.5 rounded px-1.5 text-xs font-medium text-accent hover:underline" onClick={() => setDay(d)} aria-label={`Show all ${tasks.length} tasks due ${formatDate(d)}`}>
                            +{tasks.length - 3} more
                          </button>
                        ) : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {selected ? (
            <section aria-labelledby="day-heading" className="hidden rounded-xl border border-border bg-surface p-3 @3xl:block">
              <div className="flex items-center justify-between">
                <h3 id="day-heading" className="text-sm font-semibold">Due {formatDate(day)}</h3>
                <Button size="sm" variant="ghost" onClick={() => setDay(null)}>Close</Button>
              </div>
              <ul className="mt-2 grid gap-1 sm:grid-cols-2">{selected.map((t) => <li key={t.id}><TaskChip task={t} projectKey={project.key} today={today} href={href(t.id)} /></li>)}</ul>
            </section>
          ) : null}
          <div className="@3xl:hidden">
            {agendaDays.length === 0 ? (
              <EmptyState title="Nothing due this month">Tasks with a due date in {label} appear here.</EmptyState>
            ) : (
              <ol className="flex flex-col gap-3">
                {agendaDays.map((d) => (
                  <li key={d}>
                    <h3 className={cn('mb-1 text-sm font-semibold', d === today && 'text-accent')}>{formatDate(d, { weekday: 'short', month: 'short', day: 'numeric' })}{d === today ? ' · Today' : ''}</h3>
                    <ul className="flex flex-col gap-1">{(byDay.get(d) ?? []).map((t) => <li key={t.id}><TaskChip task={t} projectKey={project.key} today={today} href={href(t.id)} /></li>)}</ul>
                  </li>
                ))}
              </ol>
            )}
          </div>
          <p className="text-xs text-muted">Tasks without a due date are not shown. Overdue is evaluated in the project timezone ({project.timezone}).</p>
        </>
      )}
    </div>
  );
}

const DAY_PX = 28;
const SPAN_DAYS = 42;

/** Gantt-style timeline of start → due bars over a six-week window (FE-S2-TIMELINE). */
export function ProjectTimeline() {
  const catalog = useCatalog();
  const { project } = useProjectContext();
  const today = todayIn(project.timezone);
  const [start, setStart] = useParam('from', startOfWeek(addDays(today, -7)), (v) => /^\d{4}-\d{2}-\d{2}$/.test(v));
  const windowStart = startOfWeek(start);
  const windowEnd = addDays(windowStart, SPAN_DAYS - 1);
  const controls = useTaskFilters({ allowSort: false });
  const members = useMembers(project.id);
  const people = useMemo(() => flattenPages(members.data), [members.data]);
  const base = { ...controls.filters };
  delete base.dueFrom;
  delete base.dueTo;
  // Tasks due inside the window or later (their bars may start inside the window); the server caps ranges at 366 days.
  const { query, items, truncated } = useWindowTasks(project.id, { ...base, dueFrom: windowStart, dueTo: addDays(windowStart, 366), sort: 'due' });
  const href = useTaskHref();
  const rows = items
    .map((t) => ({ t, from: t.startDate && t.startDate <= (t.dueDate ?? t.startDate) ? t.startDate : (t.dueDate ?? ''), to: t.dueDate ?? '' }))
    .filter((r) => r.to && r.from <= windowEnd && r.to >= windowStart)
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.t.number - b.t.number));
  const weeks = Array.from({ length: SPAN_DAYS / 7 }, (_, i) => addDays(windowStart, i * 7));
  const todayOffset = diffDays(windowStart, today);
  const width = SPAN_DAYS * DAY_PX;
  const rangeLabel = `${formatDate(windowStart, { month: 'short', day: 'numeric' })} – ${formatDate(windowEnd, { month: 'short', day: 'numeric', year: 'numeric' })}`;

  return (
    <div className="flex flex-col gap-3 p-4 md:p-6">
      <FilterBar projectId={project.id} members={people} controls={controls} show={{ state: true, sort: false, due: false }} />
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold" aria-live="polite">{rangeLabel}</h2>
        <IconButton label="Earlier" icon={<ChevronLeft />} onClick={() => setStart(addDays(windowStart, -14))} />
        <IconButton label="Later" icon={<ChevronRight />} onClick={() => setStart(addDays(windowStart, 14))} />
        <Button size="sm" onClick={() => setStart(null)}>Today</Button>
        <span className="ml-auto text-sm text-muted">{query.isFetching ? 'Loading…' : `${rows.length} scheduled task${rows.length === 1 ? '' : 's'}`}{truncated ? ' (partial; narrow the filters)' : ''}</span>
      </div>
      {query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : query.isPending ? (
        <Skeleton className="h-72" />
      ) : rows.length === 0 ? (
        <EmptyState title="No scheduled tasks in this window">Give tasks a start and due date to see them here.</EmptyState>
      ) : (
        <div className="relative overflow-x-auto overscroll-x-contain rounded-xl border border-border bg-surface" role="region" aria-label={`Timeline ${rangeLabel}`} tabIndex={0}>
          <div className="grid" style={{ gridTemplateColumns: `minmax(180px, 240px) ${width}px` }}>
            <div className="sticky left-0 z-10 border-b border-r border-border bg-surface-2 px-3 py-2 text-xs font-medium text-muted">Task</div>
            <div className="relative flex border-b border-border bg-surface-2" aria-hidden="true">
              {weeks.map((w) => <div key={w} className="border-l border-border px-2 py-2 text-xs font-medium text-muted" style={{ width: 7 * DAY_PX }}>{formatDate(w, { month: 'short', day: 'numeric' })}</div>)}
            </div>
            {rows.map(({ t, from, to }) => {
              const left = Math.max(0, diffDays(windowStart, from));
              const right = Math.min(SPAN_DAYS - 1, diffDays(windowStart, to));
              const overdue = isOverdue(t.dueDate, t.state, today);
              const done = t.state === 'done' || t.state === 'cancelled';
              const dates = from === to ? `due ${formatDate(to)}` : `${formatDate(from)} to ${formatDate(to)}`;
              return (
                <div key={t.id} className="contents">
                  <div className="sticky left-0 z-10 truncate border-b border-r border-border bg-surface px-3 py-2 text-sm">
                    <span className="font-mono text-xs text-muted">{project.key}-{t.number}</span> {t.title}
                  </div>
                  <div className="relative border-b border-border" style={{ backgroundImage: `repeating-linear-gradient(to right, transparent 0 ${7 * DAY_PX - 1}px, var(--border) ${7 * DAY_PX - 1}px ${7 * DAY_PX}px)` }}>
                    {todayOffset >= 0 && todayOffset < SPAN_DAYS ? <span aria-hidden="true" className="absolute inset-y-0 w-0.5 bg-danger/50" style={{ left: todayOffset * DAY_PX + DAY_PX / 2 }} /> : null}
                    <Link
                      to={href(t.id)}
                      preventScrollReset
                      aria-label={`${project.key}-${t.number} ${t.title}, ${dates}, ${catalog.label(stateGroup(t.board), t.state)}${overdue ? ', overdue' : ''}`}
                      className={cn(
                        'absolute top-1.5 flex h-6 items-center overflow-hidden rounded-md border px-2 text-xs font-medium hover:shadow-md',
                        overdue ? 'border-danger/50 bg-danger-soft text-danger' : done ? 'border-success/40 bg-success-soft text-ink' : 'border-accent/40 bg-accent-soft text-accent-soft-ink',
                      )}
                      style={{ left: left * DAY_PX + 2, width: Math.max(DAY_PX - 4, (right - left + 1) * DAY_PX - 4) }}
                    >
                      <span className="truncate" aria-hidden="true">{t.title}</span>
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
          {todayOffset >= 0 && todayOffset < SPAN_DAYS ? <span className="sr-only">Today is {formatDate(today)}.</span> : null}
        </div>
      )}
      <p className="text-xs text-muted">Bars run from the start date (or the due date when no start is set) to the due date.</p>
    </div>
  );
}
