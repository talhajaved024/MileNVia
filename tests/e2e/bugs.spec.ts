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

test('removal takes the project away at once, also from an open draft', async ({ browser }) => {
  const page = await signInAs(browser, rae.email, `/bugs/${shop.id}/new`);
  await page.getByLabel('Feature or screen').fill('Cart');
  await page.getByLabel('Title').fill('Draft after removal');
  await page.getByLabel('Actual result').fill('Something');
  await membership(shop.id, rae.id, 'remove', 'manager');
  await page.getByRole('button', { name: 'Submit report' }).click();
  await expect(page.getByText('This project is no longer available')).toBeVisible();
  await page.getByRole('link', { name: 'Back to your projects' }).click();
  // One project left: it opens directly.
  await expect(page).toHaveURL(new RegExp(`/bugs/${app.id}$`));
  await page.context().close();
});
