/*
 * Marketing tracker data (contract 0.9.0, BE-MKT-01; edits, deletion and creator rights 0.11.0, BE-MKT-03). Every key is scoped by the signed-in identity and brand
 * (qk.marketing). The server decides visibility: a contributor only ever receives brands that contain their own
 * tasks, and only those rows. Writes carry `expectedVersion` and send only edited fields.
 */
import { type InfiniteData, type QueryClient, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useIdentity } from '@/auth/session';
import { api } from './client';
import type {
  MarketingBrand,
  MarketingBrandCreate,
  MarketingBrandEdit,
  MarketingBrandPage,
  MarketingNotificationPage,
  MarketingPeoplePurpose,
  MarketingTask,
  MarketingTaskCreate,
  MarketingTaskEdit,
  MarketingTaskPage,
} from './contract';
import { isApiError } from './errors';
import { qk } from './query-keys';

const first = undefined as string | undefined;
const next = (last: { hasMore: boolean; nextCursor: string | null }) => (last.hasMore && last.nextCursor ? last.nextCursor : undefined);
/** Tracker data changes through other people's edits too: refresh what is on screen when the window regains focus. */
const FOCUS = { refetchOnWindowFocus: true, staleTime: 15_000 } as const;

/**
 * Marketing inbox (contract 0.14.0): changes to tasks the person owns, created, assigned or manages, and brands handed
 * to them. `pollMs` is the bounded fallback while the live stream is down.
 */
export function useMarketingNotifications(userId: string | null, pollMs: number | false = false) {
  return useInfiniteQuery({
    queryKey: qk.marketing.notifications(userId ?? ''),
    queryFn: ({ pageParam, signal }) => api.get('/marketing/notifications', { query: { limit: 20, cursor: pageParam }, signal }),
    initialPageParam: first,
    getNextPageParam: next,
    // The bell passes the signed-in id only when the person can use the marketing tracker.
    enabled: userId !== null,
    staleTime: 15_000,
    refetchInterval: pollMs,
  });
}

/** Optimistic read state; rolled back if the server rejects it. */
export function useReadMarketingNotification(userId: string) {
  const queryClient = useQueryClient();
  const setRead = (id: string, read: boolean) =>
    queryClient.setQueryData<InfiniteData<MarketingNotificationPage>>(qk.marketing.notifications(userId), (data) =>
      data && { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.map((n) => (n.id === id ? { ...n, read } : n)) })) },
    );
  return useMutation({
    mutationFn: (id: string) => api.post('/marketing/notifications/{notification}/read', { path: { notification: id } }),
    onMutate: (id) => setRead(id, true),
    onError: (_error, id) => setRead(id, false),
  });
}

export function useMarketingBrands() {
  const { id } = useIdentity();
  return useInfiniteQuery({
    queryKey: qk.marketing.brands(id),
    queryFn: ({ pageParam, signal }) => api.get('/marketing/brands', { query: { limit: 25, cursor: pageParam }, signal }),
    initialPageParam: first,
    getNextPageParam: next,
    ...FOCUS,
  });
}

export function useBrandTasks(brandId: string) {
  const { id } = useIdentity();
  return useInfiniteQuery({
    queryKey: qk.marketing.tasks(id, brandId),
    queryFn: ({ pageParam, signal }) => api.get('/marketing/brands/{brand}/tasks', { path: { brand: brandId }, query: { limit: 50, cursor: pageParam }, signal }),
    initialPageParam: first,
    getNextPageParam: next,
    ...FOCUS,
  });
}

export function useMarketingTask(taskId: string | null) {
  const { id } = useIdentity();
  return useQuery({
    queryKey: qk.marketing.task(id, taskId ?? ''),
    queryFn: ({ signal }) => api.get('/marketing/tasks/{marketingTask}', { path: { marketingTask: taskId ?? '' }, signal }),
    enabled: Boolean(taskId),
    ...FOCUS,
  });
}

/**
 * Contributor search for the owner multi-select (`owner`), or the brand-manager picker (`manager`, department-wide
 * oversight only). `forTask` is the row being edited: a task's creator may pick its owners without managing the brand.
 */
export function useMarketingPeople(purpose: MarketingPeoplePurpose, q: string, enabled = true, limit = 25, forTask?: string) {
  const { id } = useIdentity();
  return useQuery({
    queryKey: [...qk.marketing.people(id, purpose, q), limit, forTask ?? null],
    queryFn: ({ signal }) => api.get('/marketing/people', { query: { purpose, limit, ...(q ? { q } : {}), ...(forTask ? { forTask } : {}) }, signal }),
    enabled,
    staleTime: 30_000,
  });
}

/** Replace one task in every cached page of its brand, so the table shows the committed row immediately. */
function replaceTaskInPages(queryClient: QueryClient, userId: string, task: MarketingTask) {
  queryClient.setQueryData<InfiniteData<MarketingTaskPage>>(qk.marketing.tasks(userId, task.brandId), (data) =>
    data && { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.map((t) => (t.id === task.id ? task : t)) })) },
  );
}

function replaceBrandInPages(queryClient: QueryClient, userId: string, brand: MarketingBrand) {
  queryClient.setQueryData<InfiniteData<MarketingBrandPage>>(qk.marketing.brands(userId), (data) =>
    data && { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.map((b) => (b.id === brand.id ? brand : b)) })) },
  );
}

/**
 * After a 404 on a row or brand (transfer, reassignment, removed owner): forget the inaccessible entity and refresh
 * the brands this identity can still see (handoff: "clear the inaccessible detail and refresh visible brands").
 */
