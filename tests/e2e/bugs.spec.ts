import AxeBuilder from '@axe-core/playwright';
import { type APIRequestContext, type Browser, expect, type Page, request, test } from '@playwright/test';
import { apiAs, BASE, reserveAccountLink, reserveRedeem, stateFile, uniqueKey } from './fixtures';
import { choose, picker } from './pickers';

/*
 * Bug Reporter (contract 0.20.0, docs/backend/claude-bugs-and-totp.md) through the real UI and API:
 *  - the CEO invites a Bug Reporter in People (no specialty), who redeems the link;
 *  - a manager adds them to the manager's project from Add member; the CEO adds them to another; a Team Lead cannot;
 *  - the reporter signs in to a Bugs-only workspace, every other URL lands on Bugs, and files a report with a
 *    screenshot; client checks stop malformed and oversized files; the server refuses a forged one and replays a
 *    duplicate submission instead of filing it twice;
 *  - two reporters see only their own reports; the manager triages the bug in the backlog and downloads the evidence;
 *  - removal from the project takes the project away at once, also from an open draft.
 * Contract 0.22.x (docs/backend/claude-bug-workflow.md):
 *  - a new report is assigned to its reporter by name; the project board has a Bugs view with the bug statuses, moved
 *    by menu, keyboard and pointer, with a reason to reopen and never a Cancelled destination;
 *  - the team and the reporter share one discussion (paged, nested replies, the reporter told nothing is private),
 *    other reporters are refused; the reporter sees reassignment after a refresh and can reopen a resolved or closed
 *    bug with a reason, their only status action.
 * Reporters are throwaway accounts: the seeded roles are never signed in again (one live session per account).
 */
test.describe.configure({ mode: 'serial' });

const run = uniqueKey('BG');
const PASSWORD = 'bug-reporter-e2e-pass';
const rae = { name: `Rae Reporter ${run}`, email: `rae-${run.toLowerCase()}@example.test`, id: '' };
const otto = { name: `Otto Other ${run}`, email: `otto-${run.toLowerCase()}@example.test`, id: '' };
const shop = { name: `Web shop ${run}`, key: `S${run}`.slice(0, 10), id: '' }; // the manager's project
const app = { name: `Mobile app ${run}`, key: `M${run}`.slice(0, 10), id: '' }; // the CEO's project
let firstReport = { id: '', number: 0, title: `Checkout total is zero ${run}` };

/** 1×1 PNG; the server decodes and re-encodes it. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

type Session = { ctx: APIRequestContext; csrf: string; call: (method: string, path: string, body?: unknown) => Promise<{ status: number; json: any }> };

async function login(address: string): Promise<Session> {
  const ctx = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
  const { csrfToken } = await (await ctx.get('/api/v1/auth/csrf')).json();
  const res = await ctx.post('/api/v1/auth/login', { headers: { 'X-CSRF-Token': csrfToken }, data: { email: address, password: PASSWORD } });
  expect(res.status(), `login ${address}`).toBe(200);
  const csrf = (await res.json()).csrfToken as string;
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await ctx.fetch(`/api/v1${path}`, { method, headers: method === 'GET' ? {} : { 'X-CSRF-Token': csrf }, data: body });
    return { status: r.status(), json: await r.json().catch(() => null) };
  };
  return { ctx, csrf, call };
}

async function redeem(token: string) {
  const anon = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
  const { csrfToken } = await (await anon.get('/api/v1/auth/csrf')).json();
  await reserveRedeem();
  const res = await anon.post('/api/v1/auth/redeem', { headers: { 'X-CSRF-Token': csrfToken }, data: { token, password: PASSWORD } });
  expect(res.ok(), `redeem invitation: ${res.status()} ${await res.text()}`).toBe(true);
  await anon.dispose();
}

/** Multipart `reportBug` straight to the API (to reach the server's own checks past the form's). */
async function postReport(session: Session, projectId: string, key: string, fields: Record<string, string>, file?: { name: string; mimeType: string; buffer: Buffer }) {
  const res = await session.ctx.fetch(`/api/v1/bugs/projects/${projectId}/reports`, {
    method: 'POST',
    headers: { 'X-CSRF-Token': session.csrf, 'Idempotency-Key': key },
    multipart: { ...fields, ...(file ? { file } : {}) },
  });
  return { status: res.status(), json: await res.json().catch(() => null) };
}

