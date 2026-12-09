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
export function staffingAction(project: Pick<Project, 'canShareStaff'>, candidate: Pick<Candidate, 'activeProjectCount'>): StaffingAction {
  if (candidate.activeProjectCount <= 0) return 'add';
  return project.canShareStaff ? 'share' : 'approval';
}
