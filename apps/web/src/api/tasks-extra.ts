/*
 * Task-detail and board hooks (contract 0.6.0): planning fields, labels, checklist, time, dependencies,
 * subtasks, attachments, history, watch, review, archive, workflow and ranked moves. Writes that return a
 * Task reconcile every cache with the committed entity; others invalidate their own scope.
 */
import { type InfiniteData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, newIdempotencyKey } from './client';
import type { FlowConfig, Task, TaskPage, TaskPlan, TaskState } from './contract';
import { isApiError } from './errors';
import { invalidateTaskViews, patchTaskEverywhere, reconcileTask } from './queries';
import { qk, type TaskFilters } from './query-keys';

const next = (last: { hasMore: boolean; nextCursor: string | null }) => (last.hasMore && last.nextCursor ? last.nextCursor : undefined);
const first = undefined as string | undefined;

/** Shared error policy for versioned task writes: a stale version refetches the task. */
function useTaskWrite<V>(taskId: string, fn: (input: V) => Promise<Task>, options: { invalidate?: Array<readonly unknown[]> } = {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (task) => {
      reconcileTask(queryClient, task);
      void queryClient.invalidateQueries({ queryKey: qk.tasks.history(taskId) });
      options.invalidate?.forEach((queryKey) => void queryClient.invalidateQueries({ queryKey }));
      void invalidateTaskViews(queryClient, task.projectId);
    },
    onError: (error) => {
      if (isApiError(error, 'conflict') || isApiError(error, 'forbidden')) void queryClient.invalidateQueries({ queryKey: qk.tasks.detail(taskId) });
    },
  });
}

// ---- planning fields -----------------------------------------------------------------------------
export function usePlanTask(taskId: string) {
  return useTaskWrite(taskId, (body: TaskPlan) => api.patch('/tasks/{task}/plan', { path: { task: taskId }, body }), {
    invalidate: [['tasks', 'subtasks']],
  });
}

export function useReviewTask(taskId: string) {
  return useTaskWrite(taskId, (body: { expectedVersion: number; decision: 'approve' | 'changes'; reason?: string }) =>
    api.post('/tasks/{task}/review', { path: { task: taskId }, body }),
  );
}

export function useArchiveTask(task: Pick<Task, 'id' | 'projectId'>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (expectedVersion: number) => api.post('/tasks/{task}/archive', { path: { task: task.id }, body: { expectedVersion } }),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: qk.tasks.detail(task.id) });
      return invalidateTaskViews(queryClient, task.projectId);
    },
    onError: (error) => {
      if (isApiError(error, 'conflict')) void queryClient.invalidateQueries({ queryKey: qk.tasks.detail(task.id) });
    },
  });
}

// ---- labels --------------------------------------------------------------------------------------
export function useProjectLabels(projectId: string | undefined) {
  return useQuery({
    queryKey: qk.projects.labels(projectId ?? ''),
    queryFn: ({ signal }) => api.get('/projects/{project}/labels', { path: { project: projectId ?? '' }, query: { limit: 100 }, signal }),
    enabled: Boolean(projectId),
    staleTime: 60_000,
  });
}

export function useTaskLabels(taskId: string) {
  return useQuery({
    queryKey: qk.tasks.labels(taskId),
    queryFn: ({ signal }) => api.get('/tasks/{task}/labels', { path: { task: taskId }, query: { limit: 100 }, signal }),
  });
}

export function useCreateLabel(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { name: string; color: string }) =>
      api.post('/projects/{project}/labels', { path: { project: projectId }, body, idempotencyKey: newIdempotencyKey() }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.projects.labels(projectId) }),
  });
}

export function useTagTask(taskId: string) {
  return useTaskWrite(taskId, (body: { expectedVersion: number; labelId: string }) => api.post('/tasks/{task}/labels', { path: { task: taskId }, body }), {
    invalidate: [qk.tasks.labels(taskId)],
  });
}

