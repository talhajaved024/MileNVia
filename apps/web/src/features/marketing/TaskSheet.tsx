import { AlertTriangle, ExternalLink, SearchX, Trash2 } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { MARKETING_PRIORITIES, MARKETING_STATUSES, type MarketingBrand, type MarketingTask } from '@/api/contract';
import { describeError, isApiError } from '@/api/errors';
import { forgetInaccessible, useDeleteMarketingTask, useEditMarketingTask, useMarketingTask } from '@/api/marketing';
import { useQueryClient } from '@tanstack/react-query';
import { useIdentity } from '@/auth/session';
import { MARKETING_PRIORITY_META, MARKETING_STATUS_META, MarketingPriorityChip, MarketingStatusChip } from '@/design-system/badge';
import { Button } from '@/design-system/button';
import { ConfirmDialog } from '@/design-system/dialog';
import { Field, Input, Select, Textarea } from '@/design-system/field';
import { Sheet } from '@/design-system/sheet';
import { EmptyState, ErrorState, Skeleton } from '@/design-system/states';
import { toast } from '@/design-system/toast';
import { useReportDirty } from '@/features/tasks/shared';
import {
  cellDate,
  cellProgress,
  type DraftField,
  diffDraft,
  draftFrom,
  type FieldErrors,
  ownerNames,
  PLANNING_FIELDS,
  PROGRESS_FIELDS,
  safeHref,
  type TaskDraft,
  taskErrorsFrom,
  validateDraft,
} from './model';
import { OwnersPicker } from './OwnersPicker';

/** Deep-linkable row detail (`?task=<uuid>`); the tracker underneath keeps its scroll position. */
export function MarketingTaskSheet({ brands }: { brands: Map<string, MarketingBrand> }) {
  const [params, setParams] = useSearchParams();
  const taskId = params.get('task');
  const close = () => {
    const next = new URLSearchParams(params);
    next.delete('task');
    setParams(next, { preventScrollReset: true });
  };
  return (
    <Sheet open={Boolean(taskId)} onOpenChange={(open) => !open && close()} title="Tracker task" hideTitle>
      {taskId ? <TaskLoader key={taskId} taskId={taskId} brands={brands} onClose={close} /> : null}
    </Sheet>
  );
}

function TaskLoader({ taskId, brands, onClose }: { taskId: string; brands: Map<string, MarketingBrand>; onClose: () => void }) {
  const task = useMarketingTask(taskId);
  const queryClient = useQueryClient();
  const { id: userId } = useIdentity();
  const gone = isApiError(task.error, 'not_found') || isApiError(task.error, 'forbidden');
  // Transfer, reassignment or a removed owner: clear the inaccessible detail and refresh the brands still visible.
  useEffect(() => {
    if (gone) forgetInaccessible(queryClient, userId);
  }, [gone, queryClient, userId]);

  if (task.isPending) {
    return (
      <div className="flex flex-col gap-3 p-5" role="status" aria-label="Loading task">
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="h-24" />
        <Skeleton className="h-40" />
      </div>
    );
  }
  if (gone) {
    return (
      <div className="p-5">
        <EmptyState title="This task is no longer available" icon={<SearchX />} action={<Button onClick={onClose}>Close</Button>}>
          It may have been reassigned to someone else, or its brand moved to another manager. The tracker shows what you can still see.
        </EmptyState>
      </div>
    );
  }
  if (task.isError) return <div className="p-5"><ErrorState error={task.error} onRetry={() => void task.refetch()} /></div>;
  return <TaskForm task={task.data} brand={brands.get(task.data.brandId)} onClose={onClose} />;
}

