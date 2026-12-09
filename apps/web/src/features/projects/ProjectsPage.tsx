import { Archive, FolderKanban, Plus } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { flattenPages, useProjects } from '@/api/queries';
import { useIdentity } from '@/auth/session';
import { Badge } from '@/design-system/badge';
import { Button } from '@/design-system/button';
import { PageHeader } from '@/design-system/page';
import { EmptyState, ErrorState, ListSkeleton, LoadMore } from '@/design-system/states';
import { CreateProjectDialog } from './CreateProjectDialog';

export function ProjectsPage() {
  const identity = useIdentity();
  const projects = useProjects();
  const [params, setParams] = useSearchParams();
  const creating = params.get('new') === '1' && identity.canCreateProject;
  const setCreating = (open: boolean) => {
    const next = new URLSearchParams(params);
    if (open) next.set('new', '1');
    else next.delete('new');
    setParams(next, { replace: true, preventScrollReset: true });
  };
  const items = flattenPages(projects.data);

  return (
    <>
      <PageHeader
        title="Projects"
        description="Projects you can access."
        actions={identity.canCreateProject ? <Button variant="primary" onClick={() => setCreating(true)}><Plus aria-hidden="true" /> New project</Button> : null}
      />
      <div className="p-4 md:p-6">
        <div className="overflow-hidden rounded-xl border border-border bg-surface">
          {projects.isPending ? (
            <ListSkeleton label="Loading projects" />
          ) : projects.isError ? (
            <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState
              icon={<FolderKanban aria-hidden="true" />}
              title="No projects yet"
              action={identity.canCreateProject ? <Button variant="primary" onClick={() => setCreating(true)}><Plus aria-hidden="true" /> New project</Button> : undefined}
            >
              {identity.canCreateProject ? 'Create the first project to start planning work.' : 'You will see projects here once you are added as a member.'}
            </EmptyState>
          ) : (
            <>
              {/* Desktop/tablet table */}
              <table className="hidden w-full text-left text-base md:table">
                <caption className="sr-only">Projects</caption>
                <thead className="border-b border-border bg-surface-2 text-sm text-muted">
                  <tr>
                    <th scope="col" className="h-9 w-32 px-cell font-medium">Key</th>
                    <th scope="col" className="h-9 px-cell font-medium">Name</th>
                    <th scope="col" className="h-9 w-36 px-cell font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((p) => (
                    <tr key={p.id} className="border-b border-border last:border-0 hover:bg-surface-2">
                      <td className="h-row px-cell font-mono text-sm text-muted">{p.key}</td>
                      <td className="h-row px-cell">
                        <Link to={`/projects/${p.id}`} className="font-medium hover:underline">{p.name}</Link>
                      </td>
                      <td className="h-row px-cell">{p.archived ? <Badge><Archive aria-hidden="true" /> Archived</Badge> : <Badge tone="success">Active</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {/* Mobile stacked list */}
              <ul className="md:hidden">
                {items.map((p) => (
                  <li key={p.id} className="border-b border-border last:border-0">
                    <Link to={`/projects/${p.id}`} className="flex min-h-14 items-center gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{p.name}</div>
                        <div className="font-mono text-xs text-muted">{p.key}</div>
                      </div>
                      {p.archived ? <Badge>Archived</Badge> : null}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          <LoadMore hasMore={Boolean(projects.hasNextPage)} loading={projects.isFetchingNextPage} onLoadMore={() => void projects.fetchNextPage()} />
        </div>
      </div>
      {identity.canCreateProject ? <CreateProjectDialog open={creating} onOpenChange={setCreating} /> : null}
    </>
  );
}