/** People are listed by department, oldest first, without a name search: page through to find someone. */
async function findUser(session: Session, name: string): Promise<{ id: string; name: string; role: string; specialty: unknown; version: number }> {
  let cursor = '';
  for (let i = 0; i < 50; i++) {
    const page = (await session.call('GET', `/users?domain=software&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)).json;
    const found = page.items.find((u: { name: string }) => u.name === name);
    if (found) return found;
    if (!page.hasMore) break;
    cursor = page.nextCursor;
  }
  throw new Error(`${name} not found`);
}

async function membership(projectId: string, userId: string, op: 'add' | 'remove', as: 'ceo' | 'manager') {
  const s = await apiAs(as);
  const project = (await s.call('GET', `/projects/${projectId}`)).json;
  const path = op === 'add' ? `/projects/${projectId}/members` : `/projects/${projectId}/members/${userId}/remove`;
  const res = await s.call('POST', path, op === 'add' ? { expectedVersion: project.version, userId } : { expectedVersion: project.version });
  expect(res.status, `${op} member`).toBe(200);
  await s.ctx.dispose();
}

async function signInAs(browser: Browser, address: string, next = ''): Promise<Page> {
  const page = await (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();
  await page.goto(`/login${next ? `?next=${encodeURIComponent(next)}` : ''}`);
  await page.getByLabel('Email').fill(address);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  return page;
}

/** No page-level horizontal overflow at the narrowest and a tablet width (the board scrolls inside its own region). */
async function expectNoOverflow(page: Page) {
  const size = page.viewportSize();
  for (const width of [320, 768]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `overflow at ${width}px`).toBeLessThanOrEqual(0);
  }
  if (size) await page.setViewportSize(size);
}

async function expectAxeClean(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

test.beforeAll(async () => {
  const manager = await apiAs('manager');
  const created = await manager.call('POST', '/projects', { key: shop.key, name: shop.name });
  expect(created.status, 'manager creates a project').toBe(200);
  shop.id = created.json.id;
  await manager.ctx.dispose();
  const ceo = await apiAs('ceo');
  app.id = (await ceo.call('POST', '/projects', { key: app.key, name: app.name })).json.id;
  // The second reporter through the API; the first one goes through the People screen below.
  const invite = await ceo.call('POST', '/users/invite', { name: otto.name, email: otto.email, domain: 'software', role: 'bug_reporter' });
  expect(invite.status, 'invite a second reporter').toBe(200);
  otto.id = invite.json.id;
  await ceo.ctx.dispose();
  await redeem(invite.json.token);
});

test('the CEO invites a Bug Reporter from People: no specialty, and the link is redeemed', async ({ browser }) => {
  const page = await (await browser.newContext({ storageState: stateFile('ceo') })).newPage();
  await page.goto('/admin');
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite a person' });
  await dialog.getByLabel('Name').fill(rae.name);
  await dialog.getByLabel('Email').fill(rae.email);
  await choose(dialog, 'Role', 'Bug Reporter');
  await expect(picker(dialog, 'Primary specialty')).toHaveCount(0);
  await expect(dialog.getByText(/never receives? assigned work/)).toBeVisible();
  await expectAxeClean(page);
  await page.screenshot({ path: 'test-results/screenshots/bugs-invite-reporter.png' });
  await reserveAccountLink();
  await dialog.getByRole('button', { name: 'Create invitation' }).click();
  const link = new URL(await page.getByRole('dialog', { name: 'Invitation link' }).locator('code').innerText());
  await redeem(link.searchParams.get('token') ?? '');
  const ceo = await apiAs('ceo');
  const saved = await findUser(ceo, rae.name);
  expect(saved).toMatchObject({ role: 'bug_reporter', specialty: null });
  rae.id = saved.id;
  // Changing the role while they belong to a project is refused (tested once they are a member, below).
  await ceo.ctx.dispose();
  await page.context().close();
});

test('a manager adds the reporter from Add member; the CEO adds both reporters; a Team Lead cannot', async ({ browser }) => {
  const page = await (await browser.newContext({ storageState: stateFile('manager') })).newPage();
  await page.goto(`/projects/${shop.id}`);
  await page.getByRole('button', { name: 'Add member' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add member' });
  await dialog.getByLabel('Search people').fill(rae.name);
  const row = dialog.getByRole('listitem').filter({ hasText: rae.name });
  await expect(row.getByText('Bug Reporter')).toBeVisible();
  await expect(row.getByText('Reports bugs only · never assigned work')).toBeVisible();
  await dialog.getByRole('button', { name: `Add ${rae.name}` }).click();
  await expect(page.getByText(`${rae.name} added to ${shop.name}`, { exact: true })).toBeVisible();
  await page.context().close();

  await membership(app.id, rae.id, 'add', 'ceo');
  await membership(app.id, otto.id, 'add', 'ceo');

  // A Team Lead staffs developers only: reporters are not offered, and adding one directly is refused.
  const ceo = await apiAs('ceo');
  const lead = await apiAs('team_lead');
  const leadId = (await lead.call('GET', '/auth/me')).json.id as string;
  const project = (await ceo.call('GET', `/projects/${shop.id}`)).json;
  expect((await ceo.call('PATCH', `/projects/${shop.id}`, { expectedVersion: project.version, teamLeadId: leadId })).status).toBe(200);
  const offered = (await lead.call('GET', `/projects/${shop.id}/member-candidates?purpose=team&q=${encodeURIComponent(otto.name)}`)).json.items as Array<{ id: string }>;
  expect(offered.map((c) => c.id)).not.toContain(otto.id);
  const latest = (await lead.call('GET', `/projects/${shop.id}`)).json;
  expect((await lead.call('POST', `/projects/${shop.id}/members`, { expectedVersion: latest.version, userId: otto.id })).status).toBe(403);
  // A role change while they are a member needs the memberships removed first.
  const reporter = await findUser(ceo, rae.name);
  const change = await ceo.call('POST', `/users/${rae.id}/role`, { expectedVersion: reporter.version, role: 'junior' });
  expect([change.status, change.json?.error?.code]).toEqual([409, 'REMOVE_MEMBERSHIP_FIRST']);
  await ceo.ctx.dispose();
  await lead.ctx.dispose();
});

test('the reporter signs in to a Bugs-only workspace; other URLs land on Bugs (axe clean)', async ({ browser }) => {
  const page = await signInAs(browser, rae.email, `/projects/${shop.id}`);
  await expect(page).toHaveURL(/\/bugs$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Bugs' })).toBeVisible();
  const projects = page.getByRole('list', { name: 'Your projects' });
  await expect(projects.getByRole('link', { name: `Report a bug in ${shop.name}` })).toBeVisible();
  await expect(projects.getByRole('link', { name: `Report a bug in ${app.name}` })).toBeVisible();
  // Navigation offers Bugs only; no search, notifications or workspace switcher.
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(nav.getByRole('link')).toHaveText(['Bugs']);
  await expect(page.getByRole('navigation', { name: 'Workspace' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Notifications/ })).toHaveCount(0);
  await expectAxeClean(page);
  await page.screenshot({ path: 'test-results/screenshots/bugs-home.png', fullPage: true });
  for (const url of ['/', `/projects/${shop.id}`, '/marketing', '/admin', '/analytics']) {
    await page.goto(url);
    await expect(page, `${url} lands on Bugs`).toHaveURL(/\/bugs$/);
  }
  await page.goto('/settings');
  await expect(page).toHaveURL(/\/settings$/);
  await page.context().close();
});

test('the reporter files a report with a screenshot; malformed and oversized files never leave the browser', async ({ browser }) => {
  const page = await signInAs(browser, rae.email, `/bugs/${shop.id}/new`);
  await expect(page.getByRole('heading', { level: 1, name: 'Report a bug' })).toBeVisible();
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/bugs/projects/')) posts.push(r.headers()['idempotency-key'] ?? '');
  });
  const fileInput = page.locator('input[type=file]');
  await fileInput.setInputFiles({ name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('not really a png') });
  await expect(page.getByText(/not a real PNG image/)).toBeVisible();
  await fileInput.setInputFiles({ name: 'huge.png', mimeType: 'image/png', buffer: Buffer.concat([PNG, Buffer.alloc(5_000_000 - PNG.length)]) });
  await expect(page.getByText(/Files can be at most 4,999,999 bytes/)).toBeVisible();
  await fileInput.setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
  await expect(page.getByText(/cannot be attached/)).toBeVisible();

  // 0.22.0: the server assigns the submitter; the form says so and offers no assignee or status field.
  await expect(page.getByText(`Assignee: ${rae.name}.`)).toBeVisible();
  await expect(page.locator('form').getByRole('combobox')).toHaveCount(0);
  await page.getByLabel('Feature or screen').fill('Checkout');
  await page.getByLabel('Title').fill(firstReport.title);
  await page.getByLabel('Steps to reproduce').fill('1. Add any item\n2. Open the cart');
  await page.getByLabel('Expected result').fill('The total matches the item price');
  await page.getByLabel('Actual result').fill('The total shows 0.00');
  await fileInput.setInputFiles({ name: 'My private desktop capture.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.getByText('screenshot.png')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Preview of the attached screenshot' })).toBeVisible();
  await expectAxeClean(page);
  await page.screenshot({ path: 'test-results/screenshots/bugs-report-form.png', fullPage: true });
  await page.getByRole('button', { name: 'Submit report' }).dblclick();
  await expect(page).toHaveURL(new RegExp(`/bugs/${shop.id}$`));
  const banner = page.getByRole('status').filter({ hasText: 'reported.' });
  await expect(banner).toContainText(`${shop.key}-`);
  expect(posts).toHaveLength(1); // a double click sent one request
  const row = page.getByRole('list', { name: 'Your reports' }).getByRole('listitem').filter({ hasText: firstReport.title });
  await expect(row.getByText('Evidence attached')).toBeVisible();
  await expect(row.getByText('Backlog')).toBeVisible();
  await expect(row.getByText(`Assigned to ${rae.name}`)).toBeVisible();
  await expectAxeClean(page);
  await page.screenshot({ path: 'test-results/screenshots/bugs-submitted.png', fullPage: true });
  await page.context().close();

  const me = await login(rae.email);
  const mine = (await me.call('GET', `/bugs/projects/${shop.id}/reports`)).json.items as Array<{ id: string; number: number; title: string; hasAttachment: boolean }>;
  const saved = mine.find((r) => r.title === firstReport.title);
  expect(saved?.hasAttachment).toBe(true);
  firstReport = { ...firstReport, id: saved?.id ?? '', number: saved?.number ?? 0 };
  await me.ctx.dispose();
});

test('the server refuses a forged screenshot and replays a duplicate submission', async () => {
  const me = await login(rae.email);
  const fields = { feature: 'Search', title: `Search ignores filters ${run}`, description: 'Actual result:\nAll results are shown' };
  const forged = await postReport(me, shop.id, crypto.randomUUID(), fields, { name: 'screenshot.png', mimeType: 'image/png', buffer: Buffer.from('plain text') });
  expect([forged.status, forged.json?.error?.code]).toEqual([400, 'INVALID_FILE']);
  const key = crypto.randomUUID();
  const first = await postReport(me, shop.id, key, fields);
  const again = await postReport(me, shop.id, key, fields);
  expect(first.status).toBe(200);
  expect(again.json?.id).toBe(first.json?.id); // replayed, not filed twice
  const changed = await postReport(me, shop.id, key, { ...fields, title: 'Different' });
  expect([changed.status, changed.json?.error?.code]).toEqual([409, 'KEY_REUSED']);
  await me.ctx.dispose();
});

test('two reporters see only their own reports, and nothing of projects they are not in', async ({ browser }) => {
  const rae1 = await login(rae.email);
  expect((await postReport(rae1, app.id, crypto.randomUUID(), { feature: 'Login', title: `Rae in app ${run}`, description: 'Actual result:\nCrash' })).status).toBe(200);
  await rae1.ctx.dispose();
  const other = await login(otto.email);
  expect((await other.call('GET', `/bugs/projects/${shop.id}/reports`)).status).toBe(404); // not a member
  await other.ctx.dispose();

  const page = await signInAs(browser, otto.email);
  // A single project opens directly.
  await expect(page).toHaveURL(new RegExp(`/bugs/${app.id}$`));
  await expect(page.getByText('No reports yet')).toBeVisible();
  await expect(page.getByText(`Rae in app ${run}`)).toHaveCount(0);
  await page.goto(`/bugs/${shop.id}`);
  await expect(page.getByText('This project is no longer available')).toBeVisible();
  await page.context().close();
});

test('the manager triages the bug in the backlog and downloads the screenshot', async ({ browser }) => {
  const manager = await apiAs('manager');
  const tasks = (await manager.call('GET', `/projects/${shop.id}/tasks?q=${encodeURIComponent(firstReport.title)}&limit=10`)).json.items as Array<{ id: string; title: string; type: string; state: string; description: string }>;
  const bug = tasks.find((t) => t.title === firstReport.title);
  expect(bug).toMatchObject({ type: 'bug', state: 'backlog' });
  const files = (await manager.call('GET', `/tasks/${bug?.id}/attachments`)).json.items as Array<{ id: string; name: string; contentType: string }>;
  expect(files.map((f) => [f.name, f.contentType])).toEqual([['screenshot.png', 'image/png']]);
  await manager.ctx.dispose();

  const page = await (await browser.newContext({ storageState: stateFile('manager') })).newPage();
  await page.goto(`/tasks/${bug?.id}`);
  await expect(page.getByRole('heading', { name: firstReport.title })).toBeVisible();
  await expect(page.getByText(/Feature: Checkout/)).toBeVisible();
  await page.getByRole('tab', { name: 'History' }).click();
  await expect(page.getByText('reported a bug').first()).toBeVisible();
  await page.screenshot({ path: 'test-results/screenshots/bugs-staff-triage.png', fullPage: true });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download screenshot.png' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('screenshot.png');
  const bytes = await (await import('node:fs/promises')).readFile((await file.path()) ?? '');
  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  await page.context().close();
});

// ---- Contract 0.22.x: bug board, shared discussion, reopening ------------------------------------------------------
const second = { id: '', number: 0, title: `Search ignores filters ${run}` };
let bugId = '';
let developer = { id: '', name: '' };
const lane = (page: Page, name: string) => page.getByRole('region', { name: new RegExp(`^${name}`) });
const BUG_LANES = ['Backlog', 'To Do', 'In Progress', 'Resolved', 'Closed'];

test('the project board separates Tasks and Bugs; a bug moves by menu, keyboard and pointer, never to Cancelled', async ({ browser }) => {
  const manager = await apiAs('manager');
  const catalog = (await manager.call('GET', '/lookups')).json;
  expect(catalog.boards.map((b: { label: string }) => b.label)).toEqual(['Tasks', 'Bugs']);
  expect(catalog.bugStates.map((b: { label: string }) => b.label)).toEqual(BUG_LANES);
  const plain = await manager.call('POST', `/projects/${shop.id}/tasks`, { title: `Plain task ${run}` });
  expect(plain.status, 'an ordinary task').toBe(200);
  const bugs = (await manager.call('GET', `/projects/${shop.id}/tasks?board=bugs&state=backlog&sort=rank`)).json.items as Array<{ id: string; number: number; title: string; board: string; assigneeName: string; allowedStates: string[] }>;
  const first = bugs.find((t) => t.title === firstReport.title);
  const other = bugs.find((t) => t.title === second.title);
  expect(first).toMatchObject({ board: 'bugs', assigneeName: rae.name });
  expect(first?.allowedStates).not.toContain('cancelled');
  bugId = first?.id ?? '';
  Object.assign(second, { id: other?.id ?? '', number: other?.number ?? 0 });
  expect(((await manager.call('GET', `/projects/${shop.id}/tasks?board=tasks`)).json.items as Array<{ title: string }>).map((t) => t.title)).toEqual([`Plain task ${run}`]);
  await manager.ctx.dispose();

  const page = await (await browser.newContext({ storageState: stateFile('manager') })).newPage();
  await page.goto(`/projects/${shop.id}/board`);
  const switcher = page.getByRole('group', { name: 'Board' });
  await expect(switcher.getByRole('button')).toHaveText(['Tasks', 'Bugs']);
  await expect(page.getByText(`Plain task ${run}`)).toBeVisible();
  await expect(page.getByText(firstReport.title)).toHaveCount(0);
  await switcher.getByRole('button', { name: 'Bugs' }).click();
  await expect(page).toHaveURL(/board=bugs/);
  for (const name of BUG_LANES) await expect(lane(page, name)).toBeVisible();
  await expect(page.getByText(`Plain task ${run}`)).toHaveCount(0);
  const ref = `${shop.key}-${firstReport.number}`;
  const card = (name: string, title = firstReport.title) => lane(page, name).getByRole('listitem').filter({ hasText: title });
  // The reporter is the assignee, by the server's name.
  await expect(card('Backlog')).toContainText(rae.name);
  await expectAxeClean(page);
  await page.screenshot({ path: 'test-results/screenshots/bugs-board.png', fullPage: true });

  // Menu: only the server's allowed destinations, in the bug vocabulary.
  const moves: Array<{ url: string; body: any }> = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/tasks\/[^/]+\/(move|transition)$/.test(r.url())) moves.push({ url: new URL(r.url()).pathname, body: r.postDataJSON() });
  });
  const via = async (from: string, to: string) => {
    await card(from).getByRole('button', { name: `Move ${ref} to column` }).click();
    const items = page.getByRole('menu').getByRole('menuitem');
    await expect(items.filter({ hasText: 'Cancelled' })).toHaveCount(0);
    await items.filter({ hasText: new RegExp(`^\\s*${to}\\s*$`) }).click();
  };
  await via('Backlog', 'To Do');
  await expect(card('To Do')).toBeVisible();
  expect(moves.at(-1)).toMatchObject({ url: `/api/v1/tasks/${bugId}/transition`, body: { state: 'todo' } });

  // Keyboard: Space picks up, the arrow keys offer only allowed lanes, Space drops.
  const grip = card('To Do').getByRole('button', { name: `Move ${ref}`, exact: true });
  await grip.focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowLeft'); // Backlog is not an allowed destination from To Do: the card stays put
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  await expect(card('In Progress')).toBeVisible();

  // Pointer: drag the other report's card onto To Do.
  const otherGrip = card('Backlog', second.title).getByRole('button', { name: `Move ${shop.key}-${second.number}`, exact: true });
  const from = await otherGrip.boundingBox();
  const to = await lane(page, 'To Do').boundingBox();
  if (!from || !to) throw new Error('board geometry');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect(card('To Do', second.title)).toBeVisible();

  // Resolve: the 24-hour closure time is shown.
  await via('In Progress', 'Resolved');
  await expect(card('Resolved')).toContainText('Closes automatically');
  await page.screenshot({ path: 'test-results/screenshots/bugs-board-resolved.png', fullPage: true });
  await expectNoOverflow(page);
  // Back to In Progress needs a reason first.
  const before = moves.length;
  await via('Resolved', 'In Progress');
  const dialog = page.getByRole('alertdialog', { name: 'Reopen bug' }).or(page.getByRole('dialog', { name: 'Reopen bug' }));
  await expect(dialog).toBeVisible();
  expect(moves).toHaveLength(before);
  await dialog.getByRole('textbox').fill('The total is still zero with a coupon');
  await dialog.getByRole('button', { name: 'Move bug' }).click();
  await expect(card('In Progress')).toBeVisible();
  await expect(card('In Progress')).not.toContainText('Closes automatically');
  expect(moves.at(-1)?.body).toMatchObject({ state: 'active', reason: 'The total is still zero with a coupon' });
  await via('In Progress', 'Resolved');
  await expect(card('Resolved')).toContainText('Closes automatically');
  // The Tasks board is unchanged and reachable by URL.
  await page.goto(`/projects/${shop.id}/board?board=tasks`);
  await expect(page.getByText(`Plain task ${run}`)).toBeVisible();
  await expect(page.getByText(firstReport.title)).toHaveCount(0);
  await page.context().close();
});

test('the team is told the reporter reads the discussion; task views name the assignee and the closure time', async ({ browser }) => {
  const page = await (await browser.newContext({ storageState: stateFile('manager') })).newPage();
  await page.goto(`/tasks/${bugId}`);
  await expect(page.getByRole('heading', { name: firstReport.title })).toBeVisible();
  await expect(page.getByText(/Closes automatically on/)).toBeVisible();
  const note = page.getByRole('note').filter({ hasText: 'Shared with the reporter.' });
  await expect(note).toContainText(`${rae.name} filed this bug and can read this whole discussion, including earlier comments`);
  await page.getByLabel('Add a comment').fill('Which browser and version?');
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(page.getByText('Which browser and version?')).toBeVisible();
  await expectAxeClean(page);
  await page.screenshot({ path: 'test-results/screenshots/bugs-task-discussion.png', fullPage: true });
  // The list names the reporter as assignee although reporters are not in the assignee choices.
  await page.goto(`/projects/${shop.id}/list`);
  await expect(page.getByRole('row').filter({ hasText: firstReport.title }).first()).toContainText(rae.name);
  await page.context().close();
});

test('the reporter reads and answers the shared discussion: names, pages, nested replies; other reporters are refused', async ({ browser }) => {
  // Setup through the API first (signing in again later replaces this session).
  const me = await login(rae.email);
  const base = `/bugs/projects/${shop.id}/reports/${firstReport.id}/comments`;
  const thread = (await me.call('GET', base)).json.items as Array<{ id: string; body: string; authorName: string; parentId: string | null }>;
  const question = thread.find((c) => c.body === 'Which browser and version?');
  expect(question?.authorName).toBeTruthy();
  for (let i = 1; i <= 25; i++) {
    const res = await me.ctx.fetch(`/api/v1${base}`, { method: 'POST', headers: { 'X-CSRF-Token': me.csrf, 'Idempotency-Key': crypto.randomUUID() }, data: { body: `Detail ${i} ${run}` } });
    expect(res.status(), `comment ${i}`).toBe(200);
  }
  const key = crypto.randomUUID();
  const send = (body: string) => me.ctx.fetch(`/api/v1${base}`, { method: 'POST', headers: { 'X-CSRF-Token': me.csrf, 'Idempotency-Key': key }, data: { body } });
  const a = await (await send(`Once only ${run}`)).json();
  expect((await (await send(`Once only ${run}`)).json()).id).toBe(a.id);
  expect((await send('Different text')).status()).toBe(409);
  const firstPage = (await me.call('GET', `${base}?limit=25`)).json;
  expect([firstPage.items.length, firstPage.hasMore]).toEqual([25, true]);
  const count = ((await me.call('GET', `/bugs/projects/${shop.id}/reports`)).json.items as Array<{ id: string; commentCount: number }>).find((r) => r.id === firstReport.id)?.commentCount;
  expect(count).toBe(thread.length + 26);
  // Reporter routes expose nothing else: no task, no internal comments route, no status change.
  expect((await me.call('GET', `/tasks/${bugId}`)).status).toBeGreaterThanOrEqual(403);
  expect((await me.call('POST', `/tasks/${bugId}/transition`, { expectedVersion: 1, state: 'done' })).status).toBeGreaterThanOrEqual(403);
  await me.ctx.dispose();
  // Another reporter cannot read or write this thread, in a project they are not in or one they share.
  const other = await login(otto.email);
  expect((await other.call('GET', base)).status).toBe(404);
  expect((await other.call('POST', base, { body: 'intruder' })).status).toBe(404);
  const raeInApp = await login(rae.email);
  const appReport = ((await raeInApp.call('GET', `/bugs/projects/${app.id}/reports`)).json.items as Array<{ id: string }>)[0];
  await raeInApp.ctx.dispose();
  const again = await login(otto.email);
  expect((await again.call('GET', `/bugs/projects/${app.id}/reports/${appReport?.id}/comments`)).status).toBe(404);
  expect((await again.call('POST', `/bugs/projects/${app.id}/reports/${appReport?.id}/reopen`, { expectedVersion: 1, reason: 'x' })).status).toBe(404);
  await again.ctx.dispose();
  await other.ctx.dispose();

  const page = await signInAs(browser, rae.email, `/bugs/${shop.id}`);
  const row = page.getByRole('list', { name: 'Your reports' }).getByRole('listitem').filter({ hasText: firstReport.title });
  await expect(row.getByText('Resolved')).toBeVisible();
  await expect(row.getByText('Closes automatically')).toBeVisible();
  await expect(row.getByText(`Assigned to ${rae.name}`)).toBeVisible();
  await row.getByRole('link', { name: /Open discussion/ }).click();
  await expect(page).toHaveURL(new RegExp(`/bugs/${shop.id}/reports/${firstReport.id}$`));
  await expect(page.getByRole('heading', { level: 1, name: firstReport.title })).toBeVisible();
  await expect(page.getByText(/Shared with the project team/)).toBeVisible();
  const comments = page.getByRole('list', { name: 'Comments' });
  await expect(comments.getByText('Which browser and version?')).toBeVisible();
  await expect(comments.getByText(question?.authorName ?? '-').first()).toBeVisible();
  await expect(comments.getByText(`Once only ${run}`)).toHaveCount(0); // on the second page
  await page.getByRole('button', { name: 'Load more comments' }).click();
  await expect(comments.getByText(`Once only ${run}`)).toHaveCount(1);
  // Reply to the team's question: nested under it.
  const posts: Array<{ key: string; body: any }> = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/comments')) posts.push({ key: r.headers()['idempotency-key'] ?? '', body: r.postDataJSON() });
  });
  await page.getByRole('button', { name: `Reply to ${question?.authorName}` }).first().click();
  await page.getByRole('textbox', { name: `Reply to ${question?.authorName}` }).fill('Firefox 140 on Windows');
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(page.getByRole('list', { name: `Replies to ${question?.authorName}` }).getByText('Firefox 140 on Windows')).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0]?.body).toEqual({ body: 'Firefox 140 on Windows', parentId: question?.id });
  expect(posts[0]?.key).toMatch(/^[0-9a-f-]{36}$/);
  await page.getByRole('textbox', { name: 'Add a comment' }).fill('It also happens in a private window.');
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(comments.getByText('It also happens in a private window.')).toBeVisible();
  // The only actions are comment, reply, refresh and the server-authorized Reopen: nothing assigns, closes or resolves.
  const main = page.getByRole('main');
  await expect(main.getByRole('combobox')).toHaveCount(0);
  await expect(main.getByRole('button', { name: /assign|close|resolve|status|delete|edit/i })).toHaveCount(0);
  await expect(main.getByRole('link')).toHaveText(['Your reports']);
  await expectAxeClean(page);
  await page.screenshot({ path: 'test-results/screenshots/bugs-report-discussion.png', fullPage: true });
  await expectNoOverflow(page);
  await page.context().close();
});

test('the reporter sees a reassignment after a refresh and reopens a resolved, then a manually closed bug', async ({ browser }) => {
  const page = await signInAs(browser, rae.email, `/bugs/${shop.id}/reports/${firstReport.id}`);
  await expect(page.getByText(rae.name, { exact: true }).first()).toBeVisible();
  const status = page.getByRole('definition').first();
  await expect(status).toContainText('Resolved');
  await expect(status).toContainText('Closes automatically');
  let task: any;

  // Reopen from Resolved: a reason is required and lands in the discussion.
  await page.getByRole('button', { name: 'Reopen bug' }).click();
  const dialog = page.getByRole('dialog', { name: `Reopen ${shop.key}-${firstReport.number}` });
  await expect(dialog.getByText(/posted to the discussion/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Reopen bug' }).click();
  await expect(dialog.getByText('Describe what still fails.')).toBeVisible();
  await expectAxeClean(page);
  await page.screenshot({ path: 'test-results/screenshots/bugs-reopen-dialog.png' });
  const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/reopen'));
  await dialog.getByLabel('What still fails?').fill('The coupon total is still zero in build 2');
  await dialog.getByRole('button', { name: 'Reopen bug' }).click();
  expect(Object.keys((await sent).postDataJSON()).sort()).toEqual(['expectedVersion', 'reason']);
  await expect(dialog).toHaveCount(0);
  await expect(status).toContainText('In Progress');
  await expect(status).not.toContainText('Closes automatically');
  await expect(page.getByRole('button', { name: 'Reopen bug' })).toHaveCount(0);
  await expect(page.getByRole('definition').nth(1)).toHaveText(rae.name); // the assignee is kept
  await page.getByRole('button', { name: 'Load more comments' }).click();
  await expect(page.getByRole('list', { name: 'Comments' }).getByText('The coupon total is still zero in build 2')).toBeVisible();

  // A planner hands the bug to a developer while the reporter's page is open (the API refuses a reassignment
  // while a bug is Resolved: 409 TASK_IN_REVIEW, so this follows the reopening).
  const junior = await apiAs('junior');
  developer = (({ id, name }) => ({ id, name }))((await junior.call('GET', '/auth/me')).json);
  await junior.ctx.dispose();
  await membership(shop.id, developer.id, 'add', 'manager');
  const manager = await apiAs('manager');
  task = (await manager.call('GET', `/tasks/${bugId}`)).json;
  const planned = await manager.call('PATCH', `/tasks/${bugId}/plan`, { expectedVersion: task.version, assigneeId: developer.id });
  expect([planned.status, planned.json?.error?.code ?? planned.json?.assigneeName]).toEqual([200, developer.name]);
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByRole('definition').nth(1)).toHaveText(developer.name);

  // The team resolves and closes it by hand; the reporter's open form meets the change as a conflict.
  const step = async (state: string) => {
    task = (await manager.call('GET', `/tasks/${bugId}`)).json;
    const res = await manager.call('POST', `/tasks/${bugId}/transition`, { expectedVersion: task.version, state });
    expect(res.status, `team moves to ${state}`).toBe(200);
    return res.json;
  };
  expect((await step('review')).autoCloseAt).toBeGreaterThan(Date.now());
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(status).toContainText('Resolved');
  await page.getByRole('button', { name: 'Reopen bug' }).click();
  await dialog.getByLabel('What still fails?').fill('Still wrong after the second fix');
  const closed = await step('done');
  expect([closed.state, closed.autoCloseAt ?? null]).toEqual(['done', null]);
  await dialog.getByRole('button', { name: 'Reopen bug' }).click();
  await expect(dialog.getByText(/changed while the form was open/)).toBeVisible();
  await expect(dialog.getByLabel('What still fails?')).toHaveValue('Still wrong after the second fix');
  await expect(dialog.getByText('Closed')).toBeVisible();
  // A closed bug can still be reopened: the same reason goes out with the new version.
  await dialog.getByRole('button', { name: 'Reopen bug' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(status).toContainText('In Progress');
  await expect(page.getByRole('definition').nth(1)).toHaveText(developer.name); // reopening keeps the assignee
  await page.context().close();

  // Team side: the history attributes the reopening to the reporter and the bug is back on the board in In Progress.
  task = (await manager.call('GET', `/tasks/${bugId}`)).json;
  expect(task).toMatchObject({ state: 'active', board: 'bugs', assigneeId: developer.id, assigneeName: developer.name });
  await manager.ctx.dispose();
  const staff = await (await browser.newContext({ storageState: stateFile('manager') })).newPage();
  await staff.goto(`/projects/${shop.id}/board?board=bugs`);
  await expect(lane(staff, 'In Progress').getByRole('listitem').filter({ hasText: firstReport.title })).toContainText(developer.name);
  await staff.context().close();
});

test('removal takes the project away at once, also from an open draft', async ({ browser }) => {
  const page = await signInAs(browser, rae.email, `/bugs/${shop.id}/new`);
  await page.getByLabel('Feature or screen').fill('Cart');
  await page.getByLabel('Title').fill('Draft after removal');
  await page.getByLabel('Actual result').fill('Something');
  // 0.22.0: a reporter who still holds an open report cannot be removed; the team reassigns the work first.
  const manager = await apiAs('manager');
  const project = (await manager.call('GET', `/projects/${shop.id}`)).json;
  const refused = await manager.call('POST', `/projects/${shop.id}/members/${rae.id}/remove`, { expectedVersion: project.version });
  expect([refused.status, refused.json?.error?.code]).toEqual([409, 'MEMBER_IN_USE']);
  const held = (await manager.call('GET', `/projects/${shop.id}/tasks?assigneeId=${rae.id}&limit=100`)).json.items as Array<{ id: string; version: number }>;
  expect(held.length).toBeGreaterThan(0);
  for (const t of held) expect((await manager.call('PATCH', `/tasks/${t.id}/plan`, { expectedVersion: t.version, assigneeId: developer.id })).status).toBe(200);
  await manager.ctx.dispose();
  await membership(shop.id, rae.id, 'remove', 'manager');
  await page.getByRole('button', { name: 'Submit report' }).click();
  await expect(page.getByText('This project is no longer available')).toBeVisible();
  await page.getByRole('link', { name: 'Back to your projects' }).click();
  // One project left: it opens directly.
  await expect(page).toHaveURL(new RegExp(`/bugs/${app.id}$`));
  await page.context().close();
});
