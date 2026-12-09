import { Archive, MoreHorizontal, Pencil } from 'lucide-react';
import { useState } from 'react';
import { NavLink, Outlet, useOutletContext, useParams } from 'react-router';
import type { Project } from '@/api/contract';
import { flattenPages, useArchiveProject, useMembers, useProject, useProjectProgress } from '@/api/queries';
import { AvatarGroup } from '@/design-system/avatar';
import { Badge } from '@/design-system/badge';
import { IconButton } from '@/design-system/button';
import { ConfirmDialog } from '@/design-system/dialog';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/design-system/menu';
import { PageHeader } from '@/design-system/page';
import { ErrorState, Skeleton } from '@/design-system/states';
import { toast } from '@/design-system/toast';
import { cn } from '@/lib/cn';
import { formatProgress } from '@/lib/format';
import { TaskDrawer } from '../tasks/TaskDrawer';
import { ProjectFormDialog } from './CreateProjectDialog';

const TABS = [
  { to: '', label: 'Overview', end: true },
  { to: 'list', label: 'List' },
  { to: 'board', label: 'Board' },
  { to: 'calendar', label: 'Calendar' },
  { to: 'timeline', label: 'Timeline' },
  { to: 'sprints', label: 'Sprints' },
];

export interface ProjectContext {
  project: Project;
}
export const useProjectContext = () => useOutletContext<ProjectContext>();

export function ProjectHub() {
  const { projectId = '' } = useParams();
  const project = useProject(projectId);
  const members = useMembers(projectId);
  const progress = useProjectProgress(projectId);
  const archive = useArchiveProject(projectId);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [editing, setEditing] = useState(false);

  if (project.isPending) {
    return (
      <div className="border-b border-border bg-surface p-6" role="status" aria-label="Loading project">
        <Skeleton className="h-7 w-64" />
        <Skeleton className="mt-3 h-4 w-40" />
      </div>
    );
  }
  if (project.isError) return <ErrorState error={project.error} onRetry={() => void project.refetch()} />;
  const p = project.data;
  const people = flattenPages(members.data);
  const pct = progress.data?.progress;

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            {p.name}
            {p.archived ? <Badge><Archive aria-hidden="true" /> Archived</Badge> : null}
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="font-mono">{p.key}</span>
            {progress.data ? (
              <span className="flex items-center gap-2">
                <span className="tabular">{formatProgress(pct ?? null)} complete</span>
                {pct !== null && pct !== undefined ? (
                  <span className="h-1.5 w-24 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-label="Project progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((pct <= 1 ? pct * 100 : pct))}>
                    <span className="block h-full rounded-full bg-success" style={{ width: `${pct <= 1 ? pct * 100 : pct}%` }} />
                  </span>
                ) : null}
              </span>
            ) : null}
          </span>
        }
        actions={
          <>
            {people.length > 0 ? <AvatarGroup people={people} label={`${people.length} project members`} /> : null}
            {p.canManage && !p.archived ? (
              <Menu>
                <MenuTrigger asChild>
                  <IconButton label="Project actions" icon={<MoreHorizontal />} variant="secondary" tooltip={false} />
                </MenuTrigger>
                <MenuContent>
                  <MenuItem onSelect={() => setEditing(true)}><Pencil aria-hidden="true" /> Edit project</MenuItem>
                  <MenuItem tone="danger" onSelect={() => setConfirmArchive(true)}><Archive aria-hidden="true" /> Archive project</MenuItem>
                </MenuContent>
              </Menu>
            ) : null}
          </>
        }
      >
        <nav aria-label="Project views" className="relative -mb-px flex gap-1 overflow-x-auto">
          {TABS.map((t) => (
            <NavLink
              key={t.label}
              to={t.to}
              end={t.end}
              preventScrollReset
              className={({ isActive }) =>
                cn('flex h-10 shrink-0 items-center border-b-2 border-transparent px-3 text-base font-medium text-muted transition-colors transition-base hover:text-ink', isActive && 'border-accent text-ink')
              }
            >
              {t.label}
            </NavLink>
          ))}
        </nav>
      </PageHeader>
      <Outlet context={{ project: p } satisfies ProjectContext} />
      <TaskDrawer />
      {editing && p.canManage && !p.archived ? <ProjectFormDialog open onOpenChange={setEditing} project={p} /> : null}
      <ConfirmDialog
        open={confirmArchive}
        onOpenChange={setConfirmArchive}
        title={`Archive ${p.name}?`}
        description="The project becomes read-only and is hidden from active lists. Its tasks and history are kept."
        confirmLabel="Archive project"
        onConfirm={() =>
          archive.mutateAsync(p.version).then(
            () => toast.success('Project archived'),
            (error) => {
              toast.fromError(error, 'Project not archived');
              throw error;
            },
          )
        }
      />
    </>
  );
}
