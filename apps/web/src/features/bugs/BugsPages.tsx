import { useQueryClient } from '@tanstack/react-query';
import { Bug, CheckCircle2, Clock, FolderKanban, Lock, MessageSquare, Paperclip, Plus, X } from 'lucide-react';
import { useEffect } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router';
import { forgetBugProject, isLostMembership, useBugProjects, useMyBugReports } from '@/api/bugs';
import type { BugProject, BugReport } from '@/api/contract';
import { flattenPages } from '@/api/queries';
import { useIdentity } from '@/auth/session';
import { Badge, StatusChip } from '@/design-system/badge';
import { ComboField } from '@/design-system/combo';
import { Button, IconButton } from '@/design-system/button';
import { PageHeader, Panel } from '@/design-system/page';
import { EmptyState, ErrorState, ListSkeleton, LoadMore, Skeleton } from '@/design-system/states';
import { formatInstant } from '@/lib/format';

/*
 * Bug Reporter workspace (contract 0.20.0, BE-BUG-01). A reporter sees only the projects they belong to, their own
 * submissions in each, and the report form. Nothing links to internal tasks or files: staff work on the bug in the
 * project backlog. Every user-provided value is rendered as plain React text.
 */

export const bugReportLabel = (project: Pick<BugProject, 'key'> | undefined, report: Pick<BugReport, 'number'>) => `${project?.key ?? 'Bug'}-${report.number}`;

/** The reporter's memberships, with the project for `projectId` once the list is complete. */
export function useBugProject(projectId: string) {
  const projects = useBugProjects();
  const list = flattenPages(projects.data);
  const project = list.find((p) => p.id === projectId);
  // Only "absent" once every page is loaded: a long membership list could hold the project on a later page.
  const absent = projects.isSuccess && !projects.hasNextPage && !project;
  return { projects, list, project, absent };
}

/** Removed from the project or the project was archived: drop its data and say so (no stale results stay on screen). */
function useForgetWhenLost(projectId: string, lost: boolean) {
  const queryClient = useQueryClient();
  const { id: userId } = useIdentity();
  useEffect(() => {
    if (lost) forgetBugProject(queryClient, userId, projectId);
  }, [lost, queryClient, userId, projectId]);
}

export function ProjectUnavailable() {
  return (
    <div className="p-4 md:p-6">
      <EmptyState
        title="This project is no longer available"
        icon={<Lock />}
        action={<Button asChild variant="primary"><Link to="/bugs">Back to your projects</Link></Button>}
      >
        You were removed from it or it was archived. Reports you already sent stay with the project team.
      </EmptyState>
    </div>
  );
}

const NO_PROJECTS_COPY = 'A manager or the CEO adds you to a project before you can report bugs in it. Your projects appear here as soon as they do.';

