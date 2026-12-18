import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { csrf } from '@/api/client';
import type { Identity, TaskAnalytics } from '@/api/contract';
import { qk } from '@/api/query-keys';
import { createQueryClient } from '@/app/query-client';
import { TooltipProvider } from '@/design-system/tooltip';
import { expectNoAxeViolations } from '@/test/axe';
import { CatalogProvider } from '@/test/catalog';
import { MarketingAnalyticsPage, SoftwareAnalyticsPage } from './AnalyticsPage';

const base = {
  csrfToken: 'tok', canCreateProject: false, timezone: 'UTC', specialty: null,
  preferences: { theme: 'system', density: 'comfortable', reducedMotion: false } as unknown as Identity['preferences'],
};
const CEO: Identity = { ...base, id: 'ceo', name: 'Cleo CEO', role: 'ceo', domain: 'organization', canManageUsers: true, canAccessSoftware: true, canAccessMarketing: true, canManageMarketing: true, canOverseeMarketing: true };
const CONTRIBUTOR: Identity = { ...base, id: 'c1', name: 'Cara Contributor', role: 'marketing_contributor', domain: 'marketing', canManageUsers: false, canAccessSoftware: false, canAccessMarketing: true, canManageMarketing: false, canOverseeMarketing: false };

const SOFTWARE: TaskAnalytics = {
  items: [
    { userId: 'u1', name: 'Ada Lead', total: 3, byStatus: [{ status: 'active', count: 2 }, { status: 'done', count: 1 }] },
    { userId: 'u2', name: 'Ben Junior', total: 1, byStatus: [{ status: 'review', count: 1 }] },
  ],
  hasMore: false, nextCursor: null,
  byStatus: [{ status: 'active', count: 2 }, { status: 'done', count: 1 }, { status: 'review', count: 1 }, { status: 'todo', count: 2 }],
  total: 6, unassigned: 2,
};
// One task shared by two owners: counted once overall (total 2), once per owner in the bars.
const MARKETING: TaskAnalytics = {
  items: [
    { userId: 'c1', name: 'Cara Contributor', total: 1, byStatus: [{ status: 'in_review', count: 1 }] },
    { userId: 'c2', name: 'Dev Contributor', total: 1, byStatus: [{ status: 'in_review', count: 1 }] },
  ],
  hasMore: false, nextCursor: null,
  byStatus: [{ status: 'in_review', count: 1 }, { status: 'unspecified', count: 1 }],
  total: 2, unassigned: 1,
};

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

function stub(routes: Record<string, (search: URLSearchParams) => TaskAnalytics>) {
  const seen: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input instanceof Request ? input.url : input), 'http://localhost');
      const path = url.pathname.replace(/^\/api\/v1/, '');
      seen.push(`${path}${url.search}`);
      const handler = routes[path];
      return handler ? json(handler(url.searchParams)) : new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
    }),
  );
  return seen;
}

function renderAt(path: string, identity: Identity) {
  const queryClient = createQueryClient();
  queryClient.setQueryData(qk.session(), identity);
  csrf.set('tok');
  const router = createMemoryRouter(
    [
      { path: '/analytics', element: <SoftwareAnalyticsPage /> },
      { path: '/marketing/analytics', element: <MarketingAnalyticsPage /> },
    ],
    { initialEntries: [path] },
  );
  const result = render(
    <QueryClientProvider client={queryClient}>
      <CatalogProvider>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
      </CatalogProvider>
    </QueryClientProvider>,
  );
  return { ...result, router };
}

afterEach(() => {
  vi.unstubAllGlobals();
  csrf.set(null);
});

const statValue = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling?.textContent;

