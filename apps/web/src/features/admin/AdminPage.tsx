import { DatabaseBackup, ShieldAlert } from 'lucide-react';
import { Tabs } from 'radix-ui';
import { useMemo, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { useAudit, useStartBackup, useStorage, useUsers } from '@/api/account';
import { useJob } from '@/api/planning';
import { flattenPages } from '@/api/queries';
import { useIdentity } from '@/auth/session';
import { Badge } from '@/design-system/badge';
import { Button } from '@/design-system/button';
import { PageHeader, Panel } from '@/design-system/page';
import { Spinner } from '@/design-system/spinner';
import { EmptyState, ErrorState, ListSkeleton, LoadMore } from '@/design-system/states';
import { toast } from '@/design-system/toast';
import { formatBytes, formatInstant, formatRelative } from '@/lib/format';
import { PeopleTab } from './People';

const tabClass = 'relative h-10 px-3 text-base font-medium text-muted hover:text-ink data-[state=active]:text-ink after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full data-[state=active]:after:bg-accent';

function AuditTab() {
  const audit = useAudit(true);
  const users = useUsers(true);
  const names = useMemo(() => new Map(flattenPages(users.data).map((u) => [u.id, u.name])), [users.data]);
  const items = flattenPages(audit.data);
  return (
    <Panel title="Audit log">
      {audit.isPending ? <ListSkeleton rows={6} label="Loading audit log" /> : audit.isError ? <ErrorState error={audit.error} onRetry={() => void audit.refetch()} /> : items.length === 0 ? <EmptyState title="No audit entries" /> : (
        <div className="relative overflow-x-auto" role="region" aria-label="Audit log table" tabIndex={0}>
          <table className="w-full min-w-[560px] text-left text-sm">
            <caption className="sr-only">Security-relevant actions, newest first</caption>
            <thead className="border-b border-border bg-surface-2 text-muted">
              <tr><th scope="col" className="h-9 px-cell font-medium">When</th><th scope="col" className="h-9 px-cell font-medium">Actor</th><th scope="col" className="h-9 px-cell font-medium">Action</th><th scope="col" className="h-9 px-cell font-medium">Target</th></tr>
            </thead>
            <tbody>
              {items.map((a) => (
                <tr key={a.id} className="border-b border-border last:border-0">
                  <td className="h-row whitespace-nowrap px-cell" title={formatInstant(a.occurredAt, undefined, { dateStyle: 'medium', timeStyle: 'medium' })}>{formatRelative(a.occurredAt)}</td>
                  <td className="h-row px-cell">{a.actorId ? (names.get(a.actorId) ?? 'Former user') : 'System'}</td>
                  <td className="h-row px-cell font-mono text-xs">{a.action}</td>
                  <td className="h-row max-w-64 truncate px-cell font-mono text-xs text-muted">{a.target}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <LoadMore hasMore={Boolean(audit.hasNextPage)} loading={audit.isFetchingNextPage} onLoadMore={() => void audit.fetchNextPage()} label="Older entries" />
    </Panel>
  );
}

function SystemTab() {
  const storage = useStorage(true);
  const backup = useStartBackup();
  const [jobId, setJobId] = useState<string>();
  const job = useJob(jobId);
  const s = storage.data;
  const pct = s ? Math.min(100, (s.uploadBytes / s.uploadLimitBytes) * 100) : 0;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="Storage">
        {storage.isPending ? <ListSkeleton rows={2} label="Loading storage" /> : storage.isError ? <ErrorState compact error={storage.error} onRetry={() => void storage.refetch()} /> : s ? (
          <div className="flex flex-col gap-3 p-4">
            <div className="flex items-baseline justify-between"><span className="text-sm text-muted">Attachments</span><span className="tabular text-sm">{formatBytes(s.uploadBytes)} of {formatBytes(s.uploadLimitBytes)}</span></div>
            <div className="h-2 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-label="Attachment storage used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
              <div className={pct > 90 ? 'h-full rounded-full bg-danger' : 'h-full rounded-full bg-accent'} style={{ width: `${pct}%` }} />
            </div>
            {pct > 90 ? <p className="flex items-center gap-1.5 text-sm text-danger"><ShieldAlert className="size-4" aria-hidden="true" /> Storage is almost full; uploads will be refused.</p> : null}
          </div>
        ) : null}
      </Panel>
      <Panel title="Backups">
        <div className="flex flex-col gap-3 p-4">
          <p className="text-sm">Last backup: <span className="font-medium">{s?.lastBackupAt ? `${formatRelative(s.lastBackupAt)} (${formatInstant(s.lastBackupAt, undefined, { dateStyle: 'medium', timeStyle: 'short' })})` : 'never'}</span></p>
          <p className="text-xs text-muted">Backups are written to the server's backup directory for the operator; they cannot be downloaded here.</p>
          <div className="flex items-center gap-3">
            <Button
              onClick={() => backup.mutate(undefined, { onSuccess: (j) => setJobId(j.id), onError: (e) => toast.fromError(e, 'Backup not started') })}
              loading={backup.isPending}
              disabled={Boolean(jobId && job.data?.state !== 'done' && job.data?.state !== 'failed')}
            >
              <DatabaseBackup aria-hidden="true" /> Start backup
            </Button>
            <span role="status" className="flex items-center gap-2 text-sm">
              {!jobId ? null : job.data?.state === 'done' ? <Badge tone="success">Backup complete</Badge> : job.data?.state === 'failed' ? <Badge tone="danger">Backup failed</Badge> : <><Spinner /> Running…</>}
            </span>
          </div>
        </div>
      </Panel>
    </div>
  );
}

/** Administration (users, audit, storage/backups); visible only with the server's `canManageUsers`. */
export function AdminPage() {
  const identity = useIdentity();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'users';
  if (!identity.canManageUsers) return <Navigate to="/" replace />;
  return (
    <>
      <PageHeader title="Admin" description="People, roles, audit trail and system health." />
      <Tabs.Root value={tab} onValueChange={(t) => setParams({ tab: t }, { replace: true })} className="flex flex-col">
        <Tabs.List aria-label="Admin sections" className="flex gap-1 border-b border-border bg-surface px-4 md:px-6">
          <Tabs.Trigger value="users" className={tabClass}>People</Tabs.Trigger>
          <Tabs.Trigger value="audit" className={tabClass}>Audit log</Tabs.Trigger>
          <Tabs.Trigger value="system" className={tabClass}>System</Tabs.Trigger>
        </Tabs.List>
        <div className="p-4 md:p-6">
          <Tabs.Content value="users" className="focus-visible:outline-none"><PeopleTab /></Tabs.Content>
          <Tabs.Content value="audit" className="focus-visible:outline-none"><AuditTab /></Tabs.Content>
          <Tabs.Content value="system" className="focus-visible:outline-none"><SystemTab /></Tabs.Content>
        </div>
      </Tabs.Root>
    </>
  );
}