export function forgetInaccessible(queryClient: QueryClient, userId: string, taskId?: string) {
  if (taskId) queryClient.removeQueries({ queryKey: qk.marketing.task(userId, taskId) });
  void queryClient.invalidateQueries({ queryKey: qk.marketing.brands(userId) });
  void queryClient.invalidateQueries({ queryKey: qk.marketing.allTasks(userId) });
  refreshMarketingAnalytics(queryClient, userId);
}

/** Status, owner, deletion and brand-access changes all move the marketing charts. */
function refreshMarketingAnalytics(queryClient: QueryClient, userId: string) {
  void queryClient.invalidateQueries({ queryKey: qk.analytics.workspace(userId, 'marketing') });
}

export function useCreateBrand() {
  const { id } = useIdentity();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ idempotencyKey, ...body }: MarketingBrandCreate & { idempotencyKey: string }) => api.post('/marketing/brands', { body, idempotencyKey }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: qk.marketing.brands(id) }),
  });
}

/** Rename (brand managers) or transfer (`managerId`, CEO only). Send only what changed. */
export function useEditBrand() {
  const { id } = useIdentity();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ brand, changes }: { brand: MarketingBrand; changes: Omit<MarketingBrandEdit, 'expectedVersion'> }) =>
      api.patch('/marketing/brands/{brand}', { path: { brand: brand.id }, body: { expectedVersion: brand.version, ...changes } }),
    onSuccess: (brand) => {
      replaceBrandInPages(queryClient, id, brand);
      void queryClient.invalidateQueries({ queryKey: qk.marketing.brands(id) });
      // A transfer changes which rows (and analytics) the managers involved can see.
      void queryClient.invalidateQueries({ queryKey: qk.marketing.allTasks(id) });
      refreshMarketingAnalytics(queryClient, id);
    },
    onError: (error) => {
      if (isApiError(error, 'not_found')) forgetInaccessible(queryClient, id);
      else if (isApiError(error, 'conflict')) void queryClient.invalidateQueries({ queryKey: qk.marketing.brands(id) });
    },
  });
}

export function useCreateMarketingTask(brandId: string) {
  const { id } = useIdentity();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ idempotencyKey, ...body }: MarketingTaskCreate & { idempotencyKey: string }) =>
      api.post('/marketing/brands/{brand}/tasks', { path: { brand: brandId }, body, idempotencyKey }),
    onSuccess: (task) => {
      queryClient.setQueryData(qk.marketing.task(id, task.id), task);
      void queryClient.invalidateQueries({ queryKey: qk.marketing.tasks(id, brandId) });
      refreshMarketingAnalytics(queryClient, id);
    },
  });
}

/**
 * Edit a row. `changes` must contain only the fields the person edited: contributors may send progress, status,
 * completion date, remarks and link only (anything else is a 403).
 */
export function useEditMarketingTask() {
  const { id } = useIdentity();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ task, changes }: { task: MarketingTask; changes: Omit<MarketingTaskEdit, 'expectedVersion'> }) =>
      api.patch('/marketing/tasks/{marketingTask}', { path: { marketingTask: task.id }, body: { expectedVersion: task.version, ...changes } }),
    onSuccess: (task) => {
      queryClient.setQueryData(qk.marketing.task(id, task.id), task);
      replaceTaskInPages(queryClient, id, task);
      void queryClient.invalidateQueries({ queryKey: qk.marketing.tasks(id, task.brandId) });
      refreshMarketingAnalytics(queryClient, id);
    },
    onError: (error, { task }) => {
      if (isApiError(error, 'not_found')) forgetInaccessible(queryClient, id, task.id);
      // STALE_VERSION: reload the row (and its brand page) before the person re-applies their edits.
      else if (isApiError(error, 'conflict')) {
        void queryClient.invalidateQueries({ queryKey: qk.marketing.task(id, task.id) });
        void queryClient.invalidateQueries({ queryKey: qk.marketing.tasks(id, task.brandId) });
      }
    },
  });
}

/**
 * Delete (archive) a row: creator, the brand's Marketing Manager, the department Manager or the CEO (`canDelete`).
 * Sends `{expectedVersion}` with the normal CSRF header; never retried. Success refreshes brands, rows and analytics.
 */
export function useDeleteMarketingTask() {
  const { id } = useIdentity();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (task: MarketingTask) => api.delete('/marketing/tasks/{marketingTask}', { path: { marketingTask: task.id }, body: { expectedVersion: task.version } }),
    onSuccess: (_ok, task) => {
      queryClient.removeQueries({ queryKey: qk.marketing.task(id, task.id) });
      queryClient.setQueryData<InfiniteData<MarketingTaskPage>>(qk.marketing.tasks(id, task.brandId), (data) =>
        data && { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.filter((t) => t.id !== task.id) })) },
      );
      void queryClient.invalidateQueries({ queryKey: qk.marketing.brands(id) });
      void queryClient.invalidateQueries({ queryKey: qk.marketing.allTasks(id) });
      refreshMarketingAnalytics(queryClient, id);
    },
    onError: (error, task) => {
      if (isApiError(error, 'not_found')) forgetInaccessible(queryClient, id, task.id);
      else if (isApiError(error, 'conflict')) {
        void queryClient.invalidateQueries({ queryKey: qk.marketing.task(id, task.id) });
        void queryClient.invalidateQueries({ queryKey: qk.marketing.tasks(id, task.brandId) });
      }
    },
  });
}
