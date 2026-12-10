import AxeBuilder from '@axe-core/playwright';
import { type APIRequestContext, type Browser, expect, type Locator, type Page, request, test } from '@playwright/test';
import { apiAs, BASE, reserveAccountLink, reserveRedeem, type RoleName, stateFile, uniqueKey } from './fixtures';

/*
 * Contract 0.8.0 browser acceptance (docs/backend/api-handoff.md, "Team Lead, staffing and specialties"), through the
 * real UI and API on a freshly seeded database:
 *  - CEO invites with a specialty, edits and clears it; role and specialty display independently.
 *  - Manager A creates a project and designates the seeded Team Lead; Manager B staffs a developer on their project.
 *  - The lead opens A, is denied B, adds an unassigned developer, and sees the shared developer's badge and the
 *    manager-only action. Manager A adds the shared developer; both rosters persist.
 *  - Replacing the lead is blocked by their open work (REASSIGN_FIRST), succeeds after hand-off, and the former lead
 *    loses access.
 */
test.describe.configure({ mode: 'serial' });

const run = uniqueKey('ST');
const PASSWORD = 'staffing-e2e-pass';
const shared = { name: `Dana DB ${run}`, id: '' }; // senior, database administrator; staffed on Manager B's project
const free = { name: `Una Free ${run}`, id: '' }; // junior with no other project
const nextLead = { name: `Lena Lead ${run}`, id: '' };
const projectA = { name: `Apollo ${run}`, key: `A${run}`.slice(0, 10), id: '' };
const projectB = { name: `Borealis ${run}`, key: `B${run}`.slice(0, 10), id: '' };
let managerB: Session;
let leadId = '';

type Session = { ctx: APIRequestContext; call: (method: string, path: string, body?: unknown) => Promise<{ status: number; json: any }> };

async function pageAs(browser: Browser, role: RoleName): Promise<Page> {
  const context = await browser.newContext({ storageState: stateFile(role) });
  return context.newPage();
}

const email = (label: string) => `${label}-${run.toLowerCase()}-${Math.random().toString(36).slice(2, 6)}@example.test`;

async function redeem(token: string) {
  const anon = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
  const { csrfToken } = await (await anon.get('/api/v1/auth/csrf')).json();
  await reserveRedeem();
  const res = await anon.post('/api/v1/auth/redeem', { headers: { 'X-CSRF-Token': csrfToken }, data: { token, password: PASSWORD } });
  expect(res.ok(), 'redeem invitation').toBe(true);
  await anon.dispose();
}

