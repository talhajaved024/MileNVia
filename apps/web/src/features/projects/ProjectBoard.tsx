import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Clock, GripVertical, MoreHorizontal, Plus, RefreshCw, Settings2 } from 'lucide-react';
import { type Catalog, useCatalog } from '@/api/lookups';
import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { Member, Task, TaskBoard, TaskState, Workflow } from '@/api/contract';
import { qk, type TaskFilters } from '@/api/query-keys';
import { useIdentity } from '@/auth/session';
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
import { formatDate, formatInstant } from '@/lib/format';
import { PriorityBadge, TypeIcon } from '../tasks/meta';
import { reportWriteError, useTaskHref } from '../tasks/shared';
import { destinations, needsReason } from '../tasks/TaskStateMenu';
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
  lane: Lane;
  beforeId?: string;
}
/**
 * One board column. On the ordinary board it is a workflow column of the project (`/workflow`); on the bug board it
 * is a state of the bug vocabulary from the catalog (`bugStates`, contract 0.22.0). `Target.columnId` holds its id.
 */
interface Lane {
  id: string;
  name: string;
  category: TaskState;
  /** The server filter that selects this lane's cards. */
  filter: TaskFilters;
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

/** Bug lanes a card may be dropped into: its own state (reorder) or a state the server allows (`Task.allowedStates`). */
function allowedBugLanes(task: Task, catalog: Catalog, flow: Workflow): Set<string> {
  const out = new Set<string>();
  if (!task.canTransition) return out;
  out.add(task.state);
  // A state needs a workflow column to hold the card's position (`/move` takes a column).
  for (const s of destinations(catalog, task)) if (flow.columns.some((c) => c.category === s)) out.add(s);
  return out;
}

/**
 * Which board is shown: `?board=` when the catalog offers that code, otherwise the catalog's first board. `null` while
 * the catalog has no boards (an older server): the page then offers Retry instead of guessing.
 */
function useBoardChoice() {
  const catalog = useCatalog();
  const [params, setParams] = useSearchParams();
  const boards = catalog.options('boards');
  const requested = params.get('board');
  const board: TaskBoard | null = boards.find((b) => b.code === requested)?.code ?? boards[0]?.code ?? null;
  const choose = (code: TaskBoard) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('board', code);
        return next;
      },
      { preventScrollReset: true },
    );
  return { boards, board, choose };
}

/**
 * Kanban board over the project's configurable workflow (/workflow). Each column pages independently
 * (columnId filter, rank order). Cards move by pointer/touch drag on the grip, by keyboard (grip → Space,
 * arrows, Space/Enter to drop, Escape to cancel) or by the "Move to" menu; all three call /move with
 * `beforeId` and update optimistically with rollback.
 *
 * Contract 0.22.0: the catalog's `boards` split the view in two. Tasks keeps the project workflow. Bugs has one column
 * per `bugStates` entry (review reads Resolved, done reads Closed), offers only `Task.allowedStates` as destinations
 * and never cancellation, and each column pages on `board=bugs&state=`.
 */
