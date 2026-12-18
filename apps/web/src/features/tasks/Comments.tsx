import { CornerDownRight, MessageSquare, Reply, Users } from 'lucide-react';
import { useCatalog } from '@/api/lookups';
import { type ReactNode, useId, useMemo, useRef, useState } from 'react';
import type { Comment, Member } from '@/api/contract';
import { flattenPages, newIdempotencyKey, useAddComment, useComments } from '@/api/queries';
import { useIdentity } from '@/auth/session';
import { Avatar } from '@/design-system/avatar';
import { Button } from '@/design-system/button';
import { Textarea } from '@/design-system/field';
import { Kbd } from '@/design-system/kbd';
import { EmptyState, ErrorState, LoadMore, Skeleton } from '@/design-system/states';
import { toast } from '@/design-system/toast';
import { cn } from '@/lib/cn';
import { formatInstant, formatRelative } from '@/lib/format';
import { useReportDirty } from './shared';

/** Active "@query" immediately before the caret, if any. */
function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const match = /(^|\s)@([^\s@]{0,40})$/.exec(before);
  if (!match) return null;
  return { start: caret - (match[2]?.length ?? 0) - 1, query: match[2] ?? '' };
}

/**
 * Comment composer with @mentions: typing "@" opens a listbox of project members (arrow keys + Enter/Tab).
 * Mentioned member ids are sent as `mentionIds` only while their "@Name" is still in the text.
 */
