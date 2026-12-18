import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { csrf } from '@/api/client';
import type { Identity, Project, Task, Workflow } from '@/api/contract';
import { qk } from '@/api/query-keys';
import { createQueryClient } from '@/app/query-client';
import { Toaster } from '@/design-system/toast';
import { TooltipProvider } from '@/design-system/tooltip';
import { expectNoAxeViolations } from '@/test/axe';
import { CatalogProvider, testCatalog } from '@/test/catalog';
import { ProjectBoard } from './ProjectBoard';

/* Project board with the Tasks and Bugs views (contract 0.22.0, docs/backend/claude-bug-workflow.md). */

const ME = {
  id: 'mgr', name: 'Mo Manager', role: 'manager', csrfToken: 'tok', canManageUsers: false, canCreateProject: true, timezone: 'UTC',
  preferences: {} as Identity['preferences'], specialty: null, canAccessSoftware: true, canAccessMarketing: false, canManageMarketing: false, canReportBugs: false, domain: 'software',
} as Identity;
const PROJECT: Project = {
  id: 'p1', key: 'SHOP', name: 'Web shop', version: 4, archived: false, canManage: true, description: '', status: 'active',
  startDate: null, dueDate: null, timezone: 'UTC', ownerId: 'mgr', canCreateTask: true, canPlanSprint: true, canManageSprint: true,
  canConfigureWorkflow: true, canExport: true, canAddMembers: true, canAssignLead: false, canShareStaff: false, teamLeadId: null,
};
const FLOW: Workflow = {
  version: 1,
  transitions: [],
  columns: [
    { id: 'col-backlog', name: 'Icebox', category: 'backlog', order: 0 },
    { id: 'col-todo', name: 'Ready', category: 'todo', order: 1 },
    { id: 'col-active', name: 'Doing', category: 'active', order: 2 },
    { id: 'col-review', name: 'QA', category: 'review', order: 3 },
    { id: 'col-done', name: 'Shipped', category: 'done', order: 4 },
  ],
} as Workflow;
const task = (over: Partial<Task> & Pick<Task, 'id' | 'number' | 'title'>): Task =>
  ({
    state: 'active', assigneeId: null, reviewerId: null, version: 1, canEdit: true, canReview: false, dueDate: null, sprintId: null, milestoneId: null, parentId: null,
    priority: 'normal', estimateMinutes: 0, columnId: 'col-active', rank: 1, description: '', type: 'bug', startDate: null, blockedReason: null, reviewRequired: true,
    reporterId: 'rep', canAssign: true, canArchive: true, canComment: true, canTransition: true, projectId: 'p1', projectKey: 'SHOP', allowedStates: [], canSetDates: true,
    canSetReviewRequired: true, board: 'bugs', ...over,
  }) as Task;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const apiError = (status: number, code: string) => json(status, { error: { code, message: code.toLowerCase(), details: [] }, requestId: 'r' });
const page = <T,>(items: T[]) => json(200, { items, hasMore: false, nextCursor: null });

type Call = { method: string; path: string; query: URLSearchParams; body?: Record<string, unknown> };
function stubApi(tasks: Task[], onWrite: (c: Call) => Response = () => apiError(500, 'INTERNAL')) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://localhost');
      const call: Call = { method: init.method ?? 'GET', path: url.pathname.replace(/^\/api\/v1/, ''), query: url.searchParams, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined };
      calls.push(call);
      if (call.method !== 'GET') return onWrite(call);
      if (call.path === '/projects/p1/workflow') return json(200, FLOW);
      if (call.path === '/projects/p1/tasks') {
        const board = call.query.get('board');
        const state = call.query.get('state');
        const column = call.query.get('columnId');
        return page(tasks.filter((t) => (!board || t.board === board) && (!state || t.state === state) && (!column || t.columnId === column)));
      }
      return page([]);
    }),
  );
  return calls;
}

