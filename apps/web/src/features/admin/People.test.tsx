import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { csrf } from '@/api/client';
import type { Identity, User } from '@/api/contract';
import { qk } from '@/api/query-keys';
import { createQueryClient } from '@/app/query-client';
import { Toaster } from '@/design-system/toast';
import { TooltipProvider } from '@/design-system/tooltip';
import { expectNoAxeViolations } from '@/test/axe';
import { PeopleTab } from './People';

const CEO: Identity = {
  id: 'ceo', name: 'Cara CEO', role: 'ceo', csrfToken: 'tok', canManageUsers: true, canCreateProject: true, timezone: 'UTC',
  preferences: {} as Identity['preferences'], specialty: null, canAccessSoftware: true, canAccessMarketing: true, canManageMarketing: true, domain: 'organization',
};
const user = (over: Partial<User> & Pick<User, 'id' | 'name' | 'role' | 'domain'>): User => ({ active: true, version: 1, specialty: null, ...over });
const PEOPLE: Record<string, User[]> = {
  organization: [user({ id: 'ceo', name: 'Cara CEO', role: 'ceo', domain: 'organization', specialty: 'backend' })],
  software: [user({ id: 's1', name: 'Sam Senior', role: 'senior', domain: 'software', specialty: 'frontend' })],
  marketing: [user({ id: 'm1', name: 'Mia Maker', role: 'marketing_contributor', domain: 'marketing', specialty: 'video_editing' })],
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const apiError = (status: number, code: string) => json(status, { error: { code, message: code.toLowerCase(), details: [] }, requestId: 'r' });
type Call = { method: string; path: string; query: URLSearchParams; body: Record<string, unknown> | undefined };

function stubApi(opts: { write?: (c: Call) => Response; list?: (domain: string | null) => User[] } = {}) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input instanceof Request ? input.url : input), 'http://localhost');
      const call: Call = { method: init.method ?? 'GET', path: url.pathname.replace(/^\/api\/v1/, ''), query: url.searchParams, body: init.body ? JSON.parse(String(init.body)) : undefined };
      calls.push(call);
      if (call.method === 'GET' && call.path === '/users') {
        const domain = url.searchParams.get('domain');
        return json(200, { items: opts.list ? opts.list(domain) : (PEOPLE[domain ?? ''] ?? []), hasMore: false, nextCursor: null });
      }
      if (call.method !== 'GET' && opts.write) return opts.write(call);
      return apiError(404, 'NOT_FOUND');
    }),
  );
  return calls;
}

function renderPeople(path = '/admin?tab=users') {
  const queryClient = createQueryClient();
  queryClient.setQueryData(qk.session(), CEO);
  csrf.set('tok');
  const router = createMemoryRouter([{ path: '/admin', element: <PeopleTab /> }], { initialEntries: [path] });
  return render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router} />
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  csrf.set(null);
});

const optionLabels = (select: HTMLElement) => within(select).getAllByRole('option').map((o) => o.textContent);

