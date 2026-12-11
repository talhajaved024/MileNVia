import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, Link, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { csrf } from '@/api/client';
import type { Identity } from '@/api/contract';
import { reloadSessionInstanceForTests, sessionInstance } from '@/api/session-instance';
import { createQueryClient } from '@/app/query-client';
import { LoginPage } from './LoginPage';
import { RequireAuth } from './RequireAuth';
import { useSessionWatch } from './session-watch';

/* Contract 0.13.0, BE-AUTH-04: one live session per account, seen from one browser tab. */

const M1 = 'A'.repeat(43);
const M2 = 'B'.repeat(43);
const NOTICE = 'You were signed out because your account was signed in somewhere else.';
const identity = (marker: string): Identity =>
  ({ id: 'u1', name: 'Ada Admin', role: 'ceo', csrfToken: `csrf-${marker.slice(0, 1)}`, canManageUsers: true, canCreateProject: true, timezone: 'UTC', sessionInstance: marker, domain: 'organization' }) as Identity;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const err = (status: number, code: string) => json(status, { error: { code, message: code, details: [] }, requestId: 'r' });

type Call = { method: string; path: string; marker: string | null; csrf: string | null };
function stub(handler: (c: Call) => Response) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    const call = { method: init.method ?? 'GET', path: String(input).replace(/^\/api\/v1/, ''), marker: headers.get('X-Session-Instance'), csrf: headers.get('X-CSRF-Token') };
    calls.push(call);
    return handler(call);
  }));
  return calls;
}

function Home() {
  useSessionWatch(false);
  return <main><p>home page</p><Link to="/login?reauth=1">sign in again</Link></main>;
}

function renderApp(path = '/home') {
  const router = createMemoryRouter(
    [
      { path: '/login', element: <LoginPage /> },
      { element: <RequireAuth />, children: [{ path: '/home', element: <Home /> }] },
    ],
    { initialEntries: [path] },
  );
  const queryClient = createQueryClient();
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return { router, queryClient };
}

const listen = () => {
  const messages: unknown[] = [];
  const ch = new BroadcastChannel('pm.session.v1');
  ch.onmessage = (e) => messages.push(e.data);
  return { messages, close: () => ch.close() };
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  csrf.set(null);
});

describe('tab binding on bootstrap', () => {
  it('a fresh tab adopts the session it finds, sending no marker on its first request', async () => {
    const calls = stub(() => json(200, identity(M1)));
    renderApp();
    expect(await screen.findByText('home page')).toBeInTheDocument();
    expect(calls[0]).toMatchObject({ path: '/auth/me', marker: null });
    expect(sessionInstance.get()).toBe(M1);
  });

  it('a refreshed tab reuses its stored marker for the very first protected request', async () => {
    sessionInstance.install(M1);
    reloadSessionInstanceForTests();
    const calls = stub(() => json(200, identity(M1)));
    renderApp();
    expect(await screen.findByText('home page')).toBeInTheDocument();
    expect(calls[0]).toMatchObject({ path: '/auth/me', marker: M1 });
  });

  it('SESSION_REPLACED at bootstrap shows the notice on sign-in, and the tab stays displaced after a refresh', async () => {
    sessionInstance.install(M1);
    const calls = stub(() => err(401, 'SESSION_REPLACED'));
    renderApp();
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(sessionInstance.isDisplaced()).toBe(true);
    expect(calls.some((c) => c.path === '/auth/logout')).toBe(false);
    reloadSessionInstanceForTests();
    expect(sessionInstance.isDisplaced()).toBe(true);
  });

  it('a displaced tab never adopts the newer session that shares its cookie', async () => {
    sessionInstance.markDisplaced();
    stub(() => json(200, identity(M2)));
    renderApp();
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(sessionInstance.get()).toBeNull();
  });

  it('ordinary expiry keeps the ordinary sign-in screen and forgets the marker', async () => {
    sessionInstance.install(M1);
    stub(() => err(401, 'UNAUTHENTICATED'));
    renderApp();
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(sessionInstance.get()).toBeNull();
  });
});

