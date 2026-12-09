import { FolderKanban } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useSearchParams } from 'react-router';
import { flattenPages, useProject, useProjects } from '@/api/queries';
import { Select } from '@/design-system/field';
import { PageHeader } from '@/design-system/page';
import { EmptyState, ErrorState, Skeleton } from '@/design-system/states';
import { TaskDrawer } from '../tasks/TaskDrawer';
import { CapacityPanel, MilestonesPanel, SprintsPanel } from './SprintsPanel';

/** Cross-project planning: choose a project, then plan sprints, milestones and capacity (FE-S3-SPRINTS). */
export function PlanningPage() {
  const projects = useProjects();
  const [params, setParams] = useSearchParams();
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = projects;
  const pages = projects.data?.pages.length ?? 0;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && pages < 8) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, pages, fetchNextPage]);
  const list = flattenPages(projects.data).filter((p) => !p.archived);
  const projectId = params.get('project') ?? list[0]?.id ?? '';
  const project = useProject(projectId);
  const choose = (id: string) => setParams(() => new URLSearchParams({ project: id }), { replace: true });

  return (
    <>
      <PageHeader
        title="Planning"
        description="Sprints, burndown, milestones and team capacity for a project."
        actions={
          list.length > 0 ? (
            <Select aria-label="Project" value={projectId} onChange={(e) => choose(e.target.value)} className="w-auto min-w-48">
              {list.map((p) => <option key={p.id} value={p.id}>{p.key} · {p.name}</option>)}
            </Select>
          ) : null
        }
      />
      <div className="flex flex-col gap-4 p-4 md:p-6">
        {projects.isPending ? (
          <Skeleton className="h-64" />
        ) : projects.isError ? (
          <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
        ) : list.length === 0 ? (
          <div className="rounded-xl border border-border bg-surface">
            <EmptyState title="No active projects" icon={<FolderKanban />} action={<Link className="font-medium text-accent hover:underline" to="/projects">Go to projects</Link>}>Planning works per project. Projects you can see appear here.</EmptyState>
          </div>
        ) : project.isPending ? (
          <Skeleton className="h-64" />
        ) : project.isError ? (
          <ErrorState error={project.error} onRetry={() => void project.refetch()} />
        ) : (
          <>
            <SprintsPanel key={project.data.id} project={project.data} />
            <div className="grid gap-4 lg:grid-cols-2">
              <MilestonesPanel project={project.data} />
              <CapacityPanel project={project.data} />
            </div>
          </>
        )}
      </div>
      <TaskDrawer />
    </>
  );
}
