import { AlertCircle, ChevronDown, Plus, X } from 'lucide-react';
import { stateGroup, useCatalog } from '@/api/lookups';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import type { Task, TaskState } from '@/api/contract';
import { flattenPages, useMembers, useTasks } from '@/api/queries';
import { useBulkTransition } from '@/api/tasks-extra';
import { Checkbox } from '@/design-system/checkbox';
import { Avatar } from '@/design-system/avatar';
import { stateLook } from '@/design-system/badge';
import { Button } from '@/design-system/button';
import { ConfirmDialog } from '@/design-system/dialog';
import { Field, Textarea } from '@/design-system/field';
import { announce } from '@/design-system/live-region';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from '@/design-system/menu';
import { EmptyState, ErrorState, ListSkeleton, LoadMore } from '@/design-system/states';
import { toast } from '@/design-system/toast';
import { cn } from '@/lib/cn';
import { isOverdue, todayIn } from '@/lib/dates';
import { formatDate } from '@/lib/format';
import { PriorityBadge, TypeIcon } from '../tasks/meta';
import { useTaskHref } from '../tasks/shared';
import { needsReason, TaskStateMenu } from '../tasks/TaskStateMenu';
import { CreateTaskDialog } from './CreateTaskDialog';
import { useProjectContext } from './ProjectHub';
import { FilterBar, useTaskFilters } from './TaskFilters';

/** Kept for existing callers: link that opens the task drawer over the current view. */
export function useTaskLink() {
  return useTaskHref();
}

function DueCell({ task, today }: { task: Task; today: string }) {
  if (!task.dueDate) return <span className="text-muted">—</span>;
  const overdue = isOverdue(task.dueDate, task.state, today);
  return (
    <span className={cn('inline-flex items-center gap-1 tabular', overdue && 'font-medium text-danger')}>
      {overdue ? <AlertCircle className="size-3.5" aria-hidden="true" /> : null}
      {formatDate(task.dueDate, { month: 'short', day: 'numeric' })}
      {overdue ? <span className="sr-only">(overdue)</span> : null}
    </span>
  );
}

