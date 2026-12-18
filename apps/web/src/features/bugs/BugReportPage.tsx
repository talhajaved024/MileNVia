import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Clock, CornerDownRight, MessageSquare, Paperclip, RefreshCw, Reply, RotateCcw, SearchX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { forgetBugProject, isLostMembership, useBugComments, useCommentOnBug, useMyBugReports, useReopenBug } from '@/api/bugs';
import { newIdempotencyKey } from '@/api/client';
import type { BugReport, Comment } from '@/api/contract';
import { describeError, isApiError } from '@/api/errors';
import { flattenPages } from '@/api/queries';
import { useIdentity } from '@/auth/session';
import { Avatar } from '@/design-system/avatar';
import { Badge, StatusChip } from '@/design-system/badge';
import { Button } from '@/design-system/button';
import { Dialog, DialogContent } from '@/design-system/dialog';
import { Field, Textarea } from '@/design-system/field';
import { useCatalog } from '@/api/lookups';
import { toast } from '@/design-system/toast';
import { Kbd } from '@/design-system/kbd';
import { PageHeader, Panel } from '@/design-system/page';
import { EmptyState, ErrorState, ListSkeleton, LoadMore, Skeleton } from '@/design-system/states';
import { formatInstant, formatRelative } from '@/lib/format';
import { UnsavedGuard, useReportDirty } from '../tasks/shared';
import { bugReportLabel, ProjectUnavailable, useBugProject } from './BugsPages';

/*
 * One of the reporter's own reports with its discussion (contract 0.22.0, docs/backend/claude-bug-workflow.md).
 * The thread is the bug's own comment thread, shared with the project team. A reporter can comment and reply here, and
 * reopen the bug when the server says so (`canReopen`, 0.22.1). There is no other status control, no assignment and no
 * mention picker in this workspace.
 * Reporters have no live stream, so the page refetches on focus and from Refresh. All text is plain React text.
 */


/**
 * Comment or reply composer. One Idempotency-Key per submission: resubmitting the same text after a failed or
 * unconfirmed attempt reuses the key (the server replays), and changed text gets a new one. Nothing is retried
 * automatically.
 */
function Composer({ projectId, reportId, parent, onDone }: { projectId: string; reportId: string; parent?: { id: string; author: string }; onDone?: () => void }) {
  const send = useCommentOnBug(projectId, reportId);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const inflight = useRef(false);
  useReportDirty(`bug-comment-${reportId}-${parent?.id ?? 'root'}`, draft.trim().length > 0);
  const errorId = `bug-comment-error-${parent?.id ?? 'root'}`;

  const submit = () => {
    const body = draft.trim();
    if (!body || inflight.current) return;
    if (attempt.current?.body !== body) attempt.current = { body, key: newIdempotencyKey() };
    inflight.current = true;
    setError(null);
    send.mutate(
      { body, idempotencyKey: attempt.current.key, ...(parent ? { parentId: parent.id } : {}) },
      {
        onSuccess: () => {
          attempt.current = null;
          setDraft('');
          onDone?.();
        },
        onError: (e) => {
          if (isApiError(e) && e.code === 'KEY_REUSED') attempt.current = null;
          setError(
            isApiError(e) && e.kind === 'rate_limited'
              ? `Too many comments right now. Wait ${e.retryAfterSeconds ?? 60} seconds, then post again.`
              : isApiError(e) && (e.kind === 'network' || e.kind === 'server' || e.kind === 'busy' || e.kind === 'invalid_response')
                ? 'The server did not confirm the comment. Your text is kept. Posting it again unchanged is safe: if the first attempt arrived, it is not posted twice.'
                : isApiError(e) && e.status === 400
                  ? 'The comment was not accepted. Shorten it or remove unusual characters, then post again.'
                  : describeError(e).message,
          );
        },
        onSettled: () => {
          inflight.current = false;
        },
      },
    );
  };

  return (
    <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <Textarea
        aria-label={parent ? `Reply to ${parent.author}` : 'Add a comment'}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        value={draft}
        rows={parent ? 2 : 3}
        autoFocus={Boolean(parent)}
        placeholder={parent ? `Reply to ${parent.author}…` : 'Add a comment for the project team…'}
        disabled={send.isPending}
        onChange={(e) => { setDraft(e.target.value); setError(null); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); }
          if (e.key === 'Escape' && parent && !draft.trim()) onDone?.();
        }}
      />
      {error ? <p id={errorId} role="alert" className="text-sm text-danger">{error}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted"><Kbd>Ctrl</Kbd> + <Kbd>Enter</Kbd> to post</span>
        <div className="flex gap-2">
          {parent ? <Button size="sm" onClick={onDone} disabled={send.isPending}>Cancel</Button> : null}
          <Button size="sm" type="submit" variant="primary" loading={send.isPending} disabled={!draft.trim()}>{parent ? 'Reply' : 'Comment'}</Button>
        </div>
      </div>
    </form>
  );
}

