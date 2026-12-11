import AxeBuilder from '@axe-core/playwright';
import { type APIRequestContext, type Browser, expect, type Locator, type Page, request, test } from '@playwright/test';
import { apiAs, BASE, hasRole, loginFor, reserveRedeem, type RoleName, stateFile, uniqueKey } from './fixtures';

/*
 * Contract 0.9.0 browser acceptance, BE-MKT-01 (docs/backend/api-handoff.md, "Browser acceptance"), through the real UI
 * and API on a freshly seeded database. Two marketing managers (seeded + invited) and two contributors (seeded +
 * invited):
 *  - The CEO creates brands under different managers. Manager A adds a shared task, a task for contributor A only,
 *    and an unassigned row.
 *  - CEO oversight across brands and the workspace switcher; both owners see the shared row; sibling rows stay
 *    private; cross-department routes and requests are denied.
 *  - An owner saves 90% + Completed with a blank completion date.
 *  - A concurrent edit surfaces STALE_VERSION, keeps the draft, and the retry saves.
 *  - A removed owner's deep link shows "no longer available"; brand transfer moves management to the new manager while
 *    the former manager keeps the rows they created (0.11.0).
 *  - Logout and switching accounts in one browser never shows the previous person's tracker.
 */
test.describe.configure({ mode: 'serial' });
test.skip(!hasRole('marketing_manager') || !hasRole('marketing_contributor'), 'Needs a 0.9.0 seed with the marketing roles');

const run = uniqueKey('MK');
const PASSWORD = 'marketing-e2e-pass';
const email = (label: string) => `${label}-${run.toLowerCase()}-${Math.random().toString(36).slice(2, 6)}@example.test`;

type Person = { id: string; name: string };
type Session = { ctx: APIRequestContext; call: (method: string, path: string, body?: unknown) => Promise<{ status: number; json: any }> };

const brandA = { name: `Hope Club ${run}`, code: `A${run}`.slice(0, 10), id: '' }; // seeded manager A
const brandB = { name: `Sufrah ${run}`, code: `B${run}`.slice(0, 10), id: '' }; // invited manager B
const sharedTask = { title: `Launch reel ${run}`, id: '', code: '' };
const ownTask = { title: `Caption sheet ${run}`, id: '' }; // contributor A only
const unassigned = { title: `Backlog idea ${run}`, id: '' };
const managerB = { name: `Mira Manager ${run}`, email: email('mgr-b'), id: '' };
const contributorB = { name: `Cole Contributor ${run}`, email: email('con-b'), id: '' };
let managerA: Person;
let contributorA: Person;

async function pageAs(browser: Browser, role: RoleName): Promise<Page> {
  const context = await browser.newContext({ storageState: stateFile(role) });
  return context.newPage();
}