describe('explicit sign-in', () => {
  async function signIn(password = 'correct-pass') {
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ada@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  }

  it('from a displaced tab installs the new marker, clears the notice state and tells other tabs', async () => {
    sessionInstance.install(M1);
    sessionInstance.markDisplaced();
    const other = listen();
    let signedIn = false;
    stub((c) => {
      if (c.path === '/auth/csrf') return json(200, { csrfToken: 'pre' });
      if (c.path === '/auth/login') { signedIn = true; return json(200, identity(M2)); }
      return signedIn ? json(200, identity(M2)) : err(401, 'SESSION_REPLACED');
    });
    renderApp('/login?next=%2Fhome');
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    await signIn();
    expect(await screen.findByText('home page')).toBeInTheDocument();
    expect(sessionInstance.get()).toBe(M2);
    expect(sessionInstance.isDisplaced()).toBe(false);
    await waitFor(() => expect(other.messages).toContainEqual({ type: 'login' }));
    other.close();
  });

  it('a wrong verification code after a correct password is reported on the code, never as a wrong password', async () => {
    const otps: unknown[] = [];
    stub((c) => {
      if (c.path === '/auth/csrf') return json(200, { csrfToken: 'pre' });
      if (c.path === '/auth/login') return err(401, otps.push(c) === 1 ? 'MFA_REQUIRED' : 'INVALID_FACTOR');
      return err(401, 'UNAUTHENTICATED');
    });
    renderApp('/login');
    await signIn();
    fireEvent.change(await screen.findByLabelText('Verification code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify and sign in' }));
    expect(await screen.findByText('That code was not accepted. Try again or use a recovery code.')).toBeInTheDocument();
    expect(screen.queryByText('The email or password is incorrect.')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Two-factor verification' })).toBeInTheDocument();
  });

  it('"Sign in again" shows the form in a signed-in tab; a wrong password leaves that session working', async () => {
    const calls = stub((c) => {
      if (c.path === '/auth/csrf') return json(200, { csrfToken: 'pre' });
      if (c.path === '/auth/login') return err(401, 'UNAUTHENTICATED');
      return json(200, identity(M1));
    });
    const { router } = renderApp();
    expect(await screen.findByText('home page')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'sign in again' }));
    expect(await screen.findByText(/You are signed in as Ada Admin/)).toBeInTheDocument();
    await signIn('wrong-pass');
    expect(await screen.findByText('The email or password is incorrect.')).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/auth/login')?.csrf).toBe('pre');
    expect(csrf.get()).toBe('csrf-A'); // the session token survives the failed attempt
    expect(sessionInstance.get()).toBe(M1);
    await act(() => router.navigate('/home'));
    expect(await screen.findByText('home page')).toBeInTheDocument();
  });
});

describe('prompt detection while signed in', () => {
  it('rechecks on visibility and ends the tab with the notice when the server says it was replaced', async () => {
    let replaced = false;
    const calls = stub(() => (replaced ? err(401, 'SESSION_REPLACED') : json(200, identity(M1))));
    renderApp();
    expect(await screen.findByText('home page')).toBeInTheDocument();
    replaced = true;
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    // After the fresh-tab bootstrap (no marker), every check carries the adopted marker.
    expect(calls.filter((c) => c.path === '/auth/me').slice(1).map((c) => c.marker)).toEqual(expect.arrayContaining([M1]));
    expect(calls.filter((c) => c.path === '/auth/me').slice(1).every((c) => c.marker === M1)).toBe(true);
    expect(calls.some((c) => c.path === '/auth/logout')).toBe(false); // never logs out the winning session
    expect(csrf.get()).toBeNull();
  });

  it('a login broadcast from another tab triggers a check; the server alone decides', async () => {
    const calls = stub(() => json(200, identity(M1)));
    renderApp();
    expect(await screen.findByText('home page')).toBeInTheDocument();
    const before = calls.length;
    const other = new BroadcastChannel('pm.session.v1');
    other.postMessage({ type: 'login' });
    other.close();
    await waitFor(() => expect(calls.length).toBeGreaterThan(before));
    expect(calls.at(-1)).toMatchObject({ path: '/auth/me', marker: M1 });
    expect(screen.getByText('home page')).toBeInTheDocument(); // still the live session: nothing ended
  });

  it('a logout of this same session in another tab ends this tab with the ordinary sign-in screen', async () => {
    let loggedOut = false;
    stub((c) => (loggedOut && !c.marker ? err(401, 'UNAUTHENTICATED') : json(200, identity(M1))));
    renderApp();
    expect(await screen.findByText('home page')).toBeInTheDocument();
    loggedOut = true;
    const other = new BroadcastChannel('pm.session.v1');
    other.postMessage({ type: 'logout', marker: M1 });
    other.close();
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByText(NOTICE)).toBeNull();
  });

  it('polls /auth/me every 30 s while visible when no event stream covers the session', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const calls = stub(() => json(200, identity(M1)));
    renderApp();
    expect(await screen.findByText('home page')).toBeInTheDocument();
    const before = calls.filter((c) => c.path === '/auth/me').length;
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(calls.filter((c) => c.path === '/auth/me').length).toBe(before + 1);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(calls.filter((c) => c.path === '/auth/me').length).toBe(before + 2);
  });
});
