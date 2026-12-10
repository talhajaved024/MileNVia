import AxeBuilder from '@axe-core/playwright';
import { type APIRequestContext, type Browser, expect, type Locator, type Page, request, test } from '@playwright/test';
import { apiAs, BASE, hasRole, reserveAccountLink, reserveRedeem, type RoleName, stateFile, uniqueKey } from './fixtures';

/*
 * Contract 0.11.0 browser acceptance, BE-MKT-03 (docs/backend/api-handoff.md, "Integration and acceptance"), against the
 * real API on a fresh seed with all nine roles:
 *  - The CEO invites a marketing department Manager with Web Development; the Manager has marketing-only access,
 *    Analytics first in the sidebar, creates a brand for a designated Marketing Manager and assigns a shared task.
 *  - A contributor moves the shared task to In Review with a remark and a link, and cannot delete it.
 *  - After a brand transfer the former Marketing Manager keeps full edit of the row they created; a stale delete is
 *    refused with a conflict, the confirmed retry deletes it.
 *  - Analytics: the shared task counts once in the doughnut and once per owner in the bars, and disappears after it
 *    is deleted; contributors see their personal chart; the CEO sees and switches both workspace views.
 */
test.describe.configure({ mode: 'serial' });
test.skip(!hasRole('marketing_department_manager') || !hasRole('marketing_manager') || !hasRole('marketing_contributor'), 'Needs a 0.11.0 seed with the marketing department Manager');

const run = uniqueKey('AN');
const PASSWORD = 'analytics-e2e-pass';
const email = (label: string) => `${label}-${run.toLowerCase()}-${Math.random().toString(36).slice(2, 6)}@example.test`;

type Person = { id: string; name: string };
type Session = { ctx: APIRequestContext; call: (method: string, path: string, body?: unknown) => Promise<{ status: number; json: any }> };

const director = { name: `Dara Director ${run}`, email: email('dir'), id: '' }; // invited department Manager
const managerB = { name: `Nico Manager ${run}`, email: email('mgr'), id: '' }; // transfer target
const contributorB = { name: `Remy Contributor ${run}`, email: email('con'), id: '' }; // second owner
const brand = { name: `Atlas ${run}`, code: `T${run}`.slice(0, 10), id: '' };
const shared = { title: `Shared launch ${run}`, id: '' };
const mine = { title: `Draft by A ${run}`, id: '' }; // created by Marketing Manager A
let managerA: Person;
let contributorA: Person;

async function redeem(token: string) {
  const anon = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
  const { csrfToken } = await (await anon.get('/api/v1/auth/csrf')).json();
  await reserveRedeem();
  const res = await anon.post('/api/v1/auth/redeem', { headers: { 'X-CSRF-Token': csrfToken }, data: { token, password: PASSWORD } });
  expect(res.ok(), 'redeem invitation').toBe(true);
  await anon.dispose();
}

async function inviteViaApi(name: string, role: string, address: string): Promise<string> {
  const ceo = await apiAs('ceo');
  const res = await ceo.call('POST', '/users/invite', { email: address, name, role, domain: 'marketing' });
  expect(res.status, `invite ${name}`).toBe(200);
  await ceo.ctx.dispose();
  await redeem(res.json.token as string);
  return res.json.id as string;
}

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
  return { ctx, call };
}

/**
 * API calls in a signed-in page's own session (its cookie jar). 0.13.0 allows one live session per account, so a
 * separate API login for the same person would replace the page's session.
 */
async function sessionOf(page: Page): Promise<Session> {
  const ctx = page.request;
  const csrf = (await (await ctx.get('/api/v1/auth/me')).json()).csrfToken as string;
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await ctx.fetch(`/api/v1${path}`, { method, headers: method === 'GET' ? { Origin: BASE } : { Origin: BASE, 'X-CSRF-Token': csrf }, data: body });
    return { status: r.status(), json: await r.json().catch(() => null) };
  };
  return { ctx, call };
}

async function pageAs(browser: Browser, role: RoleName): Promise<Page> {
  const context = await browser.newContext({ storageState: stateFile(role) });
  return context.newPage();
}

async function pageFor(browser: Browser, address: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/login');
  await page.getByLabel('Email').fill(address);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('main h1')).toBeVisible();
  return page;
}

