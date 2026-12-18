import { ArrowRight, FolderKanban, SquareCheckBig } from 'lucide-react';
import { useCatalog } from '@/api/lookups';
import { Link } from 'react-router';
import type { Project } from '@/api/contract';
import { useReviewQueue } from '@/api/account';
import { flattenPages, useMyWork, useProjectProgress, useProjects } from '@/api/queries';
import { useIdentity } from '@/auth/session';
import { Badge } from '@/design-system/badge';
import { PageHeader, Panel } from '@/design-system/page';
import { EmptyState, ErrorState, ListSkeleton, Skeleton } from '@/design-system/states';
import { formatProgress } from '@/lib/format';
import { TaskRows } from '../my-work/MyWorkList';
import { TaskDrawer } from '../tasks/TaskDrawer';
import { ActivityFeed } from './ActivityFeed';
import { CompanyOverview, PersonalStats } from './HomeStats';

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

/** YYYY-MM-DD for a day offset in the user's display timezone (date-only fields, spec §06). */
function isoDay(timeZone: string, offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

function ProjectProgressRow({ project }: { project: Project }) {
  const progress = useProjectProgress(project.id);
  const pct = progress.data?.progress ?? null;
  const width = pct === null ? 0 : pct <= 1 ? pct * 100 : pct;
  return (
    <li>
      <Link to={`/projects/${project.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface-2">
        <span className="w-16 shrink-0 truncate font-mono text-xs text-muted">{project.key}</span>
        <span className="min-w-0 flex-1 truncate font-medium">{project.name}</span>
        {progress.isPending ? (
          <Skeleton className="h-2 w-24" />
        ) : progress.isError ? (
          <span className="text-xs text-muted">Unavailable</span>
        ) : (
          <span className="flex items-center gap-2">
            <span className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-surface-3 sm:block" aria-hidden="true">
              <span className="block h-full rounded-full bg-success" style={{ width: `${width}%` }} />
            </span>
            <span className="tabular w-10 text-right text-sm text-muted">{formatProgress(pct)}</span>
          </span>
        )}
      </Link>
    </li>
  );
}

export function HomePage() {
  const identity = useIdentity();
  const catalog = useCatalog();
  const work = useMyWork();
  const projects = useProjects();
  const tz = identity.timezone;
  const dueSoon = useMyWork({ dueFrom: isoDay(tz), dueTo: isoDay(tz, 7) }, { limit: 10 });
  const overdue = useMyWork({ dueTo: isoDay(tz, -1) }, { limit: 10 });
  const isOpen = (t: { state: string }) => t.state !== 'done' && t.state !== 'cancelled';
  const dueItems = flattenPages(dueSoon.data).filter(isOpen);
  const overdueItems = flattenPages(overdue.data).filter(isOpen);
  const tasks = flattenPages(work.data);
  const open = tasks.filter((t) => t.state !== 'done' && t.state !== 'cancelled');
  const reviewQueue = useReviewQueue();
  const reviews = flattenPages(reviewQueue.data);
  const active = flattenPages(projects.data).filter((p) => !p.archived).slice(0, 8);

  return (
    <>
      <PageHeader title={`${greeting()}, ${identity.name.split(' ')[0]}`} description="Your work queue and the projects you follow." />
      <div className="grid gap-4 p-4 md:p-6 xl:grid-cols-[minmax(0,3fr)_minmax(320px,2fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <PersonalStats />
          {reviews.length > 0 ? (
            <Panel title={`Waiting for your review · ${reviews.length}`}>
              <TaskRows tasks={reviews.slice(0, 5)} />
            </Panel>
          ) : null}
          <Panel
            title="Your queue"
            actions={<Link to="/my-work" className="flex items-center gap-1 rounded text-sm text-muted hover:text-ink">All work <ArrowRight className="size-3.5" aria-hidden="true" /></Link>}
          >
            {work.isPending ? (
              <ListSkeleton rows={4} label="Loading your queue" />
            ) : work.isError ? (
              <ErrorState compact error={work.error} onRetry={() => void work.refetch()} />
            ) : open.length === 0 ? (
              <EmptyState compact icon={<SquareCheckBig aria-hidden="true" />} title="You're all caught up">No open tasks are assigned to you.</EmptyState>
            ) : (
              <TaskRows tasks={open.slice(0, 8)} />
            )}
          </Panel>
          <Panel title="Overdue">
            {overdue.isPending ? <ListSkeleton rows={2} label="Loading overdue tasks" /> : overdue.isError ? <ErrorState compact error={overdue.error} onRetry={() => void overdue.refetch()} /> : overdueItems.length === 0 ? <p className="px-4 py-3 text-sm text-muted">Nothing overdue.</p> : <TaskRows tasks={overdueItems} />}
          </Panel>
          <Panel title="Due in the next 7 days">
            {dueSoon.isPending ? <ListSkeleton rows={2} label="Loading upcoming tasks" /> : dueSoon.isError ? <ErrorState compact error={dueSoon.error} onRetry={() => void dueSoon.refetch()} /> : dueItems.length === 0 ? <p className="px-4 py-3 text-sm text-muted">Nothing due this week.</p> : <TaskRows tasks={dueItems} />}
          </Panel>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Panel
            title="Projects"
            actions={<Link to="/projects" className="flex items-center gap-1 rounded text-sm text-muted hover:text-ink">All projects <ArrowRight className="size-3.5" aria-hidden="true" /></Link>}
          >
            {projects.isPending ? (
              <ListSkeleton rows={3} label="Loading projects" />
            ) : projects.isError ? (
              <ErrorState compact error={projects.error} onRetry={() => void projects.refetch()} />
            ) : active.length === 0 ? (
              <EmptyState compact icon={<FolderKanban aria-hidden="true" />} title="No active projects" />
            ) : (
              <ul className="divide-y divide-border">{active.map((p) => <ProjectProgressRow key={p.id} project={p} />)}</ul>
            )}
          </Panel>
          {/* Company-wide figures for the organization's administrator (server capability, not a role code). */}
          {identity.canManageUsers ? (
            <Panel title={<span className="flex items-center gap-2">Company overview <Badge tone="accent">{catalog.roleLabel(identity.role)}</Badge></span>}>
              <CompanyOverview />
            </Panel>
          ) : null}
          <Panel title="Recent activity">
            <ActivityFeed />
          </Panel>
        </div>
      </div>
      <TaskDrawer />
    </>
  );
}