describe('Analytics (0.11.0)', () => {
  it('shows software status totals, the doughnut and per-person bars, and switches workspace for the CEO (axe clean)', async () => {
    const seen = stub({ '/analytics/software': () => SOFTWARE, '/marketing/analytics': () => MARKETING });
    const { container, router } = renderAt('/analytics', CEO);
    const chart = await screen.findByRole('img', { name: /Tasks by status: 6 tasks/ });
    expect(chart.getAttribute('aria-label')).toBe('Tasks by status: 6 tasks; To Do 2, In Progress 2, In Review 1, Done 1');
    expect(statValue('Tasks')).toBe('6');
    expect(statValue('Unassigned')).toBe('2');
    const bars = screen.getByRole('list', { name: 'Tasks per person by status' });
    const ada = within(bars).getByText('Ada Lead').closest('li');
    expect(ada).toHaveTextContent('2 In Progress, 1 Done');
    expect(seen).toContain('/analytics/software?limit=25');
    await expectNoAxeViolations(container);

    const nav = screen.getByRole('navigation', { name: 'Analytics workspace' });
    expect(within(nav).getByRole('link', { name: 'Software' })).toHaveAttribute('aria-current', 'page');
    fireEvent.click(within(nav).getByRole('link', { name: 'Marketing' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/marketing/analytics'));
    // Marketing: a blank status is "No status"; the shared task counts once overall and once per owner.
    const marketing = await screen.findByRole('img', { name: /Tasks by status: 2 tasks/ });
    expect(marketing.getAttribute('aria-label')).toBe('Tasks by status: 2 tasks; In Review 1, No status 1');
    expect(screen.getByText(/counts once in the overview and once for each owner/)).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Tasks per person by status' })).getAllByRole('listitem')).toHaveLength(2);
  });

  it('pages people with the cursor and takes totals from the newest page', async () => {
    const seen = stub({
      '/analytics/software': (q) =>
        q.get('cursor') === 'p2'
          ? { ...SOFTWARE, items: [{ userId: 'u3', name: 'Cy Senior', total: 1, byStatus: [{ status: 'todo', count: 1 }] }], total: 7 }
          : { ...SOFTWARE, hasMore: true, nextCursor: 'p2' },
    });
    renderAt('/analytics', CEO);
    const bars = await screen.findByRole('list', { name: 'Tasks per person by status' });
    expect(statValue('Tasks')).toBe('6');
    fireEvent.click(screen.getByRole('button', { name: 'More people' }));
    expect(await within(bars).findByText('Cy Senior')).toBeInTheDocument();
    expect(seen).toContain('/analytics/software?limit=25&cursor=p2');
    expect(within(bars).getByText('Ada Lead')).toBeInTheDocument();
    expect(statValue('Tasks')).toBe('7');
  });

  it('shows a contributor their own work without a workspace switch', async () => {
    stub({ '/marketing/analytics': () => ({ ...MARKETING, items: MARKETING.items.slice(0, 1), total: 1, unassigned: 0, byStatus: [{ status: 'in_review', count: 1 }] }) });
    renderAt('/marketing/analytics', CONTRIBUTOR);
    expect(await screen.findByRole('heading', { name: 'Your work' })).toBeInTheDocument();
    // The personal wording follows the server-scoped rows (only their own), not a role code.
    expect(screen.getByText(/marketing tasks you can see/)).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Analytics workspace' })).toBeNull();
  });

  it('has an empty state and keeps unknown statuses instead of dropping them', async () => {
    stub({ '/analytics/software': () => ({ items: [], hasMore: false, nextCursor: null, byStatus: [], total: 0, unassigned: 0 }) });
    const first = renderAt('/analytics', CEO);
    expect(await screen.findByText('No tasks to chart yet')).toBeInTheDocument();
    first.unmount();

    stub({ '/analytics/software': () => ({ items: [], hasMore: false, nextCursor: null, byStatus: [{ status: 'triage', count: 1 }], total: 1, unassigned: 1 }) });
    renderAt('/analytics', CEO);
    expect(await screen.findByRole('img', { name: 'Tasks by status: 1 task; triage 1' })).toBeInTheDocument();
    expect(screen.getByText('No assigned work')).toBeInTheDocument();
  });
});
