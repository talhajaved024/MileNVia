import { AlertCircle, GripVertical, MoreHorizontal, Plus, Settings2 } from 'lucide-react';
import { useCatalog } from '@/api/lookups';
import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { Member, Task, Workflow, WorkflowColumn } from '@/api/contract';
import { flattenPages, useMembers, useTasks } from '@/api/queries';
import { useMoveTask, useWorkflow } from '@/api/tasks-extra';
import { Avatar } from '@/design-system/avatar';
import { stateLook } from '@/design-system/badge';
import { Button, IconButton } from '@/design-system/button';
import { ConfirmDialog } from '@/design-system/dialog';
import { Field, Textarea } from '@/design-system/field';
import { announce } from '@/design-system/live-region';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from '@/design-system/menu';
import { ErrorState, LoadMore, Skeleton } from '@/design-system/states';
import { cn } from '@/lib/cn';
import { isOverdue, todayIn } from '@/lib/dates';
import { formatDate } from '@/lib/format';
import { PriorityBadge, TypeIcon } from '../tasks/meta';
import { reportWriteError, useTaskHref } from '../tasks/shared';
import { needsReason } from '../tasks/TaskStateMenu';
import { CreateTaskDialog } from './CreateTaskDialog';
import { useProjectContext } from './ProjectHub';
import { FilterBar, useTaskFilters } from './TaskFilters';
import { WorkflowDialog } from './WorkflowDialog';

interface Target {
  columnId: string;
  /** Insert position among the column's cards, excluding the dragged card. */
  index: number;
}
interface Drag {
  task: Task;
  from: string;
  mode: 'pointer' | 'keyboard';
  target: Target | null;
}
interface PendingMove {
  task: Task;
  column: WorkflowColumn;
  beforeId?: string;
}

const COLUMN_PAGE = 25;

/** Columns a task may be dropped into: its own (reorder) or one reachable by a workflow edge and a server-allowed state. */
function allowedColumns(task: Task, flow: Workflow): Set<string> {
  const from = task.columnId;
  const out = new Set<string>();
  if (!task.canTransition) return out;
  for (const c of flow.columns) {
    if (c.id === from) out.add(c.id);
    else if (task.allowedStates.includes(c.category) && (from === undefined || flow.transitions.some((e) => e.from === from && e.to === c.id))) out.add(c.id);
  }
  return out;
}

/**
 * Kanban board over the project's configurable workflow (/workflow). Each column pages independently
 * (columnId filter, rank order). Cards move by pointer/touch drag on the grip, by keyboard (grip → Space,
 * arrows, Space/Enter to drop, Escape to cancel) or by the "Move to" menu; all three call /move with
 * `beforeId` and update optimistically with rollback.
 */