function BulkBar({ selected, projectId, onDone }: { selected: Task[]; projectId: string; onDone: () => void }) {
  const bulk = useBulkTransition(projectId);
  const catalog = useCatalog();
  // All or nothing: offer only states every selected task may move to (server `allowedStates`), in catalog order.
  const targets = catalog.sorted('taskStates', selected.reduce<TaskState[]>((common, t, i) => (i === 0 ? [...t.allowedStates] : common.filter((s) => t.allowedStates.includes(s))), []));
  // A selection of bugs only reads its states as the bug board does (Resolved, Closed); a mixed one uses the task names.
  const group = stateGroup(selected.every((t) => t.board === 'bugs') ? 'bugs' : 'tasks');
  const [pending, setPending] = useState<TaskState | null>(null);
  const [reason, setReason] = useState('');
  const run = (state: TaskState, why?: string) =>
    bulk.mutateAsync({ items: selected, state, reason: why }).then(
      (res) => {
        const message = `${res.items.length} task${res.items.length === 1 ? '' : 's'} moved to ${catalog.label(group, state)}`;
        toast.success(message);
        announce(message);
        onDone();
      },
      (error) => {
        toast.fromError(error, 'No tasks were changed');
        throw error;
      },
    );
  const choose = (state: TaskState) => {
    if (selected.some((t) => needsReason(t.state, state))) {
      setReason('');
      setPending(state);
    } else {
      void run(state).catch(() => undefined);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-accent/40 bg-accent-soft px-3 py-2" role="region" aria-label="Bulk actions">
      <span className="text-sm font-medium" aria-live="polite">{selected.length} selected</span>
      <Menu>
        <MenuTrigger asChild>
          <Button size="sm" loading={bulk.isPending}>Change status <ChevronDown aria-hidden="true" /></Button>
        </MenuTrigger>
        <MenuContent align="start">
          <MenuLabel>Move selected to</MenuLabel>
          {targets.length === 0 ? <MenuItem disabled>No status fits every selected task</MenuItem> : null}
          {targets.map((s) => {
            const Icon = stateLook(s).icon;
            return <MenuItem key={s} onSelect={() => choose(s)}><Icon aria-hidden="true" /> {catalog.label(group, s)}</MenuItem>;
          })}
        </MenuContent>
      </Menu>
      <Button size="sm" variant="ghost" onClick={onDone}><X aria-hidden="true" /> Clear selection</Button>
      <span className="text-xs text-muted">All or nothing: if any task cannot move, none are changed.</span>
      {pending ? (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setPending(null)}
          tone="primary"
          title={`Move ${selected.length} tasks to ${catalog.label(group, pending)}`}
          description="Some selected tasks are being reopened or sent back. Add a short reason for the history."
          confirmLabel="Move tasks"
          onConfirm={() => (reason.trim() ? run(pending, reason.trim()) : Promise.reject(new Error('reason')))}
        >
          <Field label="Reason" required>{(p) => <Textarea {...p} value={reason} maxLength={200} rows={3} autoFocus onChange={(e) => setReason(e.target.value)} />}</Field>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

export function ProjectTaskList() {
  const { project } = useProjectContext();
  const controls = useTaskFilters();
  const tasks = useTasks(project.id, controls.filters);
  const members = useMembers(project.id);
  const people = useMemo(() => flattenPages(members.data), [members.data]);
  const byId = useMemo(() => new Map(people.map((m) => [m.id, m])), [people]);
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const href = useTaskHref();
  const items = flattenPages(tasks.data);
  const today = todayIn(project.timezone);
  const canCreate = Boolean(project.canCreateTask) && !project.archived;
  const selectable = !project.archived;
  const selectedTasks = items.filter((t) => selected.has(t.id));
  const allSelected = items.length > 0 && items.every((t) => selected.has(t.id));
  const toggle = (id: string) => setSelected((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const newTask = canCreate ? <Button variant="primary" onClick={() => setCreating(true)}><Plus aria-hidden="true" /> New task</Button> : null;

  return (
    <div className="flex flex-col gap-3 p-4 md:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <FilterBar projectId={project.id} members={people} controls={controls} />
        {newTask}
      </div>
      {selectedTasks.length > 0 ? <BulkBar selected={selectedTasks} projectId={project.id} onDone={() => setSelected(new Set())} /> : null}
      <p className="text-sm text-muted" aria-live="polite">
        {tasks.data ? `${items.length}${tasks.hasNextPage ? '+' : ''} task${items.length === 1 ? '' : 's'}${controls.active ? ' match the filters' : ''}` : ''}
        {tasks.isFetching && tasks.data ? ' · updating…' : ''}
      </p>
      <div className="overflow-hidden rounded-xl border border-border bg-surface">
        {tasks.isPending ? (
          <ListSkeleton label="Loading tasks" />
        ) : tasks.isError ? (
          <ErrorState error={tasks.error} onRetry={() => void tasks.refetch()} />
        ) : items.length === 0 ? (
          controls.active ? (
            <EmptyState title="No matching tasks" action={<Button onClick={controls.clear}>Clear filters</Button>}>Try different filters or search terms.</EmptyState>
          ) : (
            <EmptyState title="No tasks yet" action={newTask ?? undefined}>Tasks created in this project appear here.</EmptyState>
          )
        ) : (
          <>
            <table className="hidden w-full table-fixed text-left text-base md:table">
              <caption className="sr-only">Tasks in {project.name}</caption>
              <thead className="border-b border-border bg-surface-2 text-sm text-muted">
                <tr>
                  {selectable ? (
                    <th scope="col" className="h-9 w-10 pl-cell">
                      <Checkbox aria-label="Select all loaded tasks" checked={allSelected} indeterminate={!allSelected && items.some((t) => selected.has(t.id))}
                        onChange={() => setSelected(allSelected ? new Set() : new Set(items.map((t) => t.id)))} />
                    </th>
                  ) : null}
                  <th scope="col" className="h-9 w-32 px-cell font-medium">ID</th>
                  <th scope="col" className="h-9 px-cell font-medium">Title</th>
                  <th scope="col" className="h-9 w-40 px-cell font-medium">Status</th>
                  <th scope="col" className="hidden h-9 w-28 px-cell font-medium lg:table-cell">Priority</th>
                  <th scope="col" className="h-9 w-44 px-cell font-medium">Assignee</th>
                  <th scope="col" className="hidden h-9 w-28 px-cell font-medium lg:table-cell">Due</th>
                </tr>
              </thead>
              <tbody>
                {items.map((t) => {
                  // The server's current name (0.22.0): a reporter assigned to their own report may be outside the loaded roster.
                  const assigneeName = t.assigneeName ?? (t.assigneeId ? byId.get(t.assigneeId)?.name : undefined);
                  return (
                    <tr key={t.id} className={cn('border-b border-border last:border-0 hover:bg-surface-2', selected.has(t.id) && 'bg-accent-soft/60')}>
                      {selectable ? (
                        <td className="h-row pl-cell">
                          <Checkbox touch aria-label={`Select ${project.key}-${t.number}`} checked={selected.has(t.id)} onChange={() => toggle(t.id)} />
                        </td>
                      ) : null}
                      <td className="h-row truncate whitespace-nowrap px-cell font-mono text-sm text-muted">{project.key}-{t.number}</td>
                      <td className="h-row px-cell">
                        <span className="flex min-w-0 items-center gap-2">
                          <TypeIcon type={t.type} />
                          <Link to={href(t.id)} preventScrollReset className="truncate font-medium hover:underline">{t.title}</Link>
                          {t.blockedReason ? <span className="shrink-0 text-xs font-medium text-danger">Blocked</span> : null}
                        </span>
                      </td>
                      <td className="h-row px-cell"><TaskStateMenu task={t} projectId={project.id} size="sm" /></td>
                      <td className="hidden h-row px-cell lg:table-cell"><PriorityBadge priority={t.priority} /></td>
                      <td className="h-row px-cell">
                        {t.assigneeId ? (
                          <span className="flex min-w-0 items-center gap-2"><Avatar name={assigneeName ?? 'Member'} id={t.assigneeId} size="sm" decorative /><span className="truncate">{assigneeName ?? 'Former member'}</span></span>
                        ) : <span className="text-muted">Unassigned</span>}
                      </td>
                      <td className="hidden h-row px-cell text-sm lg:table-cell"><DueCell task={t} today={today} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <ul className="md:hidden">
              {items.map((t) => (
                <li key={t.id} className={cn('flex items-center gap-3 border-b border-border px-4 py-3 last:border-0', selected.has(t.id) && 'bg-accent-soft/60')}>
                  {selectable ? (
                    <label className="touch-target -m-2 flex items-center justify-center p-2">
                      <Checkbox touch aria-label={`Select ${project.key}-${t.number}`} checked={selected.has(t.id)} onChange={() => toggle(t.id)} />
                    </label>
                  ) : null}
                  <Link to={href(t.id)} preventScrollReset className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 font-mono text-xs text-muted"><TypeIcon type={t.type} /> {project.key}-{t.number}</span>
                    <span className="block truncate font-medium">{t.title}</span>
                    <span className="mt-0.5 flex items-center gap-2 text-xs"><PriorityBadge priority={t.priority} hideNormal /><DueCell task={t} today={today} /><span className="truncate text-muted">{t.assigneeId ? (t.assigneeName ?? byId.get(t.assigneeId)?.name ?? 'Former member') : 'Unassigned'}</span></span>
                  </Link>
                  <TaskStateMenu task={t} projectId={project.id} size="sm" />
                </li>
              ))}
            </ul>
          </>
        )}
        <LoadMore hasMore={Boolean(tasks.hasNextPage)} loading={tasks.isFetchingNextPage} onLoadMore={() => void tasks.fetchNextPage()} label="Load more tasks" />
      </div>
      <CreateTaskDialog open={creating} onOpenChange={setCreating} projectId={project.id} projectKey={project.key} members={people} />
    </div>
  );
}