async function invite(name: string, role: string, address: string): Promise<string> {
  const ceo = await apiAs('ceo');
  const res = await ceo.call('POST', '/users/invite', { email: address, name, role });
  expect(res.status, `invite ${name}`).toBe(200);
  await ceo.ctx.dispose();
  const anon = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
  const { csrfToken } = await (await anon.get('/api/v1/auth/csrf')).json();
  await reserveRedeem();
  const redeem = await anon.post('/api/v1/auth/redeem', { headers: { 'X-CSRF-Token': csrfToken }, data: { token: res.json.token, password: PASSWORD } });
  expect(redeem.ok(), `redeem ${name}`).toBe(true);
  await anon.dispose();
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

async function uiLogin(page: Page, address: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(address);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

async function signOut(page: Page) {
  await page.getByRole('button', { name: /Account menu/ }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
}

const brandSection = (page: Page, brand: { name: string; code: string }): Locator => page.getByRole('region', { name: `${brand.name} ${brand.code}`, exact: true });
const rowFor = (section: Locator, title: string): Locator => section.getByRole('table').getByRole('row').filter({ hasText: title });
/** Tracker cells in column order after the Task ID row header. */
const COL = { title: 0, description: 1, assigned: 2, deadline: 3, progress: 4, status: 5, priority: 6, assignedBy: 7, owners: 8, completion: 9, remarks: 10, link: 11 };
const cell = (row: Locator, column: keyof typeof COL) => row.getByRole('cell').nth(COL[column]);

async function expectAxeClean(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

test.beforeAll(async () => {
  managerB.id = await invite(managerB.name, 'marketing_manager', managerB.email);
  contributorB.id = await invite(contributorB.name, 'marketing_contributor', contributorB.email);
  for (const [role, set] of [['marketing_manager', (p: Person) => (managerA = p)], ['marketing_contributor', (p: Person) => (contributorA = p)]] as const) {
    const s = await apiAs(role);
    const me = await s.call('GET', '/auth/me');
    set({ id: me.json.id, name: me.json.name });
    await s.ctx.dispose();
  }
});

test('CEO creates brands under different managers; marketing roles get no software specialty', async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await pageAs(browser, 'ceo');
  await page.goto('/marketing');
  await expect(page.getByRole('heading', { name: 'Brand tracker', level: 1 })).toBeVisible();
  // The CEO has both departments: the switcher marks Marketing as current.
  const switcher = page.getByRole('navigation', { name: 'Workspace' });
  await expect(switcher.getByRole('link', { name: 'Marketing' })).toHaveAttribute('aria-current', 'page');

  for (const [brand, manager] of [[brandA, managerA.name], [brandB, managerB.name]] as const) {
    await page.getByRole('button', { name: 'New brand' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'New brand' });
    await dialog.getByLabel('Brand name').fill(brand.name);
    await dialog.getByLabel('Brand code').fill(brand.code.toLowerCase()); // normalized to uppercase as typed
    await expect(dialog.getByLabel('Brand code')).toHaveValue(brand.code);
    await dialog.getByLabel('Marketing manager').selectOption({ label: manager });
    await dialog.getByRole('button', { name: 'Create brand' }).click();
    await expect(dialog).toBeHidden();
    const section = brandSection(page, brand);
    await expect(section).toBeVisible();
    await expect(section.getByText(`Managed by ${manager}`)).toBeVisible();
  }

  // A duplicate code maps to the code field.
  await page.getByRole('button', { name: 'New brand' }).first().click();
  const dup = page.getByRole('dialog', { name: 'New brand' });
  await dup.getByLabel('Brand name').fill('Duplicate');
  await dup.getByLabel('Brand code').fill(brandA.code);
  await dup.getByLabel('Marketing manager').selectOption({ label: managerA.name });
  await dup.getByRole('button', { name: 'Create brand' }).click();
  await expect(dup.getByText('This code is already used by another brand.')).toBeVisible();
  await dup.getByRole('button', { name: 'Cancel' }).click();

  const ceo = await apiAs('ceo');
  const brands = await ceo.call('GET', '/marketing/brands?limit=100');
  brandA.id = brands.json.items.find((b: any) => b.code === brandA.code).id;
  brandB.id = brands.json.items.find((b: any) => b.code === brandB.code).id;
  await ceo.ctx.dispose();

  // Admin (0.10.0): marketing accounts live in the Marketing tab with marketing roles and specialties only.
  await page.goto('/admin?tab=users&dept=marketing');
  const row = page.getByRole('list', { name: 'Marketing people' }).getByRole('listitem').filter({ hasText: contributorB.name });
  await expect(row.getByText('Marketing Contributor')).toBeVisible();
  await row.getByRole('button', { name: `Actions for ${contributorB.name}` }).click();
  await expect(page.getByRole('menuitem', { name: 'Marketing Manager' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Senior Developer' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: /Set specialty/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.context().close();
});

test('Manager A adds a shared task, a single-owner task and an unassigned row; sees only their brand', async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await pageAs(browser, 'marketing_manager');
  await page.goto('/');
  await expect(page).toHaveURL(/\/marketing$/); // marketing-only account lands on the tracker
  const section = brandSection(page, brandA);
  await expect(section).toBeVisible();
  await expect(brandSection(page, brandB)).toHaveCount(0);
  // Software-only shell features are absent. The bell holds this department's inbox only (contract 0.14.0).
  await page.getByRole('button', { name: /^Notifications/ }).click();
  await expect(page.getByRole('dialog', { name: 'Notifications' }).getByRole('tablist')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /Search/ })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Workspace' })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Projects' })).toHaveCount(0);

  const addTask = async (title: string, owners: string[], extra?: (d: Locator) => Promise<void>) => {
    await section.getByRole('button', { name: 'Add task' }).first().click();
    const dialog = page.getByRole('dialog', { name: `Add task to ${brandA.name}` });
    await dialog.getByLabel('Task title').fill(title);
    for (const owner of owners) {
      await dialog.getByRole('searchbox', { name: 'Find a contributor' }).fill(owner);
      await dialog.getByRole('list', { name: 'Contributors' }).getByRole('button', { name: owner }).click();
      await expect(dialog.getByRole('list', { name: 'Selected owners' }).getByRole('button', { name: `Remove ${owner}` })).toBeVisible();
    }
    if (extra) await extra(dialog);
    await dialog.getByRole('button', { name: 'Add task' }).click();
    await expect(dialog).toBeHidden();
    await expect(rowFor(section, title)).toBeVisible();
  };

  await addTask(sharedTask.title, [contributorA.name, contributorB.name], async (d) => {
    await d.getByLabel('Assigned date').fill('2026-12-01');
    await d.getByLabel('Deadline').fill('2026-12-20');
    await d.getByLabel('Priority').selectOption({ label: 'High' });
  });
  await addTask(ownTask.title, [contributorA.name]);
  await addTask(unassigned.title, []);

  const shared = rowFor(section, sharedTask.title);
  await expect(cell(shared, 'owners')).toHaveText(new RegExp(`${contributorA.name}.*${contributorB.name}|${contributorB.name}.*${contributorA.name}`));
  await expect(cell(shared, 'assignedBy')).toHaveText(managerA.name);
  await expect(cell(shared, 'priority')).toHaveText('High');
  // Unset values stay blank: no progress, status or completion date yet.
  const empty = rowFor(section, unassigned.title);
  for (const column of ['progress', 'status', 'completion', 'owners', 'deadline', 'link'] as const) await expect(cell(empty, column)).toHaveText('');

  const manager = await apiAs('marketing_manager');
  const tasks = await manager.call('GET', `/marketing/brands/${brandA.id}/tasks?limit=50`);
  const byTitle = (t: string) => tasks.json.items.find((x: any) => x.title === t);
  sharedTask.id = byTitle(sharedTask.title).id;
  sharedTask.code = byTitle(sharedTask.title).taskCode;
  ownTask.id = byTitle(ownTask.title).id;
  unassigned.id = byTitle(unassigned.title).id;
  expect(sharedTask.code).toMatch(new RegExp(`^${brandA.code}-\\d{3}$`));
  // Manager A cannot see Manager B's brand (404/403) nor reach software data.
  expect([403, 404]).toContain((await manager.call('GET', `/marketing/brands/${brandB.id}`)).status);
  expect((await manager.call('GET', '/projects')).status).toBe(403);
  await manager.ctx.dispose();
  await expectAxeClean(page);
  await page.context().close();
});

test('CEO oversight: every brand and row, and switching to the software workspace', async ({ browser }) => {
  const page = await pageAs(browser, 'ceo');
  await page.goto('/marketing');
  const a = brandSection(page, brandA);
  await expect(rowFor(a, unassigned.title)).toBeVisible();
  await expect(rowFor(a, ownTask.title)).toBeVisible();
  await expect(brandSection(page, brandB)).toBeVisible();
  await page.getByRole('navigation', { name: 'Workspace' }).getByRole('link', { name: 'Software' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Projects' })).toBeVisible();
  // Settings is shared and keeps the workspace the CEO came from.
  await page.goto('/marketing');
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Brand tracker' })).toBeVisible();
  await page.context().close();
});

test('Contributor A updates their rows only: 90% + Completed with a blank completion date', async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await pageAs(browser, 'marketing_contributor');
  await page.goto('/projects');
  await expect(page).toHaveURL(/\/marketing$/); // software routes send marketing accounts to their tracker
  const section = brandSection(page, brandA);
  await expect(rowFor(section, sharedTask.title)).toBeVisible();
  await expect(rowFor(section, ownTask.title)).toBeVisible();
  await expect(rowFor(section, unassigned.title)).toHaveCount(0); // sibling rows stay private
  await expect(section.getByRole('button', { name: 'Add task' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New brand' })).toHaveCount(0);

  // Manager A's assignment reached this contributor's marketing inbox, and it opens the row (contract 0.14.0).
  await page.getByRole('button', { name: /^Notifications, \d+ unread/ }).click();
  const inbox = page.getByRole('dialog', { name: 'Notifications' });
  await inbox.getByRole('button', { name: new RegExp(`changed who owns a task.*${sharedTask.code}`) }).first().click();
  await expect(page).toHaveURL(new RegExp(`task=${sharedTask.id}`));
  await page.goto('/marketing');

  await rowFor(section, sharedTask.title).getByRole('link', { name: new RegExp(sharedTask.code) }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading', { name: sharedTask.title })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`task=${sharedTask.id}`));
  await expect(sheet.getByLabel('Task title')).toHaveCount(0); // planning fields are the manager's
  await expect(sheet.getByLabel('Deadline')).toHaveCount(0);
  await sheet.getByLabel('Current progress (%)').fill('90');
  await sheet.getByLabel('Status').selectOption({ label: 'Completed' });
  await sheet.getByLabel('Link').fill('https://drive.example.com/reel');
  await expectAxeClean(page);
  const patch = page.waitForRequest((r) => r.method() === 'PATCH' && r.url().includes(`/marketing/tasks/${sharedTask.id}`));
  await sheet.getByRole('button', { name: 'Save changes' }).click();
  const body = (await patch).postDataJSON();
  expect(Object.keys(body).sort()).toEqual(['expectedVersion', 'link', 'progress', 'status']); // only edited fields
  await expect(page.getByText('Task saved').first()).toBeVisible();
  await sheet.getByRole('button', { name: 'Close' }).first().click(); // Escape would first dismiss the toast layer
  await expect(sheet).toBeHidden();

  const shared = rowFor(section, sharedTask.title);
  await expect(cell(shared, 'progress')).toHaveText('90%');
  await expect(cell(shared, 'status')).toHaveText('Completed');
  await expect(cell(shared, 'completion')).toHaveText('');
  const link = cell(shared, 'link').getByRole('link');
  await expect(link).toHaveAttribute('href', 'https://drive.example.com/reel');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');

  const me = await apiAs('marketing_contributor');
  expect((await me.call('GET', '/projects')).status).toBe(403);
  expect((await me.call('GET', '/marketing/people?purpose=owner')).status).toBe(403);
  expect([403, 404]).toContain((await me.call('GET', `/marketing/tasks/${unassigned.id}`)).status);
  expect((await me.call('PATCH', `/marketing/tasks/${ownTask.id}`, { expectedVersion: 1, title: 'Not mine to plan' })).status).toBe(403);
  await me.ctx.dispose();

  // Narrow screens: cards instead of the table, no page-level horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(section.getByRole('table')).toBeHidden();
  await expect(section.getByRole('link', { name: new RegExp(sharedTask.title) })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.context().close();
});

test('Software accounts are denied the tracker in the UI and the API', async ({ browser }) => {
  const page = await pageAs(browser, 'junior');
  await page.goto('/marketing');
  await expect(page.getByRole('heading', { name: 'Not available' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Brand tracker' })).toHaveCount(0);
  const junior = await apiAs('junior');
  expect((await junior.call('GET', '/marketing/brands')).status).toBe(403);
  await junior.ctx.dispose();
  await page.context().close();
});

test('Contributor B: shared row only, a concurrent edit keeps the draft, a removed owner’s deep link is cleared', async ({ browser }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  await uiLogin(page, contributorB.email, PASSWORD);
  await expect(page).toHaveURL(/\/marketing$/);
  const section = brandSection(page, brandA);
  await expect(rowFor(section, sharedTask.title)).toBeVisible();
  await expect(cell(rowFor(section, sharedTask.title), 'progress')).toHaveText('90%'); // A's update is visible to B
  await expect(rowFor(section, ownTask.title)).toHaveCount(0);
  await expect(rowFor(section, unassigned.title)).toHaveCount(0);

  // Concurrent edit: A saves remarks while B has the sheet open.
  await page.goto(`/marketing?task=${sharedTask.id}`);
  const sheet = page.getByRole('dialog');
  const remarks = sheet.getByLabel('Remarks / latest update');
  await expect(remarks).toBeVisible();
  const a = await apiAs('marketing_contributor');
  const current = await a.call('GET', `/marketing/tasks/${sharedTask.id}`);
  expect((await a.call('PATCH', `/marketing/tasks/${sharedTask.id}`, { expectedVersion: current.json.version, remarks: 'Client approved' })).status).toBe(200);
  await a.ctx.dispose();
  await remarks.fill('Sent final cut');
  const reload = page.waitForResponse((r) => r.request().method() === 'GET' && r.url().includes(`/marketing/tasks/${sharedTask.id}`));
  await sheet.getByRole('button', { name: 'Save changes' }).click();
  await expect(sheet.getByRole('alert')).toContainText('Changed by someone else');
  await reload;
  await expect(remarks).toHaveValue('Sent final cut'); // the draft survives the reload
  await sheet.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Task saved').first()).toBeVisible();
  await sheet.getByRole('button', { name: 'Close' }).first().click();
  await expect(sheet).toBeHidden();
  await expect(cell(rowFor(section, sharedTask.title), 'remarks')).toHaveText('Sent final cut');

  // Manager A removes B as an owner; B's deep link no longer opens the row.
  const manager = await apiAs('marketing_manager');
  const latest = await manager.call('GET', `/marketing/tasks/${sharedTask.id}`);
  expect((await manager.call('PATCH', `/marketing/tasks/${sharedTask.id}`, { expectedVersion: latest.json.version, ownerIds: [contributorA.id] })).status).toBe(200);
  await manager.ctx.dispose();
  await page.goto(`/marketing?task=${sharedTask.id}`);
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'This task is no longer available' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();
  await expect(page).not.toHaveURL(/task=/);
  await expect(brandSection(page, brandA)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Nothing assigned to you yet' })).toBeVisible();

  // Account switching in the same browser: sign out, sign in as Manager B. Nothing of B's contributor view remains.
  await signOut(page);
  await uiLogin(page, managerB.email, PASSWORD);
  await expect(page).toHaveURL(/\/marketing$/);
  await expect(brandSection(page, brandB)).toBeVisible();
  await expect(brandSection(page, brandA)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New brand' })).toBeVisible();
  await context.close();
});

test('CEO transfers a brand: the new manager gains it; the previous manager keeps only the rows they created', async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await pageAs(browser, 'ceo');
  await page.goto('/marketing');
  const section = brandSection(page, brandA);
  await section.getByRole('button', { name: `More actions for ${brandA.name}` }).click();
  await page.getByRole('menuitem', { name: /Edit brand/ }).click();
  const dialog = page.getByRole('dialog', { name: `Edit ${brandA.name}` });
  await dialog.getByLabel('Marketing manager').selectOption({ label: managerB.name });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Brand transferred').first()).toBeVisible();
  await expect(section.getByText(`Managed by ${managerB.name}`)).toBeVisible();
  await page.context().close();

  // Contract 0.11.0: the former manager keeps the rows they created (full edit and delete) and the brand context needed
  // to open them, but not brand management (no Add task, no brand actions).
  const formerPage = await pageAs(browser, 'marketing_manager');
  await formerPage.goto(`/marketing?task=${sharedTask.id}`);
  const sheet = formerPage.getByRole('dialog');
  await expect(sheet.getByLabel('Task title')).toBeVisible();
  await expect(sheet.getByRole('button', { name: /Delete/ })).toBeVisible();
  await sheet.getByRole('button', { name: 'Close' }).last().click();
  const kept = brandSection(formerPage, brandA);
  await expect(kept.getByText(`Managed by ${managerB.name}`)).toBeVisible();
  await expect(kept.getByRole('button', { name: 'Add task' })).toHaveCount(0);
  await expect(kept.getByRole('button', { name: `More actions for ${brandA.name}` })).toHaveCount(0);
  await formerPage.context().close();

  const next = await login(managerB.email);
  const visible = await next.call('GET', `/marketing/brands/${brandA.id}`);
  expect(visible.status).toBe(200);
  expect(visible.json.manager.id).toBe(managerB.id);
  expect(visible.json.canManage).toBe(true);
  await next.ctx.dispose();
  expect(loginFor('marketing_manager').email).not.toBe(managerB.email);
});

test('tracker layout and accessibility: every spec width, both themes, row sheet open', async ({ browser }) => {
  test.setTimeout(180_000);
  for (const theme of ['light', 'dark'] as const) {
    // Seeded accounts store theme 'system' on the server, which wins after sign-in: emulate the OS scheme as well.
    const context = await browser.newContext({ storageState: stateFile('ceo'), colorScheme: theme });
    await context.addInitScript((t) => localStorage.setItem('pm.ui-preferences.v1', JSON.stringify({ theme: t, density: 'comfortable' })), theme);
    const page = await context.newPage();
    for (const width of [320, 390, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/marketing');
      await expect(rowOrCard(page, sharedTask.title)).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `page-level horizontal overflow at ${width}px (${theme})`).toBeLessThanOrEqual(0);
      if (width === 390 || width === 1440) {
        await expectAxeClean(page);
        await page.screenshot({ path: `test-results/screenshots/marketing-tracker-${theme}-${width}.png`, fullPage: true });
        await page.goto(`/marketing?task=${sharedTask.id}`);
        await expect(page.getByRole('dialog').getByRole('heading', { name: sharedTask.title })).toBeVisible();
        await page.waitForLoadState('networkidle');
        await expectAxeClean(page);
        await page.screenshot({ path: `test-results/screenshots/marketing-sheet-${theme}-${width}.png` });
      }
    }
    await context.close();
  }
});

/** The row's table cell on wide containers, its card link on narrow ones. */
const rowOrCard = (page: Page, title: string): Locator => page.getByRole('main').getByText(title, { exact: true }).locator('visible=true').first();
