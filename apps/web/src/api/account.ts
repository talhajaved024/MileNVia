/*
 * Account, collaboration and administration hooks (contract 0.6.0): review queue, activity,
 * notifications, preferences, MFA, users, audit log, storage and backups. Authorization is decided by the
 * server; capability flags only shape the UI.
 */
import { type InfiniteData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { AccountDomain, Department, Identity, NotificationPage, Preferences, Role, Specialty, User, UserPage } from './contract';
import { isApiError } from './errors';
import { qk } from './query-keys';

const next = (last: { hasMore: boolean; nextCursor: string | null }) => (last.hasMore && last.nextCursor ? last.nextCursor : undefined);
const first = undefined as string | undefined;

export function useReviewQueue() {
  return useInfiniteQuery({
    queryKey: qk.reviews(),
    queryFn: ({ pageParam, signal }) => api.get('/me/reviews', { query: { limit: 25, cursor: pageParam }, signal }),
    initialPageParam: first,
    getNextPageParam: next,
  });
}

export function useActivity(limit = 15) {
  return useInfiniteQuery({
    queryKey: qk.activity(),
    queryFn: ({ pageParam, signal }) => api.get('/me/activity', { query: { limit, cursor: pageParam }, signal }),
    initialPageParam: first,
    getNextPageParam: next,
  });
}

// ---- notifications --------------------------------------------------------------------------------
/** `pollMs` is the bounded fallback interval used while the live event stream is unavailable. */
export function useNotifications(enabled = true, pollMs: number | false = false) {
  return useInfiniteQuery({
    queryKey: qk.notifications(),
    queryFn: ({ pageParam, signal }) => api.get('/notifications', { query: { limit: 20, cursor: pageParam }, signal }),
    initialPageParam: first,
    getNextPageParam: next,
    enabled,
    staleTime: 15_000,
    refetchInterval: pollMs,
  });
}

/** Optimistic read state; rolled back if the server rejects it. */
export function useReadNotification() {
  const queryClient = useQueryClient();
  const setRead = (id: string, read: boolean) =>
    queryClient.setQueryData<InfiniteData<NotificationPage>>(qk.notifications(), (data) =>
      data && { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.map((n) => (n.id === id ? { ...n, read } : n)) })) },
    );
  return useMutation({
    mutationFn: (id: string) => api.post('/notifications/{notification}/read', { path: { notification: id } }),
    onMutate: (id) => setRead(id, true),
    onError: (_error, id) => setRead(id, false),
  });
}

// ---- preferences ----------------------------------------------------------------------------------
export function useServerPreferences() {
  return useQuery({ queryKey: qk.preferences(), queryFn: ({ signal }) => api.get('/me/preferences', { signal }), staleTime: 60_000 });
}

export function useUpdatePreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Omit<Preferences, 'version'> & { expectedVersion: number }) => api.patch('/me/preferences', { body }),
    onSuccess: (prefs) => {
      queryClient.setQueryData(qk.preferences(), prefs);
      queryClient.setQueryData<Identity | null>(qk.session(), (identity) => (identity ? { ...identity, preferences: prefs, timezone: prefs.timezone } : identity));
    },
    onError: (error) => {
      if (isApiError(error, 'conflict')) void queryClient.invalidateQueries({ queryKey: qk.preferences() });
    },
  });
}

// ---- MFA ------------------------------------------------------------------------------------------
export function useMfaStatus() {
  return useQuery({ queryKey: qk.mfa(), queryFn: ({ signal }) => api.get('/auth/mfa', { signal }) });
}

export function useDisableMfa() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: { password: string; otp: string }) => api.post('/auth/mfa/disable', { body }),
    onSuccess: () => client.setQueryData(qk.mfa(), { enrolled: false, recoveryCodesRemaining: 0 }),
  });
}

export function useEnrollMfa() {
  return useMutation({ mutationFn: (password: string) => api.post('/auth/mfa/enroll', { body: { password } }) });
}

/**
 * Start replacing an enrolled authenticator (contract 0.15.0): the password plus a current code or an unused
 * recovery code (consumed). The old factor keeps working until the new key is confirmed.
 */
export function useResetMfa() {
  return useMutation({ mutationFn: (body: { password: string; otp: string }) => api.post('/auth/mfa/reset', { body }) });
}

/** Change your own password (contract 0.7.0). On success the server revokes every session, including this one. */
export function useChangePassword() {
  return useMutation({ mutationFn: (body: { currentPassword: string; newPassword: string }) => api.post('/auth/password', { body }) });
}

/** Confirming revokes every session of the user (server), so nothing is refetched afterwards. */
export function useConfirmMfa() {
  return useMutation({ mutationFn: (otp: string) => api.post('/auth/mfa/confirm', { body: { otp } }) });
}

/** Public: redeem an invitation or password-reset token with a new password. */
export function useRedeem() {
  return useMutation({
    mutationFn: async (body: { token: string; password: string }) => {
      // Pre-session CSRF bootstrap (same as login), scoped to this request so a signed-in tab keeps its token.
      const pre = await api.get('/auth/csrf', {});
      return api.post('/auth/redeem', { body, csrfToken: pre.csrfToken });
    },
  });
}

/**
 * Public: ask for a password-reset email (contract 0.16.0). The server answers `{ ok: true }` whether or not the address
 * is registered, so the UI shows the same confirmation either way.
 */
export function useForgotPassword() {
  return useMutation({
    mutationFn: async (email: string) => {
      const pre = await api.get('/auth/csrf', {});
      return api.post('/auth/forgot-password', { body: { email }, csrfToken: pre.csrfToken });
    },
  });
}

