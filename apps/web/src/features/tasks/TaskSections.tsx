import { Download, FileText, ImageIcon, Link2, Pause, Play, Plus, Upload } from 'lucide-react';
import { fromDate, parseDateTime, toCalendarDateTime, toZoned } from '@internationalized/date';
import { useCatalog } from '@/api/lookups';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { saveBlob, api } from '@/api/client';
import type { Member, Project, Task } from '@/api/contract';
import { isApiError } from '@/api/errors';
import { flattenPages, newIdempotencyKey, useEditTask, useTasks } from '@/api/queries';
import {
  useAddChecklistItem,
  useAddDependency,
  useAttachments,
  useChecklist,
  useCheckItem,
  useCreateSubtask,
  useDependencies,
  useLogTime,
  useSubtasks,
  useTaskHistory,
  useTimeEntries,
  useTimer,
  useUploadAttachment,
} from '@/api/tasks-extra';
import { useIdentity } from '@/auth/session';
import { Checkbox } from '@/design-system/checkbox';
import { DateTimeField } from '@/design-system/date-field';
import { StatusChip } from '@/design-system/badge';
import { Button, IconButton } from '@/design-system/button';
import { Field, Input, Textarea } from '@/design-system/field';
import { Kbd } from '@/design-system/kbd';
import { ErrorState, LoadMore, Skeleton } from '@/design-system/states';
import { toast } from '@/design-system/toast';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { formatBytes, formatInstant, formatMinutes, formatRelative, parseDuration } from '@/lib/format';
import { describeEvent } from './meta';
import { DetailSection, Person, reportWriteError, useReportDirty, useTaskHref } from './shared';

const loading = (label: string) => (
  <div className="flex flex-col gap-2" role="status" aria-label={label}>
    <Skeleton className="h-8" />
    <Skeleton className="h-8" />
  </div>
);

// ---- description ----------------------------------------------------------------------------------
export function TaskDescription({ task: t }: { task: Task }) {
  const edit = useEditTask(t.id);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const dirty = editing && draft !== t.description;
  useReportDirty(`description-${t.id}`, dirty);
  const save = () =>
    edit.mutate(
      { expectedVersion: t.version, description: draft },
      {
        onSuccess: () => {
          setEditing(false);
          toast.success('Description updated');
        },
        onError: (e) => reportWriteError(e, 'Description not saved'),
      },
    );
  return (
    <DetailSection
      id={`desc-${t.id}`}
      title="Description"
      actions={t.canEdit && !editing ? <Button size="sm" variant="ghost" onClick={() => { setDraft(t.description); setEditing(true); }}>Edit</Button> : null}
    >
      {editing ? (
        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <label htmlFor={`desc-input-${t.id}`} className="sr-only">Description</label>
          <Textarea
            id={`desc-input-${t.id}`}
            value={draft}
            maxLength={8000}
            rows={8}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); }
              if (e.key === 'Escape' && !dirty) { e.stopPropagation(); setEditing(false); }
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <span className="tabular">{draft.length}/8000 · <Kbd>Ctrl</Kbd> + <Kbd>Enter</Kbd> to save</span>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => setEditing(false)}>Cancel</Button>
              <Button size="sm" type="submit" variant="primary" loading={edit.isPending} disabled={!dirty}>Save</Button>
            </div>
          </div>
        </form>
      ) : t.description ? (
        // Plain text only: React escapes content; no HTML or Markdown is interpreted (spec §11).
        <p className="whitespace-pre-wrap break-words text-base leading-6">{t.description}</p>
      ) : (
        <p className="text-sm text-muted">{t.canEdit ? 'No description yet. Add context, acceptance criteria or links.' : 'No description.'}</p>
      )}
    </DetailSection>
  );
}

