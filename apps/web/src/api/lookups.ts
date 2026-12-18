import { useQuery } from '@tanstack/react-query';
import { createContext, useContext } from 'react';
import { useIdentity } from '@/auth/session';
import { api } from './client';
import type { AccountDomain, Lookups, Role, Specialty, TaskBoard } from './contract';
import { qk } from './query-keys';

/*
 * Shared vocabulary from the database (contract 0.21.0/0.21.1, `GET /lookups`, BE-LOOKUPS-01; docs/backend/claude-lookups.md).
 *
 * Every choice list, display label, ordering and eligibility flag the UI shows comes from here, in server order, or from
 * the scoped endpoints for actual records (projects, people, members, workflow, sprints, labels). Nothing in the
 * production client lists these values itself: there is no fallback list, and a code the catalog does not know is shown
 * as the raw server value rather than guessed. Icons, tones and colours for rendering may be keyed by code; they never
 * generate choices.
 */

export type { Lookups };
export type LookupOption<C extends string = string> = { code: C; label: string };
export type RoleOption = Lookups['roles'][number];
export type DomainOption = Lookups['domains'][number];
export type SpecialtyOption = Lookups['specialties'][number];
export type EvidenceType = Lookups['bugEvidenceTypes'][number];
export type LookupLimits = Lookups['limits'];

/** Plain `{code, label}` groups. */
export type LabelGroup =
  | 'projectStatuses'
  | 'taskTypes'
  | 'taskStates'
  | 'taskPriorities'
  | 'taskSorts'
  | 'myWorkSorts'
  | 'myWorkStates'
  | 'sprintStates'
  | 'marketingStatuses'
  | 'marketingPriorities'
  | 'themes'
  | 'densities'
  | 'labelColors'
  | 'reportRanges'
  | 'weekdays'
  | 'bugStates'
  | 'boards';
/**
 * The state vocabulary of a board (contract 0.22.0): bugs have their own labels and order (`review` reads Resolved,
 * `done` reads Closed, no cancellation); everything else uses the ordinary task states.
 */
export type StateGroup = 'taskStates' | 'bugStates';
export const stateGroup = (board: TaskBoard | undefined): StateGroup => (board === 'bugs' ? 'bugStates' : 'taskStates');

/** A group's options; `reportRanges`, `weekdays` (0.21.1), `bugStates` and `boards` (0.22.0) are optional and read as empty when a server omits them. */
type GroupOptions<G extends LabelGroup> = NonNullable<Lookups[G]>;
type CodeOf<G extends LabelGroup> = GroupOptions<G>[number]['code'];

export interface Catalog {
  readonly lookups: Lookups;
  /** Options of a group, in server order. */
  options<G extends LabelGroup>(group: G): GroupOptions<G>;
  /** Display label of a code; an unknown code is shown as the server sent it. */
  label<G extends LabelGroup>(group: G, code: CodeOf<G> | string): string;
  /** Codes from a record (e.g. `Task.allowedStates`) in catalog order; codes the catalog lacks keep their order at the end. */
  sorted<C extends string>(group: LabelGroup, codes: readonly C[]): C[];
  /** Whether the server still offers this code in the group (an obsolete value is never submitted). */
  has(group: LabelGroup, code: string | null | undefined): boolean;
  /** Departments people belong to (`isDepartment`), in server order. */
  readonly departments: DomainOption[];
  domainLabel(domain: AccountDomain | string): string;
  role(role: Role | string): RoleOption | undefined;
  /** Role label; inside its own department's lists the server's short label ("Manager" in Marketing). */
  roleLabel(role: Role | string, inDomain?: AccountDomain | string): string;
  rolesIn(domain: AccountDomain | string): RoleOption[];
  /** Eligibility metadata (presentation filters only; the server re-checks every write). */
  canBeAssignee(role: Role | string): boolean;
  canBeReviewer(role: Role | string): boolean;
  acceptsSpecialty(role: Role | string): boolean;
  specialtiesIn(domain: AccountDomain | string): SpecialtyOption[];
  specialtyLabel(specialty: Specialty | string | null): string | null;
  /** The account's domain: the record's own, else its role's domain from the catalog. */
  domainOf(account: { role: Role | string; domain?: AccountDomain | null }): AccountDomain | undefined;
  readonly timezones: string[];
  readonly limits: LookupLimits;
  /** `accept` attribute for a file input (MIME types and extensions). */
  accept(types: readonly { code: string; extensions: string[] }[]): string;
}

