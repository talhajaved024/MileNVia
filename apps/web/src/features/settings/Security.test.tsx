import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { csrf } from '@/api/client';
import { qk } from '@/api/query-keys';
import { createQueryClient } from '@/app/query-client';
import { expectNoAxeViolations } from '@/test/axe';
import { SecuritySection } from './Security';

const IDENTITY = { id: 'u1', name: 'Ada', role: 'junior', csrfToken: 'tok-1', canManageUsers: false, canCreateProject: false, timezone: 'UTC' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const apiError = (status: number, code: string) => json(status, { error: { code, message: code.toLowerCase(), details: [] }, requestId: 'r' });

/** Routes GET /auth/me and /auth/mfa to fixed answers; POST /auth/password to `onPassword`. */
function stubApi(onPassword: (init: RequestInit) => Response) {
  const calls: RequestInit[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith('/auth/password')) {
        calls.push(init);
        return onPassword(init);
      }
      if (url.endsWith('/auth/mfa')) return json(200, { enrolled: false, recoveryCodesRemaining: 0 });
      if (url.endsWith('/auth/me')) return json(200, IDENTITY);
      return json(404, { error: { code: 'NOT_FOUND', message: 'not found', details: [] }, requestId: 'r' });
    }),
  );
  return calls;
}

function renderSecurity() {
  const queryClient = createQueryClient();
  queryClient.setQueryData(qk.session(), IDENTITY);
  csrf.set(IDENTITY.csrfToken);
  const router = createMemoryRouter(
    [
      { path: '/settings', element: <SecuritySection /> },
      { path: '/login', element: <p>login page</p> },
    ],
    { initialEntries: ['/settings'] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, queryClient };
}

async function openDialog() {
  fireEvent.click(await screen.findByRole('button', { name: 'Change password' }));
  return screen.findByRole('dialog', { name: 'Change password' });
}

function fill(dialog: HTMLElement, values: { current?: string; next?: string; confirm?: string }) {
  if (values.current !== undefined) fireEvent.change(within(dialog).getByLabelText('Current password'), { target: { value: values.current } });
  if (values.next !== undefined) fireEvent.change(within(dialog).getByLabelText('New password'), { target: { value: values.next } });
  if (values.confirm !== undefined) fireEvent.change(within(dialog).getByLabelText('Confirm new password'), { target: { value: values.confirm } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Change password' }));
}

describe('Change password', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    csrf.set(null);
  });

  it('validates locally (length, match, different) without calling the API, and is axe clean', async () => {
    const calls = stubApi(() => json(200, { ok: true }));
    renderSecurity();
    const dialog = await openDialog();
    await expectNoAxeViolations(dialog);

    fill(dialog, { current: '', next: 'short', confirm: 'short' });
    expect(within(dialog).getByText('Enter your current password.')).toBeInTheDocument();
    expect(within(dialog).getByText('Use at least 10 characters.')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('New password')).toHaveAttribute('aria-invalid', 'true');

    fill(dialog, { current: 'old password 1234', next: 'brand new password 99', confirm: 'brand new password 98' });
    expect(within(dialog).getByText('The passwords do not match.')).toBeInTheDocument();

    fill(dialog, { next: 'old password 1234', confirm: 'old password 1234' });
    expect(within(dialog).getByText('Choose a password different from your current one.')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('shows INVALID_CURRENT_PASSWORD on the current-password field and stays signed in', async () => {
    stubApi(() => apiError(403, 'INVALID_CURRENT_PASSWORD'));
    const { router, queryClient } = renderSecurity();
    const dialog = await openDialog();
    fill(dialog, { current: 'wrong password', next: 'brand new password 99', confirm: 'brand new password 99' });
    expect(await within(dialog).findByText('The current password is incorrect.')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Current password')).toHaveAttribute('aria-invalid', 'true');
    expect(router.state.location.pathname).toBe('/settings');
    expect(queryClient.getQueryData(qk.session())).toEqual(IDENTITY);
  });

  it('maps PASSWORD_UNCHANGED to the new-password field', async () => {
    stubApi(() => apiError(400, 'PASSWORD_UNCHANGED'));
    renderSecurity();
    const dialog = await openDialog();
    fill(dialog, { current: 'old password 1234', next: 'old password 12345', confirm: 'old password 12345' });
    expect(await within(dialog).findByText('Choose a password different from your current one.')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('New password')).toHaveAttribute('aria-invalid', 'true');
  });

  it('sends the passwords verbatim with the CSRF token, then signs out locally and confirms on sign-in', async () => {
    const calls = stubApi(() => json(200, { ok: true }));
    const { router, queryClient } = renderSecurity();
    const dialog = await openDialog();
    const next = '  spaced  new password  ';
    fill(dialog, { current: ' old pw ', next, confirm: next });

    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.search).toBe('?notice=password-changed');
    expect(calls).toHaveLength(1);
    expect(JSON.parse(String(calls[0]?.body))).toEqual({ currentPassword: ' old pw ', newPassword: next });
    expect(new Headers(calls[0]?.headers).get('X-CSRF-Token')).toBe('tok-1');
    expect(queryClient.getQueryData(qk.session())).toBeNull();
    expect(csrf.get()).toBeNull();
  });
});