// ---- administration ---------------------------------------------------------------------------------
/**
 * People directory. With `domain`, the server filters before paginating (contract 0.10.0), so each department tab
 * pages independently under its own key. Without it, every account (project pickers, audit log names).
 */
export function useUsers(enabled: boolean, domain?: AccountDomain, limit = 100) {
  return useInfiniteQuery({
    refetchInterval: domain === 'software' || domain === 'marketing' ? 30_000 : false,
    queryKey: qk.admin.users(domain ?? 'all', limit),
    queryFn: ({ pageParam, signal }) => api.get('/users', { query: { limit, cursor: pageParam, ...(domain ? { domain } : {}) }, signal }),
    initialPageParam: first,
    getNextPageParam: next,
    enabled,
  });
}

function usePatchUser() {
  const queryClient = useQueryClient();
  return (user: User) =>
    queryClient.setQueriesData<InfiniteData<UserPage>>({ queryKey: qk.admin.usersAll() }, (data) =>
      data && { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.map((u) => (u.id === user.id ? user : u)) })) },
    );
}

/**
 * Invitation writes (contract 0.12.0) return `InvitationDelivery`. People is reloaded after every success, whatever the
 * delivery outcome, and after a lost response (timeout/network): the write may have committed, so the CEO sees the
 * current state before deciding to send again. Writes are never retried automatically.
 */
export function useInviteUser() {
  const queryClient = useQueryClient();
  const reload = () => queryClient.invalidateQueries({ queryKey: qk.admin.usersAll() });
  return useMutation({
    mutationFn: (body: { email: string; name: string; role: Role; specialty?: Specialty; domain: Department | 'organization' }) => api.post('/users/invite', { body }),
    onSuccess: reload,
    onError: (error) => {
      if (isApiError(error, 'network')) void reload();
    },
  });
}

export function useUserActions() {
  const queryClient = useQueryClient();
  const patch = usePatchUser();
  const reload = () => queryClient.invalidateQueries({ queryKey: qk.admin.usersAll() });
  const onError = (error: Error) => {
    if (isApiError(error, 'conflict')) void reload();
  };
  /** Sends a new invitation link to the saved address; the previous link stops working (BE-INV-01). */
  const resendInvite = useMutation({
    mutationFn: (user: User) => api.post('/users/{user}/resend-invite', { path: { user: user.id }, body: { expectedVersion: user.version } }),
    onSuccess: reload,
    onError: (error) => {
      if (isApiError(error, 'conflict') || isApiError(error, 'network')) void reload();
    },
  });
  const changeRole = useMutation({
    mutationFn: (input: { user: User; role: Role }) => api.post('/users/{user}/role', { path: { user: input.user.id }, body: { expectedVersion: input.user.version, role: input.role } }),
    onSuccess: patch,
    onError,
  });
  const activate = useMutation({
    mutationFn: (user: User) => api.post('/users/{user}/activate', { path: { user: user.id }, body: { expectedVersion: user.version } }),
    onSuccess: patch,
    onError,
  });
  const deactivate = useMutation({
    mutationFn: (user: User) => api.post('/users/{user}/deactivate', { path: { user: user.id }, body: { expectedVersion: user.version } }),
    onSuccess: patch,
    onError,
  });
  /**
   * CEO-only password reset email (0.13.0, BE-AUTH-04): the server mails the registered address and reports delivery
   * like invitations. The user's version advances, so People is reloaded; a repeat replaces the previous link.
   */
  const resetPassword = useMutation({
    mutationFn: (user: User) => api.post('/users/{user}/password-reset', { path: { user: user.id }, body: { expectedVersion: user.version } }),
    onSuccess: reload,
    onError: (error) => {
      if (isApiError(error, 'conflict') || isApiError(error, 'network')) void reload();
    },
  });
  /** Set or clear (`null`) the primary specialty, independently of the role (contract 0.8.0 `changeSpecialty`). */
  const changeSpecialty = useMutation({
    mutationFn: (input: { user: User; specialty: Specialty }) =>
      api.patch('/users/{user}/specialty', { path: { user: input.user.id }, body: { expectedVersion: input.user.version, specialty: input.specialty } }),
    onSuccess: patch,
    onError,
  });
  /**
   * CEO removes another person's two-factor (contract 0.16.0) with the CEO's own password; they set it up again at
   * their next sign-in. The committed user replaces the cached row.
   */
  const resetFactor = useMutation({
    mutationFn: (input: { user: User; password: string }) =>
      api.post('/users/{user}/mfa-reset', { path: { user: input.user.id }, body: { expectedVersion: input.user.version, password: input.password } }),
    onSuccess: patch,
    onError: (error) => {
      if (isApiError(error, 'conflict')) void reload();
    },
  });
  return { changeRole, changeSpecialty, activate, deactivate, resetFactor, resetPassword, resendInvite };
}

export function useAudit(enabled: boolean) {
  return useInfiniteQuery({
    queryKey: qk.admin.audit(),
    queryFn: ({ pageParam, signal }) => api.get('/admin/audit', { query: { limit: 50, cursor: pageParam }, signal }),
    initialPageParam: first,
    getNextPageParam: next,
    enabled,
  });
}

export function useStorage(enabled: boolean) {
  return useQuery({ queryKey: qk.admin.storage(), queryFn: ({ signal }) => api.get('/admin/storage', { signal }), enabled });
}

export function useStartBackup() {
  return useMutation({ mutationFn: () => api.post('/admin/backups', {}) });
}
