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
/** Which board a task is on (contract 0.22.0): reported and other open bugs on `bugs`, everything else on `tasks`. */
export type TaskBoard = NonNullable<Task['board']>;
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

/*
 * Contract 0.21.0: no production list of codes lives here. Choices, labels, order and eligibility come from the database
 * catalog (`src/api/lookups.ts`, `GET /lookups`) and the scoped endpoints. These types only describe the wire format.
 */

/** Primary specialty (contract 0.8.0). Descriptive only; it grants no permissions. `null` = not specified. */
export type Specialty = Schemas['Specialty'];
export type SpecialtyValue = NonNullable<Specialty>;
// ---- Account domains (contract 0.10.0, BE-PEOPLE-02) --------------------------------------------------------------
/** Immutable department of an account. `organization` is reserved for CEOs. */
export type AccountDomain = Schemas['AccountDomain'];
/** A department or the organization (CEO) section; which ones exist, their labels and order come from the catalog. */
export type Department = AccountDomain;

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

// ---- Bug Reporter workspace (contract 0.20.0, BE-BUG-01) --------------------------------------------------------
export type BugProject = Schemas['BugProject'];
export type BugProjectPage = Schemas['BugProjectPage'];
export type BugReport = Schemas['BugReport'];
export type BugReportPage = Schemas['BugReportPage'];
type BugReportForm = NonNullable<paths['/bugs/projects/{project}/reports']['post']['requestBody']>['content']['multipart/form-data'];
/** The text parts of `reportBug`; the optional evidence travels separately as the `file` part. */
export type BugReportFields = Omit<BugReportForm, 'file'>;
export type AttachmentContentType = Attachment['contentType'];

// ---- Shared vocabulary (contract 0.21.0, BE-LOOKUPS-01) -----------------------------------------------------------
/** Ordered choices, labels, eligibility metadata and limits from the database; see `src/api/lookups.ts`. */
export type Lookups = Schemas['Lookups'];

export type MemberPurpose =NonNullable<NonNullable<paths['/projects/{project}/member-candidates']['get']['parameters']['query']>['purpose']>;
