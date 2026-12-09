import { Link, useSearchParams } from 'react-router';
import type { Task } from '@/api/contract';
import { TaskStateMenu } from '../tasks/TaskStateMenu';

/** Compact task rows used by My Work and the Home queue (tasks carry projectId/projectKey). */
export function TaskRows({ tasks }: { tasks: Task[] }) {
  const [params] = useSearchParams();
  const link = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('task', id);
    return `?${next.toString()}`;
  };
  return (
    <ul className="divide-y divide-border">
      {tasks.map((t) => (
        <li key={t.id} className="flex min-h-row items-center gap-3 px-4 py-2 hover:bg-surface-2">
          <span className="hidden w-32 shrink-0 truncate whitespace-nowrap font-mono text-sm text-muted sm:block">{t.projectKey}-{t.number}</span>
          <Link to={link(t.id)} preventScrollReset className="min-w-0 flex-1 truncate font-medium hover:underline">
            <span className="mr-2 font-mono text-xs text-muted sm:hidden">{t.projectKey}-{t.number}</span>
            {t.title}
          </Link>
          <TaskStateMenu task={t} projectId={t.projectId} size="sm" />
        </li>
      ))}
    </ul>
  );
}
