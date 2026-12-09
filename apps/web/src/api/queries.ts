/*
 * Core TanStack Query hooks (projects, tasks, comments). Domain hooks live in tasks-extra.ts, planning.ts and
 * account.ts. Hooks never fabricate data: optimistic
 * updates only reflect the user's own pending intent, are rolled back on failure, and are replaced by the
 * server's committed entity (including its version) on success.
 */
import { type InfiniteData, keepPreviousData, type QueryClient, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, newIdempotencyKey } from './client';
import type { BodyOf } from './client';
import type { CommentPage, MemberPurpose, Project, ProjectEdit, ProjectPage, Task, TaskEdit, TaskPage, TaskState } from './contract';
import { isApiError } from './errors';
import { type MyWorkFilters, qk, type TaskFilters } from './query-keys';

const PAGE = 25;

// ---- Projects -----------------------------------------------------------------------------------
export function useProjects() {
  return useInfiniteQuery({
    queryKey: qk.projects.list(),
    queryFn: ({ pageParam, signal }) => api.get('/projects', { query: { limit: PAGE, cursor: pageParam }, signal }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore && last.nextCursor ? last.nextCursor : undefined),
  });
}

/** Server-side lookups for the command palette: visibility-scoped, cancelled when the query changes. */
export function useProjectSearch(q: string) {
  return useQuery({
    queryKey: qk.projects.search(q),
    queryFn: ({ signal }) => api.get('/projects', { query: { q, limit: 8 }, signal }),
    enabled: q.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
}

export function useTaskSearch(q: string) {
  return useQuery({
    queryKey: qk.search(q),
    queryFn: ({ signal }) => api.get('/search', { query: { q, limit: 8 }, signal }),
    enabled: q.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
}

export function useProject(projectId: string) {
  const queryClient = useQueryClient();
  return useQuery<Project, Error, Project, ReturnType<typeof qk.projects.detail>>({
    queryKey: qk.projects.detail(projectId),
    queryFn: ({ signal }) => api.get('/projects/{project}', { path: { project: projectId }, signal }),
    // Seed from the list cache for an instant header while the detail request is in flight.
    placeholderData: () => findInPages<Project>(queryClient.getQueryData(qk.projects.list()), (p) => p.id === projectId),
  });
}

export function useDashboard() {
  return useQuery({ queryKey: qk.dashboard(), queryFn: ({ signal }) => api.get('/dashboard', { signal }) });
}

/** CEO-only company aggregates; only enabled when the identity is allowed (server still enforces). */
export function useCompanyDashboard(enabled: boolean) {
  return useQuery({ queryKey: qk.companyDashboard(), queryFn: ({ signal }) => api.get('/dashboard/company', { signal }), enabled });
}

/**
 * Staffing (`team`, default) or lead (`lead`) candidates for a project (contract 0.8.0). Each carries specialty and
 * `activeProjectCount`, a count of the person's other open project assignments; no other project is identified.
 */
export function useMemberCandidates(projectId: string, q: string, enabled: boolean, purpose: MemberPurpose = 'team') {
  return useQuery({
    queryKey: qk.projects.candidates(projectId, purpose, q),
    queryFn: ({ signal }) =>
      api.get('/projects/{project}/member-candidates', { path: { project: projectId }, query: { q: q || undefined, limit: 25, purpose }, signal }),
    enabled,
    staleTime: 30_000,
  });
}

/** Everything a roster or lead change can affect: the project (version, capabilities), roster and candidates. */
function invalidateStaffing(queryClient: QueryClient, projectId: string) {
  void queryClient.invalidateQueries({ queryKey: qk.projects.candidatesAll(projectId) });
  void queryClient.invalidateQueries({ queryKey: qk.projects.capacity(projectId) });
  return queryClient.invalidateQueries({ queryKey: qk.projects.members(projectId) });
}

export function useAddMember(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { userId: string; expectedVersion: number }) =>
      api.post('/projects/{project}/members', { path: { project: projectId }, body: input }),
    onSuccess: (project) => {
      queryClient.setQueryData(qk.projects.detail(projectId), project);
      return invalidateStaffing(queryClient, projectId);
    },
    onError: (error) => {
      if (!isApiError(error, 'conflict')) return;
      // STAFFING_APPROVAL_REQUIRED: the server's count changed since the picker loaded; show the current one.
      void queryClient.invalidateQueries({ queryKey: qk.projects.candidatesAll(projectId) });
      return queryClient.invalidateQueries({ queryKey: qk.projects.detail(projectId) });
    },
  });
}

/**
 * Assign, replace (`teamLeadId`) or clear (`null`) the project's Team Lead through `editProject`. The server adds the
 * new lead to the roster and removes the outgoing one atomically, so the roster and candidates are refetched.
 */
export function useAssignLead(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { expectedVersion: number; teamLeadId: string | null }) =>
      api.patch('/projects/{project}', { path: { project: projectId }, body: input }),
    onSuccess: (project) => {
      queryClient.setQueryData(qk.projects.detail(projectId), project);
      void queryClient.invalidateQueries({ queryKey: qk.projects.list() });
      return invalidateStaffing(queryClient, projectId);
    },
    onError: (error) => {
      if (!isApiError(error, 'conflict')) return;
      void invalidateStaffing(queryClient, projectId);
      return queryClient.invalidateQueries({ queryKey: qk.projects.detail(projectId) });
    },
  });
}