function TaskForm({ task, brand, onClose }: { task: MarketingTask; brand: MarketingBrand | undefined; onClose: () => void }) {
  const edit = useEditMarketingTask();
  const remove = useDeleteMarketingTask();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [edits, setEdits] = useState<Partial<TaskDraft>>({});
  const [errors, setErrors] = useState<FieldErrors>({});
  const [alert, setAlert] = useState<{ title: string; message: string } | null>(null);
  const draft: TaskDraft = { ...draftFrom(task), ...edits };
  const allowed: readonly DraftField[] = task.canManage ? [...PLANNING_FIELDS, ...PROGRESS_FIELDS] : task.canUpdateProgress ? PROGRESS_FIELDS : [];
  const changes = diffDraft(task, draft, allowed);
  const dirty = Object.keys(changes).length > 0;
  useReportDirty(`marketing-task-${task.id}`, dirty);

  const set = <K extends DraftField>(field: K, value: TaskDraft[K]) => {
    setEdits((e) => ({ ...e, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  };
  const can = (field: DraftField) => allowed.includes(field);

  const save = () => {
    const local = validateDraft(draft);
    const relevant = Object.fromEntries(Object.entries(local).filter(([f]) => can(f as DraftField))) as FieldErrors;
    setErrors(relevant);
    setAlert(null);
    if (Object.keys(relevant).length || !dirty) return;
    edit.mutate(
      { task, changes },
      {
        onSuccess: (saved) => {
          setEdits({});
          toast.success('Task saved', `${saved.taskCode} ${saved.title}`);
        },
        onError: (error) => {
          if (isApiError(error, 'not_found')) return; // the loader shows the "no longer available" state
          if (isApiError(error) && error.code === 'STALE_VERSION') {
            // The row is reloaded; the person's edits stay on top of the latest values for review.
            setAlert({ title: 'Changed by someone else', message: 'The latest values are loaded. Your edits are kept: review them and save again.' });
            return;
          }
          const mapped = taskErrorsFrom(error, draft);
          setErrors(mapped);
          setAlert(describeError(error));
        },
      },
    );
  };

  const deleteTask = async () => {
    try {
      await remove.mutateAsync(task);
      toast.success('Task deleted', `${task.taskCode} ${task.title}`);
      onClose();
    } catch (error) {
      if (isApiError(error, 'not_found')) return; // the loader shows the "no longer available" state
      if (isApiError(error) && error.code === 'STALE_VERSION') {
        setAlert({ title: 'Changed by someone else', message: 'The latest values are loaded. Check them before deleting again.' });
        return;
      }
      setAlert(describeError(error));
    }
  };

  const statusOptions = (
    <>
      <option value="">Not set</option>
      {MARKETING_STATUSES.map((s) => <option key={s} value={s}>{MARKETING_STATUS_META[s].label}</option>)}
    </>
  );
  const href = safeHref(task.link);

  return (
    <form
      className="flex min-h-full flex-col"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <header className="border-b border-border px-5 pb-4 pt-5">
        <p className="font-mono text-sm text-muted">{task.taskCode}{brand ? ` · ${brand.name}` : ''}</p>
        <h2 className="mt-1 text-xl font-semibold tracking-[-0.01em]">{task.title}</h2>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {task.status ? <MarketingStatusChip status={task.status} /> : null}
          {task.priority ? <MarketingPriorityChip priority={task.priority} /> : null}
          {task.progress !== null ? <span className="tabular text-sm text-muted">{cellProgress(task.progress)}</span> : null}
        </div>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-muted">Assigned by</dt>
          <dd>{task.assignedBy?.name ?? ''}</dd>
          {can('owners') ? null : (
            <>
              <dt className="text-muted">Owners</dt>
              <dd>{ownerNames(task.owners)}</dd>
            </>
          )}
        </dl>
      </header>

      <div className="flex flex-1 flex-col gap-6 px-5 py-5">
        {alert ? (
          <div role="alert" className="flex items-start gap-2 rounded-md bg-danger-soft px-3 py-2.5 text-sm text-danger">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span><strong className="font-semibold">{alert.title}.</strong> {alert.message}</span>
          </div>
        ) : null}

        <Section title="Plan" note={task.canManage ? undefined : "Set by the task's creator or brand manager."}>
          {task.canManage ? (
            <>
              <Field label="Task title" required error={errors.title}>{(p) => <Input {...p} value={draft.title} maxLength={200} onChange={(e) => set('title', e.target.value)} />}</Field>
              <Field label="Task description" error={errors.description}>{(p) => <Textarea {...p} value={draft.description} maxLength={8000} onChange={(e) => set('description', e.target.value)} />}</Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Assigned date" error={errors.assignedDate}>{(p) => <Input {...p} type="date" value={draft.assignedDate} onChange={(e) => set('assignedDate', e.target.value)} />}</Field>
                <Field label="Deadline" error={errors.deadline}>{(p) => <Input {...p} type="date" value={draft.deadline} onChange={(e) => set('deadline', e.target.value)} />}</Field>
              </div>
              <Field label="Priority" error={errors.priority}>
                {(p) => (
                  <Select {...p} value={draft.priority} onChange={(e) => set('priority', e.target.value as TaskDraft['priority'])}>
                    <option value="">Not set</option>
                    {MARKETING_PRIORITIES.map((v) => <option key={v} value={v}>{MARKETING_PRIORITY_META[v].label}</option>)}
                  </Select>
                )}
              </Field>
              <OwnersPicker value={draft.owners} onChange={(owners) => set('owners', owners)} error={errors.owners} forTask={task.id} />
            </>
          ) : (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <ReadOnly label="Description">{task.description}</ReadOnly>
              <ReadOnly label="Assigned date">{cellDate(task.assignedDate)}</ReadOnly>
              <ReadOnly label="Deadline">{cellDate(task.deadline)}</ReadOnly>
              <ReadOnly label="Priority">{task.priority ? MARKETING_PRIORITY_META[task.priority].label : ''}</ReadOnly>
            </dl>
          )}
        </Section>

        <Section title="Progress and updates">
          {task.canUpdateProgress ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Current progress (%)" error={errors.progress} hint="0–100. Leave blank if not tracked.">
                  {(p) => <Input {...p} type="number" inputMode="numeric" min={0} max={100} step={1} value={draft.progress} onChange={(e) => set('progress', e.target.value)} />}
                </Field>
                <Field label="Status" error={errors.status}>
                  {(p) => <Select {...p} value={draft.status} onChange={(e) => set('status', e.target.value as TaskDraft['status'])}>{statusOptions}</Select>}
                </Field>
              </div>
              <Field label="Completion date" error={errors.completionDate}>{(p) => <Input {...p} type="date" value={draft.completionDate} onChange={(e) => set('completionDate', e.target.value)} />}</Field>
              <Field label="Remarks / latest update" error={errors.remarks}>{(p) => <Textarea {...p} value={draft.remarks} maxLength={4000} onChange={(e) => set('remarks', e.target.value)} />}</Field>
              <Field label="Link" error={errors.link} hint="A full web address, for example https://drive.example.com/folder.">
                {(p) => <Input {...p} type="url" inputMode="url" value={draft.link} maxLength={2048} onChange={(e) => set('link', e.target.value)} />}
              </Field>
            </>
          ) : (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <ReadOnly label="Current progress">{cellProgress(task.progress)}</ReadOnly>
              <ReadOnly label="Status">{task.status ? MARKETING_STATUS_META[task.status].label : ''}</ReadOnly>
              <ReadOnly label="Completion date">{cellDate(task.completionDate)}</ReadOnly>
              <ReadOnly label="Remarks / latest update">{task.remarks}</ReadOnly>
            </dl>
          )}
          {href ? (
            <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">
              Open link <ExternalLink className="size-3.5" aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span>
            </a>
          ) : null}
        </Section>
      </div>

      {allowed.length ? (
        <footer className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-border bg-surface px-5 py-3">
          {dirty ? (
            <span className="mr-auto text-sm text-muted" role="status">Unsaved changes</span>
          ) : task.canDelete ? (
            <Button type="button" variant="ghost" className="mr-auto text-danger" onClick={() => setConfirmDelete(true)}><Trash2 aria-hidden="true" /> Delete</Button>
          ) : null}
          {dirty ? <Button type="button" onClick={() => { setEdits({}); setErrors({}); setAlert(null); }}>Discard</Button> : <Button type="button" onClick={onClose}>Close</Button>}
          <Button type="submit" variant="primary" loading={edit.isPending} disabled={!dirty}>Save changes</Button>
        </footer>
      ) : null}
      {confirmDelete ? (
        <ConfirmDialog
          open
          onOpenChange={setConfirmDelete}
          title={`Delete ${task.taskCode}?`}
          description={<>“{task.title}” is removed from the tracker and from analytics for everyone. This cannot be undone here.</>}
          confirmLabel="Delete task"
          onConfirm={deleteTask}
        />
      ) : null}
    </form>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <div>
        <h3 className="text-base font-semibold">{title}</h3>
        {note ? <p className="text-sm text-muted">{note}</p> : null}
      </div>
      {children}
    </section>
  );
}

function ReadOnly({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="whitespace-pre-wrap break-words">{children}</dd>
    </>
  );
}
