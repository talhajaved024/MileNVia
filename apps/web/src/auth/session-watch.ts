/*
 * Prompt detection of a replaced session (contract 0.13.0, BE-AUTH-04). Mount once in the authenticated shell.
 *
 * Every check is a plain `GET /auth/me` with this tab's marker. The server alone decides: a `401 SESSION_REPLACED`
 * goes through the client's session listeners (RequireAuth), which end the session locally with the notice. Passive
 * identity checks do not extend the idle deadline (server rule). Triggers:
 *  - another tab signed in (BroadcastChannel): recheck now. The message itself never signs anyone out.
 *  - another tab signed out of this same session: forget the marker, then recheck (ordinary sign-in screen).
 *  - the tab becomes visible or focused: recheck now, even if the cached identity is fresh.
 *  - while visible and the software event stream does not cover the session (marketing accounts, or the stream is
 *    down): one bounded poll every 30 s, doubling up to 5 min while the server cannot be reached.
 *    It stops while hidden or signed out.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from '@/api/client';
import { isApiError } from '@/api/errors';
import { qk } from '@/api/query-keys';
import { onSessionBroadcast, sessionInstance } from '@/api/session-instance';

export const SESSION_POLL_MS = 30_000;
const MAX_BACKOFF_MS = 5 * 60_000;
const MIN_GAP_MS = 2_000;

export function useSessionWatch(streamCoversSession: boolean) {
  const queryClient = useQueryClient();

  useEffect(() => {
    let stopped = false;
    let inflight = false;
    let last = 0;
    let delay = SESSION_POLL_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const signedIn = () => Boolean(queryClient.getQueryData(qk.session()));
    const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

    const check = async (force = false) => {
      if (stopped || inflight || !signedIn()) return;
      if (!force && Date.now() - last < MIN_GAP_MS) return;
      inflight = true;
      last = Date.now();
      try {
        await api.get('/auth/me', {});
        delay = SESSION_POLL_MS;
      } catch (error) {
        // 401s were already reported by the client. Back off only when the server could not answer.
        if (!isApiError(error, 'unauthenticated')) delay = Math.min(delay * 2, MAX_BACKOFF_MS);
      } finally {
        inflight = false;
      }
    };

    const schedule = () => {
      clearTimeout(timer);
      if (stopped || streamCoversSession || !visible() || !signedIn()) return;
      timer = setTimeout(() => void check(true).then(schedule), delay);
    };

    const onVisible = () => {
      if (!visible()) return clearTimeout(timer);
      void check().then(schedule);
    };

    const offBroadcast = onSessionBroadcast((message) => {
      if (message.type === 'logout') {
        const mine = sessionInstance.get();
        if (!message.marker || message.marker !== mine) return; // another session: not ours to end
        sessionInstance.clear();
      }
      void check(true);
    });

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    schedule();
    return () => {
      stopped = true;
      clearTimeout(timer);
      offBroadcast();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [queryClient, streamCoversSession]);
}
