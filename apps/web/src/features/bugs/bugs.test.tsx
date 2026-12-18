import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { csrf } from '@/api/client';
import type { BugProject, BugReport, Comment, Identity } from '@/api/contract';
import { qk } from '@/api/query-keys';
import { createQueryClient } from '@/app/query-client';
import { TooltipProvider } from '@/design-system/tooltip';
import { expectNoAxeViolations } from '@/test/axe';
import { CatalogProvider, TEST_CATALOG } from '@/test/catalog';
import { Toaster } from '@/design-system/toast';
import { BugReportPage } from './BugReportPage';
import { BugProjectPage, BugsHome } from './BugsPages';
import { prepareEvidence, snippetEvidence } from './evidence';
import { composeDescription, ReportBugPage, validateDraft } from './ReportBugPage';

/* Bug Reporter workspace (contract 0.20.0). */

const REPORTER = {
  id: 'r1', name: 'Rae Reporter', role: 'bug_reporter', csrfToken: 'tok', canManageUsers: false, canCreateProject: false, timezone: 'UTC',
  preferences: {} as Identity['preferences'], specialty: null, canAccessSoftware: false, canAccessMarketing: false, canManageMarketing: false, canReportBugs: true, domain: 'software',
} as Identity;
const P1: BugProject = { id: '11111111-1111-4111-8111-111111111111', key: 'SHOP', name: 'Web shop' };
const P2: BugProject = { id: '22222222-2222-4222-8222-222222222222', key: 'APP', name: 'Mobile app' };
const report = (over: Partial<BugReport> = {}): BugReport => ({ id: 'b1', number: 7, feature: 'Checkout', title: 'Total is wrong', state: 'backlog', createdAt: Date.UTC(2026, 11, 1, 9), hasAttachment: false, ...over });

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const apiError = (status: number, code: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: { code, message: code.toLowerCase(), details: [] }, requestId: 'r' }), { status, headers: { 'content-type': 'application/json', ...headers } });
const page = <T,>(items: T[]) => json(200, { items, hasMore: false, nextCursor: null });

type Call = { method: string; path: string; headers: Headers; form?: FormData; body?: unknown; cursor?: string | null };
type Thread = { pages: Comment[][]; post?: (c: Call, n: number) => Response; reopen?: (c: Call, n: number) => Response };
function stubApi(opts: { projects?: BugProject[]; reports?: BugReport[] | (() => BugReport[]); thread?: Thread; submit?: (c: Call, n: number) => Response | Promise<Response> } = {}) {
  const calls: Call[] = [];
  let submits = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://localhost');
      const call: Call = { method: init.method ?? 'GET', path: url.pathname.replace(/^\/api\/v1/, ''), headers: new Headers(init.headers), form: init.body instanceof FormData ? init.body : undefined, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined, cursor: url.searchParams.get('cursor') };
      calls.push(call);
      if (call.path === '/bugs/projects') return page(opts.projects ?? [P1]);
      if (/^\/bugs\/projects\/[^/]+\/reports$/.test(call.path)) {
        if (call.method === 'POST') {
          if (!opts.submit) return json(200, report({ id: 'new', number: 8 }));
          const response = await opts.submit(call, ++submits);
          if (response.status === 599) throw new TypeError('Failed to fetch');
          return response;
        }
        return page(typeof opts.reports === 'function' ? opts.reports() : (opts.reports ?? []));
      }
      if (opts.thread && /\/reports\/[^/]+\/comments$/.test(call.path)) {
        if (call.method === 'POST') {
          const response = opts.thread.post?.(call, ++submits) ?? apiError(500, 'INTERNAL');
          if (response.status === 599) throw new TypeError('Failed to fetch');
          return response;
        }
        const index = call.cursor ? Number(call.cursor) : 0;
        const more = index + 1 < opts.thread.pages.length;
        return json(200, { items: opts.thread.pages[index] ?? [], hasMore: more, nextCursor: more ? String(index + 1) : null });
      }
      if (opts.thread?.reopen && call.method === 'POST' && /\/reports\/[^/]+\/reopen$/.test(call.path)) return opts.thread.reopen(call, ++submits);
      return apiError(404, 'NOT_FOUND');
    }),
  );
  return calls;
}

