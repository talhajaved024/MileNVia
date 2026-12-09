import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, csrf } from '@/api/client';
import type { Identity } from '@/api/contract';
import { isApiError } from '@/api/errors';
import { qk } from '@/api/query-keys';

/**
 * Session bootstrap: GET /auth/me. 200 -> identity (+ session-bound CSRF token), 401 -> null.
 * Capabilities (canManageUsers, canCreateProject) come from the server; the UI never derives them from role.
 */
export function useSession() {
  return useQuery({
    queryKey: qk.session(),
    queryFn: async ({ signal }): Promise<Identity | null> => {
      try {
        const identity = await api.get('/auth/me', { signal });
        csrf.set(identity.csrfToken);
        return identity;
      } catch (error) {
        if (isApiError(error, 'unauthenticated')) {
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

export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (credentials: { email: string; password: string; otp?: string }) => {
      // Pre-session CSRF bootstrap, then login. The response rotates to a session-bound token.
      const pre = await api.get('/auth/csrf', {});
      csrf.set(pre.csrfToken);
      return api.post('/auth/login', { body: credentials });
    },
    onSuccess: async (identity) => {
      await queryClient.cancelQueries();
      queryClient.clear();
      csrf.set(identity.csrfToken);
      queryClient.setQueryData(qk.session(), identity);
    },
  });
}

/**
 * Drops every trace of the signed-in identity locally (cache, CSRF token, session). Used after the server has
 * already revoked the session (MFA enrollment, password change), so there is nothing to call.
 */
export function useEndLocalSession() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.cancelQueries();
    queryClient.clear();
    csrf.set(null);
    queryClient.setQueryData(qk.session(), null);
  };
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post('/auth/logout', {}),
    onSettled: async () => {
      // Clear identity-scoped state even if the server call failed (spec §10 cache lifecycle).
      await queryClient.cancelQueries();
      queryClient.clear();
      csrf.set(null);
      queryClient.setQueryData(qk.session(), null);
    },
  });
}
