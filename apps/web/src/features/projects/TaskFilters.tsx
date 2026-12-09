import { Search, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { type Member, TASK_STATES, type TaskSort, type TaskState } from '@/api/contract';
import { flattenPages } from '@/api/queries';
import { useSprints } from '@/api/planning';
import type { TaskFilters } from '@/api/query-keys';
import { useIdentity } from '@/auth/session';
import { STATE_META } from '@/design-system/badge';
import { Button } from '@/design-system/button';
import { Input, Select } from '@/design-system/field';
import { useDebouncedValue } from '@/lib/use-debounced-value';

const SORTS: Record<TaskSort, string> = { rank: 'Rank', number: 'Number', updated: 'Recently updated', due: 'Due date' };
type Key = 'q' | 'state' | 'assignee' | 'sprint' | 'from' | 'to' | 'sort';

/** Task filters persisted in the URL (shareable, survive reload) and passed to the server unchanged. */
export function useTaskFilters(options: { allowState?: boolean; allowSort?: boolean } = {}) {
  const [params, setParams] = useSearchParams();
  const get = (k: Key) => params.get(k) ?? '';
  const state = get('state');
  const sort = get('sort');
  const filters: TaskFilters = useMemo(
    () => ({
      ...(params.get('q') ? { q: params.get('q') ?? '' } : {}),
      ...(options.allowState !== false && TASK_STATES.includes(state as TaskState) ? { state: state as TaskState } : {}),
      ...(params.get('assignee') ? { assigneeId: params.get('assignee') ?? '' } : {}),
      ...(params.get('sprint') ? { sprintId: params.get('sprint') ?? '' } : {}),
      ...(params.get('from') ? { dueFrom: params.get('from') ?? '' } : {}),
      ...(params.get('to') ? { dueTo: params.get('to') ?? '' } : {}),
      ...(options.allowSort !== false && sort in SORTS ? { sort: sort as TaskSort } : {}),
    }),
    [params, state, sort, options.allowState, options.allowSort],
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
        <Select aria-label="Status" className="h-8 w-auto text-sm" value={get('state')} onChange={(e) => set('state', e.target.value)}>
          <option value="">All statuses</option>
          {TASK_STATES.map((s) => <option key={s} value={s}>{STATE_META[s].label}</option>)}
        </Select>
      ) : null}
      <Select aria-label="Assignee" className="h-8 w-auto text-sm" value={get('assignee')} onChange={(e) => set('assignee', e.target.value)}>
        <option value="">Anyone</option>
        <option value={identity.id}>Me</option>
        {members.filter((m) => m.id !== identity.id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      </Select>
      <Select aria-label="Sprint" className="h-8 w-auto text-sm" value={get('sprint')} onChange={(e) => set('sprint', e.target.value)}>
        <option value="">Any sprint</option>
        {flattenPages(sprints.data).map((s) => <option key={s.id} value={s.id}>{s.name}{s.state === 'active' ? ' (active)' : ''}</option>)}
      </Select>
      {show.due ? (
        <>
          <Input type="date" aria-label="Due from" className="h-8 w-auto text-sm" value={get('from')} onChange={(e) => set('from', e.target.value)} />
          <Input type="date" aria-label="Due to" className="h-8 w-auto text-sm" value={get('to')} min={get('from') || undefined} onChange={(e) => set('to', e.target.value)} />
        </>
      ) : null}
      {show.sort ? (
        <Select aria-label="Sort" className="h-8 w-auto text-sm" value={get('sort')} onChange={(e) => set('sort', e.target.value)}>
          <option value="">Default order</option>
          {(Object.keys(SORTS) as TaskSort[]).map((s) => <option key={s} value={s}>{SORTS[s]}</option>)}
        </Select>
      ) : null}
      {controls.active > 0 || get('sort') ? (
        <Button size="sm" variant="ghost" onClick={() => { setQuery(''); controls.clear(); }}><X aria-hidden="true" /> Clear</Button>
      ) : null}
    </div>
  );
}