// ---- checklist -----------------------------------------------------------------------------------
export function TaskChecklist({ task: t }: { task: Task }) {
  const list = useChecklist(t.id);
  const add = useAddChecklistItem(t.id);
  const check = useCheckItem(t.id);
  const [text, setText] = useState('');
  const keyRef = useRef(newIdempotencyKey());
  const items = flattenPages(list.data);
  const done = items.filter((i) => i.checked).length;
  return (
    <DetailSection id={`checklist-${t.id}`} title="Checklist" meta={items.length ? `${done}/${items.length}` : undefined}>
      {items.length > 0 ? (
        <div className="h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
          <div className="h-full bg-success transition-[width] transition-base" style={{ width: `${(done / items.length) * 100}%` }} />
        </div>
      ) : null}
      {list.isPending ? loading('Loading checklist') : list.isError ? <ErrorState compact error={list.error} onRetry={() => void list.refetch()} /> : (
        <ul className="flex flex-col">
          {items.map((item) => (
            <li key={item.id}>
              <Checkbox
                className="flex min-h-9 w-full rounded-md px-1 hover:bg-surface-2"
                checked={item.checked}
                disabled={!t.canEdit}
                onChange={(checked) => check.mutate({ itemId: item.id, expectedVersion: item.version, checked }, { onError: (err) => reportWriteError(err, 'Checklist not updated') })}
              >
                <span className={item.checked ? 'text-muted line-through' : undefined}>{item.text}</span>
              </Checkbox>
            </li>
          ))}
          {items.length === 0 && !t.canEdit ? <li className="text-sm text-muted">No checklist items.</li> : null}
        </ul>
      )}
      {t.canEdit ? (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const value = text.trim();
            if (!value) return;
            add.mutate({ text: value, idempotencyKey: keyRef.current }, {
              onSuccess: () => { setText(''); keyRef.current = newIdempotencyKey(); },
              onError: (err) => toast.fromError(err, 'Item not added'),
            });
          }}
        >
          <Input aria-label="New checklist item" placeholder="Add an item…" value={text} maxLength={200} onChange={(e) => setText(e.target.value)} className="h-8" />
          <Button size="sm" type="submit" loading={add.isPending} disabled={!text.trim()}><Plus aria-hidden="true" /> Add</Button>
        </form>
      ) : null}
    </DetailSection>
  );
}

// ---- related tasks ---------------------------------------------------------------------------------
function TaskRow({ task }: { task: Task }) {
  const href = useTaskHref();
  return (
    <li className="flex min-h-9 items-center gap-2 border-b border-border px-1 last:border-0">
      <span className="w-24 shrink-0 truncate font-mono text-xs text-muted">{task.projectKey}-{task.number}</span>
      <Link to={href(task.id)} className="min-w-0 flex-1 truncate hover:underline">{task.title}</Link>
      <StatusChip state={task.state} board={task.board} />
    </li>
  );
}

export function TaskSubtasks({ task: t, project }: { task: Task; project: Project | undefined }) {
  const subtasks = useSubtasks(t.id);
  const create = useCreateSubtask(t);
  const [title, setTitle] = useState('');
  const keyRef = useRef(newIdempotencyKey());
  const items = flattenPages(subtasks.data);
  const done = items.filter((s) => s.state === 'done').length;
  const canCreate = Boolean(project?.canCreateTask) && t.canAssign && !project?.archived;
  return (
    <DetailSection id={`subtasks-${t.id}`} title="Subtasks" meta={items.length ? `${done}/${items.length} done` : undefined}>
      {subtasks.isPending ? loading('Loading subtasks') : subtasks.isError ? <ErrorState compact error={subtasks.error} onRetry={() => void subtasks.refetch()} /> : items.length ? (
        <ul className="rounded-lg border border-border">{items.map((s) => <TaskRow key={s.id} task={s} />)}</ul>
      ) : (
        <p className="text-sm text-muted">No subtasks.</p>
      )}
      <LoadMore hasMore={Boolean(subtasks.hasNextPage)} loading={subtasks.isFetchingNextPage} onLoadMore={() => void subtasks.fetchNextPage()} label="Load more subtasks" />
      {canCreate ? (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const value = title.trim();
            if (!value) return;
            create.mutate({ title: value, idempotencyKey: keyRef.current }, {
              onSuccess: () => { setTitle(''); keyRef.current = newIdempotencyKey(); toast.success('Subtask added'); },
              onError: (err) => {
                keyRef.current = newIdempotencyKey();
                const created = (err as { createdTask?: Task }).createdTask;
                if (created) toast.error(`Task #${created.number} was created but not linked`, 'Open it and set its parent, or try linking again.');
                else toast.fromError(err, 'Subtask not created');
              },
            });
          }}
        >
          <Input aria-label="New subtask title" placeholder="Add a subtask…" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} className="h-8" />
          <Button size="sm" type="submit" loading={create.isPending} disabled={!title.trim()}><Plus aria-hidden="true" /> Add</Button>
        </form>
      ) : null}
    </DetailSection>
  );
}

