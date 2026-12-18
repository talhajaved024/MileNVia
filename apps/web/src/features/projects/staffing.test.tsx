import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { csrf } from '@/api/client';
import type { Candidate, Project } from '@/api/contract';
import { createQueryClient } from '@/app/query-client';
import { Toaster } from '@/design-system/toast';
import { expectNoAxeViolations } from '@/test/axe';
import { AddMemberDialog } from './AddMemberDialog';
import { otherProjectsLabel, staffingAction } from './staffing';
import { CatalogProvider } from '@/test/catalog';
import { TeamLeadDialog } from './TeamLeadDialog';

const PROJECT: Project = {
  id: 'p1', key: 'APP', name: 'Apollo', version: 4, archived: false, canManage: false, description: '', status: 'active',
  startDate: null, dueDate: null, timezone: 'UTC', ownerId: 'mgr', canCreateTask: true, canPlanSprint: true, canManageSprint: true,
  canConfigureWorkflow: false, canExport: true, canAddMembers: true, canAssignLead: false, canShareStaff: false, teamLeadId: null,
};
const FREE: Candidate = { id: 'u-free', name: 'Fay Free', role: 'junior', specialty: 'frontend', activeProjectCount: 0 };
const SHARED: Candidate = { id: 'u-shared', name: 'Sam Shared', role: 'senior', specialty: 'database_administration', activeProjectCount: 2 };
const LEAD_A: Candidate = { id: 'lead-a', name: 'Lee Current', role: 'team_lead', specialty: 'full_stack', activeProjectCount: 1 };
const LEAD_B: Candidate = { id: 'lead-b', name: 'Lou Next', role: 'team_lead', specialty: null, activeProjectCount: 0 };

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const apiError = (status: number, code: string) => json(status, { error: { code, message: code.toLowerCase(), details: [] }, requestId: 'r' });

type Call = { method: string; url: URL; body: unknown };

/** Serves candidate pages and routes writes to `onWrite`; records every request. */
function stubApi(candidates: (url: URL) => Candidate[], onWrite: (call: Call) => Response) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input instanceof Request ? input.url : input), 'http://localhost');
      const call = { method: init.method ?? 'GET', url, body: init.body ? JSON.parse(String(init.body)) : undefined };
      calls.push(call);
      if (call.method === 'GET' && url.pathname.endsWith('/member-candidates')) return json(200, { items: candidates(url), hasMore: false, nextCursor: null });
      if (call.method !== 'GET') return onWrite(call);
      return apiError(404, 'NOT_FOUND');
    }),
  );
  return calls;
}

function renderWith(node: ReactNode) {
  const queryClient = createQueryClient();
  csrf.set('tok');
  render(
    <QueryClientProvider client={queryClient}>
      <CatalogProvider>
      {node}
      <Toaster />
      </CatalogProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  csrf.set(null);
});

describe('staffing copy', () => {
  it('describes other assignments as a count, never as hours or project names', () => {
    expect(otherProjectsLabel(0)).toBe('No other projects');
    expect(otherProjectsLabel(1)).toBe('1 other project');
    expect(otherProjectsLabel(3)).toBe('3 other projects');
    expect(staffingAction({ canShareStaff: false }, { activeProjectCount: 0 })).toBe('add');
    expect(staffingAction({ canShareStaff: false }, { activeProjectCount: 1 })).toBe('approval');
    expect(staffingAction({ canShareStaff: true }, { activeProjectCount: 1 })).toBe('share');
  });
});

