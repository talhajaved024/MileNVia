import { AlertTriangle, ArrowDown, ArrowUp, Bookmark, Bug, CheckSquare, Equal, type LucideIcon } from 'lucide-react';
import type { Priority, TaskType } from '@/api/contract';
import { Badge, type Tone } from '@/design-system/badge';

/** Priority and type are conveyed by icon + text (spec §02: never colour alone). */
export const PRIORITY_META: Record<Priority, { label: string; icon: LucideIcon; tone: Tone }> = {
  urgent: { label: 'Urgent', icon: AlertTriangle, tone: 'danger' },
  high: { label: 'High', icon: ArrowUp, tone: 'warning' },
  normal: { label: 'Normal', icon: Equal, tone: 'neutral' },
  low: { label: 'Low', icon: ArrowDown, tone: 'info' },
};

export const TYPE_META: Record<TaskType, { label: string; icon: LucideIcon }> = {
  task: { label: 'Task', icon: CheckSquare },
  bug: { label: 'Bug', icon: Bug },
  story: { label: 'Story', icon: Bookmark },
};

export function PriorityBadge({ priority, hideNormal = false }: { priority: Priority; hideNormal?: boolean }) {
  if (hideNormal && priority === 'normal') return null;
  const meta = PRIORITY_META[priority];
  const Icon = meta.icon;
  return (
    <Badge tone={meta.tone}>
      <Icon aria-hidden="true" />
      {meta.label}
    </Badge>
  );
}

export function TypeIcon({ type, className }: { type: TaskType; className?: string }) {
  const meta = TYPE_META[type];
  const Icon = meta.icon;
  return <Icon className={className ?? 'size-3.5 text-muted'} aria-label={meta.label} role="img" />;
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
};

export function describeEvent(type: string): string {
  return EVENT_COPY[type] ?? type.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}
