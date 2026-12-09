import { Maximize2 } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { Sheet } from '@/design-system/sheet';
import { TaskDetail } from './TaskDetail';

/**
 * Deep-linkable task drawer driven by `?task=<id>`; the underlying view keeps its scroll position and
 * filters because only the search param changes.
 */
export function TaskDrawer() {
  const [params, setParams] = useSearchParams();
  const taskId = params.get('task');
  const close = () => {
    const next = new URLSearchParams(params);
    next.delete('task');
    setParams(next, { preventScrollReset: true });
  };
  return (
    <Sheet
      open={Boolean(taskId)}
      onOpenChange={(open) => !open && close()}
      title="Task details"
      hideTitle
    >
      {taskId ? (
        <>
          <div className="flex justify-end px-5 pt-3">
            <Link to={`/tasks/${taskId}`} className="inline-flex items-center gap-1.5 rounded text-sm text-muted hover:text-ink">
              <Maximize2 className="size-3.5" aria-hidden="true" /> Open full page
            </Link>
          </div>
          <TaskDetail taskId={taskId} onClose={close} />
        </>
      ) : null}
    </Sheet>
  );
}
