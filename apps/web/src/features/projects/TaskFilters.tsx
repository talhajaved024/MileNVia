import { Search, X } from 'lucide-react';
import { useCatalog } from '@/api/lookups';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import type { Member, TaskSort, TaskState } from '@/api/contract';
import { flattenPages } from '@/api/queries';
import { useSprints } from '@/api/planning';
import type { TaskFilters } from '@/api/query-keys';
import { useIdentity } from '@/auth/session';
import { DateField } from '@/design-system/date-field';
import { ComboField } from '@/design-system/combo';
import { ChoiceField } from '@/design-system/choice';
import { catalogChoices, withNone } from '@/design-system/catalog-choices';
import { Button } from '@/design-system/button';
import { Input } from '@/design-system/field';
import { useDebouncedValue } from '@/lib/use-debounced-value';

type Key = 'q' | 'state' | 'assignee' | 'sprint' | 'from' | 'to' | 'sort';

/** Task filters persisted in the URL (shareable, survive reload) and passed to the server unchanged. */
export function useTaskFilters(options: { allowState?: boolean; allowSort?: boolean } = {}) {
  const [params, setParams] = useSearchParams();
  // Only codes the catalog offers reach the server; a stale or edited URL value is ignored.
  const catalog = useCatalog();
  const get = (k: Key) => params.get(k) ?? '';
  const state = get('state');
  const sort = get('sort');
  const filters: TaskFilters = useMemo(
    () => ({
      ...(params.get('q') ? { q: params.get('q') ?? '' } : {}),
      ...(options.allowState !== false && catalog.has('taskStates', state) ? { state: state as TaskState } : {}),
      ...(params.get('assignee') ? { assigneeId: params.get('assignee') ?? '' } : {}),
      ...(params.get('sprint') ? { sprintId: params.get('sprint') ?? '' } : {}),
      ...(params.get('from') ? { dueFrom: params.get('from') ?? '' } : {}),
      ...(params.get('to') ? { dueTo: params.get('to') ?? '' } : {}),
      ...(options.allowSort !== false && catalog.has('taskSorts', sort) ? { sort: sort as TaskSort } : {}),
    }),
    [params, state, sort, options.allowState, options.allowSort, catalog],
  );
  const set = (k: Key, value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(k, value);
        else next.delete(k);
        return next;
      },
      { replace: true, preventScrollReset: true },
    );
  const clear = () =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        (['q', 'state', 'assignee', 'sprint', 'from', 'to', 'sort'] as Key[]).forEach((k) => next.delete(k));
        return next;
      },
      { replace: true, preventScrollReset: true },
    );
  const active = Object.keys(filters).filter((k) => k !== 'sort').length;
  return { filters, get, set, clear, active };
}

export function FilterBar({
  projectId,
  members,
  controls,
  show = { state: true, sort: true, due: true },
}: {
  projectId: string;
  members: Member[];
  controls: ReturnType<typeof useTaskFilters>;
  show?: { state?: boolean; sort?: boolean; due?: boolean };
}) {
  const identity = useIdentity();
  const catalog = useCatalog();
  const sprints = useSprints(projectId);
  const [query, setQuery] = useState(controls.get('q'));
  const debounced = useDebouncedValue(query.trim(), 250);
  const { set, get } = controls;
  const current = get('q');
  useEffect(() => {
    if (debounced !== current) set('q', debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to the debounced input
  }, [debounced]);

  return (
    <div className="flex flex-wrap items-end gap-2" role="search" aria-label="Filter tasks">
      <div className="relative min-w-48 flex-1 sm:max-w-64">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
        <Input aria-label="Search tasks" placeholder="Search tasks…" value={query} maxLength={80} onChange={(e) => setQuery(e.target.value)} className="h-8 pl-8" />
      </div>
      {show.state ? (
        <ChoiceField label="Status" hideLabel size="sm" triggerClassName="min-w-36" options={withNone('All statuses', catalogChoices(catalog, 'taskStates'))} value={get('state')} onChange={(v) => set('state', v)} />
      ) : null}
      <ComboField label="Assignee" hideLabel size="sm" className="w-44" value={get('assignee')} onChange={(v) => set('assignee', v)}
        options={[{ id: '', label: 'Anyone' }, { id: identity.id, label: 'Me' }, ...members.filter((m) => m.id !== identity.id && catalog.canBeAssignee(m.role)).map((m) => ({ id: m.id, label: m.name }))]} />
      <ChoiceField label="Sprint" hideLabel size="sm" triggerClassName="min-w-36" value={get('sprint')} onChange={(v) => set('sprint', v)}
        options={withNone('Any sprint', flattenPages(sprints.data).map((s) => ({ id: s.id, label: `${s.name}${s.state === 'active' ? ` (${catalog.label('sprintStates', s.state)})` : ''}` })))} />
      {show.due ? (
        <>
          <DateField label="Due from" hideLabel size="sm" value={get('from')} max={get('to') || undefined} onChange={(v) => set('from', v)} />
          <DateField label="Due to" hideLabel size="sm" value={get('to')} min={get('from') || undefined} onChange={(v) => set('to', v)} />
        </>
      ) : null}
      {show.sort ? (
        <ChoiceField label="Sort" hideLabel size="sm" valuePrefix="Sort: " triggerClassName="min-w-36" options={withNone('Default order', catalogChoices(catalog, 'taskSorts'))} value={get('sort')} onChange={(v) => set('sort', v)} />
      ) : null}
      {controls.active > 0 || get('sort') ? (
        <Button size="sm" variant="ghost" onClick={() => { setQuery(''); controls.clear(); }}><X aria-hidden="true" /> Clear</Button>
      ) : null}
    </div>
  );
}