export function useProjectProgress(projectId: string) {
  return useQuery({
    queryKey: qk.projects.progress(projectId),
    queryFn: ({ signal }) => api.get('/projects/{project}/reports/progress', { path: { project: projectId }, signal }),
  });
}

export type ProjectCreate = BodyOf<'/projects', 'post'>;

export function useCreateProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ idempotencyKey, ...body }: ProjectCreate & { idempotencyKey: string }) => api.post('/projects', { body, idempotencyKey }),
    onSuccess: (project) => {
      queryClient.setQueryData(qk.projects.detail(project.id), project);
      return queryClient.invalidateQueries({ queryKey: qk.projects.list() });
    },
  });
}

export function useEditProject(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ProjectEdit) => api.patch('/projects/{project}', { path: { project: projectId }, body }),
    onSuccess: (project) => {
      queryClient.setQueryData(qk.projects.detail(projectId), project);
      return queryClient.invalidateQueries({ queryKey: qk.projects.list() });
    },
    onError: (error) => {
      if (isApiError(error, 'conflict')) return queryClient.invalidateQueries({ queryKey: qk.projects.detail(projectId) });
    },
  });
}

export function useArchiveProject(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (expectedVersion: number) =>
      api.post('/projects/{project}/archive', { path: { project: projectId }, body: { expectedVersion } }),
    onSuccess: (project) => {
      queryClient.setQueryData(qk.projects.detail(projectId), project);
      return queryClient.invalidateQueries({ queryKey: qk.projects.list() });
    },
    onError: (error) => {
      if (isApiError(error, 'conflict')) return queryClient.invalidateQueries({ queryKey: qk.projects.detail(projectId) });
    },
  });
}

export function useMembers(projectId: string) {
  return useInfiniteQuery({
    queryKey: qk.projects.members(projectId),
    queryFn: ({ pageParam, signal }) =>
      api.get('/projects/{project}/members', { path: { project: projectId }, query: { limit: 100, cursor: pageParam }, signal }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore && last.nextCursor ? last.nextCursor : undefined),
    staleTime: 60_000,
  });
}

export function useRemoveMember(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { userId: string; expectedVersion: number }) =>
      api.post('/projects/{project}/members/{user}/remove', {
        path: { project: projectId, user: input.userId },
        body: { expectedVersion: input.expectedVersion },
      }),
    onSuccess: (project) => {
      queryClient.setQueryData(qk.projects.detail(projectId), project);
      return invalidateStaffing(queryClient, projectId);
    },
    onError: (error) => {
      if (isApiError(error, 'conflict')) return queryClient.invalidateQueries({ queryKey: qk.projects.detail(projectId) });
    },
  });
}