/** `/bugs`: the projects the reporter belongs to. With exactly one, it opens directly. */
export function BugsHome() {
  const { projects, list } = useBugProject('');
  if (projects.isPending) {
    return (
      <>
        <PageHeader title="Bugs" description="Report bugs in the projects you belong to." />
        <div className="p-4 md:p-6"><ListSkeleton rows={3} label="Loading your projects" /></div>
      </>
    );
  }
  if (projects.isError) {
    return (
      <>
        <PageHeader title="Bugs" />
        <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
      </>
    );
  }
  if (list.length === 1 && !projects.hasNextPage && list[0]) return <Navigate to={`/bugs/${list[0].id}`} replace />;
  return (
    <>
      <PageHeader title="Bugs" description="Report bugs in the projects you belong to. The project team sees each report in its backlog." />
      <div className="mx-auto w-full max-w-4xl p-4 md:p-6">
        {list.length === 0 ? (
          <Panel>
            <EmptyState title="No projects yet" icon={<FolderKanban />}>{NO_PROJECTS_COPY}</EmptyState>
          </Panel>
        ) : (
          <Panel title="Your projects">
            <ul className="divide-y divide-border" aria-label="Your projects">
              {list.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <Link to={`/bugs/${p.id}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-md hover:text-accent">
                    <span className="rounded-md bg-surface-2 px-2 py-0.5 font-mono text-xs font-medium text-muted">{p.key}</span>
                    <span className="min-w-0 truncate font-medium">{p.name}</span>
                  </Link>
                  <Button asChild size="sm">
                    <Link to={`/bugs/${p.id}/new`} aria-label={`Report a bug in ${p.name}`}><Plus aria-hidden="true" /> Report a bug</Link>
                  </Button>
                </li>
              ))}
            </ul>
            <LoadMore hasMore={Boolean(projects.hasNextPage)} loading={projects.isFetchingNextPage} onLoadMore={() => void projects.fetchNextPage()} label="More projects" />
          </Panel>
        )}
      </div>
    </>
  );
}

/** Project switcher for reporters in several projects (keeps the same view: list or form). */
export function ProjectSwitcher({ list, current, suffix = '' }: { list: BugProject[]; current: string; suffix?: string }) {
  const navigate = useNavigate();
  if (list.length < 2) return null;
  return (
    <ComboField label="Project" hideLabel size="sm" className="w-56 max-w-full" options={list.map((p) => ({ id: p.id, label: `${p.key} · ${p.name}` }))} value={current} onChange={(id) => navigate(`/bugs/${id}${suffix}`)} />
  );
}

/** Breadcrumb for `/bugs/:projectId`, from the cached memberships. */
export function BugProjectCrumb({ id }: { id: string }) {
  const { project } = useBugProject(id);
  return <>{project ? `${project.key} · ${project.name}` : 'Project'}</>;
}

export type ReportedState = { reported?: BugReport };

/** `/bugs/:projectId`: the reporter's own submissions in one project, newest first. */
export function BugProjectPage() {
  const { projectId = '' } = useParams();
  const { projects, list, project, absent } = useBugProject(projectId);
  const reports = useMyBugReports(projectId, !absent);
  const lost = absent || isLostMembership(reports.error);
  useForgetWhenLost(projectId, lost);
  const location = useLocation();
  const navigate = useNavigate();
  const reported = (location.state as ReportedState | null)?.reported;

  if (lost) return <ProjectUnavailable />;
  const items = flattenPages(reports.data);
  return (
    <>
      <PageHeader
        title={project ? <>{project.name}</> : projects.isPending ? <Skeleton className="h-7 w-48" /> : 'Project'}
        description={project ? <><span className="font-mono">{project.key}</span> · Your bug reports for this project</> : 'Your bug reports for this project'}
        actions={
          <>
            <ProjectSwitcher list={list} current={projectId} />
            <Button asChild variant="primary"><Link to={`/bugs/${projectId}/new`}><Plus aria-hidden="true" /> Report a bug</Link></Button>
          </>
        }
      />
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 md:p-6">
        {reported ? (
          <div role="status" className="flex items-start gap-3 rounded-lg border border-success/30 bg-success-soft px-4 py-3 text-sm">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
            <p className="min-w-0 flex-1">
              <span className="font-medium">{bugReportLabel(project, reported)} reported.</span> The project team now sees it in their backlog. Its status below changes as they work on it.
            </p>
            <IconButton size="sm" label="Dismiss" icon={<X />} onClick={() => navigate('.', { replace: true, state: null })} />
          </div>
        ) : null}
        <Panel title="Your reports">
          {reports.isPending ? (
            <ListSkeleton rows={3} label="Loading your reports" />
          ) : reports.isError ? (
            <ErrorState compact error={reports.error} onRetry={() => void reports.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState compact title="No reports yet" icon={<Bug />} action={<Button asChild><Link to={`/bugs/${projectId}/new`}>Report a bug</Link></Button>}>
              When something in this project does not work as expected, report it here. You can attach a screenshot or a log.
            </EmptyState>
          ) : (
            <>
              <ul className="divide-y divide-border" aria-label="Your reports">
                {items.map((r) => <ReportRow key={r.id} report={r} project={project} projectId={projectId} highlighted={r.id === reported?.id} />)}
              </ul>
              <LoadMore hasMore={Boolean(reports.hasNextPage)} loading={reports.isFetchingNextPage} onLoadMore={() => void reports.fetchNextPage()} label="More reports" />
            </>
          )}
        </Panel>
      </div>
    </>
  );
}

function ReportRow({ report: r, project, projectId, highlighted }: { report: BugReport; project: BugProject | undefined; projectId: string; highlighted: boolean }) {
  const comments = r.commentCount ?? 0;
  const { timezone } = useIdentity();
  return (
    <li className={`flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4 ${highlighted ? 'bg-accent-soft/60' : ''}`}>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="shrink-0 font-mono text-xs text-muted">{bugReportLabel(project, r)}</span>
          <Link to={`/bugs/${projectId}/reports/${r.id}`} className="min-w-0 break-words font-medium hover:underline">{r.title}</Link>
        </div>
        <div className="mt-0.5 flex flex-wrap gap-x-2 text-sm text-muted">
          <span className="min-w-0 break-words"><span className="sr-only">Feature: </span>{r.feature}</span>
          <span aria-hidden="true">·</span>
          <span>Submitted <time dateTime={new Date(r.createdAt).toISOString()}>{formatInstant(r.createdAt, timezone, { dateStyle: 'medium', timeStyle: 'short' })}</time></span>
          <span aria-hidden="true">·</span>
          {/* The server's current assignee (0.22.0): it changes when the team hands the bug to a developer. */}
          <span>{r.assigneeName ? `Assigned to ${r.assigneeName}` : 'Not assigned'}</span>
        </div>
        {r.autoCloseAt ? (
          <p className="mt-0.5 flex items-center gap-1 text-sm text-muted">
            <Clock className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Closes automatically <time dateTime={new Date(r.autoCloseAt).toISOString()}>{formatInstant(r.autoCloseAt, timezone, { dateStyle: 'medium', timeStyle: 'short' })}</time></span>
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Link to={`/bugs/${projectId}/reports/${r.id}`} className="inline-flex min-h-6 items-center gap-1 rounded text-sm text-muted hover:text-ink" aria-label={`${comments} ${comments === 1 ? 'comment' : 'comments'} on ${bugReportLabel(project, r)}. Open discussion`}>
          <MessageSquare className="size-3.5" aria-hidden="true" /> <span className="tabular">{comments}</span>
        </Link>
        {r.hasAttachment ? <Badge><Paperclip aria-hidden="true" /> Evidence attached</Badge> : null}
        <span className="sr-only">Status: </span>
        <StatusChip state={r.state} board="bugs" />
      </div>
    </li>
  );
}
