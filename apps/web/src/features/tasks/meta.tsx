import { AlertTriangle, ArrowDown, ArrowUp, Bookmark, Bug, CheckSquare, Equal, type LucideIcon } from 'lucide-react';
import type { Priority, TaskType } from '@/api/contract';
import { useCatalog } from '@/api/lookups';
import { Badge, type Tone } from '@/design-system/badge';

/*
 * Priority and type are conveyed by icon + text (spec §02: never colour alone). Labels come from the database catalog
 * (contract 0.21.0); only icons and tones are keyed by code, and an unknown code renders neutrally with its raw value.
 */
type Look = { icon: LucideIcon; tone: Tone };
const PRIORITY_LOOK: Partial<Record<Priority, Look>> = {
  urgent: { icon: AlertTriangle, tone: 'danger' },
  high: { icon: ArrowUp, tone: 'warning' },
  normal: { icon: Equal, tone: 'neutral' },
  low: { icon: ArrowDown, tone: 'info' },
};
export const priorityIcon = (priority: string): LucideIcon => PRIORITY_LOOK[priority as Priority]?.icon ?? Equal;

const TYPE_ICON: Partial<Record<TaskType, LucideIcon>> = { task: CheckSquare, bug: Bug, story: Bookmark };
export const typeIcon = (type: string): LucideIcon => TYPE_ICON[type as TaskType] ?? CheckSquare;

/** `hideNormal`: the default priority is not repeated on every card (it is the catalog's own `normal` code). */
export function PriorityBadge({ priority, hideNormal = false }: { priority: Priority; hideNormal?: boolean }) {
  const catalog = useCatalog();
  if (hideNormal && priority === 'normal') return null;
  const { icon: Icon, tone } = PRIORITY_LOOK[priority] ?? { icon: Equal, tone: 'neutral' as Tone };
  return (
    <Badge tone={tone}>
      <Icon aria-hidden="true" />
      {catalog.label('taskPriorities', priority)}
    </Badge>
  );
}

export function TypeIcon({ type, className }: { type: TaskType; className?: string }) {
  const catalog = useCatalog();
  const Icon = TYPE_ICON[type] ?? CheckSquare;
  return <Icon className={className ?? 'size-3.5 text-muted'} aria-label={catalog.label('taskTypes', type)} role="img" />;
}

/** Human copy for history/activity/notification event types (server operation ids). */
const EVENT_COPY: Record<string, string> = {
  createTask: 'created the task',
  editTask: 'edited details',
  planTask: 'updated planning',
  transition: 'changed status',
  move: 'moved the task',
  reviewTask: 'reviewed the task',
  comment: 'commented',
  upload: 'attached a file',
  addDependency: 'added a dependency',
  tagTask: 'added a label',
  addChecklistItem: 'added a checklist item',
  checkItem: 'updated the checklist',
  logTime: 'logged time',
  stopTimer: 'logged time',
  archiveTask: 'archived the task',
  bulkTransition: 'changed status',
  watch: 'started watching',
  // Contract 0.20.0: a Bug Reporter filed the bug (the event that creates it in the backlog).
  reportBug: 'reported a bug',
  // Contract 0.22.0: system events with no person behind them (the actor is shown as "System").
  autoCloseBug: 'closed the bug automatically, 24 hours after it was resolved',
  assignBugReporter: 'assigned the bug to its reporter',
};

export function describeEvent(type: string): string {
  return EVENT_COPY[type] ?? type.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}
