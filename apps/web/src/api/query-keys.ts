/*
 * Query-key factory. Keys include every input that changes the result (scope, filters, cursor), so
 * caches never bleed across projects or views. The whole cache is cleared on login/logout (identity scope).
 */
import type { AccountDomain, MarketingPeoplePurpose, MemberPurpose, TaskBoard, TaskSort, TaskState } from './contract';

export interface MyWorkFilters {
  dueFrom?: string;
  dueTo?: string;
  state?: string;
  sort?: TaskSort;
}

/** Server-side task filters for `GET /projects/{project}/tasks` (contract 0.6.0). */
export interface TaskFilters {
  state?: TaskState;
  assigneeId?: string;
  sprintId?: string;
  columnId?: string;
  /** Contract 0.22.0: `tasks` or `bugs`; omitted = the combined list. */
  board?: TaskBoard;
  dueFrom?: string;
  dueTo?: string;
  q?: string;
  sort?: TaskSort;
}

export const qk = {
  session: () => ['session'] as const,
  /** Shared vocabulary from the database (contract 0.21.0), scoped to the signed-in identity. */
  lookups: (userId: string) => ['lookups', userId] as const,
  projects: {
    all: () => ['projects'] as const,
    list: () => ['projects', 'list'] as const,
    search: (q: string) => ['projects', 'search', q] as const,
    detail: (projectId: string) => ['projects', 'detail', projectId] as const,
    members: (projectId: string) => ['projects', 'members', projectId] as const,
    progress: (projectId: string) => ['projects', 'progress', projectId] as const,
    workflow: (projectId: string) => ['projects', 'workflow', projectId] as const,
    /** Prefix of every staffing/lead candidate page for a project (invalidated after roster changes). */
    candidatesAll: (projectId: string) => ['projects', 'candidates', projectId] as const,
    candidates: (projectId: string, purpose: MemberPurpose, q: string) => ['projects', 'candidates', projectId, purpose, q] as const,
    labels: (projectId: string) => ['projects', 'labels', projectId] as const,
    milestones: (projectId: string) => ['projects', 'milestones', projectId] as const,
    sprints: (projectId: string) => ['projects', 'sprints', projectId] as const,
    burndown: (projectId: string, sprintId: string) => ['projects', 'burndown', projectId, sprintId] as const,
    capacity: (projectId: string) => ['projects', 'capacity', projectId] as const,
    metrics: (projectId: string, from: string, to: string) => ['projects', 'metrics', projectId, from, to] as const,
  },
  tasks: {
    all: () => ['tasks'] as const,
    /** Prefix of every task list (all projects, all filters). */
    lists: () => ['tasks', 'list'] as const,
    projectLists: (projectId: string) => ['tasks', 'list', projectId] as const,
    list: (projectId: string, filters: TaskFilters = {}) => ['tasks', 'list', projectId, filters] as const,
    detail: (taskId: string) => ['tasks', 'detail', taskId] as const,
    comments: (taskId: string) => ['tasks', 'comments', taskId] as const,
    checklist: (taskId: string) => ['tasks', 'checklist', taskId] as const,
    time: (taskId: string) => ['tasks', 'time', taskId] as const,
    labels: (taskId: string) => ['tasks', 'labels', taskId] as const,
    dependencies: (taskId: string) => ['tasks', 'dependencies', taskId] as const,
    subtasks: (taskId: string) => ['tasks', 'subtasks', taskId] as const,
    attachments: (taskId: string) => ['tasks', 'attachments', taskId] as const,
    history: (taskId: string) => ['tasks', 'history', taskId] as const,
    watch: (taskId: string) => ['tasks', 'watch', taskId] as const,
  },
  myWork: (filters: MyWorkFilters = {}) => ['me', 'work', filters] as const,
  myWorkAll: () => ['me', 'work'] as const,
  reviews: () => ['me', 'reviews'] as const,
  activity: () => ['me', 'activity'] as const,
  notifications: () => ['me', 'notifications'] as const,
  preferences: () => ['me', 'preferences'] as const,
  mfa: () => ['me', 'mfa'] as const,
  dashboard: () => ['dashboard'] as const,
  search: (q: string) => ['search', q] as const,
  companyDashboard: () => ['dashboard', 'company'] as const,
  admin: {
    /** Every People list (all domains): the prefix mutations invalidate. */
    usersAll: () => ['admin', 'users'] as const,
    /** One directory list; each domain keeps its own cursor (contract 0.10.0). `all` = unfiltered, for pickers and the audit log. */
    users: (domain: AccountDomain | 'all' = 'all', limit = 100) => ['admin', 'users', domain, limit] as const,
    audit: () => ['admin', 'audit'] as const,
    storage: () => ['admin', 'storage'] as const,
  },
  job: (jobId: string) => ['jobs', jobId] as const,
  /**
   * Marketing tracker (contract 0.9.0). Keyed by identity and brand as the handoff asks, so an account switch can
   * never show another person's rows even before the cache is cleared.
   */
  /**
   * Workspace analytics (contract 0.11.0): keyed by identity and workspace; the infinite query holds one page per
   * cursor. Every chart is refreshed after status, assignment, deletion or access changes.
   */
  analytics: {
    all: () => ['analytics'] as const,
    workspace: (userId: string, workspace: 'software' | 'marketing') => ['analytics', userId, workspace] as const,
  },
  /**
   * Bug Reporter workspace (contract 0.20.0). Keyed by identity and project: one reporter's submissions can never
   * appear for another account, even before the cache is cleared on sign-in.
   */
  bugs: {
    all: (userId: string) => ['bugs', userId] as const,
    projects: (userId: string) => ['bugs', userId, 'projects'] as const,
    /** Prefix of every project's submissions. */
    allReports: (userId: string) => ['bugs', userId, 'reports'] as const,
    reports: (userId: string, projectId: string) => ['bugs', userId, 'reports', projectId] as const,
    /** Shared discussion of one of the reporter's own reports (contract 0.22.0). */
    comments: (userId: string, projectId: string, reportId: string) => ['bugs', userId, 'comments', projectId, reportId] as const,
  },
  marketing: {
    all: (userId: string) => ['marketing', userId] as const,
    brands: (userId: string) => ['marketing', userId, 'brands'] as const,
    /** Prefix of every task page of every brand. */
    allTasks: (userId: string) => ['marketing', userId, 'tasks'] as const,
    tasks: (userId: string, brandId: string) => ['marketing', userId, 'tasks', brandId] as const,
    task: (userId: string, taskId: string) => ['marketing', userId, 'task', taskId] as const,
    people: (userId: string, purpose: MarketingPeoplePurpose, q: string) => ['marketing', userId, 'people', purpose, q] as const,
    /** Marketing inbox (0.14.0). Under the marketing prefix, so a `marketing.changed` event refreshes it too. */
    notifications: (userId: string) => ['marketing', userId, 'notifications'] as const,
  },
};
