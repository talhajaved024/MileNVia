import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '@/app/query-client';
import { expectNoAxeViolations } from '@/test/axe';
import { ForgotPasswordPage } from './ForgotPasswordPage';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

type Post = { url: string; body: unknown; headers: Headers };
function stubApi(answer: () => Response) {
  const posts: Post[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith('/auth/csrf')) return json(200, { csrfToken: 'pre-token' });
      if (init.method === 'POST') {
        posts.push({ url, body: JSON.parse(String(init.body)), headers: new Headers(init.headers) });
        return answer();
      }
      return json(404, { error: { code: 'NOT_FOUND', message: 'not found', details: [] }, requestId: 'r' });
    }),
  );
  return posts;
}

function renderPage(state?: unknown) {
  const router = createMemoryRouter(
    [
      { path: '/forgot-password', element: <ForgotPasswordPage /> },
      { path: '/login', element: <p>sign-in page</p> },
    ],
    { initialEntries: [{ pathname: '/forgot-password', state }] },
  );
  render(
    <QueryClientProvider client={createQueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

afterEach(() => vi.unstubAllGlobals());

describe('Forgot password (contract 0.16.0)', () => {
  it('validates the address locally, then sends it with the pre-sign-in CSRF token and shows a neutral confirmation (axe clean)', async () => {
    const posts = stubApi(() => json(200, { ok: true }));
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Forgot your password?' })).toBeInTheDocument();
    await expectNoAxeViolations(document.body);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'not-an-email' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByText('Enter the email address you sign in with.')).toBeInTheDocument();
    expect(posts).toHaveLength(0);

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: '  ada@example.test ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    // The same words whether or not the address is registered.
    expect(screen.getByRole('status').textContent).toMatch(/If ada@example\.test belongs to an account, a link to reset its password is on its way\./);
    expect(posts[0]?.url).toMatch(/\/auth\/forgot-password$/);
    expect(posts[0]?.body).toEqual({ email: 'ada@example.test' });
    expect(posts[0]?.headers.get('X-CSRF-Token')).toBe('pre-token');
    await expectNoAxeViolations(document.body);
  });

  it('starts from the email typed on the sign-in page and leads back to it', async () => {
    stubApi(() => json(200, { ok: true }));
    const router = renderPage({ email: 'ada@example.test' });
    expect(await screen.findByLabelText('Email')).toHaveValue('ada@example.test');
    fireEvent.click(screen.getByRole('link', { name: 'Back to sign in' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
  });

  it('explains the rate limit and keeps the form', async () => {
    stubApi(() => json(429, { error: { code: 'LIMIT', message: 'limit', details: [] }, requestId: 'r' }));
    renderPage();
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ada@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many requests from this network.');
    expect(screen.getByRole('button', { name: 'Send reset link' })).toBeInTheDocument();
  });
});