export function TaskDependencies({ task: t }: { task: Task }) {
  const deps = useDependencies(t.id);
  const add = useAddDependency(t.id);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const q = useDebouncedValue(query.trim(), 250);
  const results = useTasks(t.projectId, { q }, { limit: 8, enabled: adding && q.length > 0 });
  const items = flattenPages(deps.data);
  const candidates = flattenPages(results.data).filter((c) => c.id !== t.id && !items.some((d) => d.id === c.id));
  return (
    <DetailSection
      id={`deps-${t.id}`}
      title="Blocked by"
      meta={items.length ? String(items.length) : undefined}
      actions={t.canEdit && !adding ? <Button size="sm" variant="ghost" onClick={() => setAdding(true)}><Link2 aria-hidden="true" /> Add</Button> : null}
    >
      {deps.isPending ? loading('Loading dependencies') : deps.isError ? <ErrorState compact error={deps.error} onRetry={() => void deps.refetch()} /> : items.length ? (
        <ul className="rounded-lg border border-border">{items.map((d) => <TaskRow key={d.id} task={d} />)}</ul>
      ) : (
        <p className="text-sm text-muted">No dependencies.</p>
      )}
      {adding ? (
        <div className="flex flex-col gap-2 rounded-lg border border-border p-2">
          <div className="flex gap-2">
            <Input aria-label="Search tasks in this project" placeholder="Search tasks in this project…" value={query} autoFocus onChange={(e) => setQuery(e.target.value)} className="h-8"
              onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setAdding(false))} />
            <Button size="sm" onClick={() => { setAdding(false); setQuery(''); }}>Done</Button>
          </div>
          {q && results.isFetching && !results.data ? loading('Searching tasks') : null}
          {q && results.data ? (
            candidates.length ? (
              <ul aria-label="Matching tasks" className="flex flex-col">
                {candidates.map((c) => (
                  <li key={c.id} className="flex items-center gap-2 px-1 py-1">
                    <span className="w-24 shrink-0 truncate font-mono text-xs text-muted">{c.projectKey}-{c.number}</span>
                    <span className="min-w-0 flex-1 truncate">{c.title}</span>
                    <Button size="sm" loading={add.isPending && add.variables?.dependsOnId === c.id} disabled={add.isPending}
                      onClick={() => add.mutate({ expectedVersion: t.version, dependsOnId: c.id }, { onSuccess: () => toast.success(`Now blocked by #${c.number}`), onError: (e) => reportWriteError(e, 'Dependency not added') })}
                      aria-label={`Add dependency on ${c.title}`}>Add</Button>
                  </li>
                ))}
              </ul>
            ) : <p className="px-1 text-sm text-muted" role="status">No matching tasks.</p>
          ) : null}
        </div>
      ) : null}
    </DetailSection>
  );
}