async function expectAxeClean(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

const brandSection = (page: Page): Locator => page.getByRole('region', { name: `${brand.name} ${brand.code}`, exact: true });
const doughnut = (page: Page): Locator => page.getByRole('img', { name: /^Tasks by status: / });
const bars = (page: Page): Locator => page.getByRole('list', { name: /by status$/ });

/** The doughnut's total, or the empty state when the scope has no tasks (a fresh seed). */
async function expectTotal(page: Page, total: number) {
  if (total === 0) await expect(page.getByText('No tasks to chart yet')).toBeVisible();
  else await expect(doughnut(page)).toHaveAttribute('aria-label', new RegExp(`^Tasks by status: ${total} tasks?`));
}

/** Every page of a marketing analytics response, merged (totals from the newest page). */
async function marketingAnalytics(session: Session) {
  let cursor: string | null = null;
  const people = new Map<string, Map<string, number>>();
  let last: any;
  do {
    const res = await session.call('GET', `/marketing/analytics?limit=100${cursor ? `&cursor=${cursor}` : ''}`);
    expect(res.status).toBe(200);
    last = res.json;
    for (const p of last.items) people.set(p.userId, new Map(p.byStatus.map((s: { status: string; count: number }) => [s.status, s.count])));
    cursor = last.hasMore ? last.nextCursor : null;
  } while (cursor);
  return { total: last.total as number, people, byStatus: new Map<string, number>(last.byStatus.map((s: { status: string; count: number }) => [s.status, s.count])) };
}

test.beforeAll(async () => {
  managerB.id = await inviteViaApi(managerB.name, 'marketing_manager', managerB.email);
  contributorB.id = await inviteViaApi(contributorB.name, 'marketing_contributor', contributorB.email);
  for (const [role, set] of [['marketing_manager', (p: Person) => (managerA = p)], ['marketing_contributor', (p: Person) => (contributorA = p)]] as const) {
    const s = await apiAs(role);
    const me = await s.call('GET', '/auth/me');
    set({ id: me.json.id, name: me.json.name });
    await s.ctx.dispose();
  }
});

test('CEO invites a marketing department Manager with Web Development', async ({ browser }) => {
  test.setTimeout(60_000);
  const page = await pageAs(browser, 'ceo');
  await page.goto('/admin?tab=users&dept=marketing');
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite a person' });
  await expect(dialog.getByLabel('Department')).toHaveValue('marketing');
  // The department-wide Manager comes first; "Manager" inside the Marketing department.
  await expect(dialog.getByLabel('Role').locator('option')).toHaveText(['Choose a role', 'Manager', 'Marketing Manager', 'Marketing Contributor']);
  await dialog.getByLabel('Name').fill(director.name);
  await dialog.getByLabel('Email').fill(director.email);
  await dialog.getByLabel('Role').selectOption({ label: 'Manager' });
  await dialog.getByLabel('Primary specialty').selectOption({ label: 'Web Development' });
  await reserveAccountLink();
  await dialog.getByRole('button', { name: 'Create invitation' }).click();
  const link = page.getByRole('dialog', { name: 'Invitation link' });
  const token = new URL((await link.locator('code').textContent()) ?? '').searchParams.get('token') ?? '';
  await link.getByRole('button', { name: 'Done' }).click();
  await redeem(token);

  const row = page.getByRole('list', { name: 'Marketing people' }).getByRole('listitem').filter({ hasText: director.name });
  await expect(row.getByText('Manager', { exact: true })).toBeVisible();
  await expect(row.getByText('Web Development')).toBeVisible();
  const session = await login(director.email);
  const me = await session.call('GET', '/auth/me');
  director.id = me.json.id;
  expect(me.json).toMatchObject({ role: 'marketing_department_manager', domain: 'marketing', specialty: 'web_development', canOverseeMarketing: true, canAccessSoftware: false, canManageUsers: false });
  expect((await session.call('GET', '/projects')).status).toBe(403);
  await session.ctx.dispose();
  await page.context().close();
});

test('the department Manager has marketing only, Analytics first, and assigns a shared task in a brand for Manager A', async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await pageFor(browser, director.email);
  await expect(page).toHaveURL(/\/marketing$/);
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(nav.getByRole('link').first()).toHaveText('Analytics');
  await expect(nav.getByRole('link', { name: 'Projects' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Admin' })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Workspace' })).toHaveCount(0);
  await page.goto('/analytics');
  await expect(page).toHaveURL(/\/marketing\/analytics$/);
  await page.goto('/projects');
  await expect(page).toHaveURL(/\/marketing$/);

  // Department-wide oversight: the brand gets a designated Marketing Manager.
  await page.getByRole('button', { name: 'New brand' }).first().click();
  const create = page.getByRole('dialog', { name: 'New brand' });
  await create.getByLabel('Brand name').fill(brand.name);
  await create.getByLabel('Brand code').fill(brand.code);
  await create.getByLabel('Marketing manager').selectOption({ label: managerA.name });
  await create.getByRole('button', { name: 'Create brand' }).click();
  const section = brandSection(page);
  await expect(section.getByText(`Managed by ${managerA.name}`)).toBeVisible();

  await section.getByRole('button', { name: 'Add task' }).first().click();
  const dialog = page.getByRole('dialog', { name: `Add task to ${brand.name}` });
  await dialog.getByLabel('Task title').fill(shared.title);
  for (const owner of [contributorA.name, contributorB.name]) {
    await dialog.getByRole('searchbox', { name: 'Find a contributor' }).fill(owner);
    await dialog.getByRole('list', { name: 'Contributors' }).getByRole('button', { name: owner }).click();
  }
  await dialog.getByRole('button', { name: 'Add task' }).click();
  await expect(dialog).toBeHidden();
  await expect(section.getByRole('row').filter({ hasText: shared.title })).toBeVisible();

  const session = await login(director.email);
  brand.id = (await session.call('GET', '/marketing/brands?limit=100')).json.items.find((b: { code: string }) => b.code === brand.code).id;
  const task = (await session.call('GET', `/marketing/brands/${brand.id}/tasks?limit=100`)).json.items.find((t: { title: string }) => t.title === shared.title);
  shared.id = task.id;
  expect(task.creatorId).toBe(director.id);
  expect(task.owners.map((o: Person) => o.id).sort()).toEqual([contributorA.id, contributorB.id].sort());
  await session.ctx.dispose();
  await page.context().close();
});

