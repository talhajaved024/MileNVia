import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { Identity } from '@/api/contract';
import { qk } from '@/api/query-keys';
import { createQueryClient } from '@/app/query-client';
import { departmentAccess } from './access';
import { RequireDepartment } from './RequireDepartment';

/* Contract 0.20.0: a Bug Reporter has only the Bugs workspace; nobody else has it. */

const base = { canManageUsers: false, canAccessSoftware: true, canAccessMarketing: false, canManageMarketing: false } as const;
const REPORTER = { id: 'r', name: 'Rae', role: 'bug_reporter', ...base, canAccessSoftware: false, canReportBugs: true } as unknown as Identity;
const SENIOR = { id: 's', name: 'Sam', role: 'senior', ...base, canReportBugs: false } as unknown as Identity;

function renderAt(identity: Identity, path: string) {
  const queryClient = createQueryClient();
  queryClient.setQueryData(qk.session(), identity);
  const router = createMemoryRouter(
    [
      { element: <RequireDepartment department="software" />, children: [{ path: '/projects/:id', element: <p>software screen</p> }] },
      { element: <RequireDepartment department="marketing" />, children: [{ path: '/marketing', element: <p>marketing screen</p> }] },
      { element: <RequireDepartment department="bugs" />, children: [{ path: '/bugs', element: <p>bugs screen</p> }] },
    ],
    { initialEntries: [path] },
  );
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return router;
}

describe('Bugs workspace access', () => {
  it('a reporter never gets software or marketing access, even with a stale flag', () => {
    expect(departmentAccess({ ...REPORTER, canAccessSoftware: true })).toMatchObject({ bugs: true, software: false, marketing: false });
    expect(departmentAccess(SENIOR)).toMatchObject({ bugs: false, software: true });
    expect(departmentAccess({ ...SENIOR, canReportBugs: undefined })).toMatchObject({ bugs: false, software: true }); // pre-0.20 producer
  });

  it('a reporter opening a software or marketing URL lands on Bugs without rendering it', async () => {
    const router = renderAt(REPORTER, '/projects/p1');
    expect(await screen.findByText('bugs screen')).toBeInTheDocument();
    expect(screen.queryByText('software screen')).toBeNull();
    expect(router.state.location.pathname).toBe('/bugs');
  });

  it('anyone else opening /bugs sees a safe "Not available" state', async () => {
    renderAt(SENIOR, '/bugs');
    expect(await screen.findByText('Not available')).toBeInTheDocument();
    expect(screen.queryByText('bugs screen')).toBeNull();
  });
});
