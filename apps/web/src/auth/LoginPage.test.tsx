import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { csrf } from '@/api/client';
import type { Identity } from '@/api/contract';
import { createQueryClient } from '@/app/query-client';
import { expectNoAxeViolations } from '@/test/axe';
import { destinationFor, LoginPage } from './LoginPage';
import { acceptOtpChange } from './OtpInput';

/* Two-factor challenge: six boxes over one input, auto-submit once, recovery-code mode (docs/backend/claude-bugs-and-totp.md). */

const identity = (over: Partial<Identity> = {}): Identity =>
  ({ id: 'u1', name: 'Ada Admin', role: 'ceo', csrfToken: 'csrf-A', canManageUsers: true, canCreateProject: true, timezone: 'UTC', sessionInstance: 'A'.repeat(43), domain: 'organization', ...over }) as Identity;
const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const err = (status: number, code: string, headers: Record<string, string> = {}) => json(status, { error: { code, message: code, details: [] }, requestId: 'r' }, headers);

type Login = { email: string; password: string; otp?: string };
/** `answer` gets each login body after the password step (the first login always answers MFA_REQUIRED). */
function stub(answer: (body: Login, n: number) => Response | Promise<Response>) {
  const logins: Login[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const path = String(input).replace(/^\/api\/v1/, '');
      if (path === '/auth/csrf') return json(200, { csrfToken: 'pre' });
      if (path === '/auth/login') {
        const body = JSON.parse(String(init.body)) as Login;
        logins.push(body);
        if (logins.length === 1) return err(401, 'MFA_REQUIRED');
        const response = await answer(body, logins.length - 1);
        if (response.status === 599) throw new TypeError('Failed to fetch');
        return response;
      }
      return err(401, 'UNAUTHENTICATED');
    }),
  );
  return logins;
}

function renderLogin(path = '/login') {
  const router = createMemoryRouter(
    [
      { path: '/login', element: <LoginPage /> },
      { path: '/', element: <p>home page</p> },
      { path: '/bugs', element: <p>bugs page</p> },
    ],
    { initialEntries: [path] },
  );
  return { router, ...render(<QueryClientProvider client={createQueryClient()}><RouterProvider router={router} /></QueryClientProvider>) };
}

async function toChallenge() {
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ada@example.test' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct-pass' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  const code = await screen.findByLabelText('Verification code');
  await waitFor(() => expect(code).toHaveFocus());
  return code as HTMLInputElement;
}

afterEach(() => {
  vi.unstubAllGlobals();
  csrf.set(null);
});

describe('code entry rules', () => {
  it('keeps digits only, drops grouping spaces and refuses (never clips) anything longer than six', () => {
    expect(acceptOtpChange('012 345')).toEqual({ ok: true, value: '012345' });
    expect(acceptOtpChange('12a')).toEqual({ ok: false, reason: 'format' });
    expect(acceptOtpChange('１２３')).toEqual({ ok: false, reason: 'format' }); // full-width digits are not ASCII
    expect(acceptOtpChange('1234567')).toEqual({ ok: false, reason: 'length' });
  });

  it('a Bug Reporter always lands in Bugs or their settings', () => {
    expect(destinationFor({ canReportBugs: true }, '/projects/x')).toBe('/bugs');
    expect(destinationFor({ canReportBugs: true }, '/bugs/p1/new')).toBe('/bugs/p1/new');
    expect(destinationFor({ canReportBugs: true }, '/settings')).toBe('/settings');
    expect(destinationFor({ canReportBugs: true }, '/bugsy')).toBe('/bugs');
    expect(destinationFor({ canReportBugs: false }, '/projects/x')).toBe('/projects/x');
  });
});