function renderBugs(path: string) {
  const queryClient = createQueryClient();
  queryClient.setQueryData(qk.session(), REPORTER);
  csrf.set('tok');
  const router = createMemoryRouter(
    [
      {
        path: '/bugs',
        children: [
          { index: true, element: <BugsHome /> },
          { path: ':projectId', children: [{ index: true, element: <BugProjectPage /> }, { path: 'new', element: <ReportBugPage /> }, { path: 'reports/:reportId', element: <BugReportPage /> }] },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  return { router, ...render(<QueryClientProvider client={queryClient}><CatalogProvider><TooltipProvider><RouterProvider router={router} /><Toaster /></TooltipProvider></CatalogProvider></QueryClientProvider>) };
}

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const posts = (calls: Call[]) => calls.filter((c) => c.method === 'POST');

async function fillRequired() {
  fireEvent.change(await screen.findByLabelText(/^Feature or screen/), { target: { value: '  Checkout  ' } });
  fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: 'Total is wrong' } });
  fireEvent.change(screen.getByLabelText(/^Actual result/), { target: { value: 'Shows 0.00' } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  csrf.set(null);
});

const RULES = { types: TEST_CATALOG.lookups.bugEvidenceTypes, minBytes: TEST_CATALOG.limits.bugFileMinBytes, maxBytes: TEST_CATALOG.limits.bugFileMaxBytes };
const evidence = (file: File) => prepareEvidence(file, RULES);

describe('evidence checks', () => {
  it('accepts a real PNG under a neutral name and exact type; refuses a renamed non-image', async () => {
    const ok = await evidence(new File([PNG_BYTES], 'Screenshot of my bank.png', { type: 'image/png' }));
    expect(ok.ok && ok.evidence.file.name).toBe('screenshot.png');
    expect(ok.ok && ok.evidence.file.type).toBe('image/png');
    const fake = await evidence(new File(['not an image'], 'x.png', { type: 'image/png' }));
    expect(fake).toMatchObject({ ok: false, error: expect.stringMatching(/not a real PNG image/) });
    const jpeg = await evidence(new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1])], 'photo.jpeg', { type: 'image/jpeg' }));
    expect(jpeg.ok && jpeg.evidence.file.name).toBe('screenshot.jpg');
  });

  it('accepts UTF-8 text as snippet.txt and refuses other formats, empty, non-UTF-8 and oversized files', async () => {
    const text = await evidence(new File(['line 1\nline 2'], 'log.txt', { type: 'text/plain' }));
    expect(text.ok && [text.evidence.file.name, text.evidence.file.type, text.evidence.excerpt]).toEqual(['snippet.txt', 'text/plain', 'line 1\nline 2']);
    expect(await evidence(new File(['GIF89a'], 'a.gif', { type: 'image/gif' }))).toMatchObject({ ok: false, error: expect.stringMatching(/Attach one PNG, JPEG, UTF-8 text file/) });
    expect(await evidence(new File([], 'empty.txt', { type: 'text/plain' }))).toMatchObject({ ok: false, error: 'The file is empty.' });
    expect(await evidence(new File([new Uint8Array([0xff, 0xfe, 0x41])], 'u16.txt', { type: 'text/plain' }))).toMatchObject({ ok: false, error: expect.stringMatching(/not UTF-8/) });
    expect(await evidence(new File(['a\u0007b'], 'bell.txt', { type: 'text/plain' }))).toMatchObject({ ok: false, error: expect.stringMatching(/control characters/) });
    const big = new Uint8Array(5_000_000);
    big.set(PNG_BYTES);
    expect(await evidence(new File([big], 'big.png', { type: 'image/png' }))).toMatchObject({ ok: false, error: expect.stringMatching(/at most 4,999,999 bytes/) });
    const max = new Uint8Array(4_999_999);
    max.set(PNG_BYTES);
    expect((await evidence(new File([max], 'max.png', { type: 'image/png' }))).ok).toBe(true);
    expect(snippetEvidence('   ', RULES)).toMatchObject({ ok: false });
    // A type the database no longer offers is refused even though it was accepted before.
    expect(await prepareEvidence(new File(['x'], 'a.txt', { type: 'text/plain' }), { ...RULES, types: RULES.types.filter((t) => t.code !== 'text/plain') })).toMatchObject({ ok: false, error: '“a.txt” cannot be attached. Attach one PNG, JPEG file.' });
  });

  it('composes the stored description from the filled sections and validates like the server', () => {
    expect(composeDescription({ steps: '1. Open cart', expected: '', actual: ' Total 0 ' })).toBe('Steps to reproduce:\n1. Open cart\n\nActual result:\nTotal 0');
    const errors = validateDraft({ feature: 'a\nb', title: '', steps: '', expected: '', actual: '' }, TEST_CATALOG.limits);
    expect(errors).toMatchObject({ feature: 'Use a single line of plain text.', title: 'Enter the title.', actual: 'Describe what happened.' });
    expect(validateDraft({ feature: 'x'.repeat(121), title: 't', steps: '', expected: '', actual: 'a' }, TEST_CATALOG.limits).feature).toMatch(/at most 120/);
    expect(validateDraft({ feature: 'f', title: 't', steps: 'x'.repeat(4000), expected: '', actual: 'a' }, TEST_CATALOG.limits).description).toMatch(/Shorten it to 4,000/);
    // Limits come from the database: a lower title limit applies without a rebuild.
    expect(validateDraft({ feature: 'f', title: 'x'.repeat(50), steps: '', expected: '', actual: 'a' }, { ...TEST_CATALOG.limits, bugTitle: 40 }).title).toMatch(/at most 40/);
  });
});