/** CEO invite through the API, redeemed so the account is active; returns the new user's id. */
async function invited(name: string, role: string, address: string, specialty?: string): Promise<string> {
  const ceo = await apiAs('ceo');
  const invite = await ceo.call('POST', '/users/invite', { email: address, name, role, ...(specialty ? { specialty } : {}) });
  expect(invite.status, `invite ${name}`).toBe(200);
  await ceo.ctx.dispose();
  await redeem(invite.json.token);
  return invite.json.id as string;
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

const aboutValue = (page: Page, term: string): Locator => page.locator(`div:has(> dt:text-is("${term}")) > dd`);
const personRow = (scope: Page | Locator, name: string): Locator => scope.getByRole('listitem').filter({ hasText: name });

/** People lists page 25 at a time (0.10.0): load further pages until the person's row is there. */
async function showPerson(page: Page, name: string): Promise<Locator> {
  const row = personRow(page.getByRole('list', { name: 'Software Development people' }), name);
  const more = page.getByRole('button', { name: 'More Software Development people' });
  for (let i = 0; i < 20 && !(await row.count()); i++) {
    if (!(await more.isVisible())) break;
    await more.click();
    await expect(more.or(row).first()).toBeVisible();
  }
  return row;
}

async function expectAxeClean(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

test('CEO invites with a specialty, edits and clears it; role and specialty display independently', async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await pageAs(browser, 'ceo');
  await page.goto('/admin');
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite a person' });
  await expect(dialog.getByLabel('Department')).toHaveValue('software');
  await dialog.getByLabel('Name').fill(shared.name);
  await dialog.getByLabel('Email').fill(email('dana'));
  await dialog.getByLabel('Role').selectOption({ label: 'Senior Developer' });
  await dialog.getByLabel('Primary specialty').selectOption({ label: 'Database Administrator' });
  await expectAxeClean(page);
  await reserveAccountLink();
  await dialog.getByRole('button', { name: 'Create invitation' }).click();
  const link = page.getByRole('dialog', { name: 'Invitation link' });
  const url = new URL((await link.locator('code').textContent()) ?? '');
  await link.getByRole('button', { name: 'Done' }).click();
  await redeem(url.searchParams.get('token') ?? '');
  await page.reload(); // the account became active out of band (redeemed above); load the current list

  await expect(page.getByRole('list', { name: 'Software Development people' })).toBeVisible();
  const row = await showPerson(page, shared.name);
  await expect(row.getByText('Senior Developer')).toBeVisible();
  await expect(row.getByText('Database Administrator')).toBeVisible();

  // Edit, then clear, the specialty: the role is unaffected each time.
  const setSpecialty = async (menuItem: string, option: string, toast: string) => {
    await row.getByRole('button', { name: `Actions for ${shared.name}` }).click();
    await page.getByRole('menuitem', { name: menuItem }).click();
    const edit = page.getByRole('dialog', { name: `Specialty for ${shared.name}` });
    await expect(edit.getByText('Role stays Senior Developer.', { exact: false })).toBeVisible();
    await edit.getByLabel('Primary specialty').selectOption({ label: option });
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(toast, { exact: true })).toBeVisible();
    await expect(edit).toBeHidden();
  };
  await setSpecialty('Change specialty…', 'Backend Developer', 'Specialty updated');
  await expect(row.getByText('Backend Developer')).toBeVisible();
  await expect(row.getByText('Senior Developer')).toBeVisible();
  await setSpecialty('Change specialty…', 'Not specified', 'Specialty cleared');
  await expect(row.getByText(/Developer$|Administrator$|UI\/UX/)).toHaveText(['Senior Developer']);
  await setSpecialty('Set specialty…', 'Database Administrator', 'Specialty updated');
  await expect(row.getByText('Database Administrator')).toBeVisible();

  // The new role is offered everywhere roles are chosen.
  await row.getByRole('button', { name: `Actions for ${shared.name}` }).click();
  await expect(page.getByRole('menuitem', { name: 'Team Lead' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.context().close();

  const ceo = await apiAs('ceo');
  shared.id = (((await ceo.call('GET', '/users?limit=100')).json.items) as Array<{ id: string; name: string }>).find((u) => u.name === shared.name)?.id ?? '';
  await ceo.ctx.dispose();
  expect(shared.id).not.toBe('');
});

test('setup: Manager B staffs the shared developer; an unassigned developer and a second lead exist', async () => {
  const managerBEmail = email('mgrb');
  await invited(`Morgan B ${run}`, 'manager', managerBEmail);
  free.id = await invited(free.name, 'junior', email('una'), 'frontend');
  nextLead.id = await invited(nextLead.name, 'team_lead', email('lena'), 'full_stack');
  managerB = await login(managerBEmail);
  const created = await managerB.call('POST', '/projects', { key: projectB.key, name: projectB.name });
  expect(created.status).toBe(200);
  projectB.id = created.json.id;
  const added = await managerB.call('POST', `/projects/${projectB.id}/members`, { expectedVersion: created.json.version, userId: shared.id });
  expect(added.status).toBe(200);
  const lead = await apiAs('team_lead');
  leadId = (await lead.call('GET', '/auth/me')).json.id;
  await lead.ctx.dispose();
});

test('Manager A creates a project and designates the Team Lead in the UI', async ({ browser }) => {
  const page = await pageAs(browser, 'manager');
  await page.goto('/projects?new=1');
  const dialog = page.getByRole('dialog', { name: 'Create project' });
  await expect(dialog.getByText('Assign a Team Lead from the project overview after creating it.')).toBeVisible();
  await dialog.getByLabel('Name').fill(projectA.name);
  await dialog.getByLabel('Key').fill(projectA.key);
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { level: 1, name: projectA.name })).toBeVisible();
  projectA.id = page.url().split('/projects/')[1]!.split(/[/?]/)[0]!;

  await expect(aboutValue(page, 'Manager / Owner')).toHaveText('manager');
  await expect(aboutValue(page, 'Team Lead')).toContainText('Unassigned');
  await aboutValue(page, 'Team Lead').getByRole('button', { name: 'Assign Team Lead' }).click();
  const leadDialog = page.getByRole('dialog', { name: 'Assign Team Lead' });
  await leadDialog.getByLabel('Search Team Leads').fill('team_lead');
  await expect(leadDialog.getByRole('button', { name: 'Assign team_lead Team Lead' })).toBeVisible();
  await expectAxeClean(page);
  await leadDialog.getByRole('button', { name: 'Assign team_lead Team Lead' }).click();
  await expect(page.getByText('team_lead is now Team Lead', { exact: true })).toBeVisible();
  await expect(aboutValue(page, 'Team Lead')).toContainText('team_lead');
  const members = page.locator('section', { has: page.getByRole('heading', { name: /^Members/ }) });
  const leadRow = personRow(members, 'team_lead');
  await expect(leadRow.getByText('Team Lead', { exact: true }).first()).toBeVisible();
  // Owner and designated lead are never offered for removal.
  await expect(page.getByRole('button', { name: 'Remove team_lead' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Remove manager' })).toHaveCount(0);
  await page.context().close();
});

test('the lead opens A but not B, adds an unassigned developer, and needs manager approval for shared staff', async ({ browser }) => {
  const page = await pageAs(browser, 'team_lead');
  await page.goto(`/projects/${projectB.id}`);
  await expect(page.getByText('Not available')).toBeVisible();

  await page.goto(`/projects/${projectA.id}`);
  await expect(page.getByRole('heading', { level: 1, name: projectA.name })).toBeVisible();
  // Manager-only controls are absent for the lead (server capabilities): edit, lead control, removal.
  await expect(page.getByRole('button', { name: 'Project actions' })).toHaveCount(0);
  await expect(aboutValue(page, 'Team Lead').getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(0);

  await page.getByRole('button', { name: 'Add member' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add member' });
  await dialog.getByLabel('Search people').fill(shared.name);
  const sharedRow = personRow(dialog, shared.name);
  await expect(sharedRow.getByText('1 other project')).toBeVisible();
  await expect(sharedRow.getByText('Database Administrator')).toBeVisible();
  await expect(sharedRow.getByText('Manager approval required')).toBeVisible();
  await expect(dialog.getByRole('button', { name: `Add ${shared.name}` })).toHaveCount(0);
  await expect(dialog.getByText(/can only be added by the project manager/)).toBeVisible();
  await expectAxeClean(page);
  await page.screenshot({ path: 'test-results/screenshots/staffing-lead-approval.png' });

  await dialog.getByLabel('Search people').fill(free.name);
  await expect(personRow(dialog, free.name).getByText('No other projects')).toBeVisible();
  await dialog.getByRole('button', { name: `Add ${free.name}` }).click();
  await expect(page.getByText(`${free.name} added to ${projectA.name}`, { exact: true })).toBeVisible();
  await page.context().close();
});

test('Manager A adds the shared developer after confirming; both rosters persist', async ({ browser }) => {
  const page = await pageAs(browser, 'manager');
  await page.goto(`/projects/${projectA.id}`);
  await page.getByRole('button', { name: 'Add member' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add member' });
  await dialog.getByLabel('Search people').fill(shared.name);
  await dialog.getByRole('button', { name: `Add ${shared.name}` }).click();
  const confirm = dialog.getByRole('group', { name: `Confirm shared assignment for ${shared.name}` });
  await expect(confirm).toContainText('1 other project');
  await expect(confirm.getByRole('button', { name: 'Confirm shared assignment' })).toBeFocused();
  await page.screenshot({ path: 'test-results/screenshots/staffing-manager-share.png' });
  await confirm.getByRole('button', { name: 'Confirm shared assignment' }).click();
  await expect(page.getByText(`${shared.name} added as a shared assignment`, { exact: true })).toBeVisible();
  await expect(dialog.getByLabel('Search people')).toBeFocused();
  await page.context().close();

  const managerA = await apiAs('manager');
  const rosterA = (await managerA.call('GET', `/projects/${projectA.id}/members?limit=100`)).json.items as Array<{ id: string }>;
  await managerA.ctx.dispose();
  const rosterB = (await managerB.call('GET', `/projects/${projectB.id}/members?limit=100`)).json.items as Array<{ id: string }>;
  expect(rosterA.map((m) => m.id)).toEqual(expect.arrayContaining([shared.id, free.id, leadId]));
  expect(rosterB.map((m) => m.id)).toContain(shared.id);
});

test('replacing the lead is blocked by open work, succeeds after hand-off, and revokes the former lead', async ({ browser }) => {
  test.setTimeout(90_000);
  const managerA = await apiAs('manager');
  const task = await managerA.call('POST', `/projects/${projectA.id}/tasks`, { title: `Lead work ${run}`, assigneeId: leadId });
  expect(task.status).toBe(200);

  const page = await pageAs(browser, 'manager');
  await page.goto(`/projects/${projectA.id}`);
  const replace = async () => {
    await aboutValue(page, 'Team Lead').getByRole('button', { name: 'Change' }).click();
    const dialog = page.getByRole('dialog', { name: 'Change Team Lead' });
    await dialog.getByLabel('Search Team Leads').fill(nextLead.name);
    await dialog.getByRole('button', { name: `Make ${nextLead.name} Team Lead` }).click();
    await expect(dialog.getByRole('group', { name: `Make ${nextLead.name} Team Lead?` })).toContainText('team_lead will be removed from this project');
    await dialog.getByRole('button', { name: 'Replace Team Lead' }).click();
    return dialog;
  };
  const blocked = await replace();
  await expect(blocked.getByRole('alert')).toContainText('team_lead still has open tasks or reviews');
  await expect(aboutValue(page, 'Team Lead')).toContainText('team_lead');
  await blocked.getByRole('button', { name: 'Close' }).click();

  // Hand off the open work, then replace.
  const handedOff = await managerA.call('PATCH', `/tasks/${task.json.id}/plan`, { expectedVersion: task.json.version, assigneeId: null });
  expect(handedOff.status).toBe(200);
  await replace();
  await expect(page.getByText(`${nextLead.name} is now Team Lead`, { exact: true })).toBeVisible();
  await expect(aboutValue(page, 'Team Lead')).toContainText(nextLead.name);
  await expect(page.getByText('team_lead', { exact: true })).toHaveCount(0); // gone from the roster
  await page.context().close();

  const rosterA = (await managerA.call('GET', `/projects/${projectA.id}/members?limit=100`)).json.items as Array<{ id: string }>;
  expect(rosterA.map((m) => m.id)).toContain(nextLead.id);
  expect(rosterA.map((m) => m.id)).not.toContain(leadId);
  await managerA.ctx.dispose();

  const formerLead = await pageAs(browser, 'team_lead');
  await formerLead.goto(`/projects/${projectA.id}`);
  await expect(formerLead.getByText('Not available')).toBeVisible();
  await formerLead.context().close();
  await managerB.ctx.dispose();
});
