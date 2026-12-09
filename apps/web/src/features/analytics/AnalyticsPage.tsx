import { ChartPie } from 'lucide-react';
import { useMemo } from 'react';
import { NavLink } from 'react-router';
import { type AnalyticsWorkspace, useWorkspaceAnalytics } from '@/api/analytics';
import { flattenPages } from '@/api/queries';
import { useAccess } from '@/auth/access';
import { useIdentity } from '@/auth/session';
import { CategoryLegend, DataTable, DoughnutChart, StackedBars, type StackedRow } from '@/design-system/charts';
import { PageHeader, Panel } from '@/design-system/page';
import { EmptyState, ErrorState, LoadMore, Skeleton } from '@/design-system/states';
import { cn } from '@/lib/cn';
import { categoriesFor, countsOf } from './status';

/** Roles whose analytics are their own assignments only (server-scoped; this only words the page). */
const PERSONAL_ROLES = new Set(['junior', 'trainee', 'marketing_contributor']);

const COPY: Record<AnalyticsWorkspace, { label: string; scope: string; personal: string }> = {
  software: {
    label: 'Software',
    scope: 'Current status and assignments of the software tasks you can see. Archived projects and tasks are left out.',
    personal: 'Your assigned software tasks by status.',
  },
  marketing: {
    label: 'Marketing',
    scope: 'Current status and owners of the marketing tasks you can see. Deleted rows are left out.',
    personal: 'Your marketing tasks by status.',
  },
};

/**
 * Analytics (contract 0.11.0): a status doughnut and a work-by-person stacked bar chart for one workspace. The route
 * decides the workspace (`/analytics`, `/marketing/analytics`); people with both departments switch here or in the
 * sidebar.
 */
export function AnalyticsPage({ workspace }: { workspace: AnalyticsWorkspace }) {
  const access = useAccess();
  const identity = useIdentity();
  const personal = PERSONAL_ROLES.has(identity.role);
  const copy = COPY[workspace];
  const both = access.software && access.marketing;

  return (
    <>
      <PageHeader title="Analytics" description={personal ? copy.personal : copy.scope} actions={both ? <WorkspaceSwitch /> : undefined} />
      <div className="mx-auto w-full max-w-[1400px] p-4 md:p-6">
        <Charts key={workspace} workspace={workspace} personal={personal} />
      </div>
    </>
  );
}

function WorkspaceSwitch() {
  const link = ({ isActive }: { isActive: boolean }) =>
    cn('touch-target inline-flex h-8 items-center rounded-md px-3 text-sm font-medium', isActive ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink');
  return (
    <nav aria-label="Analytics workspace" className="inline-flex rounded-lg border border-border bg-surface-2 p-0.5">
      <NavLink to="/analytics" end className={link}>Software</NavLink>
      <NavLink to="/marketing/analytics" end className={link}>Marketing</NavLink>
    </nav>
  );
}

function Charts({ workspace, personal }: { workspace: AnalyticsWorkspace; personal: boolean }) {
  const query = useWorkspaceAnalytics(workspace);
  const pages = query.data?.pages;
  // Totals repeat on every page: the newest page has the freshest copy.
  const latest = pages?.[pages.length - 1];
  const people = useMemo(() => flattenPages(query.data), [query.data]);
  const overall = useMemo(() => countsOf(latest?.byStatus ?? []), [latest]);
  const rows: StackedRow[] = useMemo(
    () => people.map((p) => ({ key: p.userId, label: p.name, total: p.total, counts: countsOf(p.byStatus) })),
    [people],
  );
  const categories = useMemo(
    () => categoriesFor(workspace, [...overall.keys(), ...rows.flatMap((r) => [...r.counts.keys()])]),
    [workspace, overall, rows],
  );

  if (query.isPending) {
    return (
      <div className="grid gap-5 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]" role="status" aria-label="Loading analytics">
        <Skeleton className="h-96" />
        <Skeleton className="h-96" />
      </div>
    );
  }
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const total = latest?.total ?? 0;
  const unassigned = latest?.unassigned ?? 0;
  if (total === 0 && people.length === 0) {
    return (
      <EmptyState title="No tasks to chart yet" icon={<ChartPie />}>
        {personal ? 'Charts appear here once tasks are assigned to you.' : `Charts appear here once there are ${COPY[workspace].label.toLowerCase()} tasks you can see.`}
      </EmptyState>
    );
  }
  const statusesInUse = categories.filter((c) => rows.some((r) => (r.counts.get(c.key) ?? 0) > 0));
  const shownCategories = categories.filter((c) => (overall.get(c.key) ?? 0) > 0 || statusesInUse.includes(c));

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
      <Panel title="Status overview">
        <div className="flex flex-col gap-5 p-4">
          <dl className="grid grid-cols-2 gap-3">
            <Stat label="Tasks" value={total} />
            <Stat label="Unassigned" value={unassigned} hint={workspace === 'marketing' ? 'No owners' : 'No assignee'} />
          </dl>
          <DoughnutChart title="Tasks by status" categories={shownCategories} counts={overall} total={total} unit={total === 1 ? 'task' : 'tasks'} />
          <DataTable caption="Tasks by status" columns={['Status', 'Tasks']} rows={shownCategories.map((c) => [c.label, overall.get(c.key) ?? 0])} />
        </div>
      </Panel>

      <Panel title={personal ? 'Your work' : 'Work by person'}>
        <div className="flex flex-col gap-4 p-4">
          {rows.length === 0 ? (
            <EmptyState compact title="No assigned work">
              {unassigned > 0 ? 'Every counted task is unassigned. Unassigned work appears in the overview only.' : 'Nobody has counted tasks yet.'}
            </EmptyState>
          ) : (
            <>
              <CategoryLegend title="Status colours" categories={statusesInUse} />
              <StackedBars title={personal ? 'Your tasks by status' : 'Tasks per person by status'} categories={categories} rows={rows} unit="tasks" />
              <LoadMore hasMore={Boolean(query.hasNextPage)} loading={query.isFetchingNextPage} onLoadMore={() => void query.fetchNextPage()} label="More people" />
              <p className="text-xs text-muted">
                {workspace === 'marketing'
                  ? 'Current owners and status. A task shared by several owners counts once in the overview and once for each owner here. Unassigned work is in the overview only.'
                  : 'Current assignee and status. Unassigned work is in the overview only; people with no counted tasks have no bar.'}
              </p>
              <DataTable
                caption="Tasks per person by status"
                columns={['Person', 'Total', ...statusesInUse.map((c) => c.label)]}
                rows={rows.map((r) => [r.label, r.total, ...statusesInUse.map((c) => r.counts.get(c.key) ?? 0)])}
              />
            </>
          )}
        </div>
      </Panel>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="rounded-lg border border-border bg-surface-2 px-3 py-2.5">
      <dt className="text-sm text-muted">{label}{hint ? <span className="sr-only"> ({hint})</span> : null}</dt>
      <dd className="mt-0.5 text-2xl font-semibold tracking-[-0.01em]">{value}</dd>
    </div>
  );
}

export function SoftwareAnalyticsPage() {
  return <AnalyticsPage workspace="software" />;
}

export function MarketingAnalyticsPage() {
  return <AnalyticsPage workspace="marketing" />;
}
