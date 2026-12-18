import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { csrf } from '@/api/client';
import type { MarketingNotification, Notification } from '@/api/contract';
import { createQueryClient } from '@/app/query-client';
import { TooltipProvider } from '@/design-system/tooltip';
import { expectNoAxeViolations } from '@/test/axe';
import { CatalogProvider, TEST_CATALOG, testCatalog } from '@/test/catalog';
import { actorLabel, describeMarketingEvent, NotificationsMenu } from './NotificationsMenu';

const TASK_ID = '11111111-1111-4111-8111-111111111111';
const MOVE: Notification = { id: '22222222-2222-4222-8222-222222222222', taskId: TASK_ID, type: 'move', actorName: 'Sam Rivera', createdAt: Date.now() - 60_000, read: false };
const COMMENT: Notification = { id: '33333333-3333-4333-8333-333333333333', taskId: TASK_ID, type: 'comment', actorName: 'Ana <b>Lee</b>', createdAt: Date.now() - 120_000, read: true };

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function stubApi(items: Notification[]) {
  const writes: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input instanceof Request ? input.url : input), 'http://localhost');
      if ((init.method ?? 'GET') !== 'GET') {
        writes.push(`${init.method} ${url.pathname}`);
        return json(200, { ok: true });
      }
      if (url.pathname.endsWith('/notifications')) return json(200, { items, hasMore: false, nextCursor: null });
      if (url.pathname.endsWith(`/tasks/${TASK_ID}`)) return json(200, { id: TASK_ID, projectKey: 'APP', number: 7, title: 'Ship the board' });
      return json(404, { error: { code: 'NOT_FOUND', message: 'not found', details: [] }, requestId: 'r' });
    }),
  );
  return writes;
}

function renderMenu() {
  csrf.set('tok');
  render(
    <QueryClientProvider client={createQueryClient()}>
      <CatalogProvider>
      <TooltipProvider>
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<NotificationsMenu />} />
          <Route path="/tasks/:id" element={<p>Task page</p>} />
        </Routes>
      </MemoryRouter>
      </TooltipProvider>
      </CatalogProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  csrf.set(null);
});

describe('NotificationsMenu (contract 0.8.1 actorName)', () => {
  it('prefixes each event with the actor name, followed by the task detail', async () => {
    stubApi([MOVE, COMMENT]);
    renderMenu();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    const dialog = await screen.findByRole('dialog');
    // Name first, then the event, the unread marker and the task detail (jsdom drops the space before "(unread)").
    const move = await within(dialog).findByRole('button', { name: /^Sam Rivera moved the task\s*\(unread\)\s*APP-7 Ship the board/ });
    expect(move).toBeInTheDocument();
    // Rendered as text, never as markup.
    expect(within(dialog).getByRole('button', { name: /^Ana <b>Lee<\/b> commented/ })).toBeInTheDocument();
    expect(dialog.querySelector('b')).toBeNull();
    await expectNoAxeViolations(dialog);
  });

  it('opening an item marks it read and navigates to the task', async () => {
    const writes = stubApi([MOVE]);
    renderMenu();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Sam Rivera moved the task/ }));
    expect(await screen.findByText('Task page')).toBeInTheDocument();
    await waitFor(() => expect(writes).toEqual([`POST /api/v1/notifications/${MOVE.id}/read`]));
  });

  it('falls back to "Someone" for a blank, null or missing name', () => {
    expect(actorLabel({ actorName: '  ' })).toBe('Someone');
    expect(actorLabel({ actorName: null })).toBe('Someone');
    expect(actorLabel({})).toBe('Someone');
    expect(actorLabel({ actorName: ' Sam Rivera ' })).toBe('Sam Rivera');
  });

  it('does not crash when an API older than 0.8.1 omits actorName (regression: whole-app error screen)', async () => {
    const legacy: Partial<Notification> = { ...MOVE };
    delete legacy.actorName;
    stubApi([legacy as Notification]);
    renderMenu();
    // The list is built on every render, so a throw would surface before the menu is even opened.
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    const dialog = await screen.findByRole('dialog', { name: 'Notifications' });
    expect(await within(dialog).findByRole('button', { name: /^Someone moved the task/ })).toBeInTheDocument();
  });
});

/* Contract 0.14.0: marketing inbox, kept apart from software task notifications. */
const MKT_TASK = '44444444-4444-4444-8444-444444444444';
const BRAND = '55555555-5555-4555-8555-555555555555';
const MOVED: MarketingNotification = {
  id: '66666666-6666-4666-8666-666666666666', type: 'status_changed', status: 'in_review', actorName: 'Mia Chen', createdAt: Date.now() - 30_000, read: false,
  brandId: BRAND, brandName: 'Hope Club', taskId: MKT_TASK, taskCode: 'HC-001', taskTitle: 'Content calendar',
};
const REMOVED: MarketingNotification = { ...MOVED, id: '77777777-7777-4777-8777-777777777777', type: 'task_assigned', status: null, taskId: null, read: true };