function renderBoard(path = '/projects/p1/board', catalog = testCatalog()) {
  const queryClient = createQueryClient();
  queryClient.setQueryData(qk.session(), ME);
  csrf.set('tok');
  const router = createMemoryRouter([{ path: '/projects/p1', element: <Outlet context={{ project: PROJECT }} />, children: [{ path: 'board', element: <ProjectBoard /> }] }], { initialEntries: [path] });
  return { router, queryClient, ...render(<QueryClientProvider client={queryClient}><CatalogProvider catalog={catalog}><TooltipProvider><RouterProvider router={router} /><Toaster /></TooltipProvider></CatalogProvider></QueryClientProvider>) };
}
const taskQueries = (calls: Call[]) => calls.filter((c) => c.method === 'GET' && c.path === '/projects/p1/tasks');
const column = (name: string) => screen.findByRole('region', { name: new RegExp(`^${name}`) });

afterEach(() => {
  vi.unstubAllGlobals();
  csrf.set(null);
});

describe('Project board: Tasks and Bugs', () => {
  it('Tasks keeps the project workflow and asks for board=tasks per column; the switch puts board=bugs in the URL', async () => {
    const calls = stubApi([task({ id: 't1', number: 1, title: 'Plain task', type: 'task', board: 'tasks' }), task({ id: 'b1', number: 2, title: 'A bug' })]);
    const { router } = renderBoard();
    expect(await screen.findByRole('region', { name: 'Web shop Tasks board' })).toBeInTheDocument();
    expect(await screen.findByText('Plain task')).toBeInTheDocument();
    expect(screen.getByText('Doing')).toBeInTheDocument(); // the project's own column name
    expect(screen.queryByText('A bug')).toBeNull();
    const first = taskQueries(calls);
    expect(first).toHaveLength(FLOW.columns.length);
    for (const c of first) expect([c.query.get('board'), c.query.get('sort'), c.query.get('state')]).toEqual(['tasks', 'rank', null]);
    expect(new Set(first.map((c) => c.query.get('columnId')))).toEqual(new Set(FLOW.columns.map((c) => c.id)));

    const switcher = screen.getByRole('group', { name: 'Board' });
    expect(within(switcher).getByRole('button', { name: 'Tasks' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(switcher).getByRole('button', { name: 'Bugs' }));
    expect(await screen.findByRole('region', { name: 'Web shop Bugs board' })).toBeInTheDocument();
    expect(router.state.location.search).toBe('?board=bugs');
    expect(await screen.findByText('A bug')).toBeInTheDocument();
    expect(screen.queryByText('Plain task')).toBeNull();
  });

  it('Bugs has one lane per catalog bug state with independent state queries, server names, and no cancellation (axe clean)', async () => {
    const calls = stubApi([
      task({ id: 'b1', number: 2, title: 'Coupon lost', state: 'review', columnId: 'col-review', assigneeId: 'rep', assigneeName: 'Rae Reporter', autoCloseAt: Date.UTC(2026, 11, 20, 9, 30), allowedStates: ['active', 'done', 'cancelled'] }),
    ]);
    const { container } = renderBoard('/projects/p1/board?board=bugs');
    for (const name of ['Backlog', 'To Do', 'In Progress', 'Resolved', 'Closed']) expect(await column(name)).toBeInTheDocument();
    expect(screen.queryByText('QA')).toBeNull(); // workflow column names belong to the Tasks board
    const queries = taskQueries(calls);
    expect(queries.map((c) => [c.query.get('board'), c.query.get('state'), c.query.get('sort'), c.query.get('columnId')])).toEqual(
      ['backlog', 'todo', 'active', 'review', 'done'].map((s) => ['bugs', s, 'rank', null]),
    );
    const resolved = await column('Resolved');
    expect(await within(resolved).findByText('Coupon lost')).toBeInTheDocument();
    // The assignee is a reporter outside the member roster: the server's name is shown.
    expect(within(resolved).getByText('Rae Reporter')).toBeInTheDocument();
    expect(within(resolved).getByText(/Closes automatically/).querySelector('time')).toHaveAttribute('datetime', '2026-12-20T09:30:00.000Z');
    // Destinations are the task's allowedStates within the bug vocabulary: never Cancelled.
    await userEvent.click(within(resolved).getByRole('button', { name: 'Move SHOP-2 to column' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent?.trim())).toEqual(['In Progress', 'Closed']);
    expect(screen.queryByText('Cancelled')).toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: /Workflow/ })).toBeNull();
    await expectNoAxeViolations(container);
  });

  it('a status change from the menu is a /transition with expectedVersion; reopening from Closed asks for a reason first', async () => {
    const closed = task({ id: 'b3', number: 4, title: 'Closed bug', state: 'done', columnId: 'col-done', version: 9, allowedStates: ['active'] });
    const todo = task({ id: 'b2', number: 3, title: 'Todo bug', state: 'todo', columnId: 'col-todo', version: 5, allowedStates: ['active'] });
    const calls = stubApi([todo, closed], (c) => json(200, { ...(c.path.includes('b2') ? todo : closed), state: 'active', columnId: 'col-active', version: 99 }));
    renderBoard('/projects/p1/board?board=bugs');
    await userEvent.click(await within(await column('To Do')).findByRole('button', { name: 'Move SHOP-3 to column' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'In Progress' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1));
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: '/tasks/b2/transition', body: { expectedVersion: 5, state: 'active' } });
    expect(await within(await column('In Progress')).findByText('Todo bug')).toBeInTheDocument();

    await userEvent.click(await within(await column('Closed')).findByRole('button', { name: 'Move SHOP-4 to column' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'In Progress' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Reopen bug' }).catch(() => screen.findByRole('dialog', { name: 'Reopen bug' }));
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Still fails on Safari' } });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move bug' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST')).toHaveLength(2));
    expect(calls.filter((c) => c.method === 'POST')[1]).toMatchObject({ path: '/tasks/b3/transition', body: { expectedVersion: 9, state: 'active', reason: 'Still fails on Safari' } });
  });

  it('keyboard reorder inside a lane is a /move with the workflow column and beforeId; a conflict rolls back and reloads the lanes', async () => {
    const a = task({ id: 'a', number: 10, title: 'First', rank: 1, allowedStates: ['review'] });
    const b = task({ id: 'b', number: 11, title: 'Second', rank: 2, version: 3, allowedStates: ['review'] });
    const calls = stubApi([a, b], () => apiError(409, 'STALE_VERSION'));
    renderBoard('/projects/p1/board?board=bugs');
    const lane = await column('In Progress');
    const grip = await within(lane).findByRole('button', { name: 'Move SHOP-11' });
    grip.focus();
    await userEvent.keyboard(' ');
    await userEvent.keyboard('{ArrowUp}');
    const before = taskQueries(calls).length;
    await userEvent.keyboard(' ');
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: '/tasks/b/move', body: { expectedVersion: 3, columnId: 'col-active', beforeId: 'a' } });
    // The conflict refetches every lane of the project (both sides of any move).
    await waitFor(() => expect(taskQueries(calls).length).toBeGreaterThanOrEqual(before + 5));
    const cards = within(await column('In Progress')).getAllByRole('link').map((l) => l.textContent);
    expect(cards.findIndex((t) => t?.includes('First'))).toBeLessThan(cards.findIndex((t) => t?.includes('Second')));
  });

  it('without the boards or bug states in the catalog nothing is guessed: the page offers Try again', async () => {
    const calls = stubApi([]);
    const first = renderBoard('/projects/p1/board', testCatalog((l) => { delete l.boards; }));
    expect(await screen.findByText('The list of boards did not load')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(taskQueries(calls)).toHaveLength(0);
    first.unmount();
    renderBoard('/projects/p1/board?board=bugs', testCatalog((l) => { delete l.bugStates; }));
    expect(await screen.findByText('The list of bug statuses did not load')).toBeInTheDocument();
    expect(taskQueries(calls)).toHaveLength(0);
  });

  it('labels and order of the bug lanes follow the catalog, not the code', async () => {
    stubApi([]);
    renderBoard('/projects/p1/board?board=bugs', testCatalog((l) => {
      l.bugStates = [...(l.bugStates ?? [])].reverse().map((s) => (s.code === 'review' ? { ...s, label: 'Fixed' } : s));
    }));
    await column('Fixed');
    const board = screen.getByRole('region', { name: 'Web shop Bugs board' });
    expect(within(board).getAllByRole('heading', { level: 2 }).map((h) => h.querySelector('.truncate')?.textContent)).toEqual(['Closed', 'Fixed', 'In Progress', 'To Do', 'Backlog']);
  });
});
