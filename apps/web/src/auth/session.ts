import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, csrf } from '@/api/client';
import type { Identity } from '@/api/contract';
import { isApiError } from '@/api/errors';
import { qk } from '@/api/query-keys';
import { broadcastSession, sessionInstance } from '@/api/session-instance';

/**
 * Session bootstrap: GET /auth/me. 200 -> identity (+ session-bound CSRF token), 401 -> null.
 * Capabilities (canManageUsers, canCreateProject) come from the server; the UI never derives them from role.
 *
 * Tab binding (0.13.0): the request carries this tab's marker when it has one, so a replaced session answers
 * `SESSION_REPLACED`. A tab without a marker adopts the one it receives, unless it was displaced: a displaced
 * tab stays signed out until an explicit login, even after a refresh.
 */
export function useSession() {
  return useQuery({
    queryKey: qk.session(),
    queryFn: async ({ signal }): Promise<Identity | null> => {
      const adopt = sessionInstance.mayAdopt();
      try {
        const identity = await api.get('/auth/me', { signal });
        if (!sessionInstance.get() && !adopt) {
          csrf.set(null); // displaced: the cookie now belongs to another login
          return null;
        }
        if (adopt) sessionInstance.install(identity.sessionInstance);
        csrf.set(identity.csrfToken);
        return identity;
      } catch (error) {
        if (isApiError(error, 'unauthenticated')) {
          if (error.code === 'SESSION_REPLACED') sessionInstance.markDisplaced();
          else sessionInstance.clear();
          csrf.set(null);
          return null;
        }
        throw error;
      }
    },
    retry: false,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: true,
  });
}

/**
 * Returns the authenticated identity; only call beneath <RequireAuth>. While a revoked session is being
 * torn down (cache cleared, redirect pending) components may render once more: they get the last identity
 * instead of crashing. It is never used for authorization — the server decides every request.
 */
export function useIdentity(): Identity {
  const { data } = useSession();
  const [last, setLast] = useState(data);
  if (data && data !== last) setLast(data);
  const identity = data ?? last;
  if (!identity) throw new Error('useIdentity() used outside an authenticated route');
  return identity;
}

let signOutDestination: string | null = null;
/** Where RequireAuth sends a tab after a deliberate sign-out; null means "sign in, then return here". */
export const pendingSignOutDestination = (): string | null => signOutDestination;
/** Called by the sign-in page once it is shown. */
export function clearSignOutDestination() {
  signOutDestination = null;
}

/**
 * Local teardown of an ended session: cancel inflight work, drop every cached identity-scoped query and the CSRF
 * token. `replaced` keeps the tab displaced (notice on sign-in, no adoption) and never calls the server: a logout
 * from here could end the winning tab's session, which shares the cookie.
 */
export function endSessionLocally(queryClient: QueryClient, reason: 'ended' | 'replaced', destination?: string) {
  // RequireAuth redirects as soon as the session reads null; a deliberate sign-out says where to land
  // (plain sign-in, or a notice) instead of "sign in to return to this page".
  signOutDestination = destination ?? null;
  if (reason === 'replaced') sessionInstance.markDisplaced();
  else sessionInstance.clear();
  csrf.set(null);
  void queryClient.cancelQueries();
  // Publish "signed out" on the existing session query first, so its mounted observers (RequireAuth) re-render and
  // redirect. `clear()` would detach them from a removed query and leave the screen up until something re-renders.
  queryClient.setQueryData(qk.session(), null);
  queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== qk.session()[0] });
  queryClient.getMutationCache().clear();
}

export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (credentials: { email: string; password: string; otp?: string }) => {
      // The pre-session CSRF token is scoped to this login request. A wrong password or MFA code therefore
      // leaves this tab's existing session token usable ("Sign in again" from a signed-in tab).
      const pre = await api.get('/auth/csrf', {});
      return api.post('/auth/login', { body: credentials, csrfToken: pre.csrfToken });
    },
    onSuccess: async (identity) => {
      // New marker first: answers still in flight for the old session are then recognised and dropped.
      sessionInstance.install(identity.sessionInstance);
      await queryClient.cancelQueries();
      queryClient.clear();
      csrf.set(identity.csrfToken);
      queryClient.setQueryData(qk.session(), identity);
      // Other tabs recheck with their own marker; a tab that was bound to the replaced session gets the notice.
      broadcastSession({ type: 'login' });
    },
  });
}

/**
 * Drops every trace of the signed-in identity locally (cache, CSRF token, session). Used after the server has
 * already revoked the session (MFA enrollment, password change), so there is nothing to call.
 */
export function useEndLocalSession() {
  const queryClient = useQueryClient();
  return (destination = '/login') => {
    const marker = sessionInstance.get();
    endSessionLocally(queryClient, 'ended', destination);
    broadcastSession({ type: 'logout', marker });
  };
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post('/auth/logout', {}),
    onSettled: async () => {
      // Clear identity-scoped state even if the server call failed (spec §10 cache lifecycle). Tabs bound to the
      // same session are told, so they end it with the ordinary sign-in screen rather than a replacement notice.
      const marker = sessionInstance.get();
      await queryClient.cancelQueries();
      endSessionLocally(queryClient, 'ended', '/login');
      broadcastSession({ type: 'logout', marker });
    },
  });
}