function Thread({ projectId, reportId, onRefresh }: { projectId: string; reportId: string; onRefresh: () => void }) {
  const identity = useIdentity();
  const comments = useBugComments(projectId, reportId);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const all = flattenPages(comments.data);
  const byId = new Map(all.map((c) => [c.id, c]));
  const children = new Map<string | null, Comment[]>();
  for (const c of all) {
    // A reply whose parent is not on a loaded page stays in the thread, marked as a reply.
    const parent = c.parentId && byId.has(c.parentId) ? c.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), c]);
  }
  const sorted = (list: Comment[] | undefined) => [...(list ?? [])].sort((a, b) => a.createdAt - b.createdAt);
  const nameOf = (c: Comment) => (c.authorId === identity.id ? identity.name : (c.authorName ?? 'Project team'));

  const render = (c: Comment, depth: number) => {
    const replies = sorted(children.get(c.id));
    const author = nameOf(c);
    const orphan = c.parentId !== null && !byId.has(c.parentId);
    return (
      <li key={c.id} className="flex flex-col gap-3">
        <div className="flex gap-3">
          <Avatar name={author} id={c.authorId} size="sm" className="mt-0.5" decorative />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-base font-medium">{author}</span>
              {c.authorId === identity.id ? <span className="text-xs text-muted">(you)</span> : null}
              <time className="text-xs text-muted" dateTime={new Date(c.createdAt).toISOString()} title={formatInstant(c.createdAt, identity.timezone)}>{formatRelative(c.createdAt)}</time>
            </div>
            {orphan ? <p className="mt-0.5 flex items-center gap-1 text-xs text-muted"><CornerDownRight className="size-3" aria-hidden="true" /> In reply to a comment that is not loaded</p> : null}
            <p className="mt-0.5 whitespace-pre-wrap break-words text-base">{c.body}</p>
            <button type="button" className="mt-1 inline-flex min-h-6 items-center gap-1 rounded text-sm text-muted hover:text-ink" onClick={() => setReplyTo(c.id)} aria-label={`Reply to ${author}`}>
              <Reply className="size-3.5" aria-hidden="true" /> Reply
            </button>
          </div>
        </div>
        {replies.length > 0 || replyTo === c.id ? (
          <ol className={depth < 2 ? 'ml-4 flex flex-col gap-3 border-l-2 border-border pl-4' : 'flex flex-col gap-3'} aria-label={`Replies to ${author}`}>
            {replies.map((r) => render(r, depth + 1))}
            {replyTo === c.id ? (
              <li><Composer projectId={projectId} reportId={reportId} parent={{ id: c.id, author }} onDone={() => setReplyTo(null)} /></li>
            ) : null}
          </ol>
        ) : null}
      </li>
    );
  };

  const roots = sorted(children.get(null));
  return (
    <Panel
      title={<>Discussion{comments.data ? <span className="ml-2 text-sm font-normal text-muted tabular">{all.length}{comments.hasNextPage ? '+' : ''}</span> : null}</>}
      actions={<Button size="sm" variant="ghost" loading={comments.isRefetching && !comments.isFetchingNextPage} onClick={() => { onRefresh(); void comments.refetch(); }}><RefreshCw aria-hidden="true" /> Refresh</Button>}
    >
      <div className="flex flex-col gap-4 p-4">
        <p className="text-sm text-muted">Shared with the project team working on this bug. They read everything written here and reply here.</p>
        {comments.isPending ? (
          <div className="flex flex-col gap-3" role="status" aria-label="Loading discussion"><Skeleton className="h-12" /><Skeleton className="h-12" /></div>
        ) : comments.isError ? (
          <ErrorState compact error={comments.error} onRetry={() => void comments.refetch()} />
        ) : roots.length === 0 ? (
          <EmptyState compact icon={<MessageSquare aria-hidden="true" />} title="No comments yet">Add details for the team below, or wait for their questions.</EmptyState>
        ) : (
          <ol className="flex flex-col gap-5" aria-label="Comments">{roots.map((c) => render(c, 0))}</ol>
        )}
        <LoadMore hasMore={Boolean(comments.hasNextPage)} loading={comments.isFetchingNextPage} onLoadMore={() => void comments.fetchNextPage()} label="Load more comments" />
        {comments.isSuccess ? <Composer projectId={projectId} reportId={reportId} /> : null}
      </div>
    </Panel>
  );
}