// ---- attachments -----------------------------------------------------------------------------------
export function TaskAttachments({ task: t }: { task: Task }) {
  const list = useAttachments(t.id);
  const upload = useUploadAttachment(t.id);
  const input = useRef<HTMLInputElement>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const items = flattenPages(list.data);
  const catalog = useCatalog();
  const types = catalog.lookups.taskAttachmentTypes;
  const maxBytes = catalog.limits.taskFileMaxBytes;
  const typeNames = types.map((t) => t.label).join(', ');

  const onFile = (file: File | undefined) => {
    if (!file) return;
    // Types and size come from the catalog (contract 0.21.0); the server re-checks every upload.
    if (file.size > maxBytes) return toast.error('File too large', `Attachments can be up to ${formatBytes(maxBytes)}.`);
    const name = file.name.toLowerCase();
    if (!types.some((t) => file.type === t.code || t.extensions.some((x) => name.endsWith(x)))) return toast.error('Unsupported file type', `Attach ${typeNames} files only.`);
    upload.mutate(file, {
      onSuccess: (a) => toast.success(`${a.name} attached`),
      onError: (e) => toast.fromError(e, isApiError(e, 'validation') ? 'File rejected' : 'Upload failed'),
    });
  };

  const download = async (id: string, name: string) => {
    setDownloading(id);
    try {
      saveBlob(await api.download('/tasks/{task}/attachments/{attachment}', { path: { task: t.id, attachment: id } }), name);
    } catch (e) {
      toast.fromError(e, 'Download failed');
    } finally {
      setDownloading(null);
    }
  };

  return (
    <DetailSection
      id={`files-${t.id}`}
      title="Attachments"
      meta={items.length ? String(items.length) : undefined}
      actions={t.canEdit ? (
        <>
          <input ref={input} type="file" accept={catalog.accept(types)} className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
          <Button size="sm" variant="ghost" loading={upload.isPending} onClick={() => input.current?.click()}><Upload aria-hidden="true" /> Upload</Button>
        </>
      ) : null}
    >
      {list.isPending ? loading('Loading attachments') : list.isError ? <ErrorState compact error={list.error} onRetry={() => void list.refetch()} /> : items.length ? (
        <ul className="rounded-lg border border-border">
          {items.map((a) => (
            <li key={a.id} className="flex min-h-10 items-center gap-2.5 border-b border-border px-2 last:border-0">
              {/* 0.20.0: bug reports can carry a PNG/JPEG screenshot; it downloads like any file, never rendered inline. */}
              {a.contentType === 'text/plain' ? <FileText className="size-4 shrink-0 text-muted" aria-hidden="true" /> : <ImageIcon className="size-4 shrink-0 text-muted" aria-hidden="true" />}
              <span className="min-w-0 flex-1 truncate">{a.name}</span>
              <span className="shrink-0 text-xs text-muted tabular">{formatBytes(a.size)}</span>
              <IconButton label={`Download ${a.name}`} icon={<Download />} size="sm" disabled={downloading === a.id} onClick={() => void download(a.id, a.name)} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No attachments.{t.canEdit ? ` ${typeNames} files up to ${formatBytes(maxBytes)}.` : ''}</p>
      )}
    </DetailSection>
  );
}

// ---- time --------------------------------------------------------------------------------------------
function pad(n: number) {
  return String(n).padStart(2, '0');
}
/** An instant as `YYYY-MM-DDTHH:mm` wall time in `zone` (the profile zone, which the entry list also uses). */
function toZoneInput(ms: number, zone: string) {
  return toCalendarDateTime(fromDate(new Date(ms), zone)).toString().slice(0, 16);
}

/** Wall time in `zone` to an instant; null when the time does not exist there (clocks go forward) or is malformed. */
function fromZoneInput(value: string, zone: string): number | null {
  try {
    return toZoned(parseDateTime(value), zone, 'reject').toDate().getTime();
  } catch {
    return null;
  }
}

export function TaskTime({ task: t, members }: { task: Task; members: Map<string, Member> }) {
  const identity = useIdentity();
  const entries = useTimeEntries(t.id);
  const log = useLogTime(t.id);
  const { start, stop } = useTimer(t.id);
  const [runningSince, setRunningSince] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [startedAt, setStartedAt] = useState(() => toZoneInput(Date.now() - 3_600_000, identity.timezone));
  const [duration, setDuration] = useState('1h');
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(newIdempotencyKey());
  const items = flattenPages(entries.data);
  const total = items.reduce((n, e) => n + e.minutes, 0);

  useEffect(() => {
    if (runningSince === null) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [runningSince]);

  const elapsed = runningSince ? Math.max(0, Math.floor((now - runningSince) / 1000)) : 0;
  const nameOf = (id: string) => (id === identity.id ? 'You' : (members.get(id)?.name ?? 'Former member'));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex flex-col">
          <span className="text-sm text-muted">Logged</span>
          <span className="text-lg font-semibold tabular">{formatMinutes(total)}{t.estimateMinutes ? <span className="text-sm font-normal text-muted"> of {formatMinutes(t.estimateMinutes)} estimate</span> : null}</span>
        </div>
        {t.canEdit ? (
          <div className="ml-auto flex items-center gap-2">
            {runningSince !== null ? (
              <>
                <span className="font-mono text-base tabular" role="timer" aria-label="Timer running">{pad(Math.floor(elapsed / 3600))}:{pad(Math.floor((elapsed % 3600) / 60))}:{pad(elapsed % 60)}</span>
                <Button size="sm" variant="primary" loading={stop.isPending} onClick={() => stop.mutate(undefined, {
                  onSuccess: (entry) => { setRunningSince(null); toast.success(`Logged ${formatMinutes(entry.minutes)}`); },
                  onError: (e) => { if (isApiError(e) && e.code === 'NO_TIMER') setRunningSince(null); toast.fromError(e, 'Timer not stopped'); },
                })}><Pause aria-hidden="true" /> Stop timer</Button>
              </>
            ) : (
              <Button size="sm" loading={start.isPending} onClick={() => start.mutate(undefined, {
                onSuccess: (timer) => { setRunningSince(timer.startedAt); setNow(Date.now()); },
                onError: (e) => {
                  // A timer may already be running from another tab or device: offer to stop it.
                  if (isApiError(e, 'conflict') && e.code === 'TIMER_ACTIVE') { setRunningSince(Date.now()); toast.info('A timer is already running', 'Stop it to log the time.'); }
                  else toast.fromError(e, 'Timer not started');
                },
              })}><Play aria-hidden="true" /> Start timer</Button>
            )}
          </div>
        ) : null}
      </div>

      {t.canEdit ? (
        <form
          className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_8rem_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            const minutes = parseDuration(duration);
            const begin = startedAt ? fromZoneInput(startedAt, identity.timezone) : null;
            if (!minutes || minutes <= 0) return setError('Enter a duration like 1h 30m.');
            if (!startedAt) return setError('Choose when the work started.');
            if (begin === null) return setError(`That time does not exist in ${identity.timezone} (the clocks change). Choose another time.`);
            if (begin + minutes * 60_000 > Date.now() + 60_000) return setError('Time cannot end in the future.');
            setError(null);
            log.mutate({ startedAt: begin, endedAt: begin + minutes * 60_000, idempotencyKey: keyRef.current }, {
              onSuccess: () => { keyRef.current = newIdempotencyKey(); toast.success(`Logged ${formatMinutes(minutes)}`); },
              onError: (err) => toast.fromError(err, 'Time not logged'),
            });
          }}
        >
          <DateTimeField label="Started" size="sm" error={error} timeZoneLabel={identity.timezone} value={startedAt} onChange={(v) => { setStartedAt(v); setError(null); }} />
          <Field label="Duration">{(p) => <Input {...p} value={duration} onChange={(e) => setDuration(e.target.value)} placeholder="1h 30m" className="h-8" />}</Field>
          <Button size="sm" type="submit" loading={log.isPending}>Log time</Button>
        </form>
      ) : null}

      {entries.isPending ? loading('Loading time entries') : entries.isError ? <ErrorState compact error={entries.error} onRetry={() => void entries.refetch()} /> : items.length ? (
        <ul className="flex flex-col">
          {[...items].sort((a, b) => b.startedAt - a.startedAt).map((e) => (
            <li key={e.id} className="flex min-h-9 items-center gap-3 border-b border-border text-sm last:border-0">
              <span className="min-w-0 flex-1 truncate">{nameOf(e.userId)}</span>
              <time className="text-muted" dateTime={new Date(e.startedAt).toISOString()}>{formatInstant(e.startedAt, identity.timezone)}</time>
              <span className="w-16 text-right font-medium tabular">{formatMinutes(e.minutes)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No time logged yet.</p>
      )}
      <LoadMore hasMore={Boolean(entries.hasNextPage)} loading={entries.isFetchingNextPage} onLoadMore={() => void entries.fetchNextPage()} label="Load more entries" />
    </div>
  );
}

// ---- history -----------------------------------------------------------------------------------------
export function TaskHistory({ task: t, members }: { task: Task; members: Map<string, Member> }) {
  const identity = useIdentity();
  const history = useTaskHistory(t.id);
  const items = flattenPages(history.data);
  if (history.isPending) return loading('Loading history');
  if (history.isError) return <ErrorState compact error={history.error} onRetry={() => void history.refetch()} />;
  return (
    <div className="flex flex-col gap-2">
      <ol className="flex flex-col">
        {[...items].sort((a, b) => b.occurredAt - a.occurredAt).map((e) => (
          <li key={e.id} className="flex min-h-10 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border py-1.5 text-sm last:border-0">
            <Person id={e.actorId} members={members} empty="System" fallback={e.actorId === identity.id ? identity.name : undefined} />
            <span className="text-muted">{describeEvent(e.type)}</span>
            {e.type === 'transition' || e.type === 'move' || e.type === 'reviewTask' || e.type === 'createTask' || e.type === 'autoCloseBug' ? <StatusChip state={e.state} board={t.board} /> : null}
            <time className="ml-auto text-xs text-muted" dateTime={new Date(e.occurredAt).toISOString()} title={formatInstant(e.occurredAt, identity.timezone)}>{formatRelative(e.occurredAt)}</time>
          </li>
        ))}
      </ol>
      {items.length === 0 ? <p className="text-sm text-muted">No history yet.</p> : null}
      <LoadMore hasMore={Boolean(history.hasNextPage)} loading={history.isFetchingNextPage} onLoadMore={() => void history.fetchNextPage()} label="Load older history" />
    </div>
  );
}
