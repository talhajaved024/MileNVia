/*
 * Planning and reporting hooks (contract 0.6.0): sprints, milestones, capacity, burndown, metrics and
 * asynchronous CSV export jobs (202 -> poll GET /jobs/{job} -> download result).
 */
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { Job } from './contract';
import { isApiError } from './errors';
import { invalidateTaskViews } from './queries';
import { qk } from './query-keys';

const next = (last: { hasMore: boolean; nextCursor: string | null }) => (last.hasMore && last.nextCursor ? last.nextCursor : undefined);

export function useSprints(projectId: string | undefined) {
  return useInfiniteQuery({
    queryKey: qk.projects.sprints(projectId ?? ''),
    queryFn: ({ pageParam, signal }) => api.get('/projects/{project}/sprints', { path: { project: projectId ?? '' }, query: { limit: 100, cursor: pageParam }, signal }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: next,
    enabled: Boolean(projectId),
    staleTime: 30_000,
  });
}

export function useCreateSprint(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ idempotencyKey, ...body }: { name: string; goal: string; startsOn: string; endsOn: string; idempotencyKey: string }) =>
      api.post('/projects/{project}/sprints', { path: { project: projectId }, body, idempotencyKey }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.projects.sprints(projectId) }),
  });
}

export function useSprintLifecycle(projectId: string) {
  const queryClient = useQueryClient();
  const settle = {
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.projects.sprints(projectId) });
      void queryClient.invalidateQueries({ queryKey: ['projects', 'burndown', projectId] });
      return invalidateTaskViews(queryClient, projectId);
    },
    onError: (error: Error) => {
      if (isApiError(error, 'conflict')) void queryClient.invalidateQueries({ queryKey: qk.projects.sprints(projectId) });
    },
  };
  const start = useMutation({
    mutationFn: (input: { sprintId: string; expectedVersion: number }) =>
      api.post('/projects/{project}/sprints/{sprint}/start', { path: { project: projectId, sprint: input.sprintId }, body: { expectedVersion: input.expectedVersion } }),
    ...settle,
  });
  const close = useMutation({
    mutationFn: (input: { sprintId: string; expectedVersion: number; carryTo?: string }) =>
      api.post('/projects/{project}/sprints/{sprint}/close', {
        path: { project: projectId, sprint: input.sprintId },
        body: { expectedVersion: input.expectedVersion, ...(input.carryTo ? { carryTo: input.carryTo } : {}) },
      }),
    ...settle,
  });
  return { start, close };
}

export function useMilestones(projectId: string | undefined) {
  return useInfiniteQuery({
    queryKey: qk.projects.milestones(projectId ?? ''),
    queryFn: ({ pageParam, signal }) => api.get('/projects/{project}/milestones', { path: { project: projectId ?? '' }, query: { limit: 100, cursor: pageParam }, signal }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: next,
    enabled: Boolean(projectId),
    staleTime: 30_000,
  });
}

export function useCreateMilestone(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ idempotencyKey, ...body }: { title: string; dueDate: string; idempotencyKey: string }) =>
      api.post('/projects/{project}/milestones', { path: { project: projectId }, body, idempotencyKey }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.projects.milestones(projectId) }),
  });
}

export function useBurndown(projectId: string, sprintId: string | undefined) {
  return useQuery({
    queryKey: qk.projects.burndown(projectId, sprintId ?? ''),
    queryFn: ({ signal }) => api.get('/projects/{project}/sprints/{sprint}/burndown', { path: { project: projectId, sprint: sprintId ?? '' }, signal }),
    enabled: Boolean(sprintId),
  });
}

export function useCapacity(projectId: string) {
  return useInfiniteQuery({
    queryKey: qk.projects.capacity(projectId),
    queryFn: ({ pageParam, signal }) => api.get('/projects/{project}/capacity', { path: { project: projectId }, query: { limit: 100, cursor: pageParam }, signal }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: next,
  });
}

export function useMetrics(projectId: string, from: string, to: string) {
  return useQuery({
    queryKey: qk.projects.metrics(projectId, from, to),
    queryFn: ({ signal }) => api.get('/projects/{project}/reports/metrics', { path: { project: projectId }, query: { from, to }, signal }),
    enabled: Boolean(projectId && from && to),
  });
}

/** Polls a job with backoff (1s → 5s) until it is done or failed; stops when unmounted. */
export function useJob(jobId: string | undefined) {
  return useQuery({
    queryKey: qk.job(jobId ?? ''),
    queryFn: ({ signal }) => api.get('/jobs/{job}', { path: { job: jobId ?? '' }, signal }),
    enabled: Boolean(jobId),
    refetchInterval: (query) => {
      const job = query.state.data as Job | undefined;
      if (job && (job.state === 'done' || job.state === 'failed')) return false;
      return Math.min(5000, 1000 * 2 ** Math.min(query.state.dataUpdateCount, 3));
    },
  });
}

export function useStartExport(projectId: string) {
  return useMutation({ mutationFn: () => api.post('/projects/{project}/exports', { path: { project: projectId } }) });
}
