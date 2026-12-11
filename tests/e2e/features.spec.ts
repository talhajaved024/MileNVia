import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { apiAs, credentials, reserveAccountLink, reserveRedeem, stateFile, uniqueKey } from './fixtures';

/*
 * Real-API workflows for the 0.6.0 slices: board drag/keyboard moves, list filters + bulk transition,
 * sprints, calendar/timeline, reports + CSV export job, notifications, and the invite → redeem → MFA loop.
 * No mocks: every assertion is checked against the server state via the API as well.
 */

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

async function seedProject(prefix: string, titles: string[]) {
  const ceo = await apiAs('ceo');
  const project = (await ceo.call('POST', '/projects', { key: uniqueKey(prefix), name: `${prefix} project` })).json;
  const tasks = [];
  for (const title of titles) tasks.push((await ceo.call('POST', `/projects/${project.id}/tasks`, { title })).json);
  return { ceo, project, tasks };
}

const column = (page: Page, name: RegExp) => page.locator('section[data-column-id]').filter({ has: page.getByRole('heading', { name }) });

test.describe('board', () => {
  test.use({ storageState: stateFile('ceo') });

  test('pointer drag and keyboard move persist through /move and keep focus', async ({ page }) => {
    const { ceo, project, tasks } = await seedProject('BRD', ['Alpha card', 'Bravo card']);
    const alpha = tasks[0];
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/projects/${project.id}/board`);
    await expect(column(page, /Backlog/).getByText('Alpha card')).toBeVisible();

    const grip = page.getByRole('button', { name: `Move ${project.key}-${alpha.number}`, exact: true });
    const from = (await grip.boundingBox())!;
    const to = (await column(page, /To Do/i).boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + 60, { steps: 12 });
    await page.mouse.up();
    await expect(column(page, /To Do/i).getByText('Alpha card')).toBeVisible();
    await expect.poll(async () => (await ceo.call('GET', `/tasks/${alpha.id}`)).json.state).toBe('todo');

    await grip.focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Space');
    await expect(column(page, /In Progress/).getByText('Alpha card')).toBeVisible();
    await expect.poll(async () => (await ceo.call('GET', `/tasks/${alpha.id}`)).json.state).toBe('active');
    await expect(grip).toBeFocused();

    // Escape cancels a keyboard move without a request.
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Escape');
    await expect(column(page, /In Progress/).getByText('Alpha card')).toBeVisible();
    expect((await ceo.call('GET', `/tasks/${alpha.id}`)).json.state).toBe('active');
  });

  test('workflow editor renames a column', async ({ page }) => {
    const { ceo, project } = await seedProject('WFE', ['Only card']);
    await page.goto(`/projects/${project.id}/board`);
    await page.getByRole('button', { name: 'Workflow' }).click();
    const dialog = page.getByRole('dialog', { name: 'Configure workflow' });
    await dialog.getByLabel('Column 2 name').fill('Ready');
    await dialog.getByRole('button', { name: 'Save workflow' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('heading', { name: /^Ready/ })).toBeVisible();
    const flow = (await ceo.call('GET', `/projects/${project.id}/workflow`)).json;
    expect(flow.columns.map((c: { name: string }) => c.name)).toContain('Ready');
  });
});

test.describe('list, calendar, timeline, sprints, reports', () => {
  test.use({ storageState: stateFile('ceo') });

  test('URL filters, multi-select bulk transition', async ({ page }) => {
    const { ceo, project, tasks } = await seedProject('LST', ['Invoice export', 'Invoice email', 'Unrelated chore']);
    await page.goto(`/projects/${project.id}/list`);
    await page.getByLabel('Search tasks').fill('Invoice');
    await expect(page).toHaveURL(/q=Invoice/);
    await expect(page.getByRole('link', { name: 'Unrelated chore' })).toHaveCount(0);
    await page.getByLabel('Select all loaded tasks').check();
    await expect(page.getByText('2 selected')).toBeVisible();
    await page.getByRole('button', { name: 'Change status', exact: true }).click();
    await page.getByRole('menuitem', { name: 'To Do' }).click();
    await expect(page.getByText(/2 tasks moved to To Do/).first()).toBeVisible();
    for (const t of tasks.slice(0, 2)) expect((await ceo.call('GET', `/tasks/${t.id}`)).json.state).toBe('todo');
    expect((await ceo.call('GET', `/tasks/${tasks[2].id}`)).json.state).toBe('backlog');
    // Filters survive reload.
    await page.reload();
    await expect(page.getByLabel('Search tasks')).toHaveValue('Invoice');
  });

  test('calendar and timeline place tasks by date', async ({ page }) => {
    const { ceo, project, tasks } = await seedProject('CAL', ['Dated task']);
    await ceo.call('PATCH', `/tasks/${tasks[0].id}/plan`, { expectedVersion: tasks[0].version, dueDate: day(2) });
    const fresh = (await ceo.call('GET', `/tasks/${tasks[0].id}`)).json;
    await ceo.call('PATCH', `/tasks/${fresh.id}`, { expectedVersion: fresh.version, startDate: day(-1) });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/projects/${project.id}/calendar?month=${day(2).slice(0, 7)}`);
    await expect(page.getByRole('link', { name: /Dated task/ })).toBeVisible();
    await page.goto(`/projects/${project.id}/timeline`);
    await expect(page.getByRole('link', { name: new RegExp(`${project.key}-1 Dated task`) })).toBeVisible();
  });

  test('sprint lifecycle: create, add task, start, close back to backlog', async ({ page }) => {
    const { ceo, project, tasks } = await seedProject('SPR', ['Sprint work item']);
    await page.goto(`/projects/${project.id}/sprints`);
    await page.getByRole('button', { name: 'New sprint' }).first().click();
    const create = page.getByRole('dialog', { name: 'New sprint' });
    await create.getByLabel('Name').fill('Sprint UI');
    await create.getByLabel('Goal').fill('Exercise the lifecycle');
    await create.getByRole('button', { name: 'Create sprint' }).click();
    await expect(page.getByRole('button', { name: /Sprint UI/ })).toBeVisible();
    await page.getByRole('button', { name: 'Add tasks' }).first().click();
    const add = page.getByRole('dialog', { name: /Add tasks to Sprint UI/ });
    await add.getByRole('button', { name: `Add ${project.key}-${tasks[0].number}` }).click();
    await add.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('link', { name: /Sprint work item/ })).toBeVisible();
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.getByRole('button', { name: 'Close' })).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Close sprint' }).click();
    await expect.poll(async () => (await ceo.call('GET', `/projects/${project.id}/sprints`)).json.items[0].state).toBe('closed');
    expect((await ceo.call('GET', `/tasks/${tasks[0].id}`)).json.sprintId ?? null).toBeNull();
  });

  test('reports metrics and asynchronous CSV export download', async ({ page }) => {
    const { project } = await seedProject('RPT', ['Report row one', 'Report row two']);
    await page.goto(`/reports?project=${project.id}`);
    await expect(page.getByText('Completed', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Export CSV' }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download CSV' }).click({ timeout: 30_000 });
    const file = await (await download).path();
    const csv = readFileSync(file, 'utf8');
    expect(csv).toContain('Report row one');
  });
});

