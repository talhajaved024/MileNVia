import { Download, FileDown } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { Project } from '@/api/contract';
import { api, saveBlob } from '@/api/client';
import { isApiError } from '@/api/errors';
import { useJob, useMetrics, useStartExport } from '@/api/planning';
import { flattenPages, useProject, useProjectProgress, useProjects } from '@/api/queries';
import { useIdentity } from '@/auth/session';
import { Button } from '@/design-system/button';
import { BarList, ColumnChart } from '@/design-system/charts';
import { Input, Select } from '@/design-system/field';
import { announce } from '@/design-system/live-region';
import { PageHeader, Panel } from '@/design-system/page';
import { Spinner } from '@/design-system/spinner';
import { EmptyState, ErrorState, ListSkeleton, LoadMore, Skeleton } from '@/design-system/states';
import { toast } from '@/design-system/toast';
import { addDays, diffDays, startOfWeek, todayIn } from '@/lib/dates';
import { formatDate, formatMinutes, formatProgress } from '@/lib/format';
import { useMemberMap } from '../tasks/people';

function Row({ project }: { project: Project }) {
  const r = useProjectProgress(project.id);
  return (
    <tr className="border-b border-border last:border-0">
      <th scope="row" className="h-row px-cell text-left font-medium">
        <Link to={`/projects/${project.id}`} className="hover:underline">{project.name}</Link>
        <span className="ml-2 font-mono text-xs font-normal text-muted">{project.key}</span>
      </th>
      {r.isPending ? (
        <td colSpan={3} className="px-cell"><Skeleton className="h-3 w-40" /></td>
      ) : r.isError ? (
        <td colSpan={3} className="px-cell text-sm text-muted">Unavailable</td>
      ) : (
        <>
          <td className="tabular h-row px-cell text-right">{r.data.total}</td>
          <td className="tabular h-row px-cell text-right">{r.data.done}</td>
          <td className="tabular h-row px-cell text-right">{formatProgress(r.data.progress)}</td>
        </>
      )}
    </tr>
  );
}

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-lg border border-border px-4 py-3">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="tabular text-2xl font-semibold">{value}</dd>
      {hint ? <dd className="text-xs text-muted">{hint}</dd> : null}
    </div>
  );
}

/** Asynchronous CSV export: start job → poll /jobs/{id} → download the result (expires after one hour). */
function ExportButton({ project }: { project: Project }) {
  const start = useStartExport(project.id);
  const [jobId, setJobId] = useState<string>();
  const job = useJob(jobId);
  const [downloading, setDownloading] = useState(false);
  const state = job.data?.state;
  useEffect(() => {
    if (state === 'done') announce('Export ready to download');
    if (state === 'failed') announce('Export failed');
  }, [state]);
  const download = async () => {
    if (!jobId) return;
    setDownloading(true);
    try {
      saveBlob(await api.download('/jobs/{job}/result', { path: { job: jobId } }), `${project.key.toLowerCase()}-tasks-${todayIn(project.timezone)}.csv`);
    } catch (e) {
      if (isApiError(e) && (e.code === 'EXPORT_EXPIRED' || e.kind === 'not_found')) {
        toast.error('Export expired', 'Exports are kept for one hour. Start a new export.');
        setJobId(undefined);
      } else toast.fromError(e, 'Download failed');
    } finally {
      setDownloading(false);
    }
  };
  if (jobId && state === 'done') return <Button variant="primary" onClick={() => void download()} loading={downloading}><Download aria-hidden="true" /> Download CSV</Button>;
  if (jobId && state === 'failed') return <Button onClick={() => setJobId(undefined)}>Export failed · Try again</Button>;
  if (jobId) return <span className="flex h-control items-center gap-2 text-sm text-muted" role="status"><Spinner /> Preparing export…</span>;
  return (
    <Button
      onClick={() => start.mutate(undefined, { onSuccess: (j) => setJobId(j.id), onError: (e) => toast.fromError(e, 'Export not started') })}
      loading={start.isPending}
    >
      <FileDown aria-hidden="true" /> Export CSV
    </Button>
  );
}

function bucketThroughput(points: Array<{ day: string; count: number }>, from: string, to: string) {
  const byDay = new Map(points.map((p) => [p.day, p.count]));
  const days = diffDays(from, to) + 1;
  if (days <= 62) {
    return Array.from({ length: days }, (_, i) => {
      const d = addDays(from, i);
      return { label: formatDate(d, { month: 'short', day: 'numeric' }), value: byDay.get(d) ?? 0 };
    });
  }
  const weeks = new Map<string, number>();
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i);
    const w = startOfWeek(d);
    weeks.set(w, (weeks.get(w) ?? 0) + (byDay.get(d) ?? 0));
  }
  return [...weeks].map(([w, value]) => ({ label: `Wk ${formatDate(w, { month: 'short', day: 'numeric' })}`, value }));
}

