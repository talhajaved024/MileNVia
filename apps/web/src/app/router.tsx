import { lazy, Suspense } from 'react';
import { createBrowserRouter, type RouteObject, type UIMatch } from 'react-router';
import { useProject } from '@/api/queries';
import { LoginPage } from '@/auth/LoginPage';
import { RequireAuth } from '@/auth/RequireAuth';
import { RequireDepartment } from '@/auth/RequireDepartment';
import { AppShell } from '@/layout/AppShell';
import type { RouteHandle } from '@/layout/Breadcrumbs';
import { NotFound, RouteError } from './RouteError';

function ProjectCrumb({ id }: { id: string }) {
  const project = useProject(id);
  return <>{project.data?.name ?? 'Project'}</>;
}

/** Lazy, so the Bugs workspace code stays out of the initial chunk. */
const BugProjectCrumb = lazy(async () => ({ default: (await import('@/features/bugs/BugsPages')).BugProjectCrumb }));

const crumb = (label: string): RouteHandle => ({ crumb: () => label });

/** Route modules are lazy so the initial chunk carries only the shell and auth (spec §12). */
export const routes: RouteObject[] = [
  { path: '/login', element: <LoginPage />, errorElement: <RouteError /> },
  { path: '/mfa/recovery-codes', errorElement: <RouteError />, lazy: async () => ({ Component: (await import('@/auth/RecoveryCodesPage')).RecoveryCodesPage }) },
  { path: '/redeem', errorElement: <RouteError />, lazy: async () => ({ Component: (await import('@/auth/RedeemPage')).RedeemPage }) },
  { path: '/forgot-password', errorElement: <RouteError />, lazy: async () => ({ Component: (await import('@/auth/ForgotPasswordPage')).ForgotPasswordPage }) },
  {
    element: <RequireAuth />,
    errorElement: <RouteError />,
    children: [
      {
        element: <AppShell />,
        errorElement: <RouteError />,
        children: [
          // Software department (contract 0.9.0): marketing-only accounts are sent to their tracker.
          {
            element: <RequireDepartment department="software" />,
            children: [
              { index: true, handle: crumb('Home'), lazy: async () => ({ Component: (await import('@/features/home/HomePage')).HomePage }) },
              { path: 'analytics', handle: crumb('Analytics'), lazy: async () => ({ Component: (await import('@/features/analytics/AnalyticsPage')).SoftwareAnalyticsPage }) },
              { path: 'my-work', handle: crumb('My Work'), lazy: async () => ({ Component: (await import('@/features/my-work/MyWorkPage')).MyWorkPage }) },
              {
                path: 'projects',
                handle: crumb('Projects'),
                children: [
                  { index: true, lazy: async () => ({ Component: (await import('@/features/projects/ProjectsPage')).ProjectsPage }) },
                  {
                    path: ':projectId',
                    handle: { crumb: (m: UIMatch) => <ProjectCrumb id={m.params.projectId ?? ''} /> } satisfies RouteHandle,
                    lazy: async () => ({ Component: (await import('@/features/projects/ProjectHub')).ProjectHub }),
                    children: [
                      { index: true, lazy: async () => ({ Component: (await import('@/features/projects/ProjectOverview')).ProjectOverview }) },
                      { path: 'list', handle: crumb('List'), lazy: async () => ({ Component: (await import('@/features/projects/ProjectTaskList')).ProjectTaskList }) },
                      { path: 'board', handle: crumb('Board'), lazy: async () => ({ Component: (await import('@/features/projects/ProjectBoard')).ProjectBoard }) },
                      { path: 'calendar', handle: crumb('Calendar'), lazy: async () => ({ Component: (await import('@/features/projects/ProjectSchedule')).ProjectCalendar }) },
                      { path: 'timeline', handle: crumb('Timeline'), lazy: async () => ({ Component: (await import('@/features/projects/ProjectSchedule')).ProjectTimeline }) },
                      { path: 'sprints', handle: crumb('Sprints'), lazy: async () => ({ Component: (await import('@/features/projects/ProjectSprints')).ProjectSprints }) },
                    ],
                  },
                ],
              },
              { path: 'tasks/:taskId', handle: crumb('Task'), lazy: async () => ({ Component: (await import('@/features/tasks/TaskPage')).TaskPage }) },
              { path: 'planning', handle: crumb('Planning'), lazy: async () => ({ Component: (await import('@/features/planning/PlanningPage')).PlanningPage }) },
              { path: 'reports', handle: crumb('Reports'), lazy: async () => ({ Component: (await import('@/features/reports/ReportsPage')).ReportsPage }) },
            ],
          },
          // Marketing department brand tracker (BE-MKT-01). Row details open in a deep-linkable sheet (?task=).
          {
            path: 'marketing',
            handle: crumb('Brand tracker'),
            element: <RequireDepartment department="marketing" />,
            children: [
              { index: true, lazy: async () => ({ Component: (await import('@/features/marketing/MarketingPage')).MarketingPage }) },
              { path: 'analytics', handle: crumb('Analytics'), lazy: async () => ({ Component: (await import('@/features/analytics/AnalyticsPage')).MarketingAnalyticsPage }) },
            ],
          },
          // Bug Reporter workspace (contract 0.20.0): the only workspace a reporter has; others get "Not available".
          {
            path: 'bugs',
            handle: crumb('Bugs'),
            element: <RequireDepartment department="bugs" />,
            children: [
              { index: true, lazy: async () => ({ Component: (await import('@/features/bugs/BugsPages')).BugsHome }) },
              {
                path: ':projectId',
                handle: { crumb: (m: UIMatch) => <Suspense fallback="Project"><BugProjectCrumb id={m.params.projectId ?? ''} /></Suspense> } satisfies RouteHandle,
                children: [
                  { index: true, lazy: async () => ({ Component: (await import('@/features/bugs/BugsPages')).BugProjectPage }) },
                  { path: 'new', handle: crumb('New report'), lazy: async () => ({ Component: (await import('@/features/bugs/ReportBugPage')).ReportBugPage }) },
                  // Contract 0.22.0: one own report with its shared discussion.
                  { path: 'reports/:reportId', handle: crumb('Report'), lazy: async () => ({ Component: (await import('@/features/bugs/BugReportPage')).BugReportPage }) },
                ],
              },
            ],
          },
          { path: 'admin', handle: crumb('Admin'), lazy: async () => ({ Component: (await import('@/features/admin/AdminPage')).AdminPage }) },
          { path: 'settings', handle: crumb('Settings'), lazy: async () => ({ Component: (await import('@/features/settings/SettingsPage')).SettingsPage }) },
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
  // Development-only design-system gallery; statically removed from production builds.
  ...(import.meta.env.DEV ? [{ path: '/__dev/ui', lazy: async () => ({ Component: (await import('@/dev/Gallery')).Gallery }) }] : []),
];

export const createRouter = () => createBrowserRouter(routes);