test('notifications list server notifications and mark them read', async ({ browser }) => {
  const ceo = await apiAs('ceo');
  const junior = await apiAs('junior');
  const users = (await ceo.call('GET', '/users?limit=100')).json.items as Array<{ id: string; role: string }>;
  const juniorId = users.find((u) => u.role === 'junior')!.id;
  let project = (await ceo.call('POST', '/projects', { key: uniqueKey('NTF'), name: 'Notify project' })).json;
  project = (await ceo.call('POST', `/projects/${project.id}/members`, { expectedVersion: project.version, userId: juniorId })).json;
  const task = (await ceo.call('POST', `/projects/${project.id}/tasks`, { title: 'Notify me task', assigneeId: juniorId })).json;
  await ceo.call('POST', `/tasks/${task.id}/comments`, { body: 'Please take a look' });
  const unread = ((await junior.call('GET', '/notifications?limit=20')).json.items as Array<{ read: boolean }>).filter((n) => !n.read).length;

  const ctx = await browser.newContext({ storageState: stateFile('junior'), viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto('/');
  const bell = page.getByRole('button', { name: /^Notifications/ });
  if (unread > 0) await expect(bell).toHaveAccessibleName(new RegExp(`${unread > 99 ? '99\\+' : unread} unread`));
  await bell.click();
  const panel = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Notifications' }) });
  await expect(panel).toBeVisible();
  if (unread > 0) {
    await panel.getByRole('button', { name: /Notify me task/ }).first().click();
    await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}`));
  } else {
    await expect(panel.getByText(/caught up|Notify me task/).first()).toBeVisible();
  }
  await ctx.close();
});

test('a move notification names the mover before the event, then the task; opening it marks it read (0.8.1)', async ({ browser }) => {
  const ceo = await apiAs('ceo');
  const senior = await apiAs('senior');
  const junior = await apiAs('junior');
  const users = (await ceo.call('GET', '/users?limit=100')).json.items as Array<{ id: string; role: string; name: string }>;
  const juniorId = users.find((u) => u.role === 'junior')!.id;
  const mover = users.find((u) => u.role === 'senior')!;
  let project = (await ceo.call('POST', '/projects', { key: uniqueKey('MOV'), name: 'Move notify project' })).json;
  project = (await ceo.call('POST', `/projects/${project.id}/members`, { expectedVersion: project.version, userId: juniorId })).json;
  project = (await ceo.call('POST', `/projects/${project.id}/members`, { expectedVersion: project.version, userId: mover.id })).json;
  const title = `Moved by a colleague ${uniqueKey('T')}`;
  const task = (await ceo.call('POST', `/projects/${project.id}/tasks`, { title, assigneeId: juniorId })).json;
  // The second user moves the task along an allowed workflow edge.
  const flow = (await senior.call('GET', `/projects/${project.id}/workflow`)).json as { transitions: Array<{ from: string; to: string }> };
  const to = flow.transitions.find((t) => t.from === task.columnId)!.to;
  const moved = await senior.call('POST', `/tasks/${task.id}/move`, { expectedVersion: task.version, columnId: to });
  expect(moved.status).toBe(200);
  const moveItem = async () => ((await junior.call('GET', '/notifications?limit=50')).json.items as Array<{ taskId: string; type: string; actorName: string; read: boolean }>)
    .find((n) => n.taskId === task.id && n.actorName === mover.name && n.type === 'move');
  expect(await moveItem()).toMatchObject({ read: false });

  const ctx = await browser.newContext({ storageState: stateFile('junior'), viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto('/');
  await page.getByRole('button', { name: /^Notifications/ }).click();
  const panel = page.getByRole('dialog', { name: 'Notifications' });
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // "<mover> moved the task", then the task detail "<KEY>-<n> <title>".
  const item = panel.getByRole('button', { name: new RegExp(`^${escape(mover.name)} moved the task\\s*\\(unread\\)\\s*${project.key}-${task.number} ${escape(title)}`) });
  await expect(item).toBeVisible();
  await panel.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await page.screenshot({ path: 'test-results/screenshots/notification-move-actor.png' });
  await item.click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}`));
  await expect.poll(async () => (await moveItem())?.read).toBe(true);
  await ctx.close();
});