describe('People by department (0.10.0)', () => {
  it('lists CEOs separately and each department from its own server-filtered query (axe clean)', async () => {
    const calls = stubApi();
    const { container } = renderPeople();
    const org = await screen.findByRole('region', { name: 'Organization' });
    expect(await within(org).findByText('Cara CEO')).toBeInTheDocument();
    // An older CEO profile keeps its recorded specialty on display.
    expect(within(org).getByText('Backend Developer')).toBeInTheDocument();
    const software = await screen.findByRole('list', { name: 'Software Development people' });
    expect(within(software).getByText('Sam Senior')).toBeInTheDocument();
    expect(screen.queryByText('Mia Maker')).toBeNull();
    expect(calls.filter((c) => c.path === '/users').map((c) => c.query.get('domain')).sort()).toEqual(['organization', 'software']);
    expect(calls.find((c) => c.path === '/users')?.query.get('limit')).toBe('25');
    await expectNoAxeViolations(container);

    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Marketing' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Marketing' }));
    const marketing = await screen.findByRole('list', { name: 'Marketing people' });
    expect(within(marketing).getByText('Mia Maker')).toBeInTheDocument();
    expect(within(marketing).getByText('Video Editing')).toBeInTheDocument();
    expect(calls.some((c) => c.query.get('domain') === 'marketing')).toBe(true);
  });

  it('invites into a department: department first, its roles and specialties only, a change clears both', async () => {
    const calls = stubApi({ write: () => json(200, { id: 'n1', token: 't', expiresAt: Date.now() + 1e6 }) });
    renderPeople();
    fireEvent.click(await screen.findByRole('button', { name: 'Invite' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite a person' });
    const department = within(dialog).getByLabelText(/Department/);
    expect(department).toHaveValue('software'); // the open tab
    const role = within(dialog).getByLabelText(/^Role/);
    const specialty = within(dialog).getByLabelText(/Primary specialty/);
    expect(optionLabels(role)).toEqual(['Choose a role', 'Manager Development', 'Team Lead', 'Senior Developer', 'Junior Developer', 'Trainee']);
    fireEvent.change(role, { target: { value: 'senior' } });
    fireEvent.change(specialty, { target: { value: 'backend' } });

    fireEvent.change(department, { target: { value: 'marketing' } });
    expect(role).toHaveValue('');
    expect(specialty).toHaveValue('');
    expect(optionLabels(role)).toEqual(['Choose a role', 'Manager', 'Marketing Manager', 'Marketing Contributor']);
    expect(optionLabels(specialty)).toEqual(['Not specified', 'Creative Design', 'Video Editing', 'Content Marketing', 'Paid Media', 'Web Development']);

    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: 'Vic Video' } });
    fireEvent.change(within(dialog).getByLabelText(/^Email/), { target: { value: 'vic@example.test' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create invitation' }));
    expect(await within(dialog).findByText('Choose a role.')).toBeInTheDocument(); // the cleared role is required again
    fireEvent.change(role, { target: { value: 'marketing_contributor' } });
    fireEvent.change(specialty, { target: { value: 'video_editing' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create invitation' }));
    await screen.findByRole('dialog', { name: 'Invitation link' });
    expect(calls.find((c) => c.path === '/users/invite')?.body).toEqual({ name: 'Vic Video', email: 'vic@example.test', domain: 'marketing', role: 'marketing_contributor', specialty: 'video_editing' });
  });

  it('shows DOMAIN_ROLE_MISMATCH at the role field and INVALID_SPECIALTY at the specialty field', async () => {
    let next = 'DOMAIN_ROLE_MISMATCH';
    stubApi({ write: () => apiError(400, next) });
    renderPeople();
    fireEvent.click(await screen.findByRole('button', { name: 'Invite' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite a person' });
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: 'X' } });
    fireEvent.change(within(dialog).getByLabelText(/^Email/), { target: { value: 'x@example.test' } });
    fireEvent.change(within(dialog).getByLabelText(/^Role/), { target: { value: 'junior' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create invitation' }));
    await waitFor(() => expect(within(dialog).getByLabelText(/^Role/)).toHaveAttribute('aria-invalid', 'true'));
    next = 'INVALID_SPECIALTY';
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create invitation' }));
    await waitFor(() => expect(within(dialog).getByLabelText(/Primary specialty/)).toHaveAttribute('aria-invalid', 'true'));
  });

  it('keeps CEO invitations in the organization section, with no role or specialty choice', async () => {
    const calls = stubApi({ write: () => json(200, { id: 'n2', token: 't', expiresAt: Date.now() + 1e6 }) });
    renderPeople();
    fireEvent.click(await screen.findByRole('button', { name: 'Invite CEO' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite a CEO' });
    expect(within(dialog).queryByLabelText(/^Role/)).toBeNull();
    expect(within(dialog).queryByLabelText(/specialty/i)).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: 'Co CEO' } });
    fireEvent.change(within(dialog).getByLabelText(/^Email/), { target: { value: 'co@example.test' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create invitation' }));
    await screen.findByRole('dialog', { name: 'Invitation link' });
    expect(calls.find((c) => c.path === '/users/invite')?.body).toEqual({ name: 'Co CEO', email: 'co@example.test', domain: 'organization', role: 'ceo' });
  });

  it('limits row actions to the saved domain: same-domain roles, domain specialties, none for a CEO', async () => {
    stubApi();
    renderPeople();
    const software = await screen.findByRole('list', { name: 'Software Development people' });
    fireEvent.pointerDown(within(software).getByRole('button', { name: 'Actions for Sam Senior' }), { button: 0, ctrlKey: false });
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(
      expect.arrayContaining(['Manager Development', 'Team Lead', 'Junior Developer', 'Trainee']),
    );
    expect(within(menu).queryByRole('menuitem', { name: /Marketing/ })).toBeNull();
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Change specialty/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Specialty for Sam Senior' });
    expect(within(dialog).getByText('Software Development')).toBeInTheDocument();
    expect(optionLabels(within(dialog).getByLabelText(/Primary specialty/))).not.toContain('Video Editing');
  });

  it('does not crash against a pre-0.10 API that sends no domain (role decides)', async () => {
    const legacy = { id: 'l1', name: 'Lee Legacy', role: 'marketing_manager', active: true, version: 1, specialty: null } as unknown as User;
    stubApi({ list: () => [legacy] });
    renderPeople();
    const software = await screen.findByRole('list', { name: 'Software Development people' });
    expect(within(software).getByText('Lee Legacy')).toBeInTheDocument();
  });
});