export function ProjectBoard() {
  const { project } = useProjectContext();
  const flow = useWorkflow(project.id);
  const controls = useTaskFilters({ allowState: false, allowSort: false });
  const members = useMembers(project.id);
  const people = useMemo(() => flattenPages(members.data), [members.data]);
  const byId = useMemo(() => new Map(people.map((m) => [m.id, m])), [people]);
  const move = useMoveTask(project.id);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [pending, setPending] = useState<PendingMove | null>(null);
  const [reason, setReason] = useState('');
  const [creating, setCreating] = useState(false);
  const [configuring, setConfiguring] = useState(false);
  const items = useRef(new Map<string, Task[]>());
  const refocus = useRef<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const today = todayIn(project.timezone);
  const columns = useMemo(() => [...(flow.data?.columns ?? [])].sort((a, b) => a.order - b.order), [flow.data]);
  const allowed = useMemo(() => (drag && flow.data ? allowedColumns(drag.task, flow.data) : new Set<string>()), [drag, flow.data]);

  const register = useCallback((columnId: string, tasks: Task[]) => {
    items.current.set(columnId, tasks);
  }, []);
  const cardsIn = (columnId: string, exclude?: string) => (items.current.get(columnId) ?? []).filter((t) => t.id !== exclude);
  const columnName = (id: string) => columns.find((c) => c.id === id)?.name ?? 'column';

  const commit = (task: Task, column: WorkflowColumn, beforeId?: string, why?: string) =>
    move.mutateAsync({ task, columnId: column.id, category: column.category, ...(beforeId ? { beforeId } : {}), ...(why ? { reason: why } : {}) }).then(
      (updated) => announce(`${project.key}-${updated.number} moved to ${column.name}`),
      (error) => {
        reportWriteError(error, `Could not move ${project.key}-${task.number}`);
        throw error;
      },
    );

  const request = (task: Task, columnId: string, beforeId?: string) => {
    const column = columns.find((c) => c.id === columnId);
    if (!column) return;
    if (column.id !== task.columnId && needsReason(task.state, column.category)) {
      setReason('');
      setPending({ task, column, ...(beforeId ? { beforeId } : {}) });
      return;
    }
    refocus.current = task.id;
    void commit(task, column, beforeId).catch(() => undefined);
  };
  // The moved card remounts in its new column; it reclaims focus there (keyboard users keep their place).
  const claimFocus = useCallback((id: string) => {
    if (refocus.current !== id) return false;
    refocus.current = null;
    return true;
  }, []);

  const drop = (d: Drag) => {
    setDrag(null);
    if (!d.target) return announce('Move cancelled');
    const list = cardsIn(d.target.columnId, d.task.id);
    const original = cardsIn(d.from).findIndex((t) => t.id === d.task.id);
    if (d.target.columnId === d.from && d.target.index === original) return announce('Card dropped in its original position');
    request(d.task, d.target.columnId, list[d.target.index]?.id);
  };

  // Pointer drag: track the grip with pointer capture, hit-test columns/cards under the pointer.
  const onGripPointerDown = (task: Task, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || !task.columnId || !flow.data) return;
    const card = event.currentTarget.closest<HTMLElement>('[data-card-id]');
    if (!card) return;
    event.preventDefault();
    const rect = card.getBoundingClientRect();
    const offset = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const ok = allowedColumns(task, flow.data);
    const from = task.columnId;
    let current: Drag = { task, from, mode: 'pointer', target: null };
    let moved = false;
    setDrag(current);
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const place = (x: number, y: number) => {
      if (ghost.current) {
        ghost.current.style.width = `${rect.width}px`;
        ghost.current.style.transform = `translate(${x - offset.x}px, ${y - offset.y}px) rotate(1.5deg)`;
      }
    };
    place(event.clientX, event.clientY);
    const onMove = (e: PointerEvent) => {
      moved ||= Math.abs(e.clientX - event.clientX) + Math.abs(e.clientY - event.clientY) > 4;
      place(e.clientX, e.clientY);
      const box = scroller.current?.getBoundingClientRect();
      if (box && scroller.current) {
        if (e.clientX > box.right - 48) scroller.current.scrollLeft += 16;
        else if (e.clientX < box.left + 48) scroller.current.scrollLeft -= 16;
      }
      const under = document.elementFromPoint(e.clientX, e.clientY);
      const col = under?.closest<HTMLElement>('[data-column-id]');
      const columnId = col?.dataset.columnId;
      let target: Target | null = null;
      if (col && columnId && ok.has(columnId)) {
        const cards = [...col.querySelectorAll<HTMLElement>('[data-card-id]')].filter((c) => c.dataset.cardId !== task.id);
        const at = cards.findIndex((c) => { const r = c.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
        target = { columnId, index: at === -1 ? cards.length : at };
      }
      if (target?.columnId !== current.target?.columnId || target?.index !== current.target?.index) {
        current = { ...current, target };
        setDrag(current);
      }
    };
    const finish = (e: PointerEvent | KeyboardEvent) => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', finish);
      handle.removeEventListener('pointercancel', finish);
      window.removeEventListener('keydown', onKey, true);
      if (e.type === 'pointerup' && moved) drop(current);
      else setDrag(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); finish(e); announce('Move cancelled'); }
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
    window.addEventListener('keydown', onKey, true);
  };

  // Keyboard drag: Space/Enter picks up, arrows move the drop marker, Space/Enter drops, Escape/Tab cancels.
  const onGripKeyDown = (task: Task, event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!flow.data || !task.columnId) return;
    const active = drag?.mode === 'keyboard' && drag.task.id === task.id ? drag : null;
    if (!active) {
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        const index = cardsIn(task.columnId).findIndex((t) => t.id === task.id);
        setDrag({ task, from: task.columnId, mode: 'keyboard', target: { columnId: task.columnId, index: Math.max(0, index) } });
        announce(`Picked up ${project.key}-${task.number} in ${columnName(task.columnId)}. Use arrow keys to move, Space to drop, Escape to cancel.`);
      }
      return;
    }
    const ok = allowedColumns(task, flow.data);
    const order = columns.filter((c) => ok.has(c.id)).map((c) => c.id);
    const t = active.target ?? { columnId: active.from, index: 0 };
    const len = cardsIn(t.columnId, task.id).length;
    let next: Target | null = null;
    switch (event.key) {
      case 'ArrowUp': next = { ...t, index: Math.max(0, t.index - 1) }; break;
      case 'ArrowDown': next = { ...t, index: Math.min(len, t.index + 1) }; break;
      case 'ArrowLeft':
      case 'ArrowRight': {
        const i = order.indexOf(t.columnId) + (event.key === 'ArrowLeft' ? -1 : 1);
        const columnId = order[i];
        if (columnId) next = { columnId, index: Math.min(t.index, cardsIn(columnId, task.id).length) };
        else announce(event.key === 'ArrowLeft' ? 'No allowed column to the left' : 'No allowed column to the right');
        break;
      }
      case ' ':
      case 'Enter':
        event.preventDefault();
        drop(active);
        return;
      case 'Escape':
      case 'Tab':
        if (event.key === 'Escape') event.preventDefault();
        setDrag(null);
        announce('Move cancelled');
        return;
      default:
        return;
    }
    event.preventDefault();
    if (next) {
      setDrag({ ...active, target: next });
      announce(`${columnName(next.columnId)}, position ${next.index + 1} of ${cardsIn(next.columnId, task.id).length + 1}`);
    }
  };

  const canCreate = Boolean(project.canCreateTask) && !project.archived;
  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-end justify-between gap-3 px-4 pt-4 md:px-6">
        <FilterBar projectId={project.id} members={people} controls={controls} show={{ state: false, sort: false, due: true }} />
        <div className="flex items-center gap-2">
          {project.canConfigureWorkflow && !project.archived && flow.data ? <Button onClick={() => setConfiguring(true)}><Settings2 aria-hidden="true" /> Workflow</Button> : null}
          {canCreate ? <Button variant="primary" onClick={() => setCreating(true)}><Plus aria-hidden="true" /> New task</Button> : null}
        </div>
      </div>
      <p id="board-help" className="sr-only">To move a card with the keyboard, focus its grip and press Space. Use arrow keys to choose a column and position, then Space to drop or Escape to cancel.</p>
      {flow.isError ? (
        <div className="p-4 md:p-6"><ErrorState error={flow.error} onRetry={() => void flow.refetch()} /></div>
      ) : (
        /* Horizontal scrolling is contained to the board, never the page (spec §03). */
        <div ref={scroller} className="relative overflow-x-auto overscroll-x-contain p-4 md:p-6" role="region" aria-label={`${project.name} board`} tabIndex={0}>
          <div className="flex min-w-max items-start gap-3">
            {flow.isPending
              ? Array.from({ length: 4 }, (_, i) => <div key={i} className="w-[280px] shrink-0 rounded-xl border border-border bg-surface-2/60 p-2" role="status" aria-label="Loading board"><Skeleton className="h-20" /></div>)
              : columns.map((col) => (
                  <BoardColumn
                    key={col.id}
                    column={col}
                    columns={columns}
                    projectId={project.id}
                    projectKey={project.key}
                    filters={controls.filters}
                    members={byId}
                    today={today}
                    drag={drag}
                    allowed={drag ? allowed.has(col.id) : true}
                    flow={flow.data}
                    register={register}
                    onGripPointerDown={onGripPointerDown}
                    onGripKeyDown={onGripKeyDown}
                    onMoveTo={(t, columnId) => request(t, columnId)}
                    claimFocus={claimFocus}
                  />
                ))}
          </div>
        </div>
      )}
      {drag?.mode === 'pointer' ? (
        <div ref={ghost} aria-hidden="true" className="pointer-events-none fixed left-0 top-0 z-50 rounded-lg border border-accent bg-surface p-3 opacity-95 shadow-lg">
          <span className="block font-mono text-xs text-muted">{project.key}-{drag.task.number}</span>
          <span className="mt-1 line-clamp-2 block text-base font-medium">{drag.task.title}</span>
        </div>
      ) : null}
      {pending ? (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setPending(null)}
          tone="primary"
          title={pending.task.state === 'review' ? 'Request changes' : 'Reopen task'}
          description={`Move ${project.key}-${pending.task.number} to ${pending.column.name}. Add a short reason for the history.`}
          confirmLabel="Move task"
          onConfirm={() => (reason.trim() ? commit(pending.task, pending.column, pending.beforeId, reason.trim()) : Promise.reject(new Error('reason')))}
        >
          <Field label="Reason" required hint="Up to 200 characters.">{(p) => <Textarea {...p} value={reason} maxLength={200} rows={3} autoFocus onChange={(e) => setReason(e.target.value)} />}</Field>
        </ConfirmDialog>
      ) : null}
      <CreateTaskDialog open={creating} onOpenChange={setCreating} projectId={project.id} projectKey={project.key} members={people} />
      {configuring && flow.data ? <WorkflowDialog open onOpenChange={setConfiguring} projectId={project.id} flow={flow.data} /> : null}
    </div>
  );
}

