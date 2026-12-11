import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, request, test } from '@playwright/test';
import { apiAs, BASE, reserveAccountLink, reserveRedeem, stateFile, uniqueKey } from './fixtures';

/*
 * Contract 0.10.0 browser acceptance, BE-PEOPLE-02 (docs/backend/api-handoff.md), through the real UI and API on a
 * freshly seeded database:
 *  - The CEO invites one person from each department tab; the marketing draft starts as a software invite and the
 *    department is changed before submitting (role and specialty are cleared).
 *  - Each person appears only in their own tab; CEOs appear only in the organization section.
 *  - Same-domain role change; specialty edit and clear; a cross-domain change is refused by the server.
 *  - The two tabs paginate independently.
 */
test.describe.configure({ mode: 'serial' });

const run = uniqueKey('PP');
const PASSWORD = 'people-e2e-pass-1';
const softwarePerson = { name: `Sofia Software ${run}`, id: '' };
const marketingPerson = { name: `Mateo Marketing ${run}`, id: '' };
const email = (label: string) => `${label}-${run.toLowerCase()}-${Math.random().toString(36).slice(2, 6)}@example.test`;
let ceoName = '';

const tabList = (page: Page, label: 'Software Development' | 'Marketing'): Locator => page.getByRole('list', { name: `${label} people` });
const organization = (page: Page): Locator => page.getByRole('region', { name: 'Organization' });

async function openTab(page: Page, label: 'Software Development' | 'Marketing') {
  await page.getByRole('tab', { name: label }).click();
  await expect(tabList(page, label)).toBeVisible();
}

async function redeem(token: string) {
  const anon = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
  const { csrfToken } = await (await anon.get('/api/v1/auth/csrf')).json();
  await reserveRedeem();
  const res = await anon.post('/api/v1/auth/redeem', { headers: { 'X-CSRF-Token': csrfToken }, data: { token, password: PASSWORD } });
  expect(res.ok(), `redeem invitation ${res.status()} ${await res.text()}`).toBe(true);
  await anon.dispose();
}