function Composer({
  taskId,
  members,
  parentId,
  autoFocus,
  onDone,
  placeholder,
}: {
  taskId: string;
  members: Map<string, Member>;
  parentId?: string;
  autoFocus?: boolean;
  onDone?: () => void;
  placeholder: string;
}) {
  const add = useAddComment(taskId);
  const [draft, setDraft] = useState('');
  const [mentioned, setMentioned] = useState<Map<string, string>>(new Map());
  const [suggest, setSuggest] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLTextAreaElement>(null);
  const keyRef = useRef(newIdempotencyKey());
  const listId = useId();
  const catalog = useCatalog();
  useReportDirty(`comment-${taskId}-${parentId ?? 'root'}`, draft.trim().length > 0);

  const options = useMemo(() => {
    if (!suggest) return [];
    const q = suggest.query.toLowerCase();
    // Only people the catalog marks as able to take work are offered (a Bug Reporter cannot open tasks).
    return [...members.values()].filter((m) => catalog.canBeAssignee(m.role) && m.name.toLowerCase().includes(q)).slice(0, 6);
  }, [members, suggest, catalog]);
  const current = Math.min(active, Math.max(0, options.length - 1));

  const pick = (m: Member) => {
    if (!suggest) return;
    const caret = ref.current?.selectionStart ?? draft.length;
    const next = `${draft.slice(0, suggest.start)}@${m.name} ${draft.slice(caret)}`;
    setDraft(next);
    setMentioned((prev) => new Map(prev).set(m.id, m.name));
    setSuggest(null);
    const pos = suggest.start + m.name.length + 2;
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(pos, pos);
    });
  };

  const submit = () => {
    const body = draft.trim();
    if (!body || add.isPending) return;
    const mentionIds = [...mentioned].filter(([, name]) => body.includes(`@${name}`)).map(([id]) => id);
    add.mutate(
      { body, idempotencyKey: keyRef.current, ...(parentId ? { parentId } : {}), ...(mentionIds.length ? { mentionIds } : {}) },
      {
        onSuccess: () => {
          setDraft('');
          setMentioned(new Map());
          keyRef.current = newIdempotencyKey();
          onDone?.();
        },
        onError: (error) => toast.fromError(error, parentId ? 'Reply not posted' : 'Comment not posted'),
      },
    );
  };

  const open = suggest !== null && options.length > 0;
  return (
    <form className="relative flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <Textarea
        ref={ref}
        aria-label={parentId ? 'Reply' : 'Add a comment'}
        value={draft}
        maxLength={4000}
        rows={parentId ? 2 : 3}
        autoFocus={autoFocus}
        placeholder={placeholder}
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={open ? `${listId}-${current}` : undefined}
        onChange={(e) => {
          setDraft(e.target.value);
          setSuggest(mentionQuery(e.target.value, e.target.selectionStart));
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (open) {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((current + 1) % options.length); return; }
            if (e.key === 'ArrowUp') { e.preventDefault(); setActive((current - 1 + options.length) % options.length); return; }
            if (e.key === 'Enter' || e.key === 'Tab') { const m = options[current]; if (m) { e.preventDefault(); pick(m); return; } }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setSuggest(null); return; }
          }
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); }
          if (e.key === 'Escape' && parentId && !draft.trim()) { e.stopPropagation(); onDone?.(); }
        }}
        onBlur={() => setTimeout(() => setSuggest(null), 150)}
      />
      {open ? (
        <ul id={listId} role="listbox" aria-label="Mention a member" className="absolute left-2 top-full z-20 -mt-8 w-64 overflow-hidden rounded-lg border border-border bg-surface p-1 shadow-lg">
          {options.map((m, i) => (
            <li
              key={m.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === current}
              onMouseDown={(e) => { e.preventDefault(); pick(m); }}
              className={cn('flex h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-sm', i === current && 'bg-surface-2')}
            >
              <Avatar name={m.name} id={m.id} size="sm" decorative /> {m.name}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted">Type <Kbd>@</Kbd> to mention · <Kbd>Ctrl</Kbd> + <Kbd>Enter</Kbd> to post</span>
        <div className="flex gap-2">
          {parentId ? <Button size="sm" onClick={onDone}>Cancel</Button> : null}
          <Button size="sm" type="submit" variant="primary" loading={add.isPending} disabled={!draft.trim()}>{parentId ? 'Reply' : 'Comment'}</Button>
        </div>
      </div>
    </form>
  );
}

/** Plain-text body with known "@Name" mentions emphasised (no HTML is interpreted). */
function Body({ text, names }: { text: string; names: string[] }) {
  if (names.length === 0) return <>{text}</>;
  const escaped = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length);
  const parts = text.split(new RegExp(`(@(?:${escaped.join('|')}))`, 'g'));
  return <>{parts.map((part, i): ReactNode => (i % 2 === 1 ? <strong key={i} className="font-semibold text-accent">{part}</strong> : part))}</>;
}

/**
 * `sharedWith`: the Bug Reporter who filed this bug. They read this same thread, earlier comments included, from the
 * Bugs workspace (contract 0.22.0), so the team is told before writing.
 */
export function Comments({ taskId, members, canComment, sharedWith }: { taskId: string; members: Map<string, Member>; canComment: boolean; sharedWith?: string }) {
  const identity = useIdentity();
  const comments = useComments(taskId);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const authors = new Map<string, string>();
  const nameOf = (id: string) => (id === identity.id ? identity.name : (members.get(id)?.name ?? authors.get(id) ?? 'Former member'));
  const names = useMemo(() => [...members.values()].map((m) => m.name), [members]);

  const all = flattenPages(comments.data);
  for (const c of all) if (c.authorName) authors.set(c.authorId, c.authorName);
  const byParent = new Map<string | null, Comment[]>();
  for (const c of all) {
    const parent = c.parentId && all.some((p) => p.id === c.parentId) ? c.parentId : null;
    byParent.set(parent, [...(byParent.get(parent) ?? []), c]);
  }
  const roots = (byParent.get(null) ?? []).sort((a, b) => a.createdAt - b.createdAt);

  const renderComment = (c: Comment, depth: number) => {
    const replies = (byParent.get(c.id) ?? []).sort((a, b) => a.createdAt - b.createdAt);
    return (
      <li key={c.id} className="flex flex-col gap-3">
        <div className="flex gap-3">
          <Avatar name={nameOf(c.authorId)} id={c.authorId} size="sm" className="mt-0.5" decorative />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-base font-medium">{nameOf(c.authorId)}</span>
              <time className="text-xs text-muted" dateTime={new Date(c.createdAt).toISOString()} title={formatInstant(c.createdAt, identity.timezone)}>{formatRelative(c.createdAt)}</time>
            </div>
            <p className="mt-0.5 whitespace-pre-wrap break-words text-base"><Body text={c.body} names={names} /></p>
            {canComment && depth === 0 ? (
              <button type="button" className="mt-1 inline-flex items-center gap-1 rounded text-sm text-muted hover:text-ink" onClick={() => setReplyTo(c.id)} aria-label={`Reply to ${nameOf(c.authorId)}`}>
                <Reply className="size-3.5" aria-hidden="true" /> Reply
              </button>
            ) : null}
          </div>
        </div>
        {replies.length || replyTo === c.id ? (
          <ol className="ml-4 flex flex-col gap-3 border-l-2 border-border pl-4" aria-label={`Replies to ${nameOf(c.authorId)}`}>
            {replies.map((r) => renderComment(r, depth + 1))}
            {replyTo === c.id ? (
              <li className="flex gap-2">
                <CornerDownRight className="mt-2 size-4 shrink-0 text-muted" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <Composer taskId={taskId} members={members} parentId={c.id} autoFocus onDone={() => setReplyTo(null)} placeholder={`Reply to ${nameOf(c.authorId)}…`} />
                </div>
              </li>
            ) : null}
          </ol>
        ) : null}
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {sharedWith ? (
        <p role="note" className="flex items-start gap-2 rounded-lg border border-info/30 bg-info-soft px-3 py-2 text-sm">
          <Users className="mt-0.5 size-4 shrink-0 text-info" aria-hidden="true" />
          <span><span className="font-medium">Shared with the reporter.</span> {sharedWith} filed this bug and can read this whole discussion, including earlier comments, and reply to it.</span>
        </p>
      ) : null}
      {comments.isPending ? (
        <div className="flex flex-col gap-3" role="status" aria-label="Loading comments"><Skeleton className="h-12" /><Skeleton className="h-12" /></div>
      ) : comments.isError ? (
        <ErrorState compact error={comments.error} onRetry={() => void comments.refetch()} />
      ) : roots.length === 0 ? (
        <EmptyState compact icon={<MessageSquare aria-hidden="true" />} title="No comments yet">{canComment ? 'Start the discussion below.' : 'Nothing has been discussed yet.'}</EmptyState>
      ) : (
        <ol className="flex flex-col gap-5">{roots.map((c) => renderComment(c, 0))}</ol>
      )}
      <LoadMore hasMore={Boolean(comments.hasNextPage)} loading={comments.isFetchingNextPage} onLoadMore={() => void comments.fetchNextPage()} label="Load more comments" />
      {canComment ? <Composer taskId={taskId} members={members} placeholder="Add a comment…" /> : null}
    </div>
  );
}
