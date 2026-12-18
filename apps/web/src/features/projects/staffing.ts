import type { Candidate, Project } from '@/api/contract';

/**
 * Copy for `Candidate.activeProjectCount` (contract 0.8.0). It counts the person's other open project assignments
 * (not hours), so it never names or links those projects.
 */
export function otherProjectsLabel(count: number): string {
  if (count <= 0) return 'No other projects';
  return count === 1 ? '1 other project' : `${count} other projects`;
}

export type StaffingAction = 'add' | 'share' | 'approval';

/**
 * How the Add member picker treats a candidate. Mirrors the server-evaluated `canShareStaff` capability only for
 * presentation; the server rechecks the count at write time (409 STAFFING_APPROVAL_REQUIRED).
 */
export function staffingAction(project: Pick<Project, 'canShareStaff'>, candidate: Pick<Candidate, 'activeProjectCount'>, takesWork = true): StaffingAction {
  // `takesWork`: the catalog's `canBeAssignee` for the candidate's role. Someone who is never given work (a Bug
  // Reporter) carries no workload, so belonging to other projects never needs a shared assignment.
  if (candidate.activeProjectCount <= 0 || !takesWork) return 'add';
  return project.canShareStaff ? 'share' : 'approval';
}