function ProjectMetrics({ project }: { project: Project }) {
  const today = todayIn(project.timezone);
  const [params, setParams] = useSearchParams();
  const from = params.get('from') ?? addDays(today, -29);
  const to = params.get('to') ?? today;
  const invalid = from > to ? 'The start must be before the end.' : diffDays(from, to) > 365 ? 'Choose a range of one year or less.' : null;
  const metrics = useMetrics(project.id, invalid ? '' : from, invalid ? '' : to);
  const { map: members } = useMemberMap(project.id);
  const setParam = (k: string, v: string) => setParams((prev) => { const n = new URLSearchParams(prev); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const throughput = useMemo(() => (metrics.data ? bucketThroughput(metrics.data.throughput, from, to) : []), [metrics.data, from, to]);
  const m = metrics.data;

  return (
    <Panel title={`Metrics · ${project.name}`} actions={project.canExport ? <ExportButton project={project} /> : null}>
      <div className="flex flex-col gap-5 p-4">
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-sm">From<Input type="date" value={from} max={to} onChange={(e) => setParam('from', e.target.value)} className="h-8 w-auto" /></label>
          <label className="flex flex-col gap-1 text-sm">To<Input type="date" value={to} min={from} onChange={(e) => setParam('to', e.target.value)} className="h-8 w-auto" /></label>
          {[7, 30, 90].map((n) => (
            <Button key={n} size="sm" variant="ghost" onClick={() => setParams((prev) => { const x = new URLSearchParams(prev); x.set('from', addDays(today, -(n - 1))); x.set('to', today); return x; }, { replace: true })}>Last {n} days</Button>
          ))}
          {invalid ? <p role="alert" className="text-sm text-danger">{invalid}</p> : null}
        </div>
        {invalid ? null : metrics.isPending ? (
          <Skeleton className="h-64" />
        ) : metrics.isError ? (
          <ErrorState compact error={metrics.error} onRetry={() => void metrics.refetch()} />
        ) : m ? (
          <>
            <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Tile label="Completed" value={m.completed.toLocaleString()} hint="Tasks finished in range" />
              <Tile label="Overdue now" value={m.overdue.toLocaleString()} hint={`In ${project.timezone}`} />
              <Tile label="Time logged" value={formatMinutes(m.timeMinutes)} />
              <Tile label="Mean cycle time" value={m.meanCycleMinutes === null ? '—' : formatMinutes(Math.round(m.meanCycleMinutes))} hint="First active → done" />
            </dl>
            <section aria-labelledby="throughput-h">
              <h3 id="throughput-h" className="mb-2 text-sm font-semibold">Throughput <span className="font-normal text-muted">· tasks completed per {throughput.length && throughput[0]?.label.startsWith('Wk') ? 'week' : 'day'} (UTC)</span></h3>
              {m.completed === 0 ? <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted">No tasks were completed in this range.</p> : (
                <ColumnChart title="Throughput" points={throughput} format={(v) => String(Math.round(v))} xLabel="Period" yLabel="completed" />
              )}
            </section>
            <section aria-labelledby="workload-h">
              <h3 id="workload-h" className="mb-2 text-sm font-semibold">Workload <span className="font-normal text-muted">· open tasks per assignee</span></h3>
              {m.workload.length === 0 ? <p className="text-sm text-muted">No open work.</p> : (
                <BarList
                  title="Open tasks per assignee"
                  format={(v) => `${v}`}
                  rows={[...m.workload].sort((a, b) => b.open - a.open).map((w) => ({
                    key: w.assigneeId ?? 'none',
                    label: w.assigneeId ? (members.get(w.assigneeId)?.name ?? 'Former member') : 'Unassigned',
                    value: w.open,
                    detail: `${formatMinutes(w.estimateMinutes)} estimated`,
                  }))}
                />
              )}
            </section>
          </>
        ) : null}
      </div>
    </Panel>
  );
}

export function ReportsPage() {
  const identity = useIdentity();
  const projects = useProjects();
  const items = flattenPages(projects.data);
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('project') ?? items.find((p) => !p.archived)?.id ?? items[0]?.id ?? '';
  const project = useProject(selectedId);

  return (
    <>
      <PageHeader
        title="Reports"
        description="Server-computed, permission-scoped project metrics."
        actions={items.length ? (
          <Select aria-label="Project" value={selectedId} className="w-auto min-w-48" onChange={(e) => setParams(() => new URLSearchParams({ project: e.target.value }), { replace: true })}>
            {items.map((p) => <option key={p.id} value={p.id}>{p.key} · {p.name}{p.archived ? ' (archived)' : ''}</option>)}
          </Select>
        ) : null}
      />
      <div className="flex flex-col gap-4 p-4 md:p-6">
        {selectedId ? (
          project.isPending ? <Skeleton className="h-72" /> : project.isError ? <ErrorState error={project.error} onRetry={() => void project.refetch()} /> : <ProjectMetrics key={project.data.id} project={project.data} />
        ) : null}
        <Panel title="Completion by project">
          {projects.isPending ? (
            <ListSkeleton rows={3} label="Loading report" />
          ) : projects.isError ? (
            <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState compact title="No projects to report on">{identity.canCreateProject ? 'Create a project to start tracking work.' : 'Projects you can see appear here.'}</EmptyState>
          ) : (
            <div className="relative overflow-x-auto" role="region" aria-label="Completion by project table" tabIndex={0}>
              <table className="w-full min-w-[480px] text-base">
                <caption className="sr-only">Completion by project. Progress is done divided by non-cancelled tasks.</caption>
                <thead className="border-b border-border bg-surface-2 text-sm text-muted">
                  <tr>
                    <th scope="col" className="h-9 px-cell text-left font-medium">Project</th>
                    <th scope="col" className="h-9 w-24 px-cell text-right font-medium">Tasks</th>
                    <th scope="col" className="h-9 w-24 px-cell text-right font-medium">Done</th>
                    <th scope="col" className="h-9 w-28 px-cell text-right font-medium">Complete</th>
                  </tr>
                </thead>
                <tbody>{items.map((p) => <Row key={p.id} project={p} />)}</tbody>
              </table>
            </div>
          )}
          <LoadMore hasMore={Boolean(projects.hasNextPage)} loading={projects.isFetchingNextPage} onLoadMore={() => void projects.fetchNextPage()} />
        </Panel>
      </div>
    </>
  );
}

