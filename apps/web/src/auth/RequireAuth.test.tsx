import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '@/app/query-client';
import { RequireAuth } from './RequireAuth';

function renderAt(path: string) {
  const router = createMemoryRouter(
    [
      { path: '/login', element: <p>login page</p> },
      { element: <RequireAuth />, children: [{ path: '/projects', element: <p>projects page</p> }] },
    ],
    { initialEntries: [path] },
  );
  render(
    <QueryClientProvider client={createQueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('RequireAuth', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('redirects to sign-in once on a bootstrap 401 (regression: no cancel/refetch loop)', async () => {
    const fetchMock = vi.fn(async () => json(401, { error: { code: 'UNAUTHENTICATED', message: 'unauthenticated', details: [] }, requestId: 'r' }));
    vi.stubGlobal('fetch', fetchMock);
    const router = renderAt('/projects?x=1');
    expect(await screen.findByText('login page')).toBeInTheDocument();
    expect(router.state.location.search).toBe('?next=%2Fprojects%3Fx%3D1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('renders the protected route for an authenticated identity', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(200, { id: 'u', name: 'Ada', role: 'ceo', csrfToken: 't', canManageUsers: true, canCreateProject: true, timezone: 'UTC' })));
    renderAt('/projects');
    expect(await screen.findByText('projects page')).toBeInTheDocument();
  });

  it('shows a retryable error state when the API is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Bad gateway', { status: 502 })));
    renderAt('/projects');
    expect(await screen.findByText('Cannot reach the server', {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Try again/ })).toBeInTheDocument();
  });
});
