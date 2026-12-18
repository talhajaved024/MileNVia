import { createContext, type ReactNode, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { useBlocker, useLocation } from 'react-router';
import type { Member } from '@/api/contract';
import { ApiError, isApiError } from '@/api/errors';
import { Avatar } from '@/design-system/avatar';
import { ConfirmDialog } from '@/design-system/dialog';
import { Input } from '@/design-system/field';
import { toast } from '@/design-system/toast';
import { cn } from '@/lib/cn';

/** Write failures: stale versions get specific copy (the latest task is refetched by the hook). */
export function reportWriteError(error: unknown, fallback: string) {
  if (isApiError(error, 'conflict') && error instanceof ApiError && error.code === 'STALE_VERSION') {
    toast.error('Task changed by someone else', 'The latest version is loaded. Review it and try again.');
  } else {
    toast.fromError(error, fallback);
  }
}

// ---- unsaved-changes guard (one router blocker per task view) -------------------------------------
const DirtyContext = createContext<(key: string, dirty: boolean) => void>(() => undefined);

/** Children report unsaved drafts; navigation and tab close are guarded while any draft is dirty. */
export function UnsavedGuard({ children, what = 'You have unsaved edits on this task.' }: { children: ReactNode; what?: string }) {
  const [dirtyKeys, setDirtyKeys] = useState<ReadonlySet<string>>(new Set());
  const report = useCallback((key: string, dirty: boolean) => {
    setDirtyKeys((prev) => {
      if (prev.has(key) === dirty) return prev;
      const next = new Set(prev);
      if (dirty) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  const dirty = dirtyKeys.size > 0;
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search));
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);
  return (
    <DirtyContext.Provider value={report}>
      {children}
      {blocker.state === 'blocked' ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && blocker.reset()}
          title="Discard unsaved changes?"
          description={`${what} Leaving will discard them.`}
          confirmLabel="Discard and leave"
          onConfirm={() => blocker.proceed()}
        />
      ) : null}
    </DirtyContext.Provider>
  );
}

export function useReportDirty(key: string, dirty: boolean) {
  const report = useContext(DirtyContext);
  useEffect(() => {
    report(key, dirty);
    return () => report(key, false);
  }, [key, dirty, report]);
}

// ---- links ------------------------------------------------------------------------------------------
/** Link to another task: the drawer (`?task=`) inside views, the full page when already on one. */
export function useTaskHref() {
  const location = useLocation();
  return useCallback(
    (taskId: string) => {
      if (location.pathname.startsWith('/tasks/')) return `/tasks/${taskId}`;
      const params = new URLSearchParams(location.search);
      params.set('task', taskId);
      return `${location.pathname}?${params.toString()}`;
    },
    [location.pathname, location.search],
  );
}

// ---- people -----------------------------------------------------------------------------------------
export function Person({ id, members, empty, fallback }: { id: string | null; members: Map<string, Member>; empty: string; fallback?: string }) {
  if (!id) return <span className="text-muted">{empty}</span>;
  const m = members.get(id);
  const name = m?.name ?? fallback ?? 'Former member';
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <Avatar name={name} id={id} size="sm" decorative />
      <span className="truncate">{name}</span>
    </span>
  );
}

// ---- section ------------------------------------------------------------------------------------------
export function DetailSection({ id, title, meta, actions, children, className }: { id: string; title: string; meta?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section aria-labelledby={id} className={cn('flex flex-col gap-2.5', className)}>
      <div className="flex min-h-8 items-center gap-2">
        <h3 id={id} className="text-base font-semibold">{title}</h3>
        {meta ? <span className="text-sm text-muted tabular">{meta}</span> : null}
        <div className="ml-auto flex items-center gap-1">{actions}</div>
      </div>
      {children}
    </section>
  );
}

// ---- inline commit input ----------------------------------------------------------------------------
/**
 * Text/date input that commits on blur or Enter and reverts on Escape. While focused it keeps the user's
 * draft even if the server value changes underneath.
 */
export function CommitInput({
  value,
  onCommit,
  label,
  type = 'text',
  placeholder,
  disabled,
  validate,
  className,
  maxLength,
}: {
  value: string;
  onCommit: (value: string) => void;
  label: string;
  type?: 'text' | 'date';
  placeholder?: string;
  disabled?: boolean;
  validate?: (value: string) => string | null;
  className?: string;
  maxLength?: number;
}) {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const skipBlur = useRef(false);
  const shown = focused ? draft : value;
  const errorId = useId();
  const commit = () => {
    if (draft === value) return;
    const problem = validate?.(draft) ?? null;
    setError(problem);
    if (problem) return;
    onCommit(draft);
  };
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Input
        type={type}
        aria-label={label}
        value={shown}
        placeholder={placeholder}
        disabled={disabled}
        maxLength={maxLength}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className={cn('h-8', className)}
        onFocus={() => {
          setDraft(value);
          setFocused(true);
          setError(null);
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setFocused(false);
          if (skipBlur.current) {
            skipBlur.current = false;
            return;
          }
          commit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          } else if (e.key === 'Escape') {
            e.stopPropagation();
            skipBlur.current = true;
            setDraft(value);
            setError(null);
            e.currentTarget.blur();
          }
        }}
      />
      {error ? <p id={errorId} className="text-xs text-danger">{error}</p> : null}
    </div>
  );
}