// ---- Tasks ------------------------------------------------------------------------------------
export function useTasks(projectId: string, filters: TaskFilters = {}, options: { limit?: number; enabled?: boolean } = {}) {
  return useInfiniteQuery({
    queryKey: qk.tasks.list(projectId, filters),
    queryFn: ({ pageParam, signal }) =>
      api.get('/projects/{project}/tasks', {
        path: { project: projectId },
        query: { limit: options.limit ?? 50, cursor: pageParam, ...filters, q: filters.q?.trim() || undefined },
        signal,
      }),
    enabled: options.enabled ?? true,
    placeholderData: keepPreviousData,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore && last.nextCursor ? last.nextCursor : undefined),
  });
}

export function useMyWork(filters: MyWorkFilters = {}, options: { limit?: number } = {}) {
  return useInfiniteQuery({
    queryKey: qk.myWork(filters),
    queryFn: ({ pageParam, signal }) =>
      api.get('/me/work', {
        query: { limit: options.limit ?? PAGE, cursor: pageParam, dueFrom: filters.dueFrom, dueTo: filters.dueTo, state: filters.state as TaskState | undefined, sort: filters.sort },
        signal,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore && last.nextCursor ? last.nextCursor : undefined),
  });
}

export function useTask(taskId: string) {
  const queryClient = useQueryClient();
  return useQuery<Task, Error, Task, ReturnType<typeof qk.tasks.detail>>({
    queryKey: qk.tasks.detail(taskId),
    queryFn: ({ signal }) => api.get('/tasks/{task}', { path: { task: taskId }, signal }),
    placeholderData: () => findCachedTask(queryClient, taskId),
  });
}

export type TaskCreate = BodyOf<'/projects/{project}/tasks', 'post'>;

export function useCreateTask(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ idempotencyKey, ...body }: TaskCreate & { idempotencyKey: string }) =>
      api.post('/projects/{project}/tasks', { path: { project: projectId }, body, idempotencyKey }),
    onSuccess: (task) => {
      queryClient.setQueryData(qk.tasks.detail(task.id), task);
      invalidateTaskViews(queryClient, projectId);
    },
  });
}

/** Refreshes every view a task change can affect (lists, My Work, dashboard, progress). */
export function invalidateTaskViews(queryClient: QueryClient, projectId?: string) {
  if (projectId) void queryClient.invalidateQueries({ queryKey: qk.projects.progress(projectId) });
  void queryClient.invalidateQueries({ queryKey: qk.myWorkAll() });
  void queryClient.invalidateQueries({ queryKey: qk.reviews() });
  void queryClient.invalidateQueries({ queryKey: qk.dashboard() });
  return queryClient.invalidateQueries({ queryKey: projectId ? qk.tasks.projectLists(projectId) : qk.tasks.lists() });
}

/** editTask: title, description, type, start date, blocked reason, review requirement. */
export function useEditTask(taskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: TaskEdit) => api.patch('/tasks/{task}', { path: { task: taskId }, body }),
    onSuccess: (task) => reconcileTask(queryClient, task),
    onError: (error) => {
      if (isApiError(error, 'conflict')) return queryClient.invalidateQueries({ queryKey: qk.tasks.detail(taskId) });
    },
  });
}

type TransitionContext = { snapshots: Array<[readonly unknown[], unknown]> };

/** Status change with optimistic UI, rollback on failure and conflict refresh (spec §03 board rules). */
export function useTransitionTask(projectId?: string) {
  const queryClient = useQueryClient();
  return useMutation<Task, Error, { task: Task; state: TaskState; reason?: string }, TransitionContext>({
    mutationFn: ({ task, state, reason }) =>
      api.post('/tasks/{task}/transition', {
        path: { task: task.id },
        body: { expectedVersion: task.version, state, ...(reason ? { reason } : {}) },
      }),
    onMutate: async ({ task, state }) => {
      const keys = taskCacheKeys(queryClient, task.id);
      await Promise.all(keys.map((queryKey) => queryClient.cancelQueries({ queryKey })));
      const snapshots = keys.map((key) => [key, queryClient.getQueryData(key)] as [readonly unknown[], unknown]);
      // Only the state is optimistic; version stays authoritative until the server responds.
      patchTaskEverywhere(queryClient, task.id, (t) => ({ ...t, state }));
      return { snapshots };
    },
    onError: (error, { task }, context) => {
      context?.snapshots.forEach(([key, data]) => queryClient.setQueryData(key, data));
      if (isApiError(error, 'conflict') || isApiError(error, 'forbidden')) {
        void queryClient.invalidateQueries({ queryKey: qk.tasks.detail(task.id) });
        void queryClient.invalidateQueries({ queryKey: projectId ? qk.tasks.projectLists(projectId) : qk.tasks.lists() });
      }
    },
    onSuccess: (task) => {
      reconcileTask(queryClient, task);
      void queryClient.invalidateQueries({ queryKey: qk.dashboard() });
      void queryClient.invalidateQueries({ queryKey: qk.reviews() });
      void queryClient.invalidateQueries({ queryKey: qk.tasks.history(task.id) });
      void queryClient.invalidateQueries({ queryKey: qk.projects.progress(task.projectId) });
    },
  });
}