function stubBoth(software: Notification[], marketing: MarketingNotification[]) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input instanceof Request ? input.url : input), 'http://localhost');
      calls.push(`${init.method ?? 'GET'} ${url.pathname}`);
      if ((init.method ?? 'GET') !== 'GET') return json(200, { ok: true });
      if (url.pathname.endsWith('/marketing/notifications')) return json(200, { items: marketing, hasMore: false, nextCursor: null });
      if (url.pathname.endsWith('/notifications')) return json(200, { items: software, hasMore: false, nextCursor: null });
      if (url.pathname.endsWith(`/tasks/${TASK_ID}`)) return json(200, { id: TASK_ID, projectKey: 'APP', number: 7, title: 'Ship the board' });
      return json(404, { error: { code: 'NOT_FOUND', message: 'not found', details: [] }, requestId: 'r' });
    }),
  );
  return calls;
}

function renderDepartments(props: { software: boolean; marketingUserId: string | null }, path = '/') {
  csrf.set('tok');
  const Where = () => <p>at {useLocation().pathname + useLocation().search}</p>;
  render(
    <QueryClientProvider client={createQueryClient()}>
      <CatalogProvider>
      <TooltipProvider>
        <MemoryRouter initialEntries={[path]}>
          <NotificationsMenu {...props} />
          <Routes>
            <Route path="*" element={<Where />} />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
      </CatalogProvider>
    </QueryClientProvider>,
  );
}

describe('NotificationsMenu departments (contract 0.14.0)', () => {
  it('a marketing account sees only its tracker inbox and opens the task sheet', async () => {
    const calls = stubBoth([MOVE], [MOVED, REMOVED]);
    renderDepartments({ software: false, marketingUserId: 'u-mkt' });
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    const dialog = await screen.findByRole('dialog', { name: 'Notifications' });
    expect(within(dialog).queryByRole('tablist')).toBeNull();
    expect(within(dialog).getByRole('button', { name: /^Mia Chen changed who owns a task\s*HC-001 Content calendar · Hope Club/ })).toBeInTheDocument();
    await expectNoAxeViolations(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: /^Mia Chen moved a task to In Review/ }));
    expect(await screen.findByText(`at /marketing?task=${MKT_TASK}`)).toBeInTheDocument();
    await waitFor(() => expect(calls).toContain(`POST /api/v1/marketing/notifications/${MOVED.id}/read`));
    // The software inbox is never requested for a marketing account.
    expect(calls.filter((c) => c === 'GET /api/v1/notifications')).toEqual([]);
  });

  it('a notice for a task the person can no longer open leads to the tracker', async () => {
    stubBoth([], [REMOVED]);
    renderDepartments({ software: false, marketingUserId: 'u-mkt' });
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications' }));
    fireEvent.click(await screen.findByRole('button', { name: /changed who owns a task/ }));
    expect(await screen.findByText('at /marketing')).toBeInTheDocument();
  });

  it('the CEO gets one badge for both inboxes and separate tabs that open on the current workspace', async () => {
    stubBoth([MOVE], [MOVED]);
    renderDepartments({ software: true, marketingUserId: 'u-ceo' }, '/marketing');
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 2 unread' }));
    const dialog = await screen.findByRole('dialog', { name: 'Notifications' });
    const marketingTab = within(dialog).getByRole('tab', { name: /Marketing/ });
    expect(marketingTab).toHaveAttribute('aria-selected', 'true');
    const panel = within(dialog).getByRole('tabpanel');
    expect(within(panel).getByRole('button', { name: /Mia Chen moved a task/ })).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /Sam Rivera/ })).toBeNull();
    await expectNoAxeViolations(dialog);
    fireEvent.click(within(dialog).getByRole('tab', { name: /Software/ }));
    expect(await within(dialog).findByRole('button', { name: /^Sam Rivera moved the task/ })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /Mia Chen/ })).toBeNull();
  });

  it('describes every marketing change', () => {
    expect(describeMarketingEvent({ type: 'task_created', status: null }, TEST_CATALOG)).toBe('created a task');
    expect(describeMarketingEvent({ type: 'status_changed', status: 'on_hold' }, TEST_CATALOG)).toBe('moved a task to On Hold');
    expect(describeMarketingEvent({ type: 'status_changed', status: null }, TEST_CATALOG)).toBe('cleared the status of a task');
    expect(describeMarketingEvent({ type: 'task_deleted', status: null }, TEST_CATALOG)).toBe('deleted a task');
    expect(describeMarketingEvent({ type: 'brand_assigned', status: null }, TEST_CATALOG)).toBe('made you the manager of a brand');
    // The status wording follows the database label.
    const renamed = testCatalog((l) => { l.marketingStatuses = l.marketingStatuses.map((x) => (x.code === 'on_hold' ? { ...x, label: 'Paused' } : x)); });
    expect(describeMarketingEvent({ type: 'status_changed', status: 'on_hold' }, renamed)).toBe('moved a task to Paused');
  });
});