async function expectAxeClean(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

async function inviteThroughUi(page: Page, fill: (dialog: Locator) => Promise<void>): Promise<string> {
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite a person' });
  await fill(dialog);
  await reserveAccountLink();
  await dialog.getByRole('button', { name: 'Create invitation' }).click();
  const link = page.getByRole('dialog', { name: 'Invitation link' });
  const url = new URL((await link.locator('code').textContent()) ?? '');
  await link.getByRole('button', { name: 'Done' }).click();
  return url.searchParams.get('token') ?? '';
}

test.beforeAll(async () => {
  const ceo = await apiAs('ceo');
  ceoName = (await ceo.call('GET', '/auth/me')).json.name;
  await ceo.ctx.dispose();
});

test('CEO invites one person per department; a department change clears the draft role and specialty', async ({ browser }) => {
  test.setTimeout(90_000);
  const context = await browser.newContext({ storageState: stateFile('ceo') });
  const page = await context.newPage();
  await page.goto('/admin?tab=users');

  const softwareToken = await inviteThroughUi(page, async (dialog) => {
    await expect(dialog.getByLabel('Department')).toHaveValue('software');
    await dialog.getByLabel('Name').fill(softwarePerson.name);
    await dialog.getByLabel('Email').fill(email('sw'));
    await dialog.getByLabel('Role').selectOption({ label: 'Junior Developer' });
    await dialog.getByLabel('Primary specialty').selectOption({ label: 'Frontend Developer' });
  });

  const marketingToken = await inviteThroughUi(page, async (dialog) => {
    await dialog.getByLabel('Name').fill(marketingPerson.name);
    await dialog.getByLabel('Email').fill(email('mk'));
    // Start as a software draft, then switch department before submitting.
    await dialog.getByLabel('Role').selectOption({ label: 'Senior Developer' });
    await dialog.getByLabel('Primary specialty').selectOption({ label: 'Backend Developer' });
    await dialog.getByLabel('Department').selectOption({ label: 'Marketing' });
    await expect(dialog.getByLabel('Role')).toHaveValue('');
    await expect(dialog.getByLabel('Primary specialty')).toHaveValue('');
    await expect(dialog.getByLabel('Role').locator('option')).toHaveText(['Choose a role', 'Manager', 'Marketing Manager', 'Marketing Contributor']);
    await expect(dialog.getByLabel('Primary specialty').locator('option')).toHaveText(['Not specified', 'Creative Design', 'Video Editing', 'Content Marketing', 'Paid Media', 'Web Development']);
    await dialog.getByLabel('Role').selectOption({ label: 'Marketing Contributor' });
    await dialog.getByLabel('Primary specialty').selectOption({ label: 'Video Editing' });
    await expectAxeClean(page);
  });
  await redeem(softwareToken);
  await redeem(marketingToken);

  const ceo = await apiAs('ceo');
  const byName = async (domain: string, name: string) => ((await ceo.call('GET', `/users?domain=${domain}&limit=100`)).json.items as Array<{ id: string; name: string; domain: string }>).find((u) => u.name === name);
  const sw = await byName('software', softwarePerson.name);
  const mk = await byName('marketing', marketingPerson.name);
  expect(sw?.domain).toBe('software');
  expect(mk?.domain).toBe('marketing');
  softwarePerson.id = sw?.id ?? '';
  marketingPerson.id = mk?.id ?? '';
  await ceo.ctx.dispose();
  await context.close();
});

test('each person appears only in their own tab; CEOs only in the organization section', async ({ browser }) => {
  const context = await browser.newContext({ storageState: stateFile('ceo') });
  const page = await context.newPage();
  await page.goto('/admin?tab=users');

  const junior = await apiAs('junior');
  const juniorName = (await junior.call('GET', '/auth/me')).json.name;
  await junior.ctx.dispose();
  await page.reload();

  const ceoRow = organization(page).getByRole('listitem').filter({ has: page.getByText('You', { exact: true }) });
  await expect(ceoRow).toContainText(ceoName);
  await expect(ceoRow.getByText(/^(online|offline)$/i)).toHaveCount(0);
  await expect(ceoRow.getByText('CEO', { exact: true })).toBeVisible();
  await expect(organization(page).getByText(softwarePerson.name)).toHaveCount(0);

  await openTab(page, 'Software Development');
  const software = tabList(page, 'Software Development');
  await expect(software.getByRole('listitem').filter({ hasText: softwarePerson.name }).getByText('Offline', { exact: true })).toBeVisible();
  await expect(software.getByRole('listitem').filter({ has: page.getByText(juniorName, { exact: true }) }).getByText('Online', { exact: true })).toBeVisible();
  await expect(software.getByRole('listitem').filter({ hasText: softwarePerson.name }).getByText('Frontend Developer')).toBeVisible();
  await expect(software.getByText(marketingPerson.name)).toHaveCount(0);
  await expect(software.getByText('CEO', { exact: true })).toHaveCount(0); // no CEO badge in a department

  await openTab(page, 'Marketing');
  const marketing = tabList(page, 'Marketing');
  await expect(marketing.getByText(marketingPerson.name)).toBeVisible();
  await expect(marketing.getByRole('listitem').filter({ hasText: marketingPerson.name }).getByText('Video Editing')).toBeVisible();
  await expect(marketing.getByText(softwarePerson.name)).toHaveCount(0);
  await expect(marketing.getByText('CEO', { exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(/dept=marketing/); // the open tab survives a reload
  await expectAxeClean(page);
  await context.close();
});

test('same-domain role change, specialty edit and clear; a cross-domain change is refused', async ({ browser }) => {
  test.setTimeout(90_000);
  const context = await browser.newContext({ storageState: stateFile('ceo') });
  const page = await context.newPage();
  await page.goto('/admin?tab=users&dept=marketing');
  const row = tabList(page, 'Marketing').getByRole('listitem').filter({ hasText: marketingPerson.name });

  await row.getByRole('button', { name: `Actions for ${marketingPerson.name}` }).click();
  await expect(page.getByRole('menuitem', { name: 'Senior Developer' })).toHaveCount(0); // never offered
  await page.getByRole('menuitem', { name: 'Marketing Manager' }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('They stay in Marketing.');
  await confirm.getByRole('button', { name: 'Change role' }).click();
  await expect(row.getByText('Marketing Manager')).toBeVisible();

  const setSpecialty = async (option: string, toast: string) => {
    await row.getByRole('button', { name: `Actions for ${marketingPerson.name}` }).click();
    await page.getByRole('menuitem', { name: /specialty/ }).click();
    const dialog = page.getByRole('dialog', { name: `Specialty for ${marketingPerson.name}` });
    await expect(dialog).toContainText('Department: Marketing');
    await expect(dialog.getByLabel('Primary specialty')).toBeVisible();
    expect(await dialog.getByLabel('Primary specialty').locator('option').allTextContents()).not.toContain('Frontend Developer');
    await dialog.getByLabel('Primary specialty').selectOption({ label: option });
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(toast, { exact: true })).toBeVisible();
    await expect(dialog).toBeHidden();
  };
  await setSpecialty('Paid Media', 'Specialty updated');
  await expect(row.getByText('Paid Media')).toBeVisible();
  await setSpecialty('Not specified', 'Specialty cleared');
  await expect(row.getByText('Paid Media')).toHaveCount(0);
  await expect(row.getByText('Marketing Manager')).toBeVisible(); // the role is unaffected

  // The server enforces the permanent department even for a direct request.
  const ceo = await apiAs('ceo');
  const current = (await ceo.call('GET', '/users?domain=marketing&limit=100')).json.items.find((u: { id: string }) => u.id === marketingPerson.id);
  const crossing = await ceo.call('POST', `/users/${marketingPerson.id}/role`, { expectedVersion: current.version, role: 'senior' });
  expect(crossing.status).toBe(409);
  expect(crossing.json.error.code).toBe('DOMAIN_ROLE_LOCKED');
  await ceo.ctx.dispose();
  await context.close();
});

test('the department tabs paginate independently (25 per page)', async ({ browser }) => {
  test.setTimeout(240_000);
  // Enough software accounts to need a second page, created through the API. The server allows 20 invitation or reset
  // links per minute per session (all specs share the CEO session), so a 429 waits for the window to reset.
  const ceo = await apiAs('ceo');
  for (let i = 0; i < 26; i++) {
    const body = { email: email(`pg${i}`), name: `Page Filler ${run} ${String(i).padStart(2, '0')}`, role: 'trainee', domain: 'software' };
    let res = await ceo.call('POST', '/users/invite', body);
    for (let wait = 0; res.status === 429 && wait < 6; wait++) {
      await new Promise((r) => setTimeout(r, 15_000));
      res = await ceo.call('POST', '/users/invite', body);
    }
    expect(res.status).toBe(200);
  }
  await ceo.ctx.dispose();

  const context = await browser.newContext({ storageState: stateFile('ceo') });
  const page = await context.newPage();
  await page.goto('/admin?tab=users&dept=software');
  const software = tabList(page, 'Software Development');
  await expect(software.getByRole('listitem')).toHaveCount(25);
  await page.getByRole('button', { name: 'More Software Development people' }).click();
  await expect.poll(async () => software.getByRole('listitem').count()).toBeGreaterThan(25);
  const loaded = await software.getByRole('listitem').count();

  // Marketing has its own first page and no inherited cursor.
  await openTab(page, 'Marketing');
  await expect(page.getByRole('button', { name: 'More Marketing people' })).toHaveCount(0);
  expect(await tabList(page, 'Marketing').getByRole('listitem').count()).toBeLessThan(25);

  // Back to Software: the pages already loaded are kept.
  await openTab(page, 'Software Development');
  await expect(software.getByRole('listitem')).toHaveCount(loaded);
  await context.close();
});