describe('Bugs workspace', () => {
  it('no projects: says a manager or the CEO adds the reporter first', async () => {
    stubApi({ projects: [] });
    renderBugs('/bugs');
    expect(await screen.findByText('No projects yet')).toBeInTheDocument();
    expect(screen.getByText(/A manager or the CEO adds you to a project/)).toBeInTheDocument();
  });

  it('one project opens directly; several are listed with a report action each (axe clean)', async () => {
    stubApi({ reports: [report({ hasAttachment: true })] });
    const first = renderBugs('/bugs');
    expect(await screen.findByRole('heading', { name: 'Web shop' })).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Your reports' });
    expect(within(list).getByText('SHOP-7')).toBeInTheDocument();
    expect(within(list).getByText('Total is wrong')).toBeInTheDocument();
    expect(within(list).getByText('Evidence attached')).toBeInTheDocument();
    // Links stay inside the Bugs workspace (the report's own discussion); nothing links into internal tasks.
    for (const link of within(list).getAllByRole('link')) expect(link).toHaveAttribute('href', `/bugs/${P1.id}/reports/b1`);
    expect(within(list).getByText('Not assigned')).toBeInTheDocument();
    await expectNoAxeViolations(first.container);
    first.unmount();

    stubApi({ projects: [P1, P2] });
    const { container } = renderBugs('/bugs');
    const projects = await screen.findByRole('list', { name: 'Your projects' });
    expect(within(projects).getByRole('link', { name: 'Report a bug in Mobile app' })).toHaveAttribute('href', `/bugs/${P2.id}/new`);
    await expectNoAxeViolations(container);
  });

  it('a project the reporter does not belong to shows the unavailable state, never a report list', async () => {
    stubApi({ projects: [P2], reports: [report()] });
    renderBugs(`/bugs/${P1.id}`);
    expect(await screen.findByText('This project is no longer available')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Your reports' })).toBeNull();
  });
});

describe('Report a bug', () => {
  it('requires feature, title and actual result before sending anything (axe clean)', async () => {
    const calls = stubApi();
    const { container } = renderBugs(`/bugs/${P1.id}/new`);
    fireEvent.click(await screen.findByRole('button', { name: 'Submit report' }));
    expect(await screen.findByText('Enter the feature or screen.')).toBeInTheDocument();
    expect(screen.getByText('Describe what happened.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Feature or screen/)).toHaveFocus();
    expect(posts(calls)).toHaveLength(0);
    await expectNoAxeViolations(container);
  });

  it('sends one multipart request with the exact fields, neutral file name, CSRF and a UUID key, then shows the result', async () => {
    let release: (r: Response) => void = () => {};
    const calls = stubApi({ submit: () => new Promise((resolve) => { release = resolve; }) });
    const { router } = renderBugs(`/bugs/${P1.id}/new`);
    await fillRequired();
    fireEvent.change(screen.getByLabelText(/^Steps to reproduce/), { target: { value: '1. Add item\n2. Open cart' } });
    const input = document.querySelector<HTMLInputElement>('input[type=file]');
    if (!input) throw new Error('no file input');
    fireEvent.change(input, { target: { files: [new File([PNG_BYTES], 'C:\\Users\\me\\private.png', { type: 'image/png' })] } });
    expect(await screen.findByText('screenshot.png')).toBeInTheDocument();
    const submit = screen.getByRole('button', { name: 'Submit report' });
    fireEvent.click(submit);
    fireEvent.click(submit); // a double click never sends twice
    fireEvent.submit(submit.closest('form') as HTMLFormElement);
    await waitFor(() => expect(posts(calls)).toHaveLength(1));
    const [post] = posts(calls);
    expect(post?.path).toBe(`/bugs/projects/${P1.id}/reports`);
    expect(post?.headers.get('X-CSRF-Token')).toBe('tok');
    expect(post?.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(post?.headers.get('Content-Type')).toBeNull(); // the browser sets the multipart boundary
    const form = post?.form;
    expect([...(form?.keys() ?? [])]).toEqual(['feature', 'title', 'description', 'file']);
    expect(form?.get('feature')).toBe('Checkout');
    expect(form?.get('description')).toBe('Steps to reproduce:\n1. Add item\n2. Open cart\n\nActual result:\nShows 0.00');
    expect((form?.get('file') as File).name).toBe('screenshot.png');
    expect(screen.getByLabelText(/^Title/)).toBeDisabled(); // locked while sending

    await act(async () => release(json(200, report({ id: 'new', number: 8, hasAttachment: true }))));
    expect(await screen.findByText('SHOP-8 reported.')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/bugs/${P1.id}`);
  });

  it('a lost answer keeps the draft; submitting it unchanged reuses the key, an edit starts a new one', async () => {
    const calls = stubApi({ submit: (_c, n) => (n < 3 ? new Response(null, { status: 599 }) : json(200, report({ id: 'new', number: 9 }))) });
    renderBugs(`/bugs/${P1.id}/new`);
    await fillRequired();
    fireEvent.click(screen.getByRole('button', { name: 'Submit report' }));
    expect(await screen.findByText(/did not confirm the report. Your draft is kept/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Title/)).toHaveValue('Total is wrong');
    fireEvent.click(screen.getByRole('button', { name: 'Submit again' }));
    await waitFor(() => expect(posts(calls)).toHaveLength(2));
    const keys = () => posts(calls).map((c) => c.headers.get('Idempotency-Key'));
    expect(keys()[1]).toBe(keys()[0]);
    await screen.findByRole('button', { name: 'Submit again' });
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: 'Total is zero' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit report' }));
    await waitFor(() => expect(posts(calls)).toHaveLength(3));
    expect(keys()[2]).not.toBe(keys()[0]);
    expect(await screen.findByText('SHOP-9 reported.')).toBeInTheDocument();
  });

  it('maps INVALID_FILE to the attachment and a lost membership to the unavailable state', async () => {
    let next = () => apiError(413, 'INVALID_FILE');
    stubApi({ submit: () => next() });
    renderBugs(`/bugs/${P1.id}/new`);
    await fillRequired();
    fireEvent.click(screen.getByRole('button', { name: 'Submit report' }));
    expect(await screen.findByText(/The attachment is too large after processing/)).toBeInTheDocument();
    next = () => apiError(404, 'NOT_FOUND');
    fireEvent.click(screen.getByRole('button', { name: 'Submit report' }));
    expect(await screen.findByText('This project is no longer available')).toBeInTheDocument();
  });

  it('429 disables submitting until Retry-After has passed', async () => {
    stubApi({ submit: () => apiError(429, 'LIMIT', { 'Retry-After': '30' }) });
    renderBugs(`/bugs/${P1.id}/new`);
    await fillRequired();
    fireEvent.click(screen.getByRole('button', { name: 'Submit report' }));
    expect(await screen.findByText(/Wait 30 seconds, then submit again/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit report' })).toBeDisabled();
  });

  it('asks before leaving a started draft', async () => {
    stubApi();
    const { router } = renderBugs(`/bugs/${P1.id}/new`);
    fireEvent.change(await screen.findByLabelText(/^Title/), { target: { value: 'Half written' } });
    await act(() => router.navigate('/bugs'));
    expect(await screen.findByRole('alertdialog', { name: 'Discard this bug report?' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/bugs/${P1.id}/new`);
  });
});

/* Contract 0.22.x: assignment display, the shared discussion and the reporter's Reopen action. */
const comment = (over: Partial<Comment> & Pick<Comment, 'id' | 'body'>): Comment => ({ taskId: 't', authorId: 'dev1', authorName: 'Dev Dana', parentId: null, createdAt: Date.UTC(2026, 11, 2, 9), version: 1, ...over }) as Comment;
const REPORT_PATH = `/bugs/${P1.id}/reports/b1`;

describe('Bug report tracking and discussion (0.22)', () => {
  it('the list shows the server\'s assignee, the bug vocabulary, the comment count and the automatic closure time', async () => {
    stubApi({ reports: [report({ state: 'review', assigneeName: 'Dev Dana', commentCount: 3, autoCloseAt: Date.UTC(2026, 11, 3, 9, 30) })] });
    renderBugs(`/bugs/${P1.id}`);
    const list = await screen.findByRole('list', { name: 'Your reports' });
    expect(within(list).getByText('Assigned to Dev Dana')).toBeInTheDocument();
    expect(within(list).getByText('Resolved')).toBeInTheDocument(); // `review` in the bug vocabulary, not "In Review"
    expect(within(list).getByRole('link', { name: '3 comments on SHOP-7. Open discussion' })).toHaveAttribute('href', REPORT_PATH);
    expect(within(list).getByText(/Closes automatically/).querySelector('time')).toHaveAttribute('datetime', '2026-12-03T09:30:00.000Z');
  });

  it('the report form names the signed-in person as the initial assignee and offers no assignee or status field', async () => {
    stubApi();
    renderBugs(`/bugs/${P1.id}/new`);
    expect(await screen.findByText('Assignee: Rae Reporter.')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByLabelText(/assignee|status/i)).toBeNull();
  });

  it('renders the paged thread with names and nesting, keeps a reply whose parent is not loaded, and has no status controls (axe clean)', async () => {
    const calls = stubApi({
      reports: [report({ state: 'active', assigneeName: 'Dev Dana', commentCount: 4, version: 3, canReopen: false })],
      thread: {
        pages: [
          [comment({ id: 'c1', body: 'Which browser?' }), comment({ id: 'c2', body: 'Firefox 140', authorId: 'r1', authorName: 'Rae Reporter', parentId: 'c1' }), comment({ id: 'c9', body: 'Orphan reply', parentId: 'gone' })],
          [comment({ id: 'c3', body: 'Fixed in the next build', parentId: 'c1' })],
        ],
      },
    });
    const { container } = renderBugs(REPORT_PATH);
    expect(await screen.findByRole('heading', { name: 'Total is wrong' })).toBeInTheDocument();
    expect(screen.getByText('In Progress')).toBeInTheDocument();
    expect(screen.getByText('Dev Dana', { selector: 'dd' })).toBeInTheDocument();
    const replies = await screen.findByRole('list', { name: 'Replies to Dev Dana' });
    expect(within(replies).getByText('Firefox 140')).toBeInTheDocument();
    expect(within(replies).getByText('(you)')).toBeInTheDocument();
    expect(screen.getByText('In reply to a comment that is not loaded')).toBeInTheDocument();
    expect(screen.getByText(/Shared with the project team/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load more comments' }));
    expect(await within(replies).findByText('Fixed in the next build')).toBeInTheDocument();
    // Comment and Reply are the only actions: no status, assignment, close or reopen control.
    expect(screen.queryByRole('button', { name: /reopen|close|resolve|assign|status/i })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    await expectNoAxeViolations(container);
    // Refresh reloads the thread.
    const before = calls.filter((c) => c.path.endsWith('/comments')).length;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(calls.filter((c) => c.path.endsWith('/comments')).length).toBeGreaterThan(before));
  });

  it('posts a reply with its parent; an unconfirmed attempt keeps the text and reuses the key, changed text gets a new one', async () => {
    const calls = stubApi({
      reports: [report({ state: 'active', version: 3 })],
      thread: { pages: [[comment({ id: 'c1', body: 'Which browser?' })]], post: (_c, n) => (n === 1 ? new Response(null, { status: 599 }) : n === 2 ? apiError(409, 'KEY_REUSED') : json(200, comment({ id: 'c5', body: 'x', authorId: 'r1' }))) },
    });
    renderBugs(REPORT_PATH);
    fireEvent.click(await screen.findByRole('button', { name: 'Reply to Dev Dana' }));
    const box = screen.getByLabelText('Reply to Dev Dana', { selector: 'textarea' });
    fireEvent.change(box, { target: { value: 'Firefox 140' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    expect(await screen.findByText(/did not confirm the comment/)).toBeInTheDocument();
    expect(box).toHaveValue('Firefox 140');
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    await waitFor(() => expect(posts(calls)).toHaveLength(2));
    const [a, b] = posts(calls);
    expect(a?.body).toEqual({ body: 'Firefox 140', parentId: 'c1' });
    expect(a?.headers.get('idempotency-key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(b?.headers.get('idempotency-key')).toBe(a?.headers.get('idempotency-key'));
    expect(b?.headers.get('x-csrf-token')).toBe('tok');
    await screen.findByRole('alert');
    fireEvent.change(box, { target: { value: 'Firefox 141' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    await waitFor(() => expect(posts(calls)).toHaveLength(3));
    expect(posts(calls)[2]?.headers.get('idempotency-key')).not.toBe(a?.headers.get('idempotency-key'));
    await waitFor(() => expect(screen.queryByLabelText('Reply to Dev Dana', { selector: 'textarea' })).toBeNull());
  });

  it('Reopen bug appears only with canReopen, requires a reason and sends the report version', async () => {
    let current = report({ state: 'done', version: 6, canReopen: true, assigneeName: 'Dev Dana' });
    const calls = stubApi({
      reports: () => [current],
      thread: {
        pages: [[]],
        reopen: () => {
          current = { ...current, state: 'active', version: 7, canReopen: false, autoCloseAt: null };
          return json(200, current);
        },
      },
    });
    renderBugs(REPORT_PATH);
    expect(await screen.findByText('Closed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reopen bug' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reopen SHOP-7' });
    expect(within(dialog).getByText(/posted to the discussion/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reopen bug' }));
    expect(await within(dialog).findByText('Describe what still fails.')).toBeInTheDocument();
    expect(posts(calls)).toHaveLength(0);
    fireEvent.change(within(dialog).getByLabelText(/What still fails/), { target: { value: '  Still shows 0.00  ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reopen bug' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(calls)).toHaveLength(1);
    expect(posts(calls)[0]?.path).toBe(`/bugs/projects/${P1.id}/reports/b1/reopen`);
    expect(posts(calls)[0]?.body).toEqual({ expectedVersion: 6, reason: 'Still shows 0.00' });
    expect(await screen.findByText('In Progress')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Reopen bug' })).toBeNull());
  });

  it('a conflict while reopening keeps the reason, reloads the report and withdraws the action when the server no longer allows it', async () => {
    let current = report({ state: 'review', version: 6, canReopen: true });
    const calls = stubApi({
      reports: () => [current],
      thread: {
        pages: [[]],
        reopen: () => {
          current = { ...current, state: 'active', version: 8, canReopen: false };
          return apiError(409, 'STALE_VERSION');
        },
      },
    });
    renderBugs(REPORT_PATH);
    fireEvent.click(await screen.findByRole('button', { name: 'Reopen bug' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/What still fails/), { target: { value: 'Still broken' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reopen bug' }));
    expect(await within(dialog).findByText(/changed while the form was open/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/What still fails/)).toHaveValue('Still broken');
    expect(await within(dialog).findByText('It can no longer be reopened from here.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Reopen bug' })).toBeDisabled();
    expect(posts(calls)).toHaveLength(1);
  });
});
