import { useCompanyDashboard, useDashboard } from '@/api/queries';
import { useCatalog } from '@/api/lookups';
import { Panel } from '@/design-system/page';
import { ErrorState, Skeleton } from '@/design-system/states';
import { cn } from '@/lib/cn';

function Stat({ label, value, tone }: { label: string; value: number | undefined; tone?: 'danger' }) {
  return (
    <div className="flex flex-col gap-0.5 px-4 py-3">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className={cn('tabular text-2xl font-semibold', tone === 'danger' && value ? 'text-danger' : undefined)}>
        {value === undefined ? <Skeleton className="h-7 w-10" /> : value}
      </dd>
    </div>
  );
}

/** Personal counts (server-computed, permission-scoped). */
export function PersonalStats() {
  const d = useDashboard();
  if (d.isError) return <Panel><ErrorState compact error={d.error} onRetry={() => void d.refetch()} /></Panel>;
  return (
    <Panel>
      <dl className="grid grid-cols-3 divide-x divide-border">
        <Stat label="Assigned to you" value={d.data?.assigned} />
        <Stat label="Review requests" value={d.data?.reviewRequests} />
        <Stat label="Overdue" value={d.data?.overdue} tone="danger" />
      </dl>
    </Panel>
  );
}

/** CEO company-wide aggregates (spec §01). */
export function CompanyOverview() {
  const catalog = useCatalog();
  const d = useCompanyDashboard(true);
  if (d.isError) return <ErrorState compact error={d.error} onRetry={() => void d.refetch()} />;
  const states = d.data?.states.filter((s) => s.count > 0) ?? [];
  const total = states.reduce((n, s) => n + s.count, 0);
  return (
    <div className="flex flex-col">
      <dl className="grid grid-cols-2 divide-x divide-y divide-border border-b border-border sm:grid-cols-4 sm:divide-y-0">
        <Stat label="Projects" value={d.data?.projects} />
        <Stat label="Active people" value={d.data?.activeAccounts} />
        <Stat label="Overdue" value={d.data?.overdue} tone="danger" />
        <Stat label="Done (30 days)" value={d.data?.doneLast30Days} />
      </dl>
      <div className="px-4 py-3">
        <h3 className="mb-2 text-sm text-muted">Work by status</h3>
        {d.isPending ? (
          <Skeleton className="h-2.5" />
        ) : total === 0 ? (
          <p className="text-sm text-muted">No tasks yet.</p>
        ) : (
          <>
            <div className="flex h-2.5 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
              {states.map((s) => (
                <span key={s.state} className={cn('h-full', { backlog: 'bg-border-strong', todo: 'bg-info', active: 'bg-accent', review: 'bg-warning', done: 'bg-success', cancelled: 'bg-surface-3' }[s.state])} style={{ width: `${(s.count / total) * 100}%` }} />
              ))}
            </div>
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {states.map((s) => (
                <li key={s.state} className="tabular"><span className="text-muted">{catalog.label('taskStates', s.state)}</span> {s.count}</li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
