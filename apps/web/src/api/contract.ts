/*
 * The ONLY bridge between the web app and the canonical contract published by Codex
 * (packages/contracts/openapi.yaml -> generated/index.d.ts). Never hand-write DTOs elsewhere:
 * derive them from these aliases so contract drift becomes a typecheck failure.
 */
import type { components, paths } from '@pm/contracts';

export type { paths };
type Schemas = components['schemas'];

export type Identity = Schemas['Identity'];
export type Role = Identity['role'];
export type Project = Schemas['Project'];
export type ProjectPage = Schemas['Projects'];
export type Task = Schemas['Task'];
export type TaskState = Task['state'];
export type TaskPage = Schemas['Tasks'];
export type Member = Schemas['Member'];
export type MemberPage = Schemas['Members'];
export type Comment = Schemas['Comment'];
export type CommentPage = Schemas['Comments'];
export type ProgressReport = Schemas['Report'];
export type ErrorEnvelope = Schemas['Error'];
export type Workflow = Schemas['Flow'];
export type WorkflowColumn = Schemas['Column'];
export type Dashboard = Schemas['Dashboard'];
export type CompanyDashboard = Schemas['CompanyDashboard'];
export type Candidate = Schemas['Candidate'];
export type Sprint = Schemas['Sprint'];
export type Milestone = Schemas['Milestone'];
export type Label = Schemas['Label'];
export type ChecklistItem = Schemas['ChecklistItem'];
export type TimeEntry = Schemas['TimeEntry'];
export type TaskEvent = Schemas['Event'];
export type Attachment = Schemas['Attachment'];
export type Job = Schemas['Job'];
export type Metrics = Schemas['Metrics'];
export type Burndown = Schemas['Burndown'];
export type Capacity = Schemas['Capacity'];
export type Activity = Schemas['Activity'];
export type Notification = Schemas['Notification'];
export type NotificationPage = Schemas['NotificationPage'];
export type AuditEntry = Schemas['Audit'];
export type User = Schemas['User'];
export type UserPage = Schemas['UserPage'];
export type Invite = Schemas['Invite'];
/** Invitation create/resend result (contract 0.12.0): a one-time link plus how the server delivered it. */
export type InvitationDelivery = Schemas['InvitationDelivery'];
export type DeliveryOutcome = InvitationDelivery['delivery'];
export type Preferences = Schemas['Preferences'];
export type Storage = Schemas['Storage'];
export type MfaStatus = Schemas['MfaStatus'];
export type Enrollment = Schemas['Enrollment'];
export type Priority = Task['priority'];
export type TaskType = Task['type'];
export type ProjectStatus = Project['status'];
export type TaskSort = NonNullable<NonNullable<paths['/projects/{project}/tasks']['get']['parameters']['query']>['sort']>;
export type ProjectEdit = NonNullable<paths['/projects/{project}']['patch']['requestBody']>['content']['application/json'];
export type TaskEdit = NonNullable<paths['/tasks/{task}']['patch']['requestBody']>['content']['application/json'];
export type TaskPlan = NonNullable<paths['/tasks/{task}/plan']['patch']['requestBody']>['content']['application/json'];
export type FlowConfig = NonNullable<paths['/projects/{project}/workflow']['patch']['requestBody']>['content']['application/json'];

export const PRIORITIES = ['urgent', 'high', 'normal', 'low'] as const satisfies readonly Priority[];
export const TASK_TYPES = ['task', 'bug', 'story'] as const satisfies readonly TaskType[];
export const PROJECT_STATUSES = ['planned', 'active', 'on_hold', 'completed'] as const satisfies readonly ProjectStatus[];

/** Ordered task-state categories, mirrored from the contract enum for presentation order only. */
export const TASK_STATES = ['backlog', 'todo', 'active', 'review', 'done', 'cancelled'] as const satisfies readonly TaskState[];
// Compile-time guard: fails if the contract adds/removes a state without the UI being updated.
type MissingState = Exclude<TaskState, (typeof TASK_STATES)[number]>;
const _exhaustive: [MissingState] extends [never] ? true : never = true;
void _exhaustive;

/**
 * Role order for display and pickers (contract 0.8.0 adds `team_lead` between Manager and Senior; 0.9.0 adds the
 * marketing department's `marketing_manager` and `marketing_contributor`).
 */
export const ROLES = ['ceo', 'manager', 'team_lead', 'senior', 'junior', 'trainee', 'marketing_department_manager', 'marketing_manager', 'marketing_contributor'] as const satisfies readonly Role[];
/**
 * Marketing department roles (0.9.0). Presentation only (software specialties are hidden for them); access always
 * comes from the identity's department flags and the server's answers.
 */
export const MARKETING_ROLES: readonly Role[] = ['marketing_department_manager', 'marketing_manager', 'marketing_contributor'];
export const isMarketingRole = (role: Role) => MARKETING_ROLES.includes(role);
type MissingRole = Exclude<Role, (typeof ROLES)[number]>;
const _rolesExhaustive: [MissingRole] extends [never] ? true : never = true;
void _rolesExhaustive;

/**
 * Roles the server accepts as task reviewers (docs/backend/api-handoff.md 0.8.0: the lead is an eligible reviewer).
 * Presentation filter only: the server re-checks eligibility and answers INVALID_REVIEWER.
 */
export const REVIEWER_ROLES: readonly Role[] = ['ceo', 'manager', 'team_lead', 'senior'];