describe('Add member (staffing picker)', () => {
  it('for a Team Lead: shows specialty and counts, requires manager approval for shared staff, adds free staff (axe clean)', async () => {
    const calls = stubApi(() => [FREE, SHARED], () => json(200, { ...PROJECT, version: 5 }));
    renderWith(<AddMemberDialog open onOpenChange={() => {}} project={PROJECT} />);
    const dialog = await screen.findByRole('dialog', { name: 'Add member' });
    const list = await within(dialog).findByRole('list', { name: 'Eligible people' });

    expect(calls.find((c) => c.url.pathname.endsWith('/member-candidates'))?.url.searchParams.get('purpose')).toBe('team');
    expect(within(list).getByText('Frontend Developer')).toBeInTheDocument();
    expect(within(list).getByText('Database Administrator')).toBeInTheDocument();
    expect(within(list).getByText('No other projects')).toBeInTheDocument();
    expect(within(list).getByText('2 other projects')).toBeInTheDocument();
    // Shared person: no Add action, an explained approval state instead.
    expect(within(list).queryByRole('button', { name: 'Add Sam Shared' })).toBeNull();
    expect(within(list).getByText('Manager approval required')).toBeInTheDocument();
    expect(within(dialog).getByText(/can only be added by the project manager/)).toBeInTheDocument();
    await expectNoAxeViolations(dialog);

    fireEvent.click(within(list).getByRole('button', { name: 'Add Fay Free' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.url.pathname).toBe('/api/v1/projects/p1/members');
    expect(post?.body).toEqual({ userId: 'u-free', expectedVersion: 4 });
  });

  it('for a manager (canShareStaff): Add asks to confirm the shared assignment, then preserves both memberships', async () => {
    const calls = stubApi(() => [SHARED], () => json(200, { ...PROJECT, version: 5 }));
    renderWith(<AddMemberDialog open onOpenChange={() => {}} project={{ ...PROJECT, canShareStaff: true, canManage: true }} />);
    const dialog = await screen.findByRole('dialog', { name: 'Add member' });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Add Sam Shared' }));

    const confirm = within(dialog).getByRole('group', { name: 'Confirm shared assignment for Sam Shared' });
    expect(confirm).toHaveTextContent('Sam Shared is on 2 other projects');
    expect(within(confirm).getByRole('button', { name: 'Confirm shared assignment' })).toHaveFocus();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await expectNoAxeViolations(dialog);

    fireEvent.click(within(confirm).getByRole('button', { name: 'Confirm shared assignment' }));
    expect(await screen.findByText('Sam Shared added as a shared assignment')).toBeInTheDocument();
    expect(screen.getByText('They keep their 2 other projects.')).toBeInTheDocument();
  });

  it('returns focus to Add when the shared assignment is cancelled, and to search after it is added', async () => {
    let staffed = false;
    stubApi(() => (staffed ? [] : [SHARED]), () => { staffed = true; return json(200, { ...PROJECT, version: 5 }); });
    renderWith(<AddMemberDialog open onOpenChange={() => {}} project={{ ...PROJECT, canShareStaff: true, canManage: true }} />);
    const dialog = await screen.findByRole('dialog', { name: 'Add member' });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Add Sam Shared' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(within(dialog).getByRole('button', { name: 'Add Sam Shared' })).toHaveFocus();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Add Sam Shared' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm shared assignment' }));
    expect(await within(dialog).findByText('No one to add')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Search people')).toHaveFocus();
  });

  it('explains 409 STAFFING_APPROVAL_REQUIRED and refreshes the candidates', async () => {
    let count = 0;
    const calls = stubApi(() => [{ ...FREE, activeProjectCount: count }], () => {
      count = 1; // someone staffed them elsewhere in the meantime
      return apiError(409, 'STAFFING_APPROVAL_REQUIRED');
    });
    renderWith(<AddMemberDialog open onOpenChange={() => {}} project={PROJECT} />);
    const dialog = await screen.findByRole('dialog', { name: 'Add member' });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Add Fay Free' }));

    expect(await screen.findByText(/assigned to another project in the meantime/)).toBeInTheDocument();
    expect(await within(dialog).findByText('Manager approval required')).toBeInTheDocument();
    expect(calls.filter((c) => c.url.pathname.endsWith('/member-candidates')).length).toBeGreaterThanOrEqual(2);
  });
});

describe('Team Lead control', () => {
  const MANAGED = { ...PROJECT, canManage: true, canAssignLead: true, canShareStaff: true };

  it('assigns a lead directly when the project has none (purpose=lead, editProject with expectedVersion)', async () => {
    const calls = stubApi(() => [LEAD_B], (c) => json(200, { ...MANAGED, version: 5, teamLeadId: (c.body as { teamLeadId: string }).teamLeadId }));
    renderWith(<TeamLeadDialog open onOpenChange={() => {}} project={MANAGED} />);
    const dialog = await screen.findByRole('dialog', { name: 'Assign Team Lead' });
    await expectNoAxeViolations(dialog);
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Assign Lou Next Team Lead' }));

    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(calls.find((c) => c.url.pathname.endsWith('/member-candidates'))?.url.searchParams.get('purpose')).toBe('lead');
    const patch = calls.find((c) => c.method === 'PATCH');
    expect(patch?.url.pathname).toBe('/api/v1/projects/p1');
    expect(patch?.body).toEqual({ expectedVersion: 4, teamLeadId: 'lead-b' });
  });

  it('confirms a replacement, and shows REASSIGN_FIRST inline when the outgoing lead still has open work', async () => {
    const calls = stubApi(() => [LEAD_A, LEAD_B], () => apiError(409, 'REASSIGN_FIRST'));
    renderWith(<TeamLeadDialog open onOpenChange={() => {}} project={{ ...MANAGED, teamLeadId: 'lead-a' }} currentLeadName="Lee Current" />);
    const dialog = await screen.findByRole('dialog', { name: 'Change Team Lead' });
    expect(await within(dialog).findByText('Current lead')).toBeInTheDocument();
    expect(within(dialog).getByText('1 other project')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Make Lou Next Team Lead' }));
    const confirm = within(dialog).getByRole('group', { name: 'Make Lou Next Team Lead?' });
    expect(confirm).toHaveTextContent('Lee Current will be removed from this project');
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
    await expectNoAxeViolations(dialog);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Replace Team Lead' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Lee Current still has open tasks or reviews');
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ expectedVersion: 4, teamLeadId: 'lead-b' });
  });

  it('clears the lead with teamLeadId null after confirmation', async () => {
    const calls = stubApi(() => [LEAD_A], () => json(200, { ...MANAGED, version: 5, teamLeadId: null }));
    renderWith(<TeamLeadDialog open onOpenChange={() => {}} project={{ ...MANAGED, teamLeadId: 'lead-a' }} currentLeadName="Lee Current" />);
    const dialog = await screen.findByRole('dialog', { name: 'Change Team Lead' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove Team Lead' }));
    expect(within(dialog).getByRole('group', { name: 'Remove the Team Lead?' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove Team Lead' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ expectedVersion: 4, teamLeadId: null }));
    expect(await screen.findByText('Team Lead removed')).toBeInTheDocument();
  });
});