// ---- Comments -----------------------------------------------------------------------------------
export function useComments(taskId: string) {
  return useInfiniteQuery({
    queryKey: qk.tasks.comments(taskId),
    queryFn: ({ pageParam, signal }) =>
      api.get('/tasks/{task}/comments', { path: { task: taskId }, query: { limit: PAGE, cursor: pageParam }, signal }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore && last.nextCursor ? last.nextCursor : undefined),
  });
}

export function useAddComment(taskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ idempotencyKey, ...body }: BodyOf<'/tasks/{task}/comments', 'post'> & { idempotencyKey: string }) =>
      api.post('/tasks/{task}/comments', { path: { task: taskId }, body, idempotencyKey }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.tasks.comments(taskId) }),
  });
}

export { newIdempotencyKey };

// ---- cache helpers ------------------------------------------------------------------------------
type Paged<T> = InfiniteData<{ items: T[]; hasMore: boolean; nextCursor: string | null }>;

export function flattenPages<T>(data: Paged<T> | undefined): T[] {
  return data?.pages.flatMap((page) => page.items) ?? [];
}

function findInPages<T>(data: Paged<T> | undefined, match: (item: T) => boolean): T | undefined {
  return flattenPages(data).find(match);
}

function findCachedTask(queryClient: QueryClient, taskId: string): Task | undefined {
  for (const [, data] of queryClient.getQueriesData<InfiniteData<TaskPage>>({ queryKey: qk.tasks.all() })) {
    const hit = data && 'pages' in data ? findInPages(data, (t) => t.id === taskId) : undefined;
    if (hit) return hit;
  }
  for (const [, data] of queryClient.getQueriesData<InfiniteData<TaskPage>>({ queryKey: qk.myWorkAll() })) {
    const hit = findInPages(data, (t) => t.id === taskId);
    if (hit) return hit;
  }
  return undefined;
}

const PAGED_TASK_PREFIXES = [qk.myWorkAll(), qk.tasks.lists(), qk.reviews(), ['tasks', 'subtasks'], ['tasks', 'dependencies']] as const;

function taskCacheKeys(queryClient: QueryClient, taskId: string): Array<readonly unknown[]> {
  const listKeys = PAGED_TASK_PREFIXES.flatMap((prefix) => queryClient.getQueriesData({ queryKey: prefix }).map(([key]) => key));
  return [qk.tasks.detail(taskId), ...listKeys];
}

/** Applies `patch` to a task in its detail cache and in every loaded page that contains it. */
export function patchTaskEverywhere(queryClient: QueryClient, taskId: string, patch: (t: Task) => Task) {
  queryClient.setQueryData<Task>(qk.tasks.detail(taskId), (t) => (t ? patch(t) : t));
  const patchPages = (data: InfiniteData<TaskPage> | undefined) =>
    data && 'pages' in data
      ? { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.map((t) => (t.id === taskId ? patch(t) : t)) })) }
      : data;
  for (const prefix of PAGED_TASK_PREFIXES) queryClient.setQueriesData<InfiniteData<TaskPage>>({ queryKey: prefix }, patchPages);
}

/** Replaces the cached task everywhere with the server's committed entity (authoritative version). */
export function reconcileTask(queryClient: QueryClient, task: Task) {
  patchTaskEverywhere(queryClient, task.id, () => task);
  queryClient.setQueryData(qk.tasks.detail(task.id), task);
}

export type { CommentPage, ProjectPage };