/** Primary specialty (contract 0.8.0). Descriptive only; it grants no permissions. `null` = not specified. */
export type Specialty = Schemas['Specialty'];
export type SpecialtyValue = NonNullable<Specialty>;
export const SPECIALTIES = [
  'frontend', 'backend', 'full_stack', 'ui_ux', 'database_administration',
  'creative_design', 'video_editing', 'content_marketing', 'paid_media', 'web_development',
] as const satisfies readonly SpecialtyValue[];
type MissingSpecialty = Exclude<SpecialtyValue, (typeof SPECIALTIES)[number]>;
const _specialtiesExhaustive: [MissingSpecialty] extends [never] ? true : never = true;
void _specialtiesExhaustive;
// ---- Account domains (contract 0.10.0, BE-PEOPLE-02) --------------------------------------------------------------
/** Immutable department of an account. `organization` is reserved for CEOs. */
export type AccountDomain = Schemas['AccountDomain'];
export const DOMAINS = ['software', 'marketing', 'organization'] as const satisfies readonly AccountDomain[];
type MissingDomain = Exclude<AccountDomain, (typeof DOMAINS)[number]>;
const _domainsExhaustive: [MissingDomain] extends [never] ? true : never = true;
void _domainsExhaustive;
/** The two departments people are invited into; CEOs live in the separate organization section. */
export const DEPARTMENTS = ['software', 'marketing'] as const satisfies readonly AccountDomain[];
export type Department = (typeof DEPARTMENTS)[number];

/** Roles each domain permits (server: `roleDomain`); a role change never crosses domains (409 DOMAIN_ROLE_LOCKED). */
export const ROLES_BY_DOMAIN: Record<AccountDomain, readonly Role[]> = {
  software: ['manager', 'team_lead', 'senior', 'junior', 'trainee'],
  // Department-wide Manager first (contract 0.11.0), above brand Marketing Managers and contributors.
  marketing: ['marketing_department_manager', 'marketing_manager', 'marketing_contributor'],
  organization: ['ceo'],
};
/** Optional primary specialties per domain (contract `x-primary-specialties`). Organization has none. */
export const SPECIALTIES_BY_DOMAIN: Record<AccountDomain, readonly SpecialtyValue[]> = {
  software: ['frontend', 'backend', 'database_administration', 'ui_ux', 'full_stack'],
  marketing: ['creative_design', 'video_editing', 'content_marketing', 'paid_media', 'web_development'],
  organization: [],
};
export const domainOfRole = (role: Role): AccountDomain => DOMAINS.find((d) => ROLES_BY_DOMAIN[d].includes(role)) ?? 'software';
/**
 * An account's domain. A producer older than 0.10.0 sends none; every role belongs to exactly one domain, so the
 * role decides (the server's own migration rule). Never index the per-domain maps with a raw `domain`.
 */
export const accountDomain = (account: { role: Role; domain?: AccountDomain | null }): AccountDomain => account.domain ?? domainOfRole(account.role);

// ---- Marketing tracker (contract 0.9.0, BE-MKT-01) -------------------------------------------------------------
export type MarketingBrand = Schemas['MarketingBrand'];
export type MarketingBrandPage = Schemas['MarketingBrandPage'];
export type MarketingTask = Schemas['MarketingTask'];
export type MarketingTaskPage = Schemas['MarketingTaskPage'];
/** Marketing department inbox (contract 0.14.0), separate from software task notifications. */
export type MarketingNotification = Schemas['MarketingNotification'];
export type MarketingNotificationPage = Schemas['MarketingNotificationPage'];
export type MarketingPerson = Schemas['MarketingPerson'];
export type MarketingStatus = NonNullable<MarketingTask['status']>;
export type MarketingPriority = NonNullable<MarketingTask['priority']>;
export type MarketingBrandCreate = NonNullable<paths['/marketing/brands']['post']['requestBody']>['content']['application/json'];
export type MarketingBrandEdit = NonNullable<paths['/marketing/brands/{brand}']['patch']['requestBody']>['content']['application/json'];
export type MarketingTaskCreate = NonNullable<paths['/marketing/brands/{brand}/tasks']['post']['requestBody']>['content']['application/json'];
export type MarketingTaskEdit = NonNullable<paths['/marketing/tasks/{marketingTask}']['patch']['requestBody']>['content']['application/json'];
/** Workspace analytics (contract 0.11.0): `status` is a software task state, a marketing status, or `unspecified`. */
export type TaskAnalytics = Schemas['TaskAnalytics'];
export type AnalyticsStatus = Schemas['AnalyticsStatus'];
export type UserTaskCounts = Schemas['UserTaskCounts'];
export type MarketingPeoplePurpose = NonNullable<NonNullable<paths['/marketing/people']['get']['parameters']['query']>['purpose']>;

export const MARKETING_STATUSES = ['planned', 'in_progress', 'in_review', 'blocked', 'on_hold', 'completed', 'cancelled'] as const satisfies readonly MarketingStatus[];
type MissingMarketingStatus = Exclude<MarketingStatus, (typeof MARKETING_STATUSES)[number]>;
const _marketingStatusesExhaustive: [MissingMarketingStatus] extends [never] ? true : never = true;
void _marketingStatusesExhaustive;
export const MARKETING_PRIORITIES = ['high', 'medium', 'low'] as const satisfies readonly MarketingPriority[];
type MissingMarketingPriority = Exclude<MarketingPriority, (typeof MARKETING_PRIORITIES)[number]>;
const _marketingPrioritiesExhaustive: [MissingMarketingPriority] extends [never] ? true : never = true;
void _marketingPrioritiesExhaustive;
/** `ownerIds` replaces the owner list, at most 25 (contract 0.9.0). */
export const MAX_MARKETING_OWNERS = 25;

export type MemberPurpose =NonNullable<NonNullable<paths['/projects/{project}/member-candidates']['get']['parameters']['query']>['purpose']>;
