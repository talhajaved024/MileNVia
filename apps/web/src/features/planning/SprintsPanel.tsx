import { CalendarRange, Flag, Play, Plus, Square, X } from 'lucide-react';
import { useCatalog } from '@/api/lookups';
import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { Project, Sprint, Task } from '@/api/contract';
import { fieldErrors, isApiError } from '@/api/errors';
import { useBurndown, useCapacity, useCreateMilestone, useCreateSprint, useMilestones, useSprintLifecycle, useSprints } from '@/api/planning';
import { flattenPages, newIdempotencyKey, useTasks } from '@/api/queries';
import { usePlanTask } from '@/api/tasks-extra';
import { DateField } from '@/design-system/date-field';
import { ChoiceField } from '@/design-system/choice';
import { withNone } from '@/design-system/catalog-choices';
import { Badge, StatusChip } from '@/design-system/badge';
import { Button } from '@/design-system/button';
import { BarList, LineChart } from '@/design-system/charts';
import { ConfirmDialog, Dialog, DialogContent } from '@/design-system/dialog';
import { Field, Input, Textarea } from '@/design-system/field';
import { Panel } from '@/design-system/page';
import { EmptyState, ErrorState, LoadMore, Skeleton } from '@/design-system/states';
import { toast } from '@/design-system/toast';
import { cn } from '@/lib/cn';
import { addDays, diffDays, todayIn } from '@/lib/dates';
import { formatDate, formatMinutes } from '@/lib/format';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { reportWriteError, useTaskHref } from '../tasks/shared';

/** Badge tone by sprint state code (presentation only); labels and order come from the catalog (`sprintStates`). */
const SPRINT_TONE: Partial<Record<string, 'neutral' | 'info' | 'success'>> = { planned: 'neutral', active: 'info', closed: 'success' };
const range = (s: Pick<Sprint, 'startsOn' | 'endsOn'>) => `${formatDate(s.startsOn, { month: 'short', day: 'numeric' })} – ${formatDate(s.endsOn, { month: 'short', day: 'numeric', year: 'numeric' })}`;

function CreateSprintDialog({ open, onOpenChange, project }: { open: boolean; onOpenChange: (o: boolean) => void; project: Project }) {
  const create = useCreateSprint(project.id);
  const today = todayIn(project.timezone);
  const [v, setV] = useState({ name: '', goal: '', startsOn: today, endsOn: addDays(today, 13) });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const idem = useRef(newIdempotencyKey());
  const reset = () => { setV({ name: '', goal: '', startsOn: today, endsOn: addDays(today, 13) }); setErrors({}); idem.current = newIdempotencyKey(); };
  const submit = () => {
    const next: Record<string, string> = {};
    if (!v.name.trim()) next.name = 'Enter a sprint name.';
    if (!v.goal.trim()) next.goal = 'Describe the sprint goal.';
    if (!v.startsOn) next.startsOn = 'Choose a start date.';
    if (!v.endsOn || v.endsOn < v.startsOn) next.endsOn = 'The end must be on or after the start.';
    setErrors(next);
    if (Object.keys(next).length) return;
    create.mutate({ name: v.name.trim(), goal: v.goal.trim(), startsOn: v.startsOn, endsOn: v.endsOn, idempotencyKey: idem.current }, {
      onSuccess: (s) => { toast.success(`${s.name} created`); onOpenChange(false); reset(); },
      onError: (e) => {
        const f = fieldErrors(e);
        if (Object.keys(f).length) setErrors({ ...f, form: f[''] });
        else if (isApiError(e) && e.code === 'INVALID_INTERVAL') setErrors({ endsOn: 'The end must be after the start.' });
        else if (isApiError(e, 'conflict')) setErrors({ form: 'This sprint overlaps another sprint or conflicts with existing data.' });
        else toast.fromError(e, 'Sprint not created');
      },
    });
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) reset(); }}>
      <DialogContent title="New sprint" description={`Plan a sprint in ${project.key}. It starts when you press Start.`}
        footer={<><Button onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="sprint-form" loading={create.isPending}>Create sprint</Button></>}>
        <form id="sprint-form" noValidate className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          {errors.form ? <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{errors.form}</p> : null}
          <Field label="Name" required error={errors.name}>{(p) => <Input {...p} value={v.name} maxLength={200} autoFocus placeholder="Sprint 12" onChange={(e) => setV({ ...v, name: e.target.value })} />}</Field>
          <Field label="Goal" required error={errors.goal}>{(p) => <Textarea {...p} value={v.goal} maxLength={1000} rows={2} onChange={(e) => setV({ ...v, goal: e.target.value })} />}</Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <DateField label="Starts" required error={errors.startsOn} value={v.startsOn} max={v.endsOn || undefined} onChange={(d) => setV({ ...v, startsOn: d })} />
            <DateField label="Ends" required error={errors.endsOn} value={v.endsOn} min={v.startsOn || undefined} onChange={(d) => setV({ ...v, endsOn: d })} />
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CloseSprintDialog({ sprint, sprints, project, onClose }: { sprint: Sprint; sprints: Sprint[]; project: Project; onClose: () => void }) {
  const { close } = useSprintLifecycle(project.id);
  const targets = sprints.filter((s) => s.state === 'planned' && s.id !== sprint.id);
  const [carryTo, setCarryTo] = useState('');
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onClose()}
      tone="primary"
      title={`Close ${sprint.name}?`}
      description="Completed work stays in this sprint. Choose where unfinished tasks go."
      confirmLabel="Close sprint"
      onConfirm={() =>
        close.mutateAsync({ sprintId: sprint.id, expectedVersion: sprint.version, ...(carryTo ? { carryTo } : {}) }).then(
          () => toast.success(`${sprint.name} closed`),
          (e) => { reportWriteError(e, 'Sprint not closed'); throw e; },
        )
      }
    >
      <ChoiceField label="Unfinished tasks" hint="Tasks not done or cancelled move to the chosen sprint." value={carryTo} onChange={setCarryTo}
        options={withNone('Return to the backlog (no sprint)', targets.map((s) => ({ id: s.id, label: s.name, description: range(s) })))} />
    </ConfirmDialog>
  );
}