test('a contributor moves the shared task to In Review with a remark and link, and cannot delete it', async ({ browser }) => {
  test.setTimeout(60_000);
  const page = await pageAs(browser, 'marketing_contributor');
  await page.goto(`/marketing?task=${shared.id}`);
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading', { name: shared.title })).toBeVisible();
  await expect(sheet.getByLabel('Task title')).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: /Delete/ })).toHaveCount(0);
  await sheet.getByLabel('Status').selectOption({ label: 'In Review' });
  await sheet.getByLabel(/Remarks/).fill('Cut ready for review');
  await sheet.getByLabel(/^Link/).fill('https://drive.example.com/atlas-cut');
  await sheet.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Task saved').first()).toBeVisible();
  await expect(sheet.getByText('In Review').first()).toBeVisible();

  const contributor = await apiAs('marketing_contributor');
  const saved = await contributor.call('GET', `/marketing/tasks/${shared.id}`);
  expect(saved.json).toMatchObject({ status: 'in_review', remarks: 'Cut ready for review', link: 'https://drive.example.com/atlas-cut', canDelete: false });
  const denied = await contributor.call('DELETE', `/marketing/tasks/${shared.id}`, { expectedVersion: saved.json.version });
  expect(denied.status).toBe(403);
  await contributor.ctx.dispose();

  // The contributor's personal chart: only their own bar.
  await page.goto('/marketing/analytics');
  await expect(page.getByRole('heading', { name: 'Your work' })).toBeVisible();
  const own = bars(page).getByRole('listitem');
  await expect(own).toHaveCount(1);
  await expect(own.first()).toContainText(contributorA.name);
  await page.context().close();
});

test('after a transfer the former manager keeps full edit of their own row; a stale delete conflicts, the retry deletes', async ({ browser }) => {
  test.setTimeout(90_000);
  const a = await apiAs('marketing_manager');
  const created = await a.call('POST', `/marketing/brands/${brand.id}/tasks`, { title: mine.title, ownerIds: [contributorA.id] });
  expect(created.status).toBe(200);
  mine.id = created.json.id;

  // The department Manager transfers the brand to Manager B.
  const director_ = await pageFor(browser, director.email);
  const section = brandSection(director_);
  await section.getByRole('button', { name: `More actions for ${brand.name}` }).click();
  await director_.getByRole('menuitem', { name: /Edit brand/ }).click();
  const edit = director_.getByRole('dialog', { name: `Edit ${brand.name}` });
  await edit.getByLabel('Marketing manager').selectOption({ label: managerB.name });
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(director_.getByText('Brand transferred').first()).toBeVisible();
  await director_.context().close();

  const page = await pageAs(browser, 'marketing_manager');
  await page.goto('/marketing');
  const kept = brandSection(page);
  await expect(kept.getByText(`Managed by ${managerB.name}`)).toBeVisible();
  await expect(kept.getByRole('row').filter({ hasText: mine.title })).toBeVisible();
  await expect(kept.getByRole('row').filter({ hasText: shared.title })).toHaveCount(0);
  await expect(kept.getByRole('button', { name: 'Add task' })).toHaveCount(0);

  await page.goto(`/marketing?task=${mine.id}`);
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Task title').fill(`${mine.title} v2`);
  await sheet.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Task saved').first()).toBeVisible();
  mine.title = `${mine.title} v2`;

  // Someone else changes the row before the delete: 409, the latest version loads, the confirmed retry deletes.
  const current = await a.call('GET', `/marketing/tasks/${mine.id}`);
  expect((await a.call('PATCH', `/marketing/tasks/${mine.id}`, { expectedVersion: current.json.version, remarks: 'Concurrent note' })).status).toBe(200);
  await sheet.getByRole('button', { name: /Delete/ }).click();
  let confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText(mine.title);
  await confirm.getByRole('button', { name: 'Delete task' }).click();
  await expect(sheet.getByRole('alert')).toContainText('Changed by someone else');
  await expect(sheet.getByLabel(/Remarks/)).toHaveValue('Concurrent note');
  await sheet.getByRole('button', { name: /Delete/ }).click();
  confirm = page.getByRole('alertdialog');
  await confirm.getByRole('button', { name: 'Delete task' }).click();
  await expect(page.getByText('Task deleted').first()).toBeVisible();
  await expect(page).not.toHaveURL(/task=/);
  expect((await a.call('GET', `/marketing/tasks/${mine.id}`)).status).toBe(404);
  await a.ctx.dispose();
  await page.context().close();
});