export function buildCatalog(lookups: Lookups): Catalog {
  const byGroup = new Map<string, Map<string, string>>();
  const list = (group: LabelGroup): LookupOption[] => (lookups[group] ?? []) as LookupOption[];
  const labels = (group: LabelGroup) => {
    let map = byGroup.get(group);
    if (!map) {
      map = new Map(list(group).map((o) => [o.code, o.label]));
      byGroup.set(group, map);
    }
    return map;
  };
  const roles = new Map(lookups.roles.map((r) => [r.code as string, r]));
  const domains = new Map(lookups.domains.map((d) => [d.code as string, d]));
  const specialties = new Map(lookups.specialties.map((s) => [s.code as string, s]));
  return {
    lookups,
    options: <G extends LabelGroup>(group: G) => (lookups[group] ?? []) as GroupOptions<G>,
    label: (group, code) => labels(group).get(code as string) ?? (code as string),
    sorted: (group, codes) => {
      const order = new Map(list(group).map((o, i) => [o.code, i]));
      return [...codes].sort((a, b) => (order.get(a) ?? Number.MAX_SAFE_INTEGER) - (order.get(b) ?? Number.MAX_SAFE_INTEGER));
    },
    has: (group, code) => code != null && labels(group).has(code),
    departments: lookups.domains.filter((d) => d.isDepartment),
    domainLabel: (domain) => domains.get(domain)?.label ?? domain,
    role: (role) => roles.get(role),
    roleLabel: (role, inDomain) => {
      const option = roles.get(role);
      if (!option) return role;
      return inDomain && option.domain === inDomain ? option.shortLabel : option.label;
    },
    rolesIn: (domain) => lookups.roles.filter((r) => r.domain === domain),
    canBeAssignee: (role) => roles.get(role)?.canBeAssignee === true,
    canBeReviewer: (role) => roles.get(role)?.canBeReviewer === true,
    acceptsSpecialty: (role) => roles.get(role)?.acceptsSpecialty === true,
    specialtiesIn: (domain) => lookups.specialties.filter((s) => s.domain === domain),
    specialtyLabel: (specialty) => (specialty ? (specialties.get(specialty)?.label ?? specialty) : null),
    domainOf: (account) => account.domain ?? roles.get(account.role)?.domain,
    timezones: lookups.timezones,
    limits: lookups.limits,
    accept: (types) => types.flatMap((t) => [t.code, ...t.extensions]).join(','),
  };
}

/**
 * The catalog for the signed-in identity: one request per identity (the whole cache is cleared on sign-in, sign-out
 * and replacement), refreshed when the tab regains focus and on an explicit retry. A failed refresh keeps the last
 * good catalog on screen; a failed first load is shown by `LookupsGate`, never replaced by local data.
 */
export function useLookups() {
  const { id: userId } = useIdentity();
  return useQuery({
    queryKey: qk.lookups(userId),
    queryFn: ({ signal }) => api.get('/lookups', { signal }),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });
}

export const CatalogContext = createContext<Catalog | null>(null);

/** The loaded catalog. Only rendered inside `LookupsGate` (or a test provider), so it is always present. */
export function useCatalog(): Catalog {
  const catalog = useContext(CatalogContext);
  if (!catalog) throw new Error('useCatalog() used outside LookupsGate');
  return catalog;
}