// ---- checklist -----------------------------------------------------------------------------------
export function useChecklist(taskId: string) {
  return useInfiniteQuery({
    queryKey: qk.tasks.checklist(taskId),
    queryFn: ({ pageParam, signal }) => api.get('/tasks/{task}/checklist', { path: { task: taskId }, query: { limit: 100, cursor: pageParam }, signal }),
    initialPageParam: first,
    getNextPageParam: next,
  });
}

export function useAddChecklistItem(taskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { text: string; idempotencyKey: string }) =>
      api.post('/tasks/{task}/checklist', { path: { task: taskId }, body: { text: input.text }, idempotencyKey: input.idempotencyKey }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.tasks.checklist(taskId) }),
  });
}

type ChecklistData = InfiniteData<{ items: Array<{ id: string; text: string; checked: boolean; version: number }>; hasMore: boolean; nextCursor: string | null }>;

/** Optimistic check/uncheck with rollback; the committed item (new version) replaces it. */
export function useCheckItem(taskId: string) {
  const queryClient = useQueryClient();
  const key = qk.tasks.checklist(taskId);
  const patch = (id: string, fn: (item: ChecklistData['pages'][number]['items'][number]) => ChecklistData['pages'][number]['items'][number]) =>
    queryClient.setQueryData<ChecklistData>(key, (data) => data && { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.map((i) => (i.id === id ? fn(i) : i)) })) });
  return useMutation({
    mutationFn: (input: { itemId: string; expectedVersion: number; checked: boolean }) =>
      api.patch('/tasks/{task}/checklist/{item}', { path: { task: taskId, item: input.itemId }, body: { expectedVersion: input.expectedVersion, checked: input.checked } }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: key });
      const snapshot = queryClient.getQueryData<ChecklistData>(key);
      patch(input.itemId, (i) => ({ ...i, checked: input.checked }));
      return { snapshot };
    },
    onError: (_error, _input, context) => {
      queryClient.setQueryData(key, context?.snapshot);
      void queryClient.invalidateQueries({ queryKey: key });
    },
    onSuccess: (item) => patch(item.id, () => item),
  });
}

// ---- time ----------------------------------------------------------------------------------------
export function useTimeEntries(taskId: string) {
  return useInfiniteQuery({
    queryKey: qk.tasks.time(taskId),
    queryFn: ({ pageParam, signal }) => api.get('/tasks/{task}/time', { path: { task: taskId }, query: { limit: 50, cursor: pageParam }, signal }),
    initialPageParam: first,
    getNextPageParam: next,
  });
}

export function useLogTime(taskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { startedAt: number; endedAt: number; idempotencyKey: string }) =>
      api.post('/tasks/{task}/time', { path: { task: taskId }, body: { startedAt: input.startedAt, endedAt: input.endedAt }, idempotencyKey: input.idempotencyKey }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.tasks.time(taskId) }),
  });
}

export function useTimer(taskId: string) {
  const queryClient = useQueryClient();
  const start = useMutation({ mutationFn: () => api.post('/tasks/{task}/timer', { path: { task: taskId } }) });
  const stop = useMutation({
    mutationFn: () => api.post('/tasks/{task}/timer/stop', { path: { task: taskId } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.tasks.time(taskId) }),
  });
  return { start, stop };
}

// ---- dependencies and subtasks -------------------------------------------------------------------
export function useDependencies(taskId: string) {
  return useInfiniteQuery({
    queryKey: qk.tasks.dependencies(taskId),
    queryFn: ({ pageParam, signal }) => api.get('/tasks/{task}/dependencies', { path: { task: taskId }, query: { limit: 50, cursor: pageParam }, signal }),
    initialPageParam: first,
    getNextPageParam: next,
  });
}

export function useAddDependency(taskId: string) {
  return useTaskWrite(taskId, (body: { expectedVersion: number; dependsOnId: string }) => api.post('/tasks/{task}/dependencies', { path: { task: taskId }, body }), {
    invalidate: [qk.tasks.dependencies(taskId)],
  });
}

export function useSubtasks(taskId: string) {
  return useInfiniteQuery({
    queryKey: qk.tasks.subtasks(taskId),
    queryFn: ({ pageParam, signal }) => api.get('/tasks/{task}/subtasks', { path: { task: taskId }, query: { limit: 50, cursor: pageParam }, signal }),
    initialPageParam: first,
    getNextPageParam: next,
  });
}