test('analytics: the shared task counts once overall and once per owner, then disappears after deletion', async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await pageFor(browser, director.email);
  const session = await sessionOf(page);
  const before = await marketingAnalytics(session);
  expect(before.people.get(contributorA.id)?.get('in_review') ?? 0).toBeGreaterThanOrEqual(1);
  expect(before.people.get(contributorB.id)?.get('in_review')).toBe(1);

  await page.goto('/marketing/analytics');
  await expect(doughnut(page)).toHaveAttribute('aria-label', new RegExp(`^Tasks by status: ${before.total} tasks?;`));
  await expect(page.getByText(/counts once in the overview and once for each owner/)).toBeVisible();
  const rowB = bars(page).getByRole('listitem').filter({ hasText: contributorB.name });
  await expect(rowB).toContainText('1 In Review');
  await expectAxeClean(page);

  await page.goto(`/marketing?task=${shared.id}`);
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: /Delete/ }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete task' }).click();
  await expect(page.getByText('Task deleted').first()).toBeVisible();

  const after = await marketingAnalytics(session);
  expect(after.total).toBe(before.total - 1); // one task, not one per owner
  expect(after.byStatus.get('in_review') ?? 0).toBe((before.byStatus.get('in_review') ?? 0) - 1);
  expect(after.people.get(contributorA.id)?.get('in_review') ?? 0).toBe((before.people.get(contributorA.id)?.get('in_review') ?? 0) - 1);
  expect(after.people.has(contributorB.id)).toBe(false); // their only task is gone: no bar
  await page.goto('/marketing/analytics');
  if (after.total === 0) {
    await expect(page.getByText('No tasks to chart yet')).toBeVisible(); // a fresh seed has no other marketing tasks
  } else {
    await expect(doughnut(page)).toHaveAttribute('aria-label', new RegExp(`^Tasks by status: ${after.total} tasks?`));
    await expect(bars(page).getByRole('listitem').filter({ hasText: contributorB.name })).toHaveCount(0);
  }
  await page.context().close(); // also ends `session`, which is this page's request context

  // Contributor B had only the shared task: their personal view is now empty.
  const personal = await pageFor(browser, contributorB.email);
  await personal.goto('/marketing/analytics');
  await expect(personal.getByText('No tasks to chart yet')).toBeVisible();
  await personal.context().close();
});

test('the CEO sees both workspace views and switches between them', async ({ browser }) => {
  test.setTimeout(60_000);
  const ceo = await apiAs('ceo');
  const software = (await ceo.call('GET', '/analytics/software?limit=25')).json;
  const marketing = (await ceo.call('GET', '/marketing/analytics?limit=25')).json;
  await ceo.ctx.dispose();
  const page = await pageAs(browser, 'ceo');
  await page.goto('/analytics');
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link').first()).toHaveText('Analytics');
  await expectTotal(page, software.total);
  const switcher = page.getByRole('navigation', { name: 'Analytics workspace' });
  await expect(switcher.getByRole('link', { name: 'Software' })).toHaveAttribute('aria-current', 'page');
  await switcher.getByRole('link', { name: 'Marketing' }).click();
  await expect(page).toHaveURL(/\/marketing\/analytics$/);
  await expectTotal(page, marketing.total);
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link').first()).toHaveText('Analytics');
  await page.context().close();
});
