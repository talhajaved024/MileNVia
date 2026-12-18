import { Crown, Pencil, UserMinus, UserPlus, UserRoundCheck } from 'lucide-react';
import { useCatalog } from '@/api/lookups';
import { useState } from 'react';
import type { Member, ProjectStatus } from '@/api/contract';
import { flattenPages, useMembers, useProjectProgress, useRemoveMember } from '@/api/queries';
import { useIdentity } from '@/auth/session';
import { Avatar } from '@/design-system/avatar';
import { Badge, RoleBadge, SpecialtyTag, type Tone } from '@/design-system/badge';
import { Button, IconButton } from '@/design-system/button';
import { ConfirmDialog } from '@/design-system/dialog';
import { Panel } from '@/design-system/page';
import { EmptyState, ErrorState, LoadMore, Skeleton } from '@/design-system/states';
import { toast } from '@/design-system/toast';
import { cn } from '@/lib/cn';
import { todayIn } from '@/lib/dates';
import { formatDate, formatProgress } from '@/lib/format';
import { MilestonesPanel } from '../planning/SprintsPanel';
import { ProjectFormDialog } from './CreateProjectDialog';
import { AddMemberDialog } from './AddMemberDialog';
import { TeamLeadDialog } from './TeamLeadDialog';
import { useProjectContext } from './ProjectHub';

/** Badge tone by status code (presentation only); a status the catalog adds later is neutral. */
const STATUS_TONE: Partial<Record<ProjectStatus, Tone>> = { planned: 'neutral', active: 'info', on_hold: 'warning', completed: 'success' };

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5 px-4 py-3">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="tabular text-2xl font-semibold">{value}</dd>
    </div>
  );
}

