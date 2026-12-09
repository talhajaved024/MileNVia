import { SquareCheckBig, X } from 'lucide-react';
import { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { useReviewQueue } from '@/api/account';
import { TASK_STATES, type Task, type TaskSort, type TaskState } from '@/api/contract';
import { flattenPages, useMyWork } from '@/api/queries';
import type { MyWorkFilters } from '@/api/query-keys';
import { STATE_META } from '@/design-system/badge';
import { Button } from '@/design-system/button';
import { Input, Select } from '@/design-system/field';
import { PageHeader, Panel } from '@/design-system/page';
import { EmptyState, ErrorState, ListSkeleton, LoadMore } from '@/design-system/states';
import { TaskDrawer } from '../tasks/TaskDrawer';
import { TaskRows } from './MyWorkList';

const ORDER: TaskState[] = ['review', 'active', 'todo', 'backlog', 'done', 'cancelled'];
const SORTS: Partial<Record<TaskSort, string>> = { due: 'Due date', updated: 'Recently updated', number: 'Number' };

/** My Work: review queue (/me/reviews) and assigned work (/me/work) with URL-persisted server filters. */
export function MyWorkPage() {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const filters: MyWorkFilters = useMemo(() => {
    const state = params.get('state') ?? '';
    const sort = params.get('sort') ?? '';
    return {
      ...(TASK_STATES.includes(state as TaskState) ? { state: state as TaskState } : {}),
      ...(params.get('from') ? { dueFrom: params.get('from') ?? '' } : {}),
      ...(params.get('to') ? { dueTo: params.get('to') ?? '' } : {}),
      ...(sort in SORTS ? { sort: sort as TaskSort } : {}),
    };
  }, [params]);
  const set = (k: string, v: string) => setParams((prev) => { const n = new URLSearchParams(prev); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const filtered = Boolean(filters.state || filters.dueFrom || filters.dueTo);
  const work = useMyWork(filters);
  const reviews = useReviewQueue();
  const reviewItems = flattenPages(reviews.data);
  const items = flattenPages(work.data);
  const groups = useMemo(() => {
    if (filters.sort) return [['all', items] as const];
    const map = new Map<TaskState, Task[]>(TASK_STATES.map((s) => [s, []]));
    for (const t of items) map.get(t.state)?.push(t);
    return ORDER.map((s) => [s, map.get(s) ?? []] as const).filter(([, list]) => list.length > 0);
  }, [items, filters.sort]);

  return (
    <>
      <PageHeader title="My Work" description="Tasks assigned to you or waiting for your review, across your projects." />
      <div className="flex flex-col gap-4 p-4 md:p-6">
        <div className="flex flex-wrap items-end gap-2" role="search" aria-label="Filter my work">
          <Select aria-label="Status" className="h-8 w-auto text-sm" value={get('state')} onChange={(e) => set('state', e.target.value)}>
            <option value="">All statuses</option>
            {TASK_STATES.map((s) => <option key={s} value={s}>{STATE_META[s].label}</option>)}
          </Select>
          <Input type="date" aria-label="Due from" className="h-8 w-auto text-sm" value={get('from')} onChange={(e) => set('from', e.target.value)} />
          <Input type="date" aria-label="Due to" className="h-8 w-auto text-sm" value={get('to')} min={get('from') || undefined} onChange={(e) => set('to', e.target.value)} />
          <Select aria-label="Sort" className="h-8 w-auto text-sm" value={get('sort')} onChange={(e) => set('sort', e.target.value)}>
            <option value="">Group by status</option>
            {(Object.keys(SORTS) as TaskSort[]).map((s) => <option key={s} value={s}>Sort: {SORTS[s]}</option>)}
          </Select>
          {filtered || filters.sort ? <Button size="sm" variant="ghost" onClick={() => setParams(new URLSearchParams(), { replace: true })}><X aria-hidden="true" /> Clear</Button> : null}
        </div>
        {reviews.isError ? (
          <Panel title="Review requests"><ErrorState compact error={reviews.error} onRetry={() => void reviews.refetch()} /></Panel>
        ) : reviewItems.length > 0 ? (
          <Panel title={`Review requests · ${reviewItems.length}${reviews.hasNextPage ? '+' : ''}`}>
            <TaskRows tasks={reviewItems} />
            <LoadMore hasMore={Boolean(reviews.hasNextPage)} loading={reviews.isFetchingNextPage} onLoadMore={() => void reviews.fetchNextPage()} label="More review requests" />
          </Panel>
        ) : null}
        {work.isPending ? (
          <Panel><ListSkeleton label="Loading your work" /></Panel>
        ) : work.isError ? (
          <Panel><ErrorState error={work.error} onRetry={() => void work.refetch()} /></Panel>
        ) : items.length === 0 ? (
          <Panel>
            {filtered ? (
              <EmptyState title="No matching tasks" action={<Button onClick={() => setParams(new URLSearchParams(), { replace: true })}>Clear filters</Button>}>Try a different status or date range.</EmptyState>
            ) : (
              <EmptyState icon={<SquareCheckBig aria-hidden="true" />} title="Nothing on your plate">Tasks assigned to you will appear here.</EmptyState>
            )}
          </Panel>
        ) : (
          groups.map(([state, list]) => (
            <Panel key={state} title={state === 'all' ? `Your tasks · ${list.length}${work.hasNextPage ? '+' : ''}` : `${STATE_META[state].label} · ${list.length}`}>
              <TaskRows tasks={list} />
            </Panel>
          ))
        )}
        <LoadMore hasMore={Boolean(work.hasNextPage)} loading={work.isFetchingNextPage} onLoadMore={() => void work.fetchNextPage()} label="Load more tasks" />
      </div>
      <TaskDrawer />
    </>
  );
}
