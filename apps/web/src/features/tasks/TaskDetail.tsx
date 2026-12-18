import { Archive, Check, Clock, Eye, EyeOff, Link2, MoreHorizontal, Pencil, X } from 'lucide-react';
import { useCatalog } from '@/api/lookups';
import { useIdentity } from '@/auth/session';
import { formatInstant } from '@/lib/format';
import { Tabs } from 'radix-ui';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { Task } from '@/api/contract';
import { useEditTask, useProject, useTask } from '@/api/queries';
import { useArchiveTask, useReviewTask, useWatch } from '@/api/tasks-extra';
import { Badge } from '@/design-system/badge';
import { Button, IconButton } from '@/design-system/button';
import { ConfirmDialog } from '@/design-system/dialog';
import { Field, Input, Textarea } from '@/design-system/field';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/design-system/menu';
import { ErrorState, Skeleton } from '@/design-system/states';
import { toast } from '@/design-system/toast';
import { announce } from '@/design-system/live-region';
import { Comments } from './Comments';
import { TypeIcon } from './meta';
import { useMemberMap } from './people';
import { reportWriteError, UnsavedGuard, useReportDirty } from './shared';
import { TaskProperties } from './TaskProperties';
import { TaskAttachments, TaskChecklist, TaskDependencies, TaskDescription, TaskHistory, TaskSubtasks, TaskTime } from './TaskSections';

function TitleEditor({ task: t }: { task: Task }) {
  const edit = useEditTask(t.id);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  useReportDirty(`title-${t.id}`, editing && title.trim() !== t.title);
  const save = () => {
    const next = title.trim();
    if (!next || next === t.title) return setEditing(false);
    edit.mutate(
      { title: next, expectedVersion: t.version },
      {
        onSuccess: () => {
          setEditing(false);
          toast.success('Title updated');
        },
        onError: (error) => reportWriteError(error, 'Title not saved'),
      },
    );
  };
  if (editing) {
    return (
      <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label htmlFor={`title-${t.id}`} className="sr-only">Task title</label>
        <Input id={`title-${t.id}`} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} autoFocus className="text-lg font-semibold"
          onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setEditing(false))} />
        <IconButton type="submit" label="Save title" icon={<Check />} variant="secondary" disabled={edit.isPending || !title.trim()} />
        <IconButton label="Cancel editing" icon={<X />} onClick={() => setEditing(false)} />
      </form>
    );
  }
  return (
    <div className="flex items-start gap-2">
      <h2 id={`task-title-${t.id}`} className="min-w-0 flex-1 break-words text-xl font-semibold tracking-[-0.01em]">{t.title}</h2>
      {t.canEdit ? <IconButton label="Edit title" icon={<Pencil />} onClick={() => { setTitle(t.title); setEditing(true); }} /> : null}
    </div>
  );
}

