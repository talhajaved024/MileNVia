import type { Identity } from '@/api/contract';
import { useIdentity } from './session';

export interface DepartmentAccess {
  /** Software workspace: dashboard, projects, tasks, search, notifications, live updates. */
  software: boolean;
  /** Marketing brand tracker. */
  marketing: boolean;
  /** Create brands and manage tracker rows (CEO, marketing managers). */
  manageMarketing: boolean;
  /** Organization administrator (CEO): people and audit. */
  orgAdmin: boolean;
  /**
   * Department-wide marketing oversight (CEO, marketing department Manager; contract 0.11.0): every brand, the brand
   * manager picker and brand transfer.
   */
  overseeMarketing: boolean;
  /**
   * Bugs-only workspace (contract 0.20.0, Bug Reporter): report bugs into the projects the person belongs to, nothing
   * else. Takes precedence over every other workspace.
   */
  bugs: boolean;
}

/**
 * Department flags from the server identity (contract 0.9.0). The flags are optional in the contract: a producer
 * older than 0.9.0 has no marketing department, so a missing `canAccessSoftware` means software access (every
 * pre-0.9 account) and missing marketing flags mean no marketing access. This only shapes navigation; every
 * request is authorized by the server, which answers 403/404 otherwise.
 */
export function departmentAccess(identity: Pick<Identity, 'canAccessSoftware' | 'canAccessMarketing' | 'canManageMarketing' | 'canManageUsers' | 'canOverseeMarketing' | 'canReportBugs'>): DepartmentAccess {
  // A reporter has neither standard workspace (the server sends both flags false); never fall back to software for it.
  const bugs = identity.canReportBugs === true;
  return {
    bugs,
    software: !bugs && (identity.canAccessSoftware ?? true),
    marketing: !bugs && identity.canAccessMarketing === true,
    manageMarketing: identity.canManageMarketing === true,
    orgAdmin: identity.canManageUsers,
    // A pre-0.11 producer has no flag: only the CEO could transfer brands then.
    overseeMarketing: identity.canOverseeMarketing ?? (identity.canManageUsers && identity.canAccessMarketing === true),
  };
}

export function useAccess(): DepartmentAccess {
  return departmentAccess(useIdentity());
}