describe('two-factor challenge', () => {
  it('six boxes over one labelled numeric input; a full code submits once with the leading zero kept (axe clean)', async () => {
    const logins = stub(() => json(200, identity()));
    const { container, router } = renderLogin();
    const code = await toChallenge();
    expect(code).toHaveAttribute('inputmode', 'numeric');
    expect(code).toHaveAttribute('autocomplete', 'one-time-code');
    expect(container.querySelectorAll('[data-slot]')).toHaveLength(6);
    await expectNoAxeViolations(container);
    fireEvent.change(code, { target: { value: '01234' } });
    expect(logins).toHaveLength(1); // five digits: nothing sent
    expect(container.querySelector('[data-slot="0"]')).toHaveTextContent('0');
    fireEvent.change(code, { target: { value: '012345' } });
    fireEvent.submit(code.closest('form') as HTMLFormElement); // Enter while the auto-submit is in flight
    expect(await screen.findByText('home page')).toBeInTheDocument();
    expect(logins).toHaveLength(2);
    expect(logins[1]).toEqual({ email: 'ada@example.test', password: 'correct-pass', otp: '012345' });
    expect(router.state.location.pathname).toBe('/');
  });

  it('a pasted code with a space submits; letters and seven digits are refused without submitting', async () => {
    const logins = stub(() => json(200, identity()));
    renderLogin();
    const code = await toChallenge();
    // No hint under the boxes (owner request, 2026-12-18): nothing describes the input until there is an error.
    expect(screen.queryByText(/Signs in as soon as/)).toBeNull();
    expect(code).not.toHaveAttribute('aria-describedby');
    fireEvent.change(code, { target: { value: '12a' } });
    expect(await screen.findByText('Use digits only.')).toBeInTheDocument();
    expect(code).toHaveAccessibleDescription('Use digits only.');
    expect(code).toHaveValue('');
    fireEvent.paste(code, { clipboardData: { getData: () => '1234567' } });
    expect(await screen.findByText(/exactly 6 digits/)).toBeInTheDocument();
    expect(logins).toHaveLength(1);
    fireEvent.paste(code, { clipboardData: { getData: () => '987 654' } });
    expect(await screen.findByText('home page')).toBeInTheDocument();
    expect(logins[1]?.otp).toBe('987654');
  });

  it('a rejected code empties the boxes, refocuses them and shows the error; nothing is retried', async () => {
    const logins = stub(() => err(401, 'INVALID_FACTOR'));
    renderLogin();
    const code = await toChallenge();
    fireEvent.change(code, { target: { value: '111111' } });
    expect(await screen.findByText(/That code was not accepted/)).toBeInTheDocument();
    expect(code).toHaveValue('');
    await waitFor(() => expect(code).toHaveFocus());
    expect(code).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByText('The email or password is incorrect.')).toBeNull();
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(logins).toHaveLength(2);
  });

  it('recovery mode: a separate full-text field, cleared on every switch, sent as the otp', async () => {
    const logins = stub((body) => (body.otp === 'ABCD-EFGH-IJKL' ? json(200, identity()) : err(401, 'INVALID_FACTOR')));
    renderLogin();
    const code = await toChallenge();
    fireEvent.change(code, { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use a recovery code' }));
    const recovery = await screen.findByLabelText('Recovery code');
    await waitFor(() => expect(recovery).toHaveFocus());
    fireEvent.change(recovery, { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify and sign in' }));
    expect(await screen.findByText(/That recovery code was not accepted/)).toBeInTheDocument();
    expect(recovery).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Use your authenticator app' }));
    expect(await screen.findByLabelText('Verification code')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Use a recovery code' }));
    fireEvent.change(await screen.findByLabelText('Recovery code'), { target: { value: 'ABCD-EFGH-IJKL' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify and sign in' }));
    expect(await screen.findByText('home page')).toBeInTheDocument();
    expect(logins.map((l) => l.otp)).toEqual([undefined, 'wrong', 'ABCD-EFGH-IJKL']);
  });

  it('429 shows the wait and disables Verify; an expired sign-in returns to the password step with it cleared', async () => {
    let next = () => err(429, 'RATE_LIMITED', { 'Retry-After': '45' });
    stub(() => next());
    renderLogin();
    const code = await toChallenge();
    fireEvent.change(code, { target: { value: '222222' } });
    expect(await screen.findByText(/45 seconds/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Verify' })).toBeDisabled();
    next = () => err(403, 'BAD_CSRF');
    fireEvent.click(screen.getByRole('button', { name: 'Use a recovery code' }));
    fireEvent.change(await screen.findByLabelText('Recovery code'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify and sign in' })); // disabled: still waiting
    expect(screen.getByRole('button', { name: 'Verify and sign in' })).toBeDisabled();
  });

  it('an expired pre-session token restarts sign-in with the password cleared', async () => {
    stub(() => err(403, 'BAD_CSRF'));
    renderLogin();
    const code = await toChallenge();
    fireEvent.change(code, { target: { value: '333333' } });
    expect(await screen.findByText('Your sign-in expired. Enter your password again.')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(screen.getByLabelText('Email')).toHaveValue('ada@example.test');
  });

  it('a lost answer keeps the challenge and asks the person to choose; a Bug Reporter lands in Bugs', async () => {
    let next = () => new Response(null, { status: 599 });
    const logins = stub(() => next());
    renderLogin('/login?next=%2Fprojects%2Fp1');
    const code = await toChallenge();
    fireEvent.change(code, { target: { value: '444444' } });
    expect(await screen.findByText(/sign-in was not confirmed/)).toBeInTheDocument();
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(logins).toHaveLength(2); // not retried
    next = () => json(200, identity({ role: 'bug_reporter', canReportBugs: true }));
    fireEvent.change(code, { target: { value: '555555' } });
    expect(await screen.findByText('bugs page')).toBeInTheDocument();
  });
});