/**
 * Creates a task and links it under `parent` via planTask. The API models subtasks as a parentId set by
 * planning, so this is two requests; if linking fails the created task is reported, never hidden.
 */
export function useCreateSubtask(parent: Pick<Task, 'id' | 'projectId'>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { title: string; idempotencyKey: string }) => {
      const created = await api.post('/projects/{project}/tasks', { path: { project: parent.projectId }, body: { title: input.title }, idempotencyKey: input.idempotencyKey });
      try {
        return await api.patch('/tasks/{task}/plan', { path: { task: created.id }, body: { expectedVersion: created.version, parentId: parent.id } });
      } catch (error) {
        throw Object.assign(error instanceof Error ? error : new Error('Link failed'), { createdTask: created });
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.tasks.subtasks(parent.id) });
      return invalidateTaskViews(queryClient, parent.projectId);
    },
  });
}

// ---- attachments ---------------------------------------------------------------------------------

export function useAttachments(taskId: string) {
  return useInfiniteQuery({
    queryKey: qk.tasks.attachments(taskId),
    queryFn: ({ pageParam, signal }) => api.get('/tasks/{task}/attachments', { path: { task: taskId }, query: { limit: 50, cursor: pageParam }, signal }),
    initialPageParam: first,
    getNextPageParam: next,
  });
}

export function useUploadAttachment(taskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => api.upload('/tasks/{task}/attachments', { path: { task: taskId }, file }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.tasks.attachments(taskId) }),
  });
}

// ---- history and watch ---------------------------------------------------------------------------
export function useTaskHistory(taskId: string) {
  return useInfiniteQuery({
    queryKey: qk.tasks.history(taskId),
    queryFn: ({ pageParam, signal }) => api.get('/tasks/{task}/history', { path: { task: taskId }, query: { limit: 25, cursor: pageParam }, signal }),
    initialPageParam: first,
    getNextPageParam: next,
  });
}

export function useWatch(taskId: string) {
  const queryClient = useQueryClient();
  const state = useQuery({
    queryKey: qk.tasks.watch(taskId),
    queryFn: ({ signal }) => api.get('/me/watch/{task}', { path: { task: taskId }, signal }),
  });
  const toggle = useMutation({
    mutationFn: (watching: boolean) => api.post('/tasks/{task}/watch', { path: { task: taskId }, body: { watching } }),
    onMutate: async (watching) => {
      await queryClient.cancelQueries({ queryKey: qk.tasks.watch(taskId) });
      const previous = queryClient.getQueryData(qk.tasks.watch(taskId));
      queryClient.setQueryData(qk.tasks.watch(taskId), { watching });
      return { previous };
    },
    onError: (_e, _v, context) => queryClient.setQueryData(qk.tasks.watch(taskId), context?.previous),
    onSuccess: (data) => queryClient.setQueryData(qk.tasks.watch(taskId), data),
  });
  return { state, toggle };
}

// ---- workflow, moves and bulk ----------------------------------------------------------------------
export function useWorkflow(projectId: string) {
  return useQuery({
    queryKey: qk.projects.workflow(projectId),
    queryFn: ({ signal }) => api.get('/projects/{project}/workflow', { path: { project: projectId }, signal }),
    staleTime: 60_000,
  });
}

export function useConfigureWorkflow(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: FlowConfig) => api.patch('/projects/{project}/workflow', { path: { project: projectId }, body }),
    onSuccess: (flow) => {
      queryClient.setQueryData(qk.projects.workflow(projectId), flow);
      return queryClient.invalidateQueries({ queryKey: qk.tasks.projectLists(projectId) });
    },
    onError: (error) => {
      if (isApiError(error, 'conflict')) void queryClient.invalidateQueries({ queryKey: qk.projects.workflow(projectId) });
    },
  });
}

type MoveContext = { snapshots: Array<[readonly unknown[], unknown]> };

