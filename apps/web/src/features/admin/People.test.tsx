import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { csrf } from '@/api/client';
import type { Identity, User } from '@/api/contract';
import { qk } from '@/api/query-keys';
import { createQueryClient } from '@/app/query-client';
import { Toaster } from '@/design-system/toast';
import { TooltipProvider } from '@/design-system/tooltip';
import { expectNoAxeViolations } from '@/test/axe';
import { CatalogProvider } from '@/test/catalog';
import { choose, picker, pickerInvalid, pickerOptions, pickerValue, queryPicker } from '@/test/pickers';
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
      if (call.method !== 'GET' && opts.write) {
        const response = opts.write(call);
        if (response.status === 599) throw new TypeError('Failed to fetch'); // lost response (timeout / dropped connection)
        return response;
      }
      if (call.method === 'GET' && call.path === '/users') {
        const domain = url.searchParams.get('domain');
        return json(200, { items: opts.list ? opts.list(domain) : (PEOPLE[domain ?? ''] ?? []), hasMore: false, nextCursor: null });
      }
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
      <CatalogProvider>
      <TooltipProvider>
        <RouterProvider router={router} />
        <Toaster />
      </TooltipProvider>
      </CatalogProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  csrf.set(null);
});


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
    const calls = stubApi({ write: () => json(200, { id: 'n1', token: 't', expiresAt: Date.now() + 1e6, delivery: 'manual' }) });
    renderPeople();
    fireEvent.click(await screen.findByRole('button', { name: 'Invite' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite a person' });
    const department = picker(dialog, 'Department');
    expect(pickerValue(department)).toBe('Software Development'); // the open tab
    const role = () => picker(dialog, 'Role');
    const specialty = () => picker(dialog, 'Primary specialty');
    expect(pickerValue(role())).toBe('Choose a role');
    expect(await pickerOptions(role())).toEqual(['Manager Development', 'Team Lead', 'Senior Developer', 'Junior Developer', 'Trainee', 'Bug Reporter']);
    await choose(role(), 'Senior Developer');
    await choose(specialty(), 'Backend');

    await choose(department, 'Marketing');
    expect(pickerValue(role())).toBe('Choose a role');
    expect(pickerValue(specialty())).toBe('Not specified');
    expect(await pickerOptions(role())).toEqual(['Manager', 'Marketing Manager', 'Marketing Contributor']);
    expect(await pickerOptions(specialty())).toEqual(['Not specified', 'Creative Design', 'Video Editing', 'Content Marketing', 'Paid Media', 'Web Development']);

    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: 'Vic Video' } });
    fireEvent.change(within(dialog).getByLabelText(/^Email/), { target: { value: 'vic@example.test' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create invitation' }));
    expect(await within(dialog).findByText('Choose a role.')).toBeInTheDocument(); // the cleared role is required again
    await choose(role(), 'Marketing Contributor');
    await choose(specialty(), 'Video Editing');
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
    await choose(picker(dialog, 'Role'), 'Junior Developer');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create invitation' }));
    await waitFor(() => expect(pickerInvalid(picker(dialog, 'Role'))).toBe(true));
    next = 'INVALID_SPECIALTY';
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create invitation' }));
    await waitFor(() => expect(pickerInvalid(picker(dialog, 'Primary specialty'))).toBe(true));
  });

  it('keeps CEO invitations in the organization section, with no role or specialty choice', async () => {
    const calls = stubApi({ write: () => json(200, { id: 'n2', token: 't', expiresAt: Date.now() + 1e6, delivery: 'manual' }) });
    renderPeople();
    fireEvent.click(await screen.findByRole('button', { name: 'Invite CEO' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite a CEO' });
    expect(queryPicker(dialog, 'Role')).toBeNull();
    expect(queryPicker(dialog, /specialty/i)).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: 'Co CEO' } });
    fireEvent.change(within(dialog).getByLabelText(/^Email/), { target: { value: 'co@example.test' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create invitation' }));
    await screen.findByRole('dialog', { name: 'Invitation link' });
    expect(calls.find((c) => c.path === '/users/invite')?.body).toEqual({ name: 'Co CEO', email: 'co@example.test', domain: 'organization', role: 'ceo' });
  });

  it('never offers resend on an active account without the capability', async () => {
    stubApi();
    renderPeople();
    const software = await screen.findByRole('list', { name: 'Software Development people' });
    fireEvent.pointerDown(within(software).getByRole('button', { name: 'Actions for Sam Senior' }), { button: 0, ctrlKey: false });
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByRole('menuitem', { name: /Resend invitation/ })).toBeNull();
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
    expect(await pickerOptions(picker(dialog, 'Primary specialty'))).not.toContain('Video Editing');
  });

  it('does not crash against a pre-0.10 API that sends no domain (role decides)', async () => {
    const legacy = { id: 'l1', name: 'Lee Legacy', role: 'marketing_manager', active: true, version: 1, specialty: null } as unknown as User;
    stubApi({ list: () => [legacy] });
    renderPeople();
    const software = await screen.findByRole('list', { name: 'Software Development people' });
    expect(within(software).getByText('Lee Legacy')).toBeInTheDocument();
  });
});

describe('Invitation delivery and resend (0.12.0, BE-INV-01)', () => {
  const delivery = (d: string) => json(200, { id: 'n9', token: 'tok-9', expiresAt: Date.now() + 3.6e6, delivery: d });
  const usersFetches = (calls: Call[]) => calls.filter((c) => c.method === 'GET' && c.path === '/users').length;

  async function inviteSenior(email = 'new@example.test') {
    fireEvent.click(await screen.findByRole('button', { name: 'Invite' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite a person' });
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: 'Nia New' } });
    fireEvent.change(within(dialog).getByLabelText(/^Email/), { target: { value: email } });
    await choose(picker(dialog, 'Role'), 'Senior Developer');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create invitation' }));
    return dialog;
  }

  it('accepted: closes the invite dialog, confirms the address, shows no link and reloads People', async () => {
    const calls = stubApi({ write: () => delivery('accepted') });
    renderPeople();
    await screen.findByText('Sam Senior');
    const before = usersFetches(calls);
    const dialog = await inviteSenior();
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(await screen.findByText('Invitation emailed')).toBeInTheDocument();
    expect(screen.getByText(/Gmail accepted the invitation for new@example\.test/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(usersFetches(calls)).toBeGreaterThan(before));
  });

  it('unconfirmed: says registration was saved and keeps the link available to copy (axe clean)', async () => {
    stubApi({ write: () => delivery('unconfirmed') });
    renderPeople();
    await inviteSenior();
    const linkDialog = await screen.findByRole('dialog', { name: 'Email delivery not confirmed' });
    expect(within(linkDialog).getByText(/Nia New was registered, but delivery of the email to new@example\.test could not be confirmed/)).toBeInTheDocument();
    expect(within(linkDialog).getByText(/\/redeem\?token=tok-9/)).toBeInTheDocument();
    expect(within(linkDialog).getByRole('button', { name: /Copy link/ })).toBeInTheDocument();
    await expectNoAxeViolations(linkDialog);
  });

  it('a lost invite response reloads People and warns the invitation may exist, without resending', async () => {
    const calls = stubApi({ write: () => new Response(null, { status: 599 }) });
    renderPeople();
    await screen.findByText('Sam Senior');
    const before = usersFetches(calls);
    const dialog = await inviteSenior();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/may already have been created/);
    await waitFor(() => expect(usersFetches(calls)).toBeGreaterThan(before));
    expect(calls.filter((c) => c.path === '/users/invite')).toHaveLength(1);
  });

  const PENDING = user({ id: 'p1', name: 'Pat Pending', role: 'junior', domain: 'software', active: false, version: 3, canResendInvite: true });
  const GONE = user({ id: 'd1', name: 'Dee Gone', role: 'junior', domain: 'software', active: false });
  const withPending = (domain: string | null) => (domain === 'software' ? [PENDING, GONE] : (PEOPLE[domain ?? ''] ?? []));

  async function openResend() {
    const software = await screen.findByRole('list', { name: 'Software Development people' });
    fireEvent.pointerDown(within(software).getByRole('button', { name: 'Actions for Pat Pending' }), { button: 0, ctrlKey: false });
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent?.trim())).toEqual(['Resend invitation…']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Resend invitation/ }));
    return screen.findByRole('alertdialog', { name: 'Resend the invitation to Pat Pending?' });
  }

  it('marks pending invitations apart from deactivated accounts and offers only resend for them', async () => {
    stubApi({ list: withPending });
    const { container } = renderPeople();
    const software = await screen.findByRole('list', { name: 'Software Development people' });
    const rowOf = (name: string) => within(software).getAllByRole('listitem').find((li) => within(li).queryByText(name)) ?? software;
    const pendingRow = rowOf('Pat Pending');
    const goneRow = rowOf('Dee Gone');
    expect(pendingRow).not.toBe(software);
    expect(goneRow).not.toBe(software);
    expect(within(pendingRow).getByText('Invitation pending')).toBeInTheDocument();
    expect(within(pendingRow).queryByText('Deactivated')).toBeNull();
    expect(within(goneRow).getByText('Dee Gone')).toBeInTheDocument();
    expect(within(goneRow).getByText('Deactivated')).toBeInTheDocument();
    expect(within(goneRow).getByRole('button', { name: 'Activate' })).toBeInTheDocument();
    await expectNoAxeViolations(container);
    const confirm = await openResend();
    expect(within(confirm).getByText(/previous link stops working/)).toBeInTheDocument();
    await expectNoAxeViolations(confirm);
  });

  it('resends with the row version, confirms acceptance and reloads People', async () => {
    const calls = stubApi({ list: withPending, write: () => delivery('accepted') });
    renderPeople();
    const confirm = await openResend();
    const before = usersFetches(calls);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Resend invitation' }));
    expect(await screen.findByText('Invitation resent')).toBeInTheDocument();
    expect(screen.getByText(/address registered for Pat Pending.*previous link no longer works/)).toBeInTheDocument();
    const write = calls.find((c) => c.method === 'POST');
    expect(write?.path).toBe('/users/p1/resend-invite');
    expect(write?.body).toEqual({ expectedVersion: 3 });
    await waitFor(() => expect(confirm).not.toBeInTheDocument());
    await waitFor(() => expect(usersFetches(calls)).toBeGreaterThan(before));
  });

  it('a manual resend shows the new link; an unconfirmed one keeps it copyable', async () => {
    let next = 'manual';
    stubApi({ list: withPending, write: () => delivery(next) });
    renderPeople();
    fireEvent.click(within(await openResend()).getByRole('button', { name: 'Resend invitation' }));
    const manual = await screen.findByRole('dialog', { name: 'New invitation link for Pat Pending' });
    expect(within(manual).getByText(/previous link no longer works/)).toBeInTheDocument();
    fireEvent.click(within(manual).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(manual).not.toBeInTheDocument());

    next = 'unconfirmed';
    fireEvent.click(within(await openResend()).getByRole('button', { name: 'Resend invitation' }));
    const unconfirmed = await screen.findByRole('dialog', { name: 'Email delivery not confirmed' });
    expect(within(unconfirmed).getByText(/A new invitation was created, but delivery/)).toBeInTheDocument();
    expect(within(unconfirmed).getByRole('button', { name: /Copy link/ })).toBeInTheDocument();
  });

  it.each([
    ['INVITE_NOT_PENDING', 'Invitation no longer pending'],
    ['STALE_VERSION', 'Pat Pending changed since this list loaded'],
  ])('409 %s closes the confirmation and reloads the row', async (code, title) => {
    const calls = stubApi({ list: withPending, write: () => apiError(409, code) });
    renderPeople();
    const confirm = await openResend();
    const before = usersFetches(calls);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Resend invitation' }));
    expect(await screen.findByText(title)).toBeInTheDocument();
    await waitFor(() => expect(confirm).not.toBeInTheDocument());
    await waitFor(() => expect(usersFetches(calls)).toBeGreaterThan(before));
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('a lost resend response reloads People before the CEO decides, and is not retried', async () => {
    const calls = stubApi({ list: withPending, write: () => new Response(null, { status: 599 }) });
    renderPeople();
    const confirm = await openResend();
    const before = usersFetches(calls);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Resend invitation' }));
    expect(await screen.findByText('Resend not confirmed')).toBeInTheDocument();
    await waitFor(() => expect(usersFetches(calls)).toBeGreaterThan(before));
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('a failed resend for another reason keeps the confirmation open', async () => {
    stubApi({ list: withPending, write: () => apiError(403, 'FORBIDDEN') });
    renderPeople();
    const confirm = await openResend();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Resend invitation' }));
    expect(await screen.findByText('Invitation not resent')).toBeInTheDocument();
    expect(confirm).toBeInTheDocument();
  });
});

describe('Password reset email (0.13.0, BE-AUTH-04)', () => {
  const delivery = (d: string) => json(200, { id: 'r1', token: 'reset-tok', expiresAt: Date.now() + 3.6e6, delivery: d });
  const usersFetches = (calls: Call[]) => calls.filter((c) => c.method === 'GET' && c.path === '/users').length;

  async function openReset() {
    const software = await screen.findByRole('list', { name: 'Software Development people' });
    fireEvent.pointerDown(within(software).getByRole('button', { name: 'Actions for Sam Senior' }), { button: 0, ctrlKey: false });
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByRole('menuitem', { name: /Create password reset link/ })).toBeNull();
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Send password reset email/ }));
    return screen.findByRole('alertdialog', { name: 'Send a password reset email to Sam Senior?' });
  }

  it('accepted: confirms by name, shows no link, sends the row version and reloads People (axe clean)', async () => {
    const calls = stubApi({ write: () => delivery('accepted') });
    renderPeople();
    const confirm = await openReset();
    expect(within(confirm).getByText(/any earlier reset link stops working/)).toBeInTheDocument();
    await expectNoAxeViolations(confirm);
    const before = usersFetches(calls);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Send reset email' }));
    expect(await screen.findByText(/Gmail accepted the password reset email for Sam Senior\./)).toBeInTheDocument();
    expect(screen.queryByText(/reset-tok/)).toBeNull(); // the one-time link never appears in a success message
    const write = calls.find((c) => c.method === 'POST');
    expect(write?.path).toBe('/users/s1/password-reset');
    expect(write?.body).toEqual({ expectedVersion: 1 });
    await waitFor(() => expect(usersFetches(calls)).toBeGreaterThan(before));
  });

  it('unconfirmed: says the reset was created and keeps the link copyable; manual shows the sharing dialog', async () => {
    let next = 'unconfirmed';
    stubApi({ write: () => delivery(next) });
    renderPeople();
    fireEvent.click(within(await openReset()).getByRole('button', { name: 'Send reset email' }));
    const unconfirmed = await screen.findByRole('dialog', { name: 'Email delivery not confirmed' });
    expect(within(unconfirmed).getByText(/The password reset was created, but delivery of the email/)).toBeInTheDocument();
    expect(within(unconfirmed).getByRole('button', { name: /Copy link/ })).toBeInTheDocument();
    fireEvent.click(within(unconfirmed).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(unconfirmed).not.toBeInTheDocument());

    next = 'manual';
    fireEvent.click(within(await openReset()).getByRole('button', { name: 'Send reset email' }));
    const manual = await screen.findByRole('dialog', { name: 'Password reset link for Sam Senior' });
    expect(within(manual).getByText(/\/redeem\?token=reset-tok/)).toBeInTheDocument();
  });

  it('a stale row closes the confirmation, reloads People and asks for a new explicit action', async () => {
    const calls = stubApi({ write: () => apiError(409, 'STALE_VERSION') });
    renderPeople();
    const confirm = await openReset();
    const before = usersFetches(calls);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Send reset email' }));
    expect(await screen.findByText('Sam Senior changed since this list loaded')).toBeInTheDocument();
    expect(screen.getByText(/choose the action again/)).toBeInTheDocument();
    await waitFor(() => expect(confirm).not.toBeInTheDocument());
    await waitFor(() => expect(usersFetches(calls)).toBeGreaterThan(before));
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('429 honours Retry-After: the three account-link actions are disabled for that long', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      stubApi({ write: () => new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'x', details: [] }, requestId: 'r' }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '20' } }) });
      renderPeople();
      fireEvent.click(within(await openReset()).getByRole('button', { name: 'Send reset email' }));
      expect(await screen.findByText('Wait 20 seconds before sending another invitation or reset.')).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

      const software = await screen.findByRole('list', { name: 'Software Development people' });
      fireEvent.pointerDown(within(software).getByRole('button', { name: 'Actions for Sam Senior' }), { button: 0, ctrlKey: false });
      expect(await screen.findByRole('menuitem', { name: /Send password reset email/ })).toHaveAttribute('aria-disabled', 'true');
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
      fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
      expect(within(await screen.findByRole('dialog', { name: 'Invite a person' })).getByRole('button', { name: 'Create invitation' })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
      fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
      expect(within(await screen.findByRole('dialog', { name: 'Invite a person' })).getByRole('button', { name: 'Create invitation' })).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('CEO resets another person\'s two-factor (0.16.0)', () => {
  const enrolled = (domain: string | null) =>
    domain === 'software'
      ? [user({ id: 's1', name: 'Sam Senior', role: 'senior', domain: 'software', mfaEnrolled: true, version: 4 }), user({ id: 's2', name: 'Nia Noauth', role: 'junior', domain: 'software', mfaEnrolled: false })]
      : domain === 'organization'
        ? [user({ id: 'ceo', name: 'Cara CEO', role: 'ceo', domain: 'organization', mfaEnrolled: true }), user({ id: 'c2', name: 'Cleo CEO', role: 'ceo', domain: 'organization', mfaEnrolled: true })]
        : (PEOPLE[domain ?? ''] ?? []);

  async function openMenu(listName: string, person: string) {
    const list = await screen.findByRole('list', { name: listName });
    fireEvent.pointerDown(within(list).getByRole('button', { name: `Actions for ${person}` }), { button: 0, ctrlKey: false });
    return screen.findByRole('menu');
  }

  it('offers Reset two-factor for enrolled people; whether a CEO account qualifies is the server\'s call (no role codes)', async () => {
    stubApi({ list: enrolled });
    renderPeople();
    expect(within(await openMenu('Software Development people', 'Sam Senior')).getByRole('menuitem', { name: /Reset two-factor/ })).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(within(await openMenu('Software Development people', 'Nia Noauth')).queryByRole('menuitem', { name: /Reset two-factor/ })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    // Offered for a CEO row too: the server answers 409 CEO_FACTOR with its own copy, never a local role check.
    expect(within(await openMenu('Organization people', 'Cleo CEO')).getByRole('menuitem', { name: /Reset two-factor/ })).toBeInTheDocument();
  });

  it('asks for the CEO password, shows a wrong password on the field, then sends the row version (axe clean)', async () => {
    let answer = apiError(403, 'FORBIDDEN');
    const calls = stubApi({ list: enrolled, write: () => answer });
    renderPeople();
    fireEvent.click(within(await openMenu('Software Development people', 'Sam Senior')).getByRole('menuitem', { name: /Reset two-factor/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Reset two-factor for Sam Senior?' });
    await expectNoAxeViolations(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reset two-factor' }));
    expect(await within(dialog).findByText('Enter your password to confirm.')).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    fireEvent.change(within(dialog).getByLabelText('Your password'), { target: { value: 'wrong one' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reset two-factor' }));
    expect(await within(dialog).findByText('Your password is incorrect.')).toBeInTheDocument();
    answer = json(200, user({ id: 's1', name: 'Sam Senior', role: 'senior', domain: 'software', mfaEnrolled: false, version: 5 }));
    fireEvent.change(within(dialog).getByLabelText('Your password'), { target: { value: 'ceo password 1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reset two-factor' }));
    expect(await screen.findByText('Two-factor reset')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Reset two-factor for Sam Senior?' })).toBeNull());
    const write = calls.filter((c) => c.method === 'POST').at(-1);
    expect(write?.path).toBe('/users/s1/mfa-reset');
    expect(write?.body).toEqual({ expectedVersion: 4, password: 'ceo password 1' });
  });
});

describe('Bug Reporter accounts (0.20.0)', () => {
  it('inviting a Bug Reporter hides and clears the specialty and sends none', async () => {
    const calls = stubApi({ write: () => json(200, { id: 'n3', token: 't', expiresAt: Date.now() + 1e6, delivery: 'manual' }) });
    renderPeople();
    fireEvent.click(await screen.findByRole('button', { name: 'Invite' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite a person' });
    await choose(picker(dialog, 'Role'), 'Senior Developer');
    await choose(picker(dialog, 'Primary specialty'), 'Backend');
    await choose(picker(dialog, 'Role'), 'Bug Reporter');
    expect(queryPicker(dialog, 'Primary specialty')).toBeNull();
    expect(within(dialog).getByText(/Bug Reporter has no specialty and never receives assigned work/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: 'Rae Reporter' } });
    fireEvent.change(within(dialog).getByLabelText(/^Email/), { target: { value: 'rae@example.test' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create invitation' }));
    await screen.findByRole('dialog', { name: 'Invitation link' });
    expect(calls.find((c) => c.path === '/users/invite')?.body).toEqual({ name: 'Rae Reporter', email: 'rae@example.test', domain: 'software', role: 'bug_reporter' });
  });

  it('a reporter row offers no specialty; a role change explains memberships and shows REMOVE_MEMBERSHIP_FIRST', async () => {
    stubApi({
      list: (domain) => (domain === 'software' ? [user({ id: 'b1', name: 'Rae Reporter', role: 'bug_reporter', domain: 'software', version: 2 })] : (PEOPLE[domain ?? ''] ?? [])),
      write: () => apiError(409, 'REMOVE_MEMBERSHIP_FIRST'),
    });
    renderPeople();
    const software = await screen.findByRole('list', { name: 'Software Development people' });
    expect(within(software).getByText('Bug Reporter')).toBeInTheDocument();
    fireEvent.pointerDown(within(software).getByRole('button', { name: 'Actions for Rae Reporter' }), { button: 0, ctrlKey: false });
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByRole('menuitem', { name: /specialty/i })).toBeNull();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Junior Developer' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Make Rae Reporter Junior Developer?' });
    expect(within(confirm).getByText(/Remove them from every active project first/)).toBeInTheDocument();
    fireEvent.click(within(confirm).getByRole('button', { name: /Change role|Confirm|Make/ }));
    expect(await screen.findByText(/Remove them from every active project, then change the role/)).toBeInTheDocument();
  });
});
