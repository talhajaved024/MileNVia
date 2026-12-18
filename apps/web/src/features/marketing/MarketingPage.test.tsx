import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { csrf } from '@/api/client';
import type { Identity, MarketingBrand, MarketingTask } from '@/api/contract';
import { qk } from '@/api/query-keys';
import { createQueryClient } from '@/app/query-client';
import { Toaster } from '@/design-system/toast';
import { TooltipProvider } from '@/design-system/tooltip';
import { expectNoAxeViolations } from '@/test/axe';
import { picker, pickerOptions } from '@/test/pickers';
import { CatalogProvider } from '@/test/catalog';
import { MarketingPage } from './MarketingPage';

const CONTRIBUTOR: Identity = {
  id: 'c1', name: 'Cara Contributor', role: 'marketing_contributor', csrfToken: 'tok', canManageUsers: false, canCreateProject: false,
  timezone: 'UTC', preferences: { theme: 'system', density: 'comfortable', reducedMotion: false } as unknown as Identity['preferences'], specialty: null,
  canAccessSoftware: false, canAccessMarketing: true, canManageMarketing: false, domain: 'marketing',
};
const BRAND: MarketingBrand = { id: 'b1', code: 'HC', name: 'Hope Club', manager: { id: 'm1', name: 'Mona Manager' }, version: 1, canManage: false };
const row = (over: Partial<MarketingTask>): MarketingTask => ({
  id: 't1', brandId: 'b1', taskCode: 'HC-001', title: 'Reel edit', description: '', assignedDate: null, deadline: null, progress: null,
  status: null, priority: null, completionDate: null, remarks: '', link: null, owners: [{ id: 'c1', name: 'Cara Contributor' }],
  assignedBy: { id: 'm1', name: 'Mona Manager' }, version: 2, canManage: false, canUpdateProgress: true, creatorId: 'm1', canDelete: false, ...over,
});
const BLANK = row({ id: 't1', taskCode: 'HC-001', title: 'Blank row' });
const ZERO = row({ id: 't2', taskCode: 'HC-002', title: 'Zero row', progress: 0, status: 'planned' });
const DONE90 = row({ id: 't3', taskCode: 'HC-003', title: 'Done at ninety', progress: 90, status: 'completed', link: 'https://drive.example.com/a' });

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const apiError = (status: number, code: string) => json(status, { error: { code, message: code.toLowerCase(), details: [] }, requestId: 'r' });
type Call = { method: string; path: string; body: Record<string, unknown> | undefined };

const queries: string[] = [];
function stubApi(opts: { task?: (id: string) => Response; patch?: (call: Call) => Response; del?: (call: Call) => Response; rows?: MarketingTask[] } = {}) {
  const calls: Call[] = [];
  const rows = opts.rows ?? [BLANK, ZERO, DONE90];
  queries.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input instanceof Request ? input.url : input), 'http://localhost');
      const call: Call = { method: init.method ?? 'GET', path: url.pathname.replace(/^\/api\/v1/, ''), body: init.body ? JSON.parse(String(init.body)) : undefined };
      calls.push(call);
      queries.push(`${call.path}${url.search}`);
      if (call.path === '/marketing/brands') return json(200, { items: [BRAND], hasMore: false, nextCursor: null });
      if (call.path === '/marketing/brands/b1/tasks') return json(200, { items: rows, hasMore: false, nextCursor: null });
      if (call.path === '/marketing/people') return json(200, { items: [{ id: 'c1', name: 'Cara Contributor' }], hasMore: false, nextCursor: null });
      const m = call.path.match(/^\/marketing\/tasks\/(.+)$/);
      if (m && call.method === 'GET') return opts.task?.(m[1] ?? '') ?? json(200, rows.find((t) => t.id === m[1]));
      if (m && call.method === 'PATCH' && opts.patch) return opts.patch(call);
      if (m && call.method === 'DELETE' && opts.del) return opts.del(call);
      return apiError(404, 'NOT_FOUND');
    }),
  );
  return calls;
}