function ReviewBanner({ task: t }: { task: Task }) {
  const review = useReviewTask(t.id);
  const [changes, setChanges] = useState(false);
  const [reason, setReason] = useState('');
  const decide = (decision: 'approve' | 'changes', why?: string) =>
    review.mutateAsync({ expectedVersion: t.version, decision, ...(why ? { reason: why } : {}) }).then(
      (updated) => {
        announce(decision === 'approve' ? `Task #${updated.number} approved` : `Changes requested on task #${updated.number}`);
        toast.success(decision === 'approve' ? 'Approved' : 'Changes requested');
      },
      (error) => {
        reportWriteError(error, 'Review not recorded');
        throw error;
      },
    );
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/30 bg-warning-soft px-4 py-3">
      <p className="min-w-0 flex-1 text-base">This task is waiting for your review.</p>
      <Button size="sm" onClick={() => { setReason(''); setChanges(true); }} disabled={review.isPending}>Request changes</Button>
      <Button size="sm" variant="primary" onClick={() => void decide('approve').catch(() => undefined)} loading={review.isPending && review.variables?.decision === 'approve'}>Approve</Button>
      {changes ? (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setChanges(false)}
          tone="primary"
          title="Request changes"
          description={`Send #${t.number} back to the assignee with a short reason for the history.`}
          confirmLabel="Request changes"
          onConfirm={() => (reason.trim() ? decide('changes', reason.trim()) : Promise.reject(new Error('reason')))}
        >
          <Field label="Reason" required hint="Up to 200 characters.">
            {(p) => <Textarea {...p} value={reason} maxLength={200} rows={3} autoFocus onChange={(e) => setReason(e.target.value)} />}
          </Field>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

function TaskActions({ task: t, onArchived }: { task: Task; onArchived: () => void }) {
  const { state: watch, toggle } = useWatch(t.id);
  const archive = useArchiveTask(t);
  const [confirming, setConfirming] = useState(false);
  const watching = watch.data?.watching ?? false;
  return (
    <div className="flex items-center gap-1">
      <IconButton
        label={watching ? 'Stop watching' : 'Watch task'}
        icon={watching ? <EyeOff /> : <Eye />}
        aria-pressed={watching}
        disabled={watch.isPending || toggle.isPending}
        onClick={() => toggle.mutate(!watching, {
          onSuccess: (w) => toast.success(w.watching ? 'Watching this task' : 'Stopped watching'),
          onError: (e) => toast.fromError(e, 'Watch not changed'),
        })}
      />
      <Menu>
        <MenuTrigger asChild>
          <IconButton label="Task actions" icon={<MoreHorizontal />} />
        </MenuTrigger>
        <MenuContent align="end">
          <MenuItem onSelect={() => {
            void navigator.clipboard?.writeText(`${window.location.origin}/tasks/${t.id}`).then(() => toast.success('Link copied'), () => toast.error('Could not copy the link'));
          }}><Link2 aria-hidden="true" /> Copy link</MenuItem>
          {t.canArchive ? (
            <>
              <MenuSeparator />
              <MenuItem onSelect={() => setConfirming(true)} className="text-danger"><Archive aria-hidden="true" /> Archive task</MenuItem>
            </>
          ) : null}
        </MenuContent>
      </Menu>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Archive #${t.number}?`}
        description="The task leaves boards and lists. Its history is kept for audit."
        confirmLabel="Archive task"
        onConfirm={() =>
          archive.mutateAsync(t.version).then(
            () => { toast.success(`#${t.number} archived`); onArchived(); },
            (e) => { reportWriteError(e, 'Task not archived'); throw e; },
          )
        }
      />
    </div>
  );
}

const tabClass = 'relative h-9 px-3 text-sm font-medium text-muted hover:text-ink data-[state=active]:text-ink after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full data-[state=active]:after:bg-accent';

/** Task detail used by both the drawer and the full page. */
export function TaskDetail({ taskId, onClose }: { taskId: string; onClose?: () => void }) {
  const task = useTask(taskId);
  const navigate = useNavigate();
  const projectId = task.data?.projectId;
  const project = useProject(projectId ?? '');
  const { map: members } = useMemberMap(projectId);
  const [tab, setTab] = useState('comments');
  const catalog = useCatalog();
  const identity = useIdentity();

  if (task.isPending) {
    return (
      <div className="flex flex-col gap-4 p-5" role="status" aria-label="Loading task">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-7 w-3/4" />
        <Skeleton className="h-24" />
      </div>
    );
  }
  if (task.isError) return <div className="p-5"><ErrorState error={task.error} onRetry={() => void task.refetch()} /></div>;
  const t = task.data;
  const p = projectId ? project.data : undefined;
  /*
   * The person who reported a bug-board item, when they are a current member whose role the catalog marks as never
   * taking assigned work: a Bug Reporter. Only they reach this thread through the Bugs workspace (HR-0019 asks for an
   * explicit flag).
   */
  const reporter = t.board === 'bugs' ? members.get(t.reporterId) : undefined;
  const sharedWith = reporter && !catalog.canBeAssignee(reporter.role) ? reporter.name : undefined;

  return (
    <UnsavedGuard>
      <article className="@container flex flex-col gap-5 p-5" aria-labelledby={`task-title-${t.id}`}>
        <header className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
            <TypeIcon type={t.type} />
            <span className="font-mono">{t.projectKey}-{t.number}</span>
            {p ? <span className="truncate">· {p.name}</span> : null}
            {t.blockedReason ? <Badge tone="danger">Blocked</Badge> : null}
            {task.isPlaceholderData || task.isFetching ? <span className="text-xs">Refreshing…</span> : null}
            <div className="ml-auto"><TaskActions task={t} onArchived={() => (onClose ? onClose() : navigate(`/projects/${t.projectId}/list`))} /></div>
          </div>
          <TitleEditor task={t} />
        </header>

        {t.canReview && t.state === 'review' ? <ReviewBanner task={t} /> : null}
        {t.autoCloseAt ? (
          <p role="status" className="flex items-start gap-2 rounded-lg border border-border bg-surface-2 px-4 py-3 text-base">
            <Clock className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden="true" />
            <span>
              Resolved. Closes automatically on <time dateTime={new Date(t.autoCloseAt).toISOString()}>{formatInstant(t.autoCloseAt, identity.timezone, { dateStyle: 'medium', timeStyle: 'short' })}</time>
              {identity.timezone ? ` (${identity.timezone})` : ''} unless it is closed or reopened first.
            </span>
          </p>
        ) : null}

        {/* Properties render once: after the description on narrow containers, as a sticky sidebar on wide ones. */}
        <div className="grid gap-6 @3xl:grid-cols-[minmax(0,1fr)_280px] @3xl:items-start">
          <div className="min-w-0 @3xl:col-start-1 @3xl:row-start-1"><TaskDescription task={t} /></div>
          <aside aria-label="Task properties" className="rounded-lg border border-border p-3 @3xl:sticky @3xl:top-4 @3xl:col-start-2 @3xl:row-span-2 @3xl:row-start-1">
            <TaskProperties task={t} project={p} members={members} />
          </aside>
          <div className="flex min-w-0 flex-col gap-6 @3xl:col-start-1 @3xl:row-start-2">
            <TaskSubtasks task={t} project={p} />
            <TaskChecklist task={t} />
            <TaskDependencies task={t} />
            <TaskAttachments task={t} />
            <Tabs.Root value={tab} onValueChange={setTab} className="flex flex-col gap-4">
              <Tabs.List aria-label="Task activity" className="flex border-b border-border">
                <Tabs.Trigger value="comments" className={tabClass}>Discussion</Tabs.Trigger>
                <Tabs.Trigger value="history" className={tabClass}>History</Tabs.Trigger>
                <Tabs.Trigger value="time" className={tabClass}>Time</Tabs.Trigger>
              </Tabs.List>
              <Tabs.Content value="comments" className="focus-visible:outline-none"><Comments taskId={t.id} members={members} canComment={t.canComment} sharedWith={sharedWith} /></Tabs.Content>
              <Tabs.Content value="history" className="focus-visible:outline-none"><TaskHistory task={t} members={members} /></Tabs.Content>
              <Tabs.Content value="time" className="focus-visible:outline-none"><TaskTime task={t} members={members} /></Tabs.Content>
            </Tabs.Root>
          </div>
        </div>
      </article>
    </UnsavedGuard>
  );
}
