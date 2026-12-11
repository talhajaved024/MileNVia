import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { csrf } from '@/api/client';
import { qk } from '@/api/query-keys';
import { createQueryClient } from '@/app/query-client';
import { expectNoAxeViolations } from '@/test/axe';
import { toast } from '@/design-system/toast';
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

describe('Replace authenticator (contract 0.15.0)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    csrf.set(null);
  });

  /** Enrolled account; POST /auth/mfa/reset answers with `onReset`, /auth/mfa/confirm with recovery codes. */
  function stubEnrolled(onReset: (body: unknown) => Response) {
    const posts: { url: string; body: unknown; headers: Headers }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
        const url = String(input instanceof Request ? input.url : input);
        if (init.method === 'POST') {
          const body = JSON.parse(String(init.body));
          posts.push({ url, body, headers: new Headers(init.headers) });
          if (url.endsWith('/auth/mfa/reset')) return onReset(body);
          if (url.endsWith('/auth/mfa/confirm')) return json(200, { codes: Array.from({ length: 8 }, (_, i) => `code-${i}`) });
        }
        if (url.endsWith('/auth/mfa')) return json(200, { enrolled: true, recoveryCodesRemaining: 2 });
        if (url.endsWith('/auth/me')) return json(200, IDENTITY);
        return json(404, { error: { code: 'NOT_FOUND', message: 'not found', details: [] }, requestId: 'r' });
      }),
    );
    return posts;
  }

  function renderWithCodesPage() {
    const queryClient = createQueryClient();
    queryClient.setQueryData(qk.session(), IDENTITY);
    csrf.set(IDENTITY.csrfToken);
    const router = createMemoryRouter(
      [
        { path: '/settings', element: <SecuritySection /> },
        { path: '/mfa/recovery-codes', element: <p>recovery codes page</p> },
      ],
      { initialEntries: ['/settings'] },
    );
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    return router;
  }

  it('closing after the new QR code says nothing changed and sends no confirmation', async () => {
    const info = vi.spyOn(toast, 'info');
    const posts = stubEnrolled(() => json(200, { secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', expiresAt: Date.now() + 300000 }));
    renderWithCodesPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Replace authenticator' }));
    const dialog = await screen.findByRole('dialog', { name: 'Replace authenticator' });
    fireEvent.change(within(dialog).getByLabelText('Current password'), { target: { value: 'pw-1234567890' } });
    fireEvent.change(within(dialog).getByLabelText('Current code or recovery code'), { target: { value: '123456' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    await within(dialog).findByRole('img', { name: 'QR code for your authenticator app' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Replace authenticator' })).toBeNull());
    expect(info).toHaveBeenCalledWith('Nothing changed', 'Your current authenticator and recovery codes still work.');
    expect(posts.map((p) => p.url.replace(/^.*\/api\/v1/, ''))).toEqual(['/auth/mfa/reset']);
  });

  it('offers Reset instead of Set up once enrolled, and requires the current factor locally; axe clean', async () => {
    const posts = stubEnrolled(() => json(500, {}));
    renderWithCodesPage();
    expect(await screen.findByText(/2 recovery codes left\. Replace your authenticator to get new recovery codes\./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Set up' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Replace authenticator' }));
    const dialog = await screen.findByRole('dialog', { name: 'Replace authenticator' });
    fireEvent.change(within(dialog).getByLabelText('Current password'), { target: { value: 'pw-1234567890' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect((await within(dialog).findByRole('alert')).textContent).toMatch(/code from your current authenticator app, or one of your recovery codes/);
    expect(posts).toHaveLength(0);
    await expectNoAxeViolations(document.body);
  });

  it('keeps the dialog open with a clear message when the current code is rejected', async () => {
    stubEnrolled(() => apiError(403, 'INVALID_FACTOR'));
    renderWithCodesPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Replace authenticator' }));
    const dialog = await screen.findByRole('dialog', { name: 'Replace authenticator' });
    fireEvent.change(within(dialog).getByLabelText('Current password'), { target: { value: 'pw-1234567890' } });
    fireEvent.change(within(dialog).getByLabelText('Current code or recovery code'), { target: { value: '000000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect((await within(dialog).findByRole('alert')).textContent).toMatch(/That code was not accepted/);
    expect(within(dialog).getByLabelText('Current password')).toBeTruthy();
  });

  it('sends the password and current code, shows the new key, and confirms into the recovery-codes page', async () => {
    const posts = stubEnrolled(() => json(200, { secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', expiresAt: Date.now() + 300000 }));
    const router = renderWithCodesPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Replace authenticator' }));
    const dialog = await screen.findByRole('dialog', { name: 'Replace authenticator' });
    fireEvent.change(within(dialog).getByLabelText('Current password'), { target: { value: 'pw-1234567890' } });
    fireEvent.change(within(dialog).getByLabelText('Current code or recovery code'), { target: { value: ' 123456 ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(await within(dialog).findByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')).toBeTruthy();
    // The QR code (drawn locally) comes first; the typed key stays available for apps that cannot scan.
    expect(within(dialog).getByRole('img', { name: 'QR code for your authenticator app' })).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: 'Open in authenticator app' }).getAttribute('href')).toBe(
      'otpauth://totp/mile%26via%3AAda?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=mile%26via&algorithm=SHA1&digits=6&period=30',
    );
    expect(posts[0]?.url).toMatch(/\/auth\/mfa\/reset$/);
    expect(posts[0]?.body).toEqual({ password: 'pw-1234567890', otp: '123456' });
    expect(posts[0]?.headers.get('X-CSRF-Token')).toBe('tok-1');
    fireEvent.change(within(dialog).getByLabelText('6-digit code'), { target: { value: '654321' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/mfa/recovery-codes'));
    expect(posts[1]?.url).toMatch(/\/auth\/mfa\/confirm$/);
    expect(posts[1]?.body).toEqual({ otp: '654321' });
  });
});