function BoardColumn({
  column,
  columns,
  projectId,
  projectKey,
  filters,
  members,
  today,
  drag,
  allowed,
  flow,
  register,
  onGripPointerDown,
  onGripKeyDown,
  onMoveTo,
  claimFocus,
}: {
  column: WorkflowColumn;
  columns: WorkflowColumn[];
  projectId: string;
  projectKey: string;
  filters: ReturnType<typeof useTaskFilters>['filters'];
  members: Map<string, Member>;
  today: string;
  drag: Drag | null;
  allowed: boolean;
  flow: Workflow | undefined;
  register: (columnId: string, tasks: Task[]) => void;
  onGripPointerDown: (task: Task, event: ReactPointerEvent<HTMLButtonElement>) => void;
  onGripKeyDown: (task: Task, event: React.KeyboardEvent<HTMLButtonElement>) => void;
  onMoveTo: (task: Task, columnId: string) => void;
  claimFocus: (taskId: string) => boolean;
}) {
  const tasks = useTasks(projectId, { ...filters, columnId: column.id, sort: 'rank' }, { limit: COLUMN_PAGE });
  const cards = useMemo(() => flattenPages(tasks.data), [tasks.data]);
  const href = useTaskHref();
  useEffect(() => register(column.id, cards), [register, column.id, cards]);
  const Icon = stateLook(column.category).icon;
  const catalog = useCatalog();
  const categoryLabel = catalog.label('taskStates', column.category);
  const marker = drag?.target?.columnId === column.id ? drag.target.index : null;
  // Position of each card among the column's cards excluding the dragged one (matches Target.index).
  const draggedId = drag?.task.id;
  const slots = useMemo(() => {
    const rest = cards.filter((t) => t.id !== draggedId);
    return { at: new Map(rest.map((t, i) => [t.id, i])), count: rest.length };
  }, [cards, draggedId]);

  return (
    <section
      data-column-id={column.id}
      aria-labelledby={`col-${column.id}`}
      className={cn(
        'flex w-[280px] shrink-0 flex-col rounded-xl border border-border bg-surface-2/60 transition-[opacity,border-color] transition-base',
        drag && !allowed && 'opacity-50',
        drag && allowed && marker !== null && 'border-accent',
      )}
    >
      <h2 id={`col-${column.id}`} className="flex h-10 items-center gap-2 px-3 text-sm font-semibold">
        <Icon className="size-4 text-muted" aria-hidden="true" />
        <span className="truncate">{column.name}</span>
        {column.name !== categoryLabel ? <span className="sr-only">({categoryLabel})</span> : null}
        <span className="tabular ml-auto text-xs font-medium text-muted">{tasks.isPending ? '' : `${cards.length}${tasks.hasNextPage ? '+' : ''}`}<span className="sr-only"> tasks</span></span>
      </h2>
      <ol className="flex min-h-16 flex-col gap-2 px-2 pb-2">
        {tasks.isPending ? (
          <li><Skeleton className="h-20" /></li>
        ) : tasks.isError ? (
          <li><ErrorState compact error={tasks.error} onRetry={() => void tasks.refetch()} /></li>
        ) : (
          <>
            {cards.map((t) => {
              const isDragged = drag?.task.id === t.id;
              const before = !isDragged && marker === slots.at.get(t.id);
              return (
                <li key={t.id} className="flex flex-col gap-2">
                  {before ? <DropMarker /> : null}
                  <Card
                    task={t}
                    projectKey={projectKey}
                    href={href(t.id)}
                    assignee={t.assigneeId ? members.get(t.assigneeId) : undefined}
                    today={today}
                    dragging={isDragged}
                    picked={isDragged && drag.mode === 'keyboard'}
                    targets={flow ? columns.filter((c) => c.id !== t.columnId && allowedColumns(t, flow).has(c.id)) : []}
                    onGripPointerDown={onGripPointerDown}
                    onGripKeyDown={onGripKeyDown}
                    onMoveTo={onMoveTo}
                    claimFocus={claimFocus}
                  />
                </li>
              );
            })}
            {marker !== null && marker >= slots.count ? <li><DropMarker /></li> : null}
            {cards.length === 0 && marker === null ? <li className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted">No tasks</li> : null}
          </>
        )}
      </ol>
      <LoadMore hasMore={Boolean(tasks.hasNextPage)} loading={tasks.isFetchingNextPage} onLoadMore={() => void tasks.fetchNextPage()} label={`Load more in ${column.name}`} />
    </section>
  );
}

function DropMarker() {
  return <div className="h-1 rounded-full bg-accent" aria-hidden="true" />;
}

function Card({
  task: t,
  projectKey,
  href,
  assignee,
  today,
  dragging,
  picked,
  targets,
  onGripPointerDown,
  onGripKeyDown,
  onMoveTo,
  claimFocus,
}: {
  task: Task;
  projectKey: string;
  href: string;
  assignee: Member | undefined;
  today: string;
  dragging: boolean;
  picked: boolean;
  targets: WorkflowColumn[];
  onGripPointerDown: (task: Task, event: ReactPointerEvent<HTMLButtonElement>) => void;
  onGripKeyDown: (task: Task, event: React.KeyboardEvent<HTMLButtonElement>) => void;
  onMoveTo: (task: Task, columnId: string) => void;
  claimFocus: (taskId: string) => boolean;
}) {
  const ref = `${projectKey}-${t.number}`;
  const grip = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (claimFocus(t.id)) grip.current?.focus();
  }, [claimFocus, t.id, t.columnId]);
  const overdue = t.dueDate ? isOverdue(t.dueDate, t.state, today) : false;
  const movable = t.canTransition && Boolean(t.columnId);
  return (
    <div
      data-card-id={t.id}
      className={cn(
        'group relative rounded-lg border border-border bg-surface p-3 shadow-sm transition-[border-color,box-shadow,opacity] transition-base hover:border-border-strong hover:shadow-md',
        dragging && !picked && 'opacity-40',
        picked && 'border-accent ring-2 ring-accent/40',
      )}
    >
      <Link to={href} preventScrollReset className={cn('block after:absolute after:inset-0 after:rounded-lg', movable ? 'pl-7 pr-7' : 'pr-7')}>
        <span className="flex items-center gap-1.5 font-mono text-xs text-muted"><TypeIcon type={t.type} /> {ref}</span>
        <span className="mt-1 line-clamp-3 block break-words text-base font-medium">{t.title}</span>
      </Link>
      <div className={cn('mt-2 flex flex-wrap items-center gap-2 text-xs', movable && 'pl-7')}>
        <PriorityBadge priority={t.priority} hideNormal />
        {t.dueDate ? (
          <span className={cn('inline-flex items-center gap-1 tabular', overdue ? 'font-medium text-danger' : 'text-muted')}>
            {overdue ? <AlertCircle className="size-3" aria-hidden="true" /> : null}
            {formatDate(t.dueDate, { month: 'short', day: 'numeric' })}{overdue ? <span className="sr-only"> (overdue)</span> : null}
          </span>
        ) : null}
        {t.blockedReason ? <span className="font-medium text-danger">Blocked</span> : null}
        <span className="ml-auto">{t.assigneeId ? <Avatar name={assignee?.name ?? 'Member'} id={t.assigneeId} size="sm" /> : <span className="text-muted">Unassigned</span>}</span>
      </div>
      {movable ? (
        <button
          type="button"
          ref={grip}
          data-handle-id={t.id}
          aria-label={`Move ${ref}`}
          aria-describedby="board-help"
          aria-pressed={picked}
          className="touch-none absolute left-0.5 top-2 z-10 flex h-8 w-[26px] cursor-grab items-center justify-center rounded text-muted hover:bg-surface-2 hover:text-ink active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus)]"
          onPointerDown={(e) => onGripPointerDown(t, e)}
          onKeyDown={(e) => onGripKeyDown(t, e)}
        >
          <GripVertical className="size-4" aria-hidden="true" />
        </button>
      ) : null}
      {movable && targets.length > 0 ? (
        <div className="absolute right-1.5 top-1.5 z-10">
          <Menu>
            <MenuTrigger asChild>
              <IconButton size="sm" label={`Move ${ref} to column`} icon={<MoreHorizontal />} tooltip={false} />
            </MenuTrigger>
            <MenuContent>
              <MenuLabel>Move to</MenuLabel>
              {targets.map((c) => {
                const I = stateLook(c.category).icon;
                return <MenuItem key={c.id} onSelect={() => onMoveTo(t, c.id)}><I aria-hidden="true" /> {c.name}</MenuItem>;
              })}
            </MenuContent>
          </Menu>
        </div>
      ) : null}
    </div>
  );
}
