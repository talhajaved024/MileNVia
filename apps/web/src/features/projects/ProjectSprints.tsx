import { SprintsPanel } from '../planning/SprintsPanel';
import { useProjectContext } from './ProjectHub';

export function ProjectSprints() {
  const { project } = useProjectContext();
  return (
    <div className="p-4 md:p-6">
      <SprintsPanel project={project} />
    </div>
  );
}