/**
 * Ranked move to a workflow column (drag-and-drop and keyboard). Optimistically moves the card in the
 * board's per-column caches, rolls back on failure and refetches the affected columns.
 */
export function useMoveTask(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation<Task, Error, { task: Task; columnId: string; category: TaskState; beforeId?: string; reason?: string; transition?: boolean }, MoveContext>({
    // `transition` (bug board, 0.22.0): a status change with no position goes to /transition and the server picks the
    // workflow column; `columnId` is then only the optimistic placeholder until the committed task replaces it.
    mutationFn: ({ task, columnId, category, beforeId, reason, transition }) =>
      transition
        ? api.post('/tasks/{task}/transition', { path: { task: task.id }, body: { expectedVersion: task.version, state: category, ...(reason ? { reason } : {}) } })
        : api.post('/tasks/{task}/move', { path: { task: task.id }, body: { expectedVersion: task.version, columnId, ...(beforeId ? { beforeId } : {}), ...(reason ? { reason } : {}) } }),
    onMutate: async ({ task, columnId, category, beforeId }) => {
      const prefix = qk.tasks.projectLists(projectId);
      await queryClient.cancelQueries({ queryKey: prefix });
      const snapshots = queryClient.getQueriesData({ queryKey: prefix }) as Array<[readonly unknown[], unknown]>;
      const moved: Task = { ...task, columnId, state: category };
      for (const [key, data] of queryClient.getQueriesData<InfiniteData<TaskPage>>({ queryKey: prefix })) {
        if (!data || !('pages' in data)) continue;
        const filters = (key[3] ?? {}) as TaskFilters;
        // Board lanes: a workflow column of the ordinary board, or a state of the bug board (contract 0.22.0).
        const bugLane = filters.board === 'bugs' && filters.state !== undefined;
        const columnLane = !bugLane && filters.columnId !== undefined;
        if (!bugLane && !columnLane) continue; // other lists are patched in place below
        const pages = data.pages.map((p) => ({ ...p, items: p.items.filter((t) => t.id !== task.id) }));
        const [head, ...rest] = pages;
        const destination = task.board === 'bugs' ? bugLane && filters.state === category : columnLane && filters.columnId === columnId;
        if (destination && head) {
          const items = [...head.items];
          const at = beforeId ? items.findIndex((t) => t.id === beforeId) : -1;
          items.splice(at === -1 ? items.length : at, 0, moved);
          queryClient.setQueryData(key, { ...data, pages: [{ ...head, items }, ...rest] });
        } else {
          queryClient.setQueryData(key, { ...data, pages });
        }
      }
      patchTaskEverywhere(queryClient, task.id, () => moved);
      return { snapshots };
    },
    onError: (_error, { task }, context) => {
      context?.snapshots.forEach(([key, data]) => queryClient.setQueryData(key, data));
      void queryClient.invalidateQueries({ queryKey: qk.tasks.detail(task.id) });
      void queryClient.invalidateQueries({ queryKey: qk.tasks.projectLists(projectId) });
    },
    onSuccess: (task) => {
      reconcileTask(queryClient, task);
      void queryClient.invalidateQueries({ queryKey: qk.tasks.history(task.id) });
      void queryClient.invalidateQueries({ queryKey: qk.projects.progress(projectId) });
      void queryClient.invalidateQueries({ queryKey: qk.dashboard() });
      void queryClient.invalidateQueries({ queryKey: qk.reviews() });
    },
  });
}

export function useBulkTransition(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { items: Array<Pick<Task, 'id' | 'version'>>; state: TaskState; reason?: string }) =>
      api.post('/projects/{project}/tasks/bulk', {
        path: { project: projectId },
        body: { items: input.items.map((t) => ({ id: t.id, expectedVersion: t.version })), state: input.state, ...(input.reason ? { reason: input.reason } : {}) },
        idempotencyKey: newIdempotencyKey(),
      }),
    onSuccess: (result) => {
      result.items.forEach((task) => reconcileTask(queryClient, task));
      return invalidateTaskViews(queryClient, projectId);
    },
    onError: () => invalidateTaskViews(queryClient, projectId),
  });
}
