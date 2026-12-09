/*
 * Live updates over `GET /events` (authenticated SSE, docs/backend/api-handoff.md):
 * - `resync`: refetch visible (active) queries.
 * - `task.changed` {taskId}: invalidate that task's views, coalesced in a short window to avoid query storms.
 * EventSource reconnects by itself and resends Last-Event-ID. If the stream closes (e.g. 429, server restart),
 * we reconnect with exponential backoff (2s → 60s) and expose `polling` so views can fall back to bounded polling.
 */
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { API_BASE } from './client';
import { qk } from './query-keys';

export type LiveState = 'connecting' | 'live' | 'polling';
let state: LiveState = 'connecting';
const listeners = new Set<() => void>();
function setState(next: LiveState) {
  if (next === state) return;
  state = next;
  listeners.forEach((l) => l());
}

export function useLiveState(): LiveState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => 'connecting',
  );
}

/** Fallback polling interval for views that must stay fresh while the stream is down. */
export function useFallbackInterval(ms = 60_000): number | false {
  return useLiveState() === 'polling' ? ms : false;
}

const COALESCE_MS = 600;

export function invalidateForTasks(queryClient: QueryClient, taskIds: Iterable<string>) {
  for (const id of taskIds) {
    for (const key of [qk.tasks.detail(id), qk.tasks.comments(id), qk.tasks.checklist(id), qk.tasks.history(id), qk.tasks.attachments(id), qk.tasks.time(id)]) {
      void queryClient.invalidateQueries({ queryKey: key });
    }
  }
  for (const key of [qk.tasks.lists(), qk.myWorkAll(), qk.reviews(), qk.notifications(), qk.activity(), qk.dashboard(), ['projects', 'progress'], qk.analytics.all()]) {
    void queryClient.invalidateQueries({ queryKey: key });
  }
}

/** Mount once inside the authenticated shell. */
export function useLiveUpdates(enabled = true) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') {
      setState('polling');
      return;
    }
    let source: EventSource | null = null;
    let retry = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    const pending = new Set<string>();
    let disposed = false;

    const flush = () => {
      flushTimer = undefined;
      const ids = [...pending];
      pending.clear();
      invalidateForTasks(queryClient, ids);
    };

    const connect = () => {
      setState('connecting');
      source = new EventSource(`${API_BASE}/events`, { withCredentials: true });
      source.addEventListener('open', () => {
        retry = 0;
        setState('live');
      });
      source.addEventListener('resync', () => {
        setState('live');
        void queryClient.invalidateQueries({ refetchType: 'active', predicate: (q) => q.queryKey[0] !== 'session' });
      });
      source.addEventListener('task.changed', (event) => {
        try {
          const data = JSON.parse((event as MessageEvent<string>).data) as { taskId?: unknown };
          if (typeof data.taskId === 'string') pending.add(data.taskId);
        } catch {
          return;
        }
        flushTimer ??= setTimeout(flush, COALESCE_MS);
      });
      source.addEventListener('error', () => {
        if (!source || disposed) return;
        if (source.readyState !== EventSource.CLOSED) return setState('connecting'); // the browser retries by itself
        source.close();
        setState('polling');
        const delay = Math.min(60_000, 2000 * 2 ** retry++);
        reconnectTimer = setTimeout(connect, delay);
      });
    };

    connect();
    return () => {
      disposed = true;
      source?.close();
      clearTimeout(reconnectTimer);
      clearTimeout(flushTimer);
      setState('connecting');
    };
  }, [enabled, queryClient]);
}