/**
 * Reopen bug (0.22.1): one request with the report's version and the reason. The server moves the bug back to In
 * Progress and posts the reason to the shared discussion itself, so no separate comment is sent. A conflict keeps the
 * reason on screen while the report is refetched; the action then stays or goes with the new `canReopen`.
 */
function ReopenDialog({ projectId, report, label, onClose }: { projectId: string; report: BugReport; label: string; onClose: () => void }) {
  const reopen = useReopenBug(projectId, report.id);
  const catalog = useCatalog();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const inflight = useRef(false);
  const blocked = conflict && report.canReopen !== true;

  const submit = () => {
    const why = reason.trim();
    if (!why) return setError('Describe what still fails.');
    if (inflight.current || report.version === undefined) return;
    inflight.current = true;
    setError(null);
    reopen.mutate(
      { expectedVersion: report.version, reason: why },
      {
        onSuccess: (updated) => {
          toast.success(`${label} reopened`, `It is back in ${catalog.label('bugStates', updated.state)}. Your reason was added to the discussion.`);
          onClose();
        },
        onError: (e) => {
          if (isApiError(e, 'conflict')) {
            setConflict(true);
            setError('This bug changed while the form was open. The latest status is loaded. Review it, then reopen again if it still applies.');
          } else if (isLostMembership(e)) {
            setError('This report is no longer available to you.');
          } else if (isApiError(e) && e.status === 400) {
            setError('The reason was not accepted. Shorten it or remove unusual characters, then try again.');
          } else if (isApiError(e) && e.kind === 'rate_limited') {
            setError(`Too many requests right now. Wait ${e.retryAfterSeconds ?? 60} seconds, then try again.`);
          } else if (isApiError(e) && (e.kind === 'network' || e.kind === 'server' || e.kind === 'busy' || e.kind === 'invalid_response')) {
            setConflict(true);
            setError('The server did not confirm the reopening. Your reason is kept. Check the status below before trying again.');
          } else {
            setError(describeError(e).message);
          }
        },
        onSettled: () => {
          inflight.current = false;
        },
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !reopen.isPending && onClose()}>
      <DialogContent
        title={`Reopen ${label}`}
        description="The bug goes back to the project team as In Progress with the same assignee."
        footer={
          <>
            <Button onClick={onClose} disabled={reopen.isPending}>Cancel</Button>
            <Button variant="primary" type="submit" form="reopen-bug" loading={reopen.isPending} disabled={blocked}>Reopen bug</Button>
          </>
        }
      >
        <form id="reopen-bug" noValidate className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          {conflict ? (
            <p className="flex flex-wrap items-center gap-2 text-sm">Current status: <StatusChip state={report.state} board="bugs" />{blocked ? <span className="text-muted">It can no longer be reopened from here.</span> : null}</p>
          ) : null}
          <Field label="What still fails?" required error={error} hint="Your reason is posted to the discussion, where the project team reads it.">
            {(p) => <Textarea {...p} rows={4} autoFocus value={reason} disabled={reopen.isPending} onChange={(e) => { setReason(e.target.value); if (!conflict) setError(null); }} />}
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** `/bugs/:projectId/reports/:reportId`: status, current assignee and the shared discussion of one own report. */
export function BugReportPage() {
  const { projectId = '', reportId = '' } = useParams();
  const { project, absent } = useBugProject(projectId);
  const identity = useIdentity();
  const queryClient = useQueryClient();
  const [reopening, setReopening] = useState(false);
  const reports = useMyBugReports(projectId, !absent);
  const report = flattenPages(reports.data).find((r) => r.id === reportId);
  const lost = absent || isLostMembership(reports.error);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = reports;
  // There is no single-report read: walk the reporter's own list until this report is found.
  useEffect(() => {
    if (!report && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [report, hasNextPage, isFetchingNextPage, fetchNextPage]);
  useEffect(() => {
    if (lost) forgetBugProject(queryClient, identity.id, projectId);
  }, [lost, queryClient, identity.id, projectId]);

  if (lost) return <ProjectUnavailable />;
  const back = <Button asChild><Link to={`/bugs/${projectId}`}><ArrowLeft aria-hidden="true" /> Your reports</Link></Button>;
  if (reports.isError) return <ErrorState error={reports.error} onRetry={() => void reports.refetch()} />;
  if (!report) {
    if (reports.isPending || hasNextPage) return <div className="p-4 md:p-6"><ListSkeleton rows={3} label="Loading the report" /></div>;
    return (
      <div className="p-4 md:p-6">
        <EmptyState title="This report is not available" icon={<SearchX />} action={back}>It was archived by the project team, or it is not one of your reports.</EmptyState>
      </div>
    );
  }
  return (
    <UnsavedGuard what="You have a comment that is not posted.">
      <PageHeader
        title={report.title}
        description={<><span className="font-mono">{bugReportLabel(project, report)}</span> · <span className="sr-only">Feature: </span>{report.feature}</>}
        actions={back}
      />
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 md:p-6">
        <Panel title="Status">
          <dl className="grid grid-cols-[112px_minmax(0,1fr)] items-center gap-x-3 gap-y-2 p-4 text-sm">
            <dt className="text-muted">Status</dt>
            <dd className="flex flex-wrap items-center gap-2">
              <StatusChip state={report.state} board="bugs" />
              {report.autoCloseAt ? (
                <span className="inline-flex items-center gap-1 text-muted">
                  <Clock className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>Closes automatically <time dateTime={new Date(report.autoCloseAt).toISOString()}>{formatInstant(report.autoCloseAt, identity.timezone, { dateStyle: 'medium', timeStyle: 'short' })}</time></span>
                </span>
              ) : null}
            </dd>
            <dt className="text-muted">Assignee</dt>
            <dd>{report.assigneeName ?? <span className="text-muted">Not assigned</span>}</dd>
            <dt className="text-muted">Submitted</dt>
            <dd><time dateTime={new Date(report.createdAt).toISOString()}>{formatInstant(report.createdAt, identity.timezone, { dateStyle: 'medium', timeStyle: 'short' })}</time></dd>
            {report.hasAttachment ? (
              <>
                <dt className="text-muted">Evidence</dt>
                <dd><Badge><Paperclip aria-hidden="true" /> Evidence attached</Badge></dd>
              </>
            ) : null}
          </dl>
          <div className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3">
            <p className="min-w-0 flex-1 text-sm text-muted">
              The project team changes the status and the assignee as they work on the bug. You can add details and answer their questions below.
              {report.canReopen === true ? ' If the fix does not work for you, reopen the bug.' : ''}
            </p>
            {/* Server-authorized (0.22.1): the reporter's only status action. */}
            {report.canReopen === true ? <Button onClick={() => setReopening(true)}><RotateCcw aria-hidden="true" /> Reopen bug</Button> : null}
          </div>
        </Panel>
        {reopening ? <ReopenDialog projectId={projectId} report={report} label={bugReportLabel(project, report)} onClose={() => setReopening(false)} /> : null}
        {/* Refresh reloads the report too: status, assignee and closure time change on the team's side. */}
        <Thread projectId={projectId} reportId={reportId} onRefresh={() => void reports.refetch()} />
      </div>
    </UnsavedGuard>
  );
}