function PlanRow({ task, sprintId, projectKey, label, onDone }: { task: Task; sprintId: string | null; projectKey: string; label: string; onDone?: () => void }) {
  const plan = usePlanTask(task.id);
  return (
    <Button size="sm" variant="ghost" loading={plan.isPending} aria-label={`${label} ${projectKey}-${task.number}`}
      onClick={() => plan.mutate({ expectedVersion: task.version, sprintId }, { onSuccess: () => { toast.success(sprintId ? 'Added to sprint' : 'Removed from sprint'); onDone?.(); }, onError: (e) => reportWriteError(e, 'Sprint not changed') })}>
      {sprintId ? <Plus aria-hidden="true" /> : <X aria-hidden="true" />} {label}
    </Button>
  );
}

function AddTasksDialog({ project, sprint, onClose }: { project: Project; sprint: Sprint; onClose: () => void }) {
  const [q, setQ] = useState('');
  const query = useDebouncedValue(q.trim(), 250);
  const tasks = useTasks(project.id, query ? { q: query } : { sort: 'updated' }, { limit: 25 });
  const items = flattenPages(tasks.data).filter((t) => t.sprintId !== sprint.id && t.state !== 'done' && t.state !== 'cancelled');
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Add tasks to ${sprint.name}`} description="Open tasks not already in this sprint." className="max-w-xl" footer={<Button onClick={onClose}>Done</Button>}>
        <div className="flex flex-col gap-3">
          <Input aria-label="Search tasks" placeholder="Search tasks…" value={q} autoFocus maxLength={80} onChange={(e) => setQ(e.target.value)} />
          {tasks.isPending ? <Skeleton className="h-32" /> : tasks.isError ? <ErrorState compact error={tasks.error} /> : items.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">No matching open tasks.</p>
          ) : (
            <ul className="max-h-80 divide-y divide-border overflow-auto rounded-md border border-border">
              {items.map((t) => (
                <li key={t.id} className="flex items-center gap-2 px-3 py-1.5">
                  <span className="font-mono text-xs text-muted">{project.key}-{t.number}</span>
                  <span className="min-w-0 flex-1 truncate text-sm">{t.title}</span>
                  {t.sprintId ? <Badge>In another sprint</Badge> : null}
                  <PlanRow task={t} sprintId={sprint.id} projectKey={project.key} label="Add" />
                </li>
              ))}
            </ul>
          )}
          <LoadMore hasMore={Boolean(tasks.hasNextPage)} loading={tasks.isFetchingNextPage} onLoadMore={() => void tasks.fetchNextPage()} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Burndown({ project, sprint }: { project: Project; sprint: Sprint }) {
  const burndown = useBurndown(project.id, sprint.id);
  if (burndown.isPending) return <Skeleton className="h-56" />;
  if (burndown.isError) return <ErrorState compact error={burndown.error} onRetry={() => void burndown.refetch()} />;
  const { baselineMinutes, points } = burndown.data;
  if (points.length === 0) return <EmptyState compact title="No burndown yet">Data appears once the sprint has started and its tasks have estimates.</EmptyState>;
  const span = Math.max(1, diffDays(sprint.startsOn, sprint.endsOn));
  const label = (d: string) => formatDate(d, { month: 'short', day: 'numeric' });
  return (
    <LineChart
      title={`${sprint.name} burndown: remaining estimate per day`}
      xLabel="Day"
      format={(h) => formatMinutes(Math.round(h * 60))}
      axisFormat={(h) => `${Number(h.toFixed(1))}h`}
      series={[
        { name: 'Remaining', tone: 'accent', points: points.map((p) => ({ label: label(p.day), value: p.remainingMinutes / 60 })) },
        { name: 'Ideal', tone: 'muted', dashed: true, points: points.map((p) => ({ label: label(p.day), value: Math.max(0, (baselineMinutes / 60) * (1 - diffDays(sprint.startsOn, p.day) / span)) })) },
      ]}
    />
  );
}

function SprintDetail({ project, sprint, sprints }: { project: Project; sprint: Sprint; sprints: Sprint[] }) {
  const catalog = useCatalog();
  const tasks = useTasks(project.id, { sprintId: sprint.id, sort: 'rank' }, { limit: 50 });
  const items = flattenPages(tasks.data);
  const href = useTaskHref();
  const { start } = useSprintLifecycle(project.id);
  const [closing, setClosing] = useState(false);
  const [adding, setAdding] = useState(false);
  const canManage = Boolean(project.canManageSprint) && !project.archived;
  const canPlan = Boolean(project.canPlanSprint) && !project.archived && sprint.state !== 'closed';
  const hasActive = sprints.some((s) => s.state === 'active');
  const estimate = items.reduce((sum, t) => sum + (t.estimateMinutes ?? 0), 0);
  const done = items.filter((t) => t.state === 'done').length;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Panel
        title={sprint.name}
        actions={
          <div className="flex items-center gap-2">
            {canPlan ? <Button size="sm" onClick={() => setAdding(true)}><Plus aria-hidden="true" /> Add tasks</Button> : null}
            {canManage && sprint.state === 'planned' ? (
              <Button size="sm" variant="primary" disabled={hasActive} title={hasActive ? 'Close the active sprint first' : undefined} loading={start.isPending}
                onClick={() => start.mutate({ sprintId: sprint.id, expectedVersion: sprint.version }, { onSuccess: () => toast.success(`${sprint.name} started`), onError: (e) => reportWriteError(e, 'Sprint not started') })}>
                <Play aria-hidden="true" /> Start
              </Button>
            ) : null}
            {canManage && sprint.state === 'active' ? <Button size="sm" onClick={() => setClosing(true)}><Square aria-hidden="true" /> Close</Button> : null}
          </div>
        }
      >
        <div className="flex flex-col gap-4 p-4">
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div><dt className="text-muted">Status</dt><dd><Badge tone={SPRINT_TONE[sprint.state] ?? 'neutral'}>{catalog.label('sprintStates', sprint.state)}</Badge></dd></div>
            <div><dt className="text-muted">Dates</dt><dd>{range(sprint)}</dd></div>
            <div><dt className="text-muted">Tasks</dt><dd className="tabular">{done}/{items.length}{tasks.hasNextPage ? '+' : ''} done</dd></div>
            <div><dt className="text-muted">Estimate</dt><dd className="tabular">{formatMinutes(estimate)}</dd></div>
          </dl>
          <p className="text-sm"><span className="text-muted">Goal: </span>{sprint.goal}</p>
          {sprint.state !== 'planned' ? <Burndown project={project} sprint={sprint} /> : null}
        </div>
      </Panel>
      <Panel title="Sprint tasks">
        {tasks.isPending ? <Skeleton className="m-4 h-24" /> : tasks.isError ? <ErrorState compact error={tasks.error} onRetry={() => void tasks.refetch()} /> : items.length === 0 ? (
          <EmptyState compact title="No tasks in this sprint" action={canPlan ? <Button size="sm" onClick={() => setAdding(true)}><Plus aria-hidden="true" /> Add tasks</Button> : undefined}>Planned work appears here.</EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {items.map((t) => (
              <li key={t.id} className="flex items-center gap-3 px-4 py-2">
                <StatusChip state={t.state} board={t.board} />
                <Link to={href(t.id)} preventScrollReset className="min-w-0 flex-1 truncate hover:underline"><span className="font-mono text-xs text-muted">{project.key}-{t.number}</span> {t.title}</Link>
                <span className="tabular hidden text-xs text-muted sm:inline">{t.estimateMinutes ? formatMinutes(t.estimateMinutes) : 'No estimate'}</span>
                {canPlan && t.state !== 'done' && t.state !== 'cancelled' ? <PlanRow task={t} sprintId={null} projectKey={project.key} label="Remove" /> : null}
              </li>
            ))}
          </ul>
        )}
        <LoadMore hasMore={Boolean(tasks.hasNextPage)} loading={tasks.isFetchingNextPage} onLoadMore={() => void tasks.fetchNextPage()} />
      </Panel>
      {closing ? <CloseSprintDialog sprint={sprint} sprints={sprints} project={project} onClose={() => setClosing(false)} /> : null}
      {adding ? <AddTasksDialog project={project} sprint={sprint} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

/** Sprint list + selected sprint (URL ?sprint=) with lifecycle, burndown and task planning (FE-S3-SPRINTS). */
export function SprintsPanel({ project }: { project: Project }) {
  const sprints = useSprints(project.id);
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const catalog = useCatalog();
  // Grouped by the catalog's sprint-state order, then by start date.
  const list = useMemo(() => {
    const order = new Map<string, number>(catalog.options('sprintStates').map((o, i) => [o.code, i]));
    const rank = (state: string) => order.get(state) ?? order.size;
    return [...flattenPages(sprints.data)].sort((a, b) => rank(a.state) - rank(b.state) || (a.startsOn < b.startsOn ? (a.state === 'closed' ? 1 : -1) : 1));
  }, [sprints.data, catalog]);
  const selectedId = params.get('sprint');
  const selected = list.find((s) => s.id === selectedId) ?? list[0];
  const select = (id: string) => setParams((prev) => { const n = new URLSearchParams(prev); n.set('sprint', id); return n; }, { replace: true, preventScrollReset: true });
  const canManage = Boolean(project.canManageSprint) && !project.archived;

  if (sprints.isError) return <ErrorState error={sprints.error} onRetry={() => void sprints.refetch()} />;
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(220px,280px)_minmax(0,1fr)]">
      <Panel title="Sprints" actions={canManage ? <Button size="sm" variant="ghost" onClick={() => setCreating(true)}><Plus aria-hidden="true" /> New sprint</Button> : null}>
        {sprints.isPending ? <div className="flex flex-col gap-2 p-3"><Skeleton className="h-12" /><Skeleton className="h-12" /></div> : list.length === 0 ? (
          <EmptyState compact title="No sprints yet" icon={<CalendarRange />} action={canManage ? <Button size="sm" variant="primary" onClick={() => setCreating(true)}><Plus aria-hidden="true" /> New sprint</Button> : undefined}>
            {canManage ? 'Create a sprint to plan a timeboxed batch of work.' : 'A project manager creates sprints.'}
          </EmptyState>
        ) : (
          <ul className="flex flex-col gap-1 p-2" aria-label="Sprints">
            {list.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => select(s.id)} aria-current={s.id === selected?.id ? 'true' : undefined}
                  className={cn('flex w-full flex-col items-start gap-0.5 rounded-md px-3 py-2 text-left hover:bg-surface-2', s.id === selected?.id && 'bg-accent-soft text-accent-soft-ink hover:bg-accent-soft')}>
                  <span className="flex w-full items-center gap-2"><span className="min-w-0 flex-1 truncate font-medium">{s.name}</span><Badge tone={SPRINT_TONE[s.state] ?? 'neutral'}>{catalog.label('sprintStates', s.state)}</Badge></span>
                  <span className="text-xs text-muted">{range(s)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {selected ? <SprintDetail key={selected.id} project={project} sprint={selected} sprints={list} /> : <div className="hidden lg:block" />}
      <CreateSprintDialog open={creating} onOpenChange={setCreating} project={project} />
    </div>
  );
}

/** Project milestones with create (managers). */
export function MilestonesPanel({ project }: { project: Project }) {
  const milestones = useMilestones(project.id);
  const create = useCreateMilestone(project.id);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const idem = useRef(newIdempotencyKey());
  const today = todayIn(project.timezone);
  const items = [...flattenPages(milestones.data)].sort((a, b) => (a.dueDate < b.dueDate ? -1 : 1));
  // Milestone creation shares the sprint-management gate (contract 0.8.0), so the designated Team Lead can add them.
  const canManage = Boolean(project.canManageSprint) && !project.archived;
  const submit = () => {
    if (!title.trim() || !due) return setError('Enter a title and a due date.');
    create.mutate({ title: title.trim(), dueDate: due, idempotencyKey: idem.current }, {
      onSuccess: () => { toast.success('Milestone added'); setOpen(false); setTitle(''); setDue(''); setError(null); idem.current = newIdempotencyKey(); },
      onError: (e) => { const f = fieldErrors(e); setError(Object.values(f).join(' ') || null); if (!Object.keys(f).length) toast.fromError(e, 'Milestone not added'); },
    });
  };
  return (
    <Panel title="Milestones" actions={canManage ? <Button size="sm" variant="ghost" onClick={() => setOpen(true)}><Plus aria-hidden="true" /> Add</Button> : null}>
      {milestones.isPending ? <Skeleton className="m-4 h-16" /> : milestones.isError ? <ErrorState compact error={milestones.error} onRetry={() => void milestones.refetch()} /> : items.length === 0 ? (
        <EmptyState compact title="No milestones" icon={<Flag />}>Key dates for this project appear here.</EmptyState>
      ) : (
        <ol className="divide-y divide-border">
          {items.map((m) => (
            <li key={m.id} className="flex items-center gap-3 px-4 py-2.5">
              <Flag className={cn('size-4 shrink-0', m.dueDate < today ? 'text-muted' : 'text-accent')} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{m.title}</span>
              <span className={cn('tabular text-sm', m.dueDate < today ? 'text-muted' : '')}>{formatDate(m.dueDate)}{m.dueDate < today ? ' (past)' : ''}</span>
            </li>
          ))}
        </ol>
      )}
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setError(null); }}>
        <DialogContent title="Add milestone" footer={<><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" type="submit" form="ms-form" loading={create.isPending}>Add milestone</Button></>}>
          <form id="ms-form" noValidate className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            {error ? <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
            <Field label="Title" required>{(p) => <Input {...p} value={title} maxLength={200} autoFocus onChange={(e) => setTitle(e.target.value)} />}</Field>
            <DateField label="Due date" required value={due} onChange={setDue} />
          </form>
        </DialogContent>
      </Dialog>
    </Panel>
  );
}

/** Team capacity: weekly capacity vs estimated open work per member. */
export function CapacityPanel({ project }: { project: Project }) {
  const capacity = useCapacity(project.id);
  const rows = flattenPages(capacity.data);
  return (
    <Panel title="Capacity">
      {capacity.isPending ? <Skeleton className="m-4 h-20" /> : capacity.isError ? <ErrorState compact error={capacity.error} onRetry={() => void capacity.refetch()} /> : rows.length === 0 ? (
        <EmptyState compact title="No capacity data">Members and their weekly capacity appear here.</EmptyState>
      ) : (
        <div className="p-4">
          <BarList
            title="Estimated open work per member"
            format={(v) => formatMinutes(v)}
            rows={rows.map((r) => {
              const over = r.weeklyMinutes > 0 && r.estimatedOpenMinutes > r.weeklyMinutes;
              return {
                key: r.userId,
                label: <span className="flex items-center gap-1.5">{r.name}{over ? <Badge tone="warning">Over</Badge> : null}</span>,
                value: r.estimatedOpenMinutes,
                detail: `weekly capacity ${formatMinutes(r.weeklyMinutes)}${over ? ', over capacity' : ''}`,
              };
            })}
          />
          <p className="mt-3 text-xs text-muted">Bars show estimated open work. Members flagged “Over” have more than one week of capacity assigned.</p>
        </div>
      )}
    </Panel>
  );
}