export function ProjectBoard() {
  const { project } = useProjectContext();
  const flow = useWorkflow(project.id);
  const controls = useTaskFilters({ allowState: false, allowSort: false });
  const catalog = useCatalog();
  const queryClient = useQueryClient();
  const identity = useIdentity();
  const { boards, board, choose } = useBoardChoice();
  const bugs = board === 'bugs';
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
  const bugStates = catalog.options('bugStates');
  const lanes = useMemo<Lane[]>(
    () =>
      bugs
        ? bugStates.map((s) => ({ id: s.code, name: s.label, category: s.code, filter: { board: 'bugs', state: s.code } }))
        : columns.map((c) => ({ id: c.id, name: c.name, category: c.category, filter: { ...(board ? { board } : {}), columnId: c.id } })),
    [bugs, bugStates, columns, board],
  );
  /** The lane a card sits in: its state on the bug board, its workflow column otherwise. */
  const laneOf = useCallback((task: Task) => (bugs ? task.state : task.columnId), [bugs]);
  const allowedFor = useCallback(
    (task: Task, f: Workflow) => (bugs ? allowedBugLanes(task, catalog, f) : allowedColumns(task, f)),
    [bugs, catalog],
  );
  const allowed = useMemo(() => (drag && flow.data ? allowedFor(drag.task, flow.data) : new Set<string>()), [drag, flow.data, allowedFor]);

  const register = useCallback((columnId: string, tasks: Task[]) => {
    items.current.set(columnId, tasks);
  }, []);
  const cardsIn = (columnId: string, exclude?: string) => (items.current.get(columnId) ?? []).filter((t) => t.id !== exclude);
  const columnName = (id: string) => lanes.find((c) => c.id === id)?.name ?? 'column';

  /**
   * The workflow column `/move` needs. On the bug board a lane is a state, so the column is the one of the card the
   * dragged card lands before, else the card's own column (reorder), else the project's first column of that state.
   */
  const workflowColumn = (task: Task, lane: Lane, beforeId?: string): string | undefined => {
    if (!bugs) return lane.id;
    const before = beforeId ? cardsIn(lane.id).find((t) => t.id === beforeId) : undefined;
    if (before?.columnId) return before.columnId;
    if (lane.category === task.state && task.columnId) return task.columnId;
    return columns.find((c) => c.category === lane.category)?.id;
  };

  const commit = (task: Task, lane: Lane, beforeId?: string, why?: string) => {
    // Bug board: a status change with no position is a /transition (the server places the card); ordering is a /move.
    const transition = bugs && lane.id !== task.state && !beforeId;
    const columnId = workflowColumn(task, lane, beforeId);
    if (!columnId) {
      const error = new Error('no workflow column');
      reportWriteError(error, `This project's workflow has no ${lane.name} column to hold ${project.key}-${task.number}`);
      return Promise.reject(error);
    }
    return move.mutateAsync({ task, columnId, category: lane.category, transition, ...(beforeId ? { beforeId } : {}), ...(why ? { reason: why } : {}) }).then(
      (updated) => announce(`${project.key}-${updated.number} moved to ${lane.name}`),
      (error) => {
        reportWriteError(error, `Could not move ${project.key}-${task.number}`);
        throw error;
      },
    );
  };

  const request = (task: Task, laneId: string, beforeId?: string) => {
    const lane = lanes.find((c) => c.id === laneId);
    if (!lane) return;
    if (lane.id !== laneOf(task) && needsReason(task.state, lane.category)) {
      setReason('');
      setPending({ task, lane, ...(beforeId ? { beforeId } : {}) });
      return;
    }
    refocus.current = task.id;
    void commit(task, lane, beforeId).catch(() => undefined);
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
    const from = laneOf(task);
    if (event.button !== 0 || !from || !flow.data) return;
    const card = event.currentTarget.closest<HTMLElement>('[data-card-id]');
    if (!card) return;
    event.preventDefault();
    const rect = card.getBoundingClientRect();
    const offset = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const ok = allowedFor(task, flow.data);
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
    const own = laneOf(task);
    if (!flow.data || !own) return;
    const active = drag?.mode === 'keyboard' && drag.task.id === task.id ? drag : null;
    if (!active) {
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        const index = cardsIn(own).findIndex((t) => t.id === task.id);
        setDrag({ task, from: own, mode: 'keyboard', target: { columnId: own, index: Math.max(0, index) } });
        announce(`Picked up ${project.key}-${task.number} in ${columnName(own)}. Use arrow keys to move, Space to drop, Escape to cancel.`);
      }
      return;
    }
    const ok = allowedFor(task, flow.data);
    const order = lanes.filter((c) => ok.has(c.id)).map((c) => c.id);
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
  // The board vocabulary comes from the catalog only: without it there is nothing to show, so offer Retry.
  const missing = board === null ? 'The list of boards' : bugs && bugStates.length === 0 ? 'The list of bug statuses' : null;
  if (missing) {
    return (
      <div className="p-4 md:p-6">
        <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-border bg-surface p-5">
          <p className="font-medium">{missing} did not load</p>
          <p className="text-sm text-muted">The board is built from choices stored on the server. Nothing is shown until they arrive.</p>
          <Button size="sm" onClick={() => void queryClient.invalidateQueries({ queryKey: qk.lookups(identity.id) })}><RefreshCw aria-hidden="true" /> Try again</Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col">
      {boards.length > 1 ? (
        <div role="group" aria-label="Board" className="mx-4 mt-4 inline-flex self-start rounded-lg border border-border bg-surface p-0.5 md:mx-6">
          {boards.map((b) => (
            <button
              key={b.code}
              type="button"
              aria-pressed={b.code === board}
              onClick={() => choose(b.code)}
              className={cn('h-8 rounded-md px-3 text-sm font-medium text-muted transition-base hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus)]', b.code === board && 'bg-accent-soft text-accent-soft-ink hover:text-accent-soft-ink')}
            >
              {b.label}
            </button>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap items-end justify-between gap-3 px-4 pt-4 md:px-6">
        <FilterBar projectId={project.id} members={people} controls={controls} show={{ state: false, sort: false, due: true }} />
        <div className="flex items-center gap-2">
          {!bugs && project.canConfigureWorkflow && !project.archived && flow.data ? <Button onClick={() => setConfiguring(true)}><Settings2 aria-hidden="true" /> Workflow</Button> : null}
          {canCreate ? <Button variant="primary" onClick={() => setCreating(true)}><Plus aria-hidden="true" /> New task</Button> : null}
        </div>
      </div>
      <p id="board-help" className="sr-only">To move a card with the keyboard, focus its grip and press Space. Use arrow keys to choose a column and position, then Space to drop or Escape to cancel.</p>
      {flow.isError ? (
        <div className="p-4 md:p-6"><ErrorState error={flow.error} onRetry={() => void flow.refetch()} /></div>
      ) : (
        /* Horizontal scrolling is contained to the board, never the page (spec §03). */
        <div ref={scroller} className="relative overflow-x-auto overscroll-x-contain p-4 md:p-6" role="region" aria-label={`${project.name} ${catalog.label('boards', board ?? '')} board`} tabIndex={0}>
          <div className="flex min-w-max items-start gap-3">
            {flow.isPending
              ? Array.from({ length: 4 }, (_, i) => <div key={i} className="w-[280px] shrink-0 rounded-xl border border-border bg-surface-2/60 p-2" role="status" aria-label="Loading board"><Skeleton className="h-20" /></div>)
              : lanes.map((col) => (
                  <BoardColumn
                    key={col.id}
                    column={col}
                    columns={lanes}
                    bugs={bugs}
                    laneOf={laneOf}
                    allowedFor={allowedFor}
                    timezone={identity.timezone}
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
          title={bugs ? 'Reopen bug' : pending.task.state === 'review' ? 'Request changes' : 'Reopen task'}
          description={`Move ${project.key}-${pending.task.number} to ${pending.lane.name}. Add a short reason for the history.`}
          confirmLabel={bugs ? 'Move bug' : 'Move task'}
          onConfirm={() => (reason.trim() ? commit(pending.task, pending.lane, pending.beforeId, reason.trim()) : Promise.reject(new Error('reason')))}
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
  bugs,
  laneOf,
  allowedFor,
  timezone,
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
  column: Lane;
  columns: Lane[];
  bugs: boolean;
  laneOf: (task: Task) => string | undefined;
  allowedFor: (task: Task, flow: Workflow) => Set<string>;
  timezone: string | undefined;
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
  const tasks = useTasks(projectId, { ...filters, ...column.filter, sort: 'rank' }, { limit: COLUMN_PAGE });
  const cards = useMemo(() => flattenPages(tasks.data), [tasks.data]);
  const href = useTaskHref();
  useEffect(() => register(column.id, cards), [register, column.id, cards]);
  const Icon = stateLook(column.category).icon;
  const catalog = useCatalog();
  // A workflow column carries the project's own name; its category is read out too. A bug lane is the state itself.
  const categoryLabel = bugs ? column.name : catalog.label('taskStates', column.category);
  const unit = bugs ? 'bugs' : 'tasks';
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
        <span className="tabular ml-auto text-xs font-medium text-muted">{tasks.isPending ? '' : `${cards.length}${tasks.hasNextPage ? '+' : ''}`}<span className="sr-only"> {unit}</span></span>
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
                    timezone={timezone}
                    lane={laneOf(t)}
                    dragging={isDragged}
                    picked={isDragged && drag.mode === 'keyboard'}
                    targets={flow ? columns.filter((c) => c.id !== laneOf(t) && allowedFor(t, flow).has(c.id)) : []}
                    onGripPointerDown={onGripPointerDown}
                    onGripKeyDown={onGripKeyDown}
                    onMoveTo={onMoveTo}
                    claimFocus={claimFocus}
                  />
                </li>
              );
            })}
            {marker !== null && marker >= slots.count ? <li><DropMarker /></li> : null}
            {cards.length === 0 && marker === null ? <li className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted">No {unit}</li> : null}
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
  timezone,
  lane,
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
  timezone: string | undefined;
  /** The lane the card sits in; without one it cannot be moved. */
  lane: string | undefined;
  dragging: boolean;
  picked: boolean;
  targets: Lane[];
  onGripPointerDown: (task: Task, event: ReactPointerEvent<HTMLButtonElement>) => void;
  onGripKeyDown: (task: Task, event: React.KeyboardEvent<HTMLButtonElement>) => void;
  onMoveTo: (task: Task, columnId: string) => void;
  claimFocus: (taskId: string) => boolean;
}) {
  const ref = `${projectKey}-${t.number}`;
  const grip = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (claimFocus(t.id)) grip.current?.focus();
  }, [claimFocus, t.id, lane]);
  const overdue = t.dueDate ? isOverdue(t.dueDate, t.state, today) : false;
  const movable = t.canTransition && Boolean(lane);
  // The server's current name (0.22.0), so an assignee outside the loaded roster, such as a reporter, is still named.
  const assigneeName = t.assigneeName ?? assignee?.name;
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
        <span className="ml-auto inline-flex min-w-0 items-center gap-1.5">
          {t.assigneeId ? (
            <>
              <Avatar name={assigneeName ?? 'Member'} id={t.assigneeId} size="sm" decorative />
              <span className="max-w-28 truncate"><span className="sr-only">Assignee: </span>{assigneeName ?? 'Former member'}</span>
            </>
          ) : <span className="text-muted">Unassigned</span>}
        </span>
      </div>
      {t.autoCloseAt ? (
        <p className={cn('mt-2 flex items-center gap-1 text-xs text-muted', movable && 'pl-7')}>
          <Clock className="size-3 shrink-0" aria-hidden="true" />
          <span>Closes automatically <time dateTime={new Date(t.autoCloseAt).toISOString()}>{formatInstant(t.autoCloseAt, timezone, { dateStyle: 'medium', timeStyle: 'short' })}</time></span>
        </p>
      ) : null}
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
