import { useParams } from 'react-router';
import { TaskDetail } from './TaskDetail';

/** Full-page task detail (deep link). Project context comes from the task itself. */
export function TaskPage() {
  const { taskId = '' } = useParams();
  return (
    <div className="mx-auto w-full max-w-6xl">
      <TaskDetail taskId={taskId} />
    </div>
  );
}