function renderPage(path = '/marketing') {
  const queryClient = createQueryClient();
  queryClient.setQueryData(qk.session(), CONTRIBUTOR);
  csrf.set('tok');
  const router = createMemoryRouter([{ path: '/marketing', element: <MarketingPage /> }], { initialEntries: [path] });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <CatalogProvider>
      <TooltipProvider>
        <RouterProvider router={router} />
        <Toaster />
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

const cellsOf = (table: HTMLElement, code: string) => {
  const r = within(table).getByRole('rowheader', { name: new RegExp(code) }).closest('tr');
  if (!r) throw new Error(`no row ${code}`);
  return within(r).getAllByRole('cell').map((c) => c.textContent?.trim() ?? '');
};

describe('Brand tracker', () => {
  it('groups rows by brand, keeps blanks blank, shows 0% and Completed at 90% (axe clean)', async () => {
    stubApi();
    const { container } = renderPage();
    const section = await screen.findByRole('region', { name: 'Hope Club HC' });
    expect(within(section).getByText('Managed by Mona Manager')).toBeInTheDocument();
    const table = await within(section).findByRole('table');
    // Columns: title, description, assigned, deadline, progress, status, priority, assigned by, owners, completion, remarks, link.
    const blank = cellsOf(table, 'HC-001');
    expect(blank[4]).toBe('');
    expect(blank[5]).toBe('');
    expect(blank[3]).toBe('');
    expect(blank.join('|')).not.toMatch(/—|N\/A|0%/);
    expect(cellsOf(table, 'HC-002')[4]).toBe('0%');
    const done = cellsOf(table, 'HC-003');
    expect(done[4]).toBe('90%');
    expect(done[5]).toBe('Completed');
    expect(done[9]).toBe('');
    const link = within(table).getByRole('link', { name: /link for HC-003/ });
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    // A contributor cannot create brands or rows.
    expect(screen.queryByRole('button', { name: /New brand/ })).toBeNull();
    expect(within(section).queryByRole('button', { name: /Add task/ })).toBeNull();
    await expectNoAxeViolations(container);
  });

  it('lets an owner update progress fields only, sending just the edited field with expectedVersion', async () => {
    const calls = stubApi({ patch: (c) => json(200, { ...ZERO, ...c.body, version: 3 }) });
    renderPage('/marketing?task=t2');
    const sheet = await screen.findByRole('dialog');
    await within(sheet).findByRole('heading', { name: 'Zero row' });
    expect(within(sheet).queryByLabelText(/Task title/)).toBeNull();
    expect(within(sheet).queryByLabelText(/Deadline/)).toBeNull();
    // Owners cannot delete rows they did not create (canDelete false).
    expect(within(sheet).queryByRole('button', { name: /Delete/ })).toBeNull();
    // Seven statuses plus blank (contract 0.11.0).
    expect(await pickerOptions(picker(sheet, 'Status'))).toEqual(
      ['Not set', 'Planned', 'In Progress', 'In Review', 'Blocked', 'On Hold', 'Completed', 'Cancelled'],
    );
    fireEvent.change(within(sheet).getByLabelText(/Remarks/), { target: { value: 'Draft sent' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(calls.find((c) => c.method === 'PATCH')).toEqual({ method: 'PATCH', path: '/marketing/tasks/t2', body: { expectedVersion: 2, remarks: 'Draft sent' } });
    await expectNoAxeViolations(sheet);
  });

  it('keeps the person’s edits after a stale-version conflict', async () => {
    stubApi({ patch: () => apiError(409, 'STALE_VERSION') });
    renderPage('/marketing?task=t2');
    const sheet = await screen.findByRole('dialog');
    const progress = await within(sheet).findByLabelText(/Current progress/);
    fireEvent.change(progress, { target: { value: '55' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save changes' }));
    expect(await within(sheet).findByRole('alert')).toHaveTextContent(/Changed by someone else/);
    expect(within(sheet).getByLabelText(/Current progress/)).toHaveValue(55);
  });

  it('clears a deep link the person can no longer open (removed owner / transferred brand)', async () => {
    stubApi({ task: () => apiError(404, 'NOT_FOUND') });
    renderPage('/marketing?task=t9');
    const sheet = await screen.findByRole('dialog');
    expect(await within(sheet).findByText('This task is no longer available')).toBeInTheDocument();
  });

  it('lets the creator edit every field and delete after confirming with the code and title', async () => {
    const MINE = row({ id: 't4', taskCode: 'HC-004', title: 'My own row', canManage: true, canDelete: true, creatorId: 'c1', version: 5 });
    const calls = stubApi({ rows: [MINE], del: () => json(200, { ok: true }) });
    const { router } = renderPage('/marketing?task=t4');
    const sheet = await screen.findByRole('dialog');
    await within(sheet).findByLabelText(/Task title/);
    // Owner search on an existing row names it (forTask), so a creator who no longer manages the brand can pick owners.
    await waitFor(() => expect(queries.some((q) => q.startsWith('/marketing/people?') && q.includes('forTask=t4'))).toBe(true));
    fireEvent.click(within(sheet).getByRole('button', { name: /Delete/ }));
    const confirm = await screen.findByRole('alertdialog');
    expect(confirm).toHaveTextContent('Delete HC-004?');
    expect(confirm).toHaveTextContent('My own row');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete task' }));
    await waitFor(() => expect(router.state.location.search).toBe(''));
    expect(calls.find((c) => c.method === 'DELETE')).toEqual({ method: 'DELETE', path: '/marketing/tasks/t4', body: { expectedVersion: 5 } });
  });

  it('keeps the row open with a conflict message when the delete is stale', async () => {
    const MINE = row({ id: 't4', taskCode: 'HC-004', title: 'My own row', canManage: true, canDelete: true, creatorId: 'c1' });
    stubApi({ rows: [MINE], del: () => apiError(409, 'STALE_VERSION') });
    renderPage('/marketing?task=t4');
    const sheet = await screen.findByRole('dialog');
    fireEvent.click(await within(sheet).findByRole('button', { name: /Delete/ }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete task' }));
    expect(await within(sheet).findByRole('alert')).toHaveTextContent(/Changed by someone else/);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('blocks an invalid link before sending', async () => {
    const calls = stubApi({ patch: () => json(200, ZERO) });
    renderPage('/marketing?task=t2');
    const sheet = await screen.findByRole('dialog');
    fireEvent.change(await within(sheet).findByLabelText(/^Link/), { target: { value: 'javascript:alert(1)' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save changes' }));
    expect(await within(sheet).findByText(/starts with http:\/\/ or https:\/\//)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  });
});
