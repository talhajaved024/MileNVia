/*
 * Bug Reporter workspace data (contract 0.20.0, BE-BUG-01). Every key is scoped by the signed-in identity and project
 * (qk.bugs). The server decides everything: `bugProjects` lists the reporter's current, non-archived memberships and
 * `myBugReports` only their own submissions; a lost membership answers 404.
 */
import { type InfiniteData, type QueryClient, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useIdentity } from '@/auth/session';
import { api } from './client';
import type { BugReport, BugReportFields, BugReportPage } from './contract';
import { isApiError } from './errors';
import { qk } from './query-keys';

const first = undefined as string | undefined;
const next = (last: { hasMore: boolean; nextCursor: string | null }) => (last.hasMore && last.nextCursor ? last.nextCursor : undefined);
/** Staff move reports through the workflow and managers change memberships: refresh what is on screen on focus. */
const FOCUS = { refetchOnWindowFocus: true, staleTime: 15_000 } as const;

export const BUG_PROJECTS_PAGE = 100;
export const BUG_REPORTS_PAGE = 25;

export function useBugProjects() {
  const { id: userId } = useIdentity();
  return useInfiniteQuery({
    queryKey: qk.bugs.projects(userId),
    queryFn: ({ pageParam, signal }) => api.get('/bugs/projects', { query: { limit: BUG_PROJECTS_PAGE, cursor: pageParam }, signal }),
    initialPageParam: first,
    getNextPageParam: next,
    ...FOCUS,
  });
}

/** The signed-in reporter's own submissions in one project, newest first. */
export function useMyBugReports(projectId: string, enabled = true) {
  const { id: userId } = useIdentity();
  return useInfiniteQuery({
    queryKey: qk.bugs.reports(userId, projectId),
    queryFn: ({ pageParam, signal }) =>
      api.get('/bugs/projects/{project}/reports', { path: { project: projectId }, query: { limit: BUG_REPORTS_PAGE, cursor: pageParam }, signal }),
    initialPageParam: first,
    getNextPageParam: next,
    enabled: enabled && projectId !== '',
    ...FOCUS,
  });
}

/**
 * Membership lost (removed from the project, project archived): drop the stale submissions so nothing of that project
 * stays on screen, and reload the memberships.
 */
export function forgetBugProject(queryClient: QueryClient, userId: string, projectId: string) {
  queryClient.removeQueries({ queryKey: qk.bugs.reports(userId, projectId) });
  void queryClient.invalidateQueries({ queryKey: qk.bugs.projects(userId) });
}

export const isLostMembership = (error: unknown) => isApiError(error, 'not_found') || isApiError(error, 'forbidden');

export interface BugSubmission {
  fields: BugReportFields;
  file: File | null;
  /** One key per draft revision: an explicit retry of an unchanged draft reuses it, so the server replays. */
  idempotencyKey: string;
}

/**
 * `reportBug`: one multipart request creates the backlog bug and its evidence atomically. Never retried automatically
 * (mutations default to `retry: false`). On success the committed report is put at the top of the list, then the list
 * is refetched from the server.
 */
export function useReportBug(projectId: string) {
  const queryClient = useQueryClient();
  const { id: userId } = useIdentity();
  return useMutation({
    mutationFn: ({ fields, file, idempotencyKey }: BugSubmission) =>
      api.submitForm('/bugs/projects/{project}/reports', { path: { project: projectId }, fields, file, idempotencyKey }),
    onSuccess: (report: BugReport) => {
      queryClient.setQueryData<InfiniteData<BugReportPage>>(qk.bugs.reports(userId, projectId), (data) => {
        if (!data?.pages[0]) return data;
        // A replayed submission returns the report already listed: never show it twice.
        const pages = data.pages.map((p) => ({ ...p, items: p.items.filter((r) => r.id !== report.id) }));
        const [head, ...rest] = pages;
        return head ? { ...data, pages: [{ ...head, items: [report, ...head.items] }, ...rest] } : data;
      });
      void queryClient.invalidateQueries({ queryKey: qk.bugs.reports(userId, projectId) });
    },
    onError: (error) => {
      if (isLostMembership(error)) forgetBugProject(queryClient, userId, projectId);
    },
  });
}

// ---- Shared discussion (contract 0.22.0) ------------------------------------------------------------------------
export const BUG_COMMENTS_PAGE = 25;

/**
 * The discussion of one of the reporter's own reports, oldest first. These are the task's own comments, shared with
 * the project team. Reporters have no live stream, so the thread refetches on focus and from its Refresh button.
 */
export function useBugComments(projectId: string, reportId: string, enabled = true) {
  const { id: userId } = useIdentity();
  return useInfiniteQuery({
    queryKey: qk.bugs.comments(userId, projectId, reportId),
    queryFn: ({ pageParam, signal }) =>
      api.get('/bugs/projects/{project}/reports/{report}/comments', { path: { project: projectId, report: reportId }, query: { limit: BUG_COMMENTS_PAGE, cursor: pageParam }, signal }),
    initialPageParam: first,
    getNextPageParam: next,
    enabled: enabled && projectId !== '' && reportId !== '',
    ...FOCUS,
  });
}

/**
 * `commentOnBug`: a comment or a reply (`parentId`). Never retried automatically; the caller keeps the same
 * Idempotency-Key when the person resubmits the same text, so the server replays instead of posting twice.
 */
export function useCommentOnBug(projectId: string, reportId: string) {
  const queryClient = useQueryClient();
  const { id: userId } = useIdentity();
  return useMutation({
    mutationFn: ({ idempotencyKey, ...body }: { body: string; parentId?: string; idempotencyKey: string }) =>
      api.post('/bugs/projects/{project}/reports/{report}/comments', { path: { project: projectId, report: reportId }, body, idempotencyKey }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.bugs.reports(userId, projectId) });
      return queryClient.invalidateQueries({ queryKey: qk.bugs.comments(userId, projectId, reportId) });
    },
    onError: (error) => {
      if (isLostMembership(error)) void queryClient.invalidateQueries({ queryKey: qk.bugs.reports(userId, projectId) });
    },
  });
}

/**
 * `reopenBug` (contract 0.22.1): the submitter sends a resolved or closed report back to In Progress with a reason,
 * which the server also posts to the shared discussion. Offered only with `BugReport.canReopen`. The committed report
 * replaces the cached one; a conflict (someone changed or closed it meanwhile) refetches the list.
 */
export function useReopenBug(projectId: string, reportId: string) {
  const queryClient = useQueryClient();
  const { id: userId } = useIdentity();
  return useMutation({
    mutationFn: (body: { expectedVersion: number; reason: string }) =>
      api.post('/bugs/projects/{project}/reports/{report}/reopen', { path: { project: projectId, report: reportId }, body }),
    onSuccess: (report: BugReport) => {
      queryClient.setQueryData<InfiniteData<BugReportPage>>(qk.bugs.reports(userId, projectId), (data) =>
        data ? { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.map((r) => (r.id === report.id ? report : r)) })) } : data,
      );
      void queryClient.invalidateQueries({ queryKey: qk.bugs.reports(userId, projectId) });
      return queryClient.invalidateQueries({ queryKey: qk.bugs.comments(userId, projectId, reportId) });
    },
    onError: (error) => {
      if (isApiError(error, 'conflict') || isLostMembership(error)) void queryClient.invalidateQueries({ queryKey: qk.bugs.reports(userId, projectId) });
    },
  });
}
