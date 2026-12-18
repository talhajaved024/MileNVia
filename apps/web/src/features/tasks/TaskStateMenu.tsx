import { ChevronDown } from 'lucide-react';
import { useCatalog } from '@/api/lookups';
import { useState } from 'react';
import type { Task, TaskState } from '@/api/contract';
import { useTransitionTask } from '@/api/queries';
import { stateLook, StatusChip } from '@/design-system/badge';
import { Field, Textarea } from '@/design-system/field';
import { ConfirmDialog } from '@/design-system/dialog';
import { announce } from '@/design-system/live-region';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from '@/design-system/menu';
import { toast } from '@/design-system/toast';
import { cn } from '@/lib/cn';

/** Reopening (from done/cancelled) and returning review -> in progress require a reason (spec §06). */
export function needsReason(from: TaskState, to: TaskState): boolean {
  return ((from === 'done' || from === 'cancelled') && to !== from) || (from === 'review' && to === 'active');
}

export function useTaskTransition(projectId?: string) {
  const transition = useTransitionTask(projectId);
  const catalog = useCatalog();
  const [pending, setPending] = useState<{ task: Task; to: TaskState } | null>(null);
  const [reason, setReason] = useState('');

  const run = (task: Task, to: TaskState, why?: string) =>
    transition.mutateAsync({ task, state: to, reason: why }).then(
      (updated) => {
        announce(`Task #${updated.number} moved to ${catalog.label('taskStates', updated.state)}`);
      },
      (error) => {
        toast.fromError(error, `Could not move task #${task.number}`);
        throw error;
      },
    );

  const request = (task: Task, to: TaskState) => {
    if (to === task.state) return;
    if (needsReason(task.state, to)) {
      setReason('');
      setPending({ task, to });
    } else {
      void run(task, to).catch(() => undefined);
    }
  };

  const dialog = pending ? (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && setPending(null)}
      tone="primary"
      title={pending.task.state === 'review' ? 'Request changes' : 'Reopen task'}
      description={`Move #${pending.task.number} to ${catalog.label('taskStates', pending.to)}. Add a short reason for the history.`}
      confirmLabel={pending.task.state === 'review' ? 'Request changes' : 'Reopen'}
      onConfirm={async () => {
        const why = reason.trim();
        if (!why) {
          toast.error('A reason is required');
          throw new Error('reason required');
        }
        await run(pending.task, pending.to, why);
      }}
    >
      <Field label="Reason" required hint="Up to 200 characters.">
        {(p) => <Textarea {...p} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />}
      </Field>
    </ConfirmDialog>
  ) : null;

  return { request, dialog, isPending: transition.isPending };
}

/** Status control: a menu of states when the server says the task is editable, else a read-only chip. */
export function TaskStateMenu({ task, projectId, size = 'md' }: { task: Task; projectId?: string; size?: 'sm' | 'md' }) {
  const { request, dialog } = useTaskTransition(projectId);
  // Server-evaluated: workflow transitions + the user's role/assignment (Task.allowedStates).
  const catalog = useCatalog();
  // Server order from the catalog; the choices themselves are the task's own `allowedStates`.
  const allowed = catalog.sorted('taskStates', task.allowedStates.filter((s) => s !== task.state));
  if (!task.canTransition || allowed.length === 0) return <StatusChip state={task.state} />;
  return (
    <>
      <Menu>
        <MenuTrigger
          className={cn('inline-flex items-center gap-1 rounded-full transition-base hover:brightness-95', size === 'sm' && 'touch-target')}
          aria-label={`Status: ${catalog.label('taskStates', task.state)}. Change status`}
        >
          <StatusChip state={task.state} />
          <ChevronDown className="size-3.5 text-muted" aria-hidden="true" />
        </MenuTrigger>
        <MenuContent align="start">
          <MenuLabel>Move to</MenuLabel>
          {allowed.map((s) => {
            const Icon = stateLook(s).icon;
            return (
              <MenuItem key={s} onSelect={() => request(task, s)}>
                <Icon aria-hidden="true" /> {catalog.label('taskStates', s)}
              </MenuItem>
            );
          })}
        </MenuContent>
      </Menu>
      {dialog}
    </>
  );
}