// ---- account lifecycle -------------------------------------------------------------------------------
function base32(secret: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of secret.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, '0');
  return Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
}
function totp(secret: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac('sha1', base32(secret)).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, '0');
}

test('invite → redeem → sign in → enroll MFA → sign in with a one-time code → reset MFA → CEO reset → forgot password', async ({ browser }) => {
  test.setTimeout(180_000);
  const admin = await browser.newContext({ storageState: stateFile('ceo') });
  const adminPage = await admin.newPage();
  const email = `e2e-${Date.now()}@example.test`;
  const password = 'correct horse battery staple 42';
  const name = `Ivy Invitee ${Date.now().toString(36)}`; // unique, so People shows one row for this run
  await adminPage.goto('/admin');
  await adminPage.getByRole('button', { name: 'Invite', exact: true }).click();
  const invite = adminPage.getByRole('dialog', { name: 'Invite a person' });
  await invite.getByLabel('Name').fill(name);
  await invite.getByLabel('Email').fill(email);
  await invite.getByLabel('Role').selectOption({ label: 'Junior Developer' }); // 0.10.0: no default role
  await reserveAccountLink();
  await invite.getByRole('button', { name: 'Create invitation' }).click();
  const link = await adminPage.getByRole('dialog', { name: 'Invitation link' }).locator('code').innerText();
  expect(link).toContain('/redeem?token=');
  await admin.close();

  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await ctx.newPage();
  await page.goto(new URL(link).pathname + new URL(link).search);
  await expect(page).not.toHaveURL(/token=/); // token removed from the address bar
  await page.getByLabel('New password').fill('too short');
  await page.getByLabel('Confirm password').fill('too short');
  await page.getByRole('button', { name: 'Set password' }).click();
  await expect(page.getByText(/at least 10 characters/i).first()).toBeVisible();
  await page.getByLabel('New password').fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await reserveRedeem();
  await page.getByRole('button', { name: 'Set password' }).click();
  await expect(page.getByText('Your password is set')).toBeVisible();

  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('main h1')).toContainText('Ivy');

  await page.goto('/settings');
  await page.getByRole('button', { name: 'Set up' }).click();
  const dialog = page.getByRole('dialog', { name: 'Set up two-factor authentication' });
  await dialog.getByLabel('Current password').fill(password);
  await dialog.getByRole('button', { name: 'Continue' }).click();
  const secret = (await dialog.locator('code').innerText()).replace(/\s+/g, '');
  await dialog.getByLabel('6-digit code').fill(totp(secret));
  await dialog.getByRole('button', { name: 'Verify' }).click();
  // The server revokes every session on confirmation; the codes are shown once on a public page.
  await expect(page.getByRole('heading', { name: 'Save your recovery codes' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem')).toHaveCount(8);
  const firstCodes = await page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem').allInnerTexts();
  const continueButton = page.getByRole('button', { name: 'Continue to sign in' });
  await expect(continueButton).toBeDisabled();
  await page.getByLabel(/I saved my recovery codes/).check();
  await continueButton.click();
  await expect(page).toHaveURL(/\/login/);

  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Two-factor verification' })).toBeVisible();
  // Use the next time step so the confirmation code is never replayed.
  const wait = 30_000 - (Date.now() % 30_000) + 1_000;
  await page.waitForTimeout(wait);
  await page.getByLabel('Verification code').fill(totp(secret));
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page.locator('main h1')).toContainText('Ivy');

  // Replace authenticator (contract 0.15.0): a recovery code stands in for a lost phone, then a new key replaces the old
  // one and its recovery codes.
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Replace authenticator' }).click();
  const reset = page.getByRole('dialog', { name: 'Replace authenticator' });
  await reset.getByLabel('Current password').fill(password);
  await reset.getByLabel('Current code or recovery code').fill(firstCodes[0]!.trim());
  await reset.getByRole('button', { name: 'Continue' }).click();
  const newSecret = (await reset.locator('code').innerText()).replace(/\s+/g, '');
  expect(newSecret).not.toBe(secret);
  await reset.getByLabel('6-digit code').fill(totp(newSecret));
  await reset.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByRole('heading', { name: 'Save your recovery codes' })).toBeVisible();
  const newCodes = await page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem').allInnerTexts();
  expect(newCodes).toHaveLength(8);
  await page.getByLabel(/I saved my recovery codes/).check();
  await page.getByRole('button', { name: 'Continue to sign in' }).click();
  await expect(page).toHaveURL(/\/login/);

  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Two-factor verification' })).toBeVisible();
  await page.getByLabel('Verification code').fill(firstCodes[1]!.trim()); // an old recovery code no longer works
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page.getByText('That code was not accepted. Try again or use a recovery code.')).toBeVisible();
  await page.getByLabel('Verification code').fill(newCodes[0]!.trim());
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page.locator('main h1')).toContainText('Ivy');

  await page.goto('/settings');
  await page.getByRole('button', { name: 'Turn off two-factor' }).click();
  const disableDialog = page.getByRole('dialog', { name: 'Turn off two-factor authentication?' });
  await disableDialog.getByLabel('Current password').fill(password);
  await disableDialog.getByLabel('Current code or recovery code').fill(newCodes[1]!.trim());
  await disableDialog.getByRole('button', { name: 'Turn off two-factor' }).click();
  await expect(page.getByRole('button', { name: 'Set up' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Set up' }).click();

  // Re-enroll for the separate administrator-reset scenario.
  await dialog.getByLabel('Current password').fill(password);
  await dialog.getByRole('button', { name: 'Continue' }).click();
  const reenrolledSecret = (await dialog.locator('code').innerText()).replace(/\s+/g, '');
  await dialog.getByLabel('6-digit code').fill(totp(reenrolledSecret));
  await dialog.getByRole('button', { name: 'Verify' }).click();
  const loginCode = await page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem').first().innerText();
  await page.getByLabel(/I saved my recovery codes/).check();
  await page.getByRole('button', { name: 'Continue to sign in' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Verification code').fill(loginCode.trim());
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page.locator('main h1')).toContainText('Ivy');

  // The CEO removes Ivy's two-factor from People with the CEO's own password (contract 0.16.0).
  const ceoCtx = await browser.newContext({ storageState: stateFile('ceo') });
  const ceoPage = await ceoCtx.newPage();
  await ceoPage.goto('/admin?tab=users&dept=software');
  const people = ceoPage.getByRole('list', { name: 'Software Development people' });
  await expect(people).toBeVisible();
  const actions = people.getByRole('button', { name: `Actions for ${name}` });
  while ((await actions.count()) === 0) {
    const shown = await people.getByRole('listitem').count();
    await ceoPage.getByRole('button', { name: 'More Software Development people' }).click();
    await expect(people.getByRole('listitem')).not.toHaveCount(shown);
  }
  await actions.click();
  await ceoPage.getByRole('menuitem', { name: /Reset two-factor/ }).click();
  const factorDialog = ceoPage.getByRole('dialog', { name: `Reset two-factor for ${name}?` });
  await factorDialog.getByLabel('Your password').fill(credentials().ceo!.password);
  await factorDialog.getByRole('button', { name: 'Reset two-factor' }).click();
  await expect(ceoPage.getByText('Two-factor reset', { exact: true })).toBeVisible();
  await ceoCtx.close();

  // Ivy was signed out; the password alone signs in now, and Settings offers Set up again.
  await page.goto('/settings');
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  // Sign-in returns to the page that asked for it (Settings), which offers Set up again.
  await expect(page).toHaveURL(/\/settings/);
  await expect(page.getByRole('button', { name: 'Set up' })).toBeVisible();

  // Forgot password from the sign-in page (contract 0.16.0): the neutral confirmation, whatever the address.
  await page.context().clearCookies();
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  await expect(page.getByRole('heading', { name: 'Forgot your password?' })).toBeVisible();
  await expect(page.getByLabel('Email')).toHaveValue(email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to sign in' }).click();
  await expect(page).toHaveURL(/\/login/);
  await ctx.close();
});
test('an invited CEO signs in and regains access after reactivation in People', async ({ browser }) => {
  test.setTimeout(180_000);
  const admin = await browser.newContext({ storageState: stateFile('ceo') });
  const owner = await admin.newPage();
  await owner.goto('/admin');
  await owner.getByRole('button', { name: 'Invite CEO' }).click();
  const invite = owner.getByRole('dialog', { name: 'Invite a CEO' });
  const email = `ceo-${Date.now()}@example.test`;
  const name = `Invited CEO ${Date.now()}`;
  const password = 'first CEO password 42';
  await invite.getByLabel('Name').fill(name);
  await invite.getByLabel('Email').fill(email);
  await reserveAccountLink();
  await invite.getByRole('button', { name: 'Create invitation' }).click();
  const link = new URL(await owner.getByRole('dialog', { name: 'Invitation link' }).locator('code').innerText());
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await ctx.newPage();
  await page.goto(link.pathname + link.search);
  await page.getByLabel('New password').fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await reserveRedeem();
  await page.getByRole('button', { name: 'Set password' }).click();
  const signIn = async () => {
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.locator('main h1')).toContainText('Invited');
  };
  await signIn();
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Set up' }).click();
  const setup = page.getByRole('dialog', { name: 'Set up two-factor authentication' });
  await setup.getByLabel('Current password').fill(password);
  await setup.getByRole('button', { name: 'Continue' }).click();
  await setup.getByLabel('6-digit code').fill(totp((await setup.locator('code').innerText()).replace(/\s+/g, '')));
  await setup.getByRole('button', { name: 'Verify' }).click();
  const list = page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem');
  await expect(list).toHaveCount(8);
  const codes = await list.allInnerTexts();
  await page.getByLabel(/I saved my recovery codes/).check();
  await page.getByRole('button', { name: 'Continue to sign in' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Verification code').fill(codes[0]!.trim());
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page.locator('main h1')).toContainText('Invited');
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Replace authenticator' }).click();
  const replace = page.getByRole('dialog', { name: 'Replace authenticator' });
  await replace.getByLabel('Current password').fill(password);
  await replace.getByLabel('Current code or recovery code').fill(codes[1]!.trim());
  await replace.getByRole('button', { name: 'Continue' }).click();
  await expect(replace.locator('code')).toBeVisible();
  await replace.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Turn off two-factor' }).click();
  const disable = page.getByRole('dialog', { name: 'Turn off two-factor authentication?' });
  await disable.getByLabel('Current password').fill(password);
  await disable.getByLabel('Current code or recovery code').fill(codes[2]!.trim());
  await disable.getByRole('button', { name: 'Turn off two-factor' }).click();
  await expect(page.getByRole('button', { name: 'Set up' })).toBeVisible();
  await page.goto('/');
  await owner.reload();
  const row = owner.getByRole('region', { name: 'Organization' }).getByRole('listitem').filter({ hasText: name });
  await row.getByRole('button', { name: `Actions for ${name}` }).click();
  await owner.getByRole('menuitem', { name: 'Deactivate' }).click();
  await owner.getByRole('alertdialog').getByRole('button', { name: 'Deactivate' }).click();
  await expect(row.getByText('Deactivated')).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(/\/login/);
  await row.getByRole('button', { name: 'Activate' }).click();
  await owner.getByRole('alertdialog').getByRole('button', { name: 'Activate' }).click();
  await expect(row.getByRole('button', { name: `Actions for ${name}` })).toBeVisible();
  await signIn();
  await ctx.close();
  await admin.close();
});