export function ProjectOverview() {
  const { project } = useProjectContext();
  const identity = useIdentity();
  const catalog = useCatalog();
  const progress = useProjectProgress(project.id);
  const members = useMembers(project.id);
  const remove = useRemoveMember(project.id);
  const [removing, setRemoving] = useState<Member | null>(null);
  const [adding, setAdding] = useState(false);
  const [leading, setLeading] = useState(false);
  // Capabilities are evaluated by the server per project (contract 0.8.0). `canManage` covers edits, archival and
  // roster removal (manager/CEO); the designated Team Lead can add members but not remove them.
  const canManage = project.canManage && !project.archived;
  const canAddMembers = project.canAddMembers && !project.archived;
  const canAssignLead = project.canAssignLead && !project.archived;
  const people = flattenPages(members.data);
  const [editing, setEditing] = useState(false);
  const owner = people.find((m) => m.id === project.ownerId);
  const lead = project.teamLeadId ? people.find((m) => m.id === project.teamLeadId) : undefined;
  const nameOf = (id: string, fallback: string) => (id === identity.id ? identity.name : fallback);
  const overdue = Boolean(project.dueDate && project.dueDate < todayIn(project.timezone) && project.status !== 'completed');

  return (
    <div className="grid gap-4 p-4 md:p-6 xl:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]">
      <div className="flex min-w-0 flex-col gap-4">
        <Panel title="Progress">
          {progress.isPending ? (
            <div className="grid grid-cols-3 gap-4 p-4"><Skeleton className="h-12" /><Skeleton className="h-12" /><Skeleton className="h-12" /></div>
          ) : progress.isError ? (
            <ErrorState compact error={progress.error} onRetry={() => void progress.refetch()} />
          ) : (
            <dl className="grid grid-cols-3 divide-x divide-border">
              <Stat label="Tasks" value={String(progress.data.total)} />
              <Stat label="Done" value={String(progress.data.done)} />
              <Stat label="Complete" value={formatProgress(progress.data.progress)} />
            </dl>
          )}
        </Panel>
        <Panel title="About" actions={canManage ? <Button size="sm" variant="ghost" onClick={() => setEditing(true)}><Pencil aria-hidden="true" /> Edit</Button> : null}>
          <div className="flex flex-col gap-4 p-4">
            {project.description ? <p className="whitespace-pre-wrap break-words">{project.description}</p> : <p className="text-muted">No description.</p>}
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-muted">Status</dt><dd><Badge tone={STATUS_TONE[project.status] ?? 'neutral'}>{catalog.label('projectStatuses', project.status)}</Badge></dd></div>
              <div><dt className="text-muted">Manager / Owner</dt><dd className="truncate">{owner?.name ?? nameOf(project.ownerId, 'Project owner')}</dd></div>
              <div>
                <dt className="text-muted">Team Lead</dt>
                <dd className="flex min-w-0 flex-wrap items-center gap-x-2">
                  <span className={cn('truncate', !project.teamLeadId && 'text-muted')}>
                    {project.teamLeadId ? (lead?.name ?? nameOf(project.teamLeadId, 'Team Lead')) : 'Unassigned'}
                  </span>
                  {canAssignLead ? (
                    <Button size="sm" variant="ghost" className="h-6 px-1.5" onClick={() => setLeading(true)}>
                      <UserRoundCheck aria-hidden="true" /> {project.teamLeadId ? 'Change' : 'Assign Team Lead'}
                    </Button>
                  ) : null}
                </dd>
              </div>
              <div><dt className="text-muted">Timezone</dt><dd className="truncate">{project.timezone}</dd></div>
              <div><dt className="text-muted">Start</dt><dd className="tabular">{formatDate(project.startDate)}</dd></div>
              <div><dt className="text-muted">Due</dt><dd className={cn('tabular', overdue && 'font-medium text-danger')}>{formatDate(project.dueDate)}{overdue ? ' (overdue)' : ''}</dd></div>
            </dl>
          </div>
        </Panel>
        <MilestonesPanel project={project} />
      </div>
      <Panel
        title={`Members${people.length ? ` · ${people.length}` : ''}`}
        actions={canAddMembers ? <Button size="sm" variant="ghost" onClick={() => setAdding(true)}><UserPlus aria-hidden="true" /> Add member</Button> : null}
      >
        {members.isPending ? (
          <div className="flex flex-col gap-2 p-4"><Skeleton className="h-8" /><Skeleton className="h-8" /></div>
        ) : members.isError ? (
          <ErrorState compact error={members.error} onRetry={() => void members.refetch()} />
        ) : people.length === 0 ? (
          <EmptyState compact title="No members">Members appear here once added.</EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {people.map((m) => (
              <li key={m.id} className="flex items-center gap-3 px-4 py-2.5">
                <Avatar name={m.name} id={m.id} decorative />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{m.name}{m.id === identity.id ? <span className="text-muted"> (you)</span> : null}</div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <RoleBadge role={m.role} />
                    {m.id === project.ownerId ? <Badge tone="accent"><Crown aria-hidden="true" /> Owner</Badge> : null}
                    <SpecialtyTag specialty={m.specialty} />
                  </div>
                </div>
                {/* The owner and the designated lead are never removed here; the lead is replaced through the lead control. */}
                {canManage && m.id !== identity.id && m.id !== project.ownerId && m.id !== project.teamLeadId ? (
                  <IconButton label={`Remove ${m.name}`} icon={<UserMinus />} onClick={() => setRemoving(m)} />
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <LoadMore hasMore={Boolean(members.hasNextPage)} loading={members.isFetchingNextPage} onLoadMore={() => void members.fetchNextPage()} />
      </Panel>
      {editing && canManage ? <ProjectFormDialog open onOpenChange={setEditing} project={project} /> : null}
      {canAddMembers ? <AddMemberDialog open={adding} onOpenChange={setAdding} project={project} /> : null}
      {canAssignLead ? <TeamLeadDialog open={leading} onOpenChange={setLeading} project={project} {...(lead ? { currentLeadName: lead.name } : {})} /> : null}
      {removing ? (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setRemoving(null)}
          title={`Remove ${removing.name}?`}
          description="They lose access to this project. Their past work and history are kept. Reassign their open tasks first if the server requires it."
          confirmLabel="Remove member"
          onConfirm={() =>
            remove.mutateAsync({ userId: removing.id, expectedVersion: project.version }).then(
              () => toast.success(`${removing.name} removed`),
              (error) => {
                toast.fromError(error, 'Member not removed');
                throw error;
              },
            )
          }
        />
      ) : null}
    </div>
  );
}
