import { SquareCheckBig, X } from 'lucide-react';
import { useCatalog } from '@/api/lookups';
import { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { useReviewQueue } from '@/api/account';
import type { Task, TaskSort, TaskState } from '@/api/contract';
import { flattenPages, useMyWork } from '@/api/queries';
import type { MyWorkFilters } from '@/api/query-keys';
import { DateField } from '@/design-system/date-field';
import { ChoiceField } from '@/design-system/choice';
import { catalogChoices, withNone } from '@/design-system/catalog-choices';
import { Button } from '@/design-system/button';
import { PageHeader, Panel } from '@/design-system/page';
import { EmptyState, ErrorState, ListSkeleton, LoadMore } from '@/design-system/states';
import { TaskDrawer } from '../tasks/TaskDrawer';
import { TaskRows } from './MyWorkList';


/**
 * My Work: review queue (/me/reviews) and assigned work (/me/work) with URL-persisted server filters. Statuses, their
 * grouping order and the sorts come from the catalog (`myWorkStates`, `myWorkSorts`); only offered codes reach the server.
 */
export function MyWorkPage() {
  const [params, setParams] = useSearchParams();
  const catalog = useCatalog();
  const get = (k: string) => params.get(k) ?? '';
  const filters: MyWorkFilters = useMemo(() => {
    const state = params.get('state') ?? '';
    const sort = params.get('sort') ?? '';
    return {
      ...(catalog.has('myWorkStates', state) ? { state: state as TaskState } : {}),
      ...(params.get('from') ? { dueFrom: params.get('from') ?? '' } : {}),
      ...(params.get('to') ? { dueTo: params.get('to') ?? '' } : {}),
      ...(catalog.has('myWorkSorts', sort) ? { sort: sort as TaskSort } : {}),
    };
  }, [params, catalog]);
  const set = (k: string, v: string) => setParams((prev) => { const n = new URLSearchParams(prev); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const filtered = Boolean(filters.state || filters.dueFrom || filters.dueTo);
  const work = useMyWork(filters);
  const reviews = useReviewQueue();
  const reviewItems = flattenPages(reviews.data);
  const items = flattenPages(work.data);
  const groups = useMemo(() => {
    if (filters.sort) return [['all', items] as const];
    const map = new Map<TaskState, Task[]>();
    for (const t of items) map.set(t.state, [...(map.get(t.state) ?? []), t]);
    return catalog.sorted('myWorkStates', [...map.keys()]).map((s) => [s, map.get(s) ?? []] as const);
  }, [items, filters.sort, catalog]);

  return (
    <>
      <PageHeader title="My Work" description="Tasks assigned to you or waiting for your review, across your projects." />
      <div className="flex flex-col gap-4 p-4 md:p-6">
        <div className="flex flex-wrap items-end gap-2" role="search" aria-label="Filter my work">
          <ChoiceField label="Status" hideLabel size="sm" triggerClassName="min-w-36" options={withNone('All statuses', catalogChoices(catalog, 'myWorkStates'))} value={get('state')} onChange={(v) => set('state', v)} />
          <DateField label="Due from" hideLabel size="sm" value={get('from')} max={get('to') || undefined} onChange={(v) => set('from', v)} />
          <DateField label="Due to" hideLabel size="sm" value={get('to')} min={get('from') || undefined} onChange={(v) => set('to', v)} />
          <ChoiceField label="Sort" hideLabel size="sm" triggerClassName="min-w-36" value={get('sort')} onChange={(v) => set('sort', v)}
            options={withNone('Group by status', catalog.options('myWorkSorts').map((s) => ({ id: s.code, label: `Sort: ${s.label}` })))} />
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
            <Panel key={state} title={state === 'all' ? `Your tasks · ${list.length}${work.hasNextPage ? '+' : ''}` : `${catalog.label('taskStates', state)} · ${list.length}`}>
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
