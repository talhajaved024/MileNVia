import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { apiAs, reserveAccountLink, reserveRedeem, stateFile, uniqueKey } from './fixtures';

/*
 * Contract 0.12.0 browser acceptance, BE-INV-01 (docs/backend/api-handoff.md), through the real UI and API.
 *
 * This spec needs an API WITHOUT mail configured (`delivery: "manual"`): start it with GMAIL_USER and
 * GMAIL_APP_PASSWORD empty so no real email is ever sent. Gmail `accepted`/`unconfirmed` feedback is covered by
 * component tests; live mailbox receipt needs an owner-authorized test mailbox (see docs/frontend/status.md).
 *  - The CEO invites through the UI; the row reads "Invitation pending", not "Deactivated".
 *  - Resend from the row: confirmation, a new link; the previous link stops working.
 *  - A version bumped behind the UI's back yields STALE_VERSION copy and a reloaded row.
 *  - Signed-out redemption of the newest link, sign-in, reuse fails, and the resend action disappears.
 */
test.describe.configure({ mode: 'serial' });

const run = uniqueKey('IV');
const person = { name: `Rita Resend ${run}`, email: `resend-${run.toLowerCase()}@example.test` };
const PASSWORD = 'invite-e2e-pass-1';
const tokens: string[] = [];

const softwareRow = (page: Page) => page.getByRole('list', { name: 'Software Development people' }).getByRole('listitem').filter({ hasText: person.name });
const tokenOf = (link: string) => new URL(link).searchParams.get('token') ?? '';

async function expectAxeClean(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

/** The list pages 25 at a time and other specs add accounts: load pages until the invitee's row is present. */
async function findRow(page: Page) {
  const row = softwareRow(page);
  const more = page.getByRole('button', { name: 'More Software Development people' });
  await expect(page.getByRole('list', { name: 'Software Development people' })).toBeVisible();
  while ((await row.count()) === 0 && (await more.count()) > 0) {
    await more.click();
    await expect(more.or(row)).toBeVisible();
  }
  await expect(row).toBeVisible();
  return row;
}

async function openResend(page: Page) {
  await (await findRow(page)).getByRole('button', { name: `Actions for ${person.name}` }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Resend invitation…']); // nothing else for an invitee
  await page.getByRole('menuitem', { name: 'Resend invitation…' }).click();
  const confirm = page.getByRole('alertdialog', { name: `Resend the invitation to ${person.name}?` });
  await expect(confirm).toContainText('The previous link stops working');
  return confirm;
}

test('manual delivery: invite shows the link once and the row reads "Invitation pending"', async ({ browser }) => {
  const context = await browser.newContext({ storageState: stateFile('ceo') });
  const page = await context.newPage();
  await page.goto('/admin?tab=users&dept=software');
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  const invite = page.getByRole('dialog', { name: 'Invite a person' });
  await invite.getByLabel('Name').fill(person.name);
  await invite.getByLabel('Email').fill(person.email);
  await invite.getByLabel('Role').selectOption({ label: 'Junior Developer' });
  await reserveAccountLink();
  await invite.getByRole('button', { name: 'Create invitation' }).click();

  const link = page.getByRole('dialog', { name: 'Invitation link' });
  tokens.push(tokenOf(await link.locator('code').innerText()));
  expect(tokens[0]).not.toBe('');
  await link.getByRole('button', { name: 'Done' }).click();

  const row = await findRow(page);
  await expect(row.getByText('Invitation pending')).toBeVisible();
  await expect(row.getByText('Deactivated')).toHaveCount(0);
  await expectAxeClean(page);
  await context.close();
});

test('resend issues a new link and invalidates the previous one; a stale row is reloaded', async ({ browser }) => {
  test.setTimeout(90_000);
  const context = await browser.newContext({ storageState: stateFile('ceo') });
  const page = await context.newPage();
  await page.goto('/admin?tab=users&dept=software');
  const confirm = await openResend(page);
  await expectAxeClean(page);
  await reserveAccountLink();
  await confirm.getByRole('button', { name: 'Resend invitation' }).click();
  const link = page.getByRole('dialog', { name: `New invitation link for ${person.name}` });
  await expect(link).toContainText('The previous link no longer works.');
  tokens.push(tokenOf(await link.locator('code').innerText()));
  expect(tokens[1]).not.toBe(tokens[0]);
  await link.getByRole('button', { name: 'Done' }).click();
  await expect(softwareRow(page).getByText('Invitation pending')).toBeVisible();

  // Someone else resends while this list is open: the UI's version is now stale.
  const ceo = await apiAs('ceo');
  const listed = (await ceo.call('GET', '/users?domain=software&limit=100')).json.items.find((u: { name: string }) => u.name === person.name);
  expect(listed.canResendInvite).toBe(true);
  const behind = await ceo.call('POST', `/users/${listed.id}/resend-invite`, { expectedVersion: listed.version });
  expect(behind.status).toBe(200);
  expect(behind.json.delivery).toBe('manual');
  tokens.push(behind.json.token);
  const stale = await ceo.call('POST', `/users/${listed.id}/resend-invite`, { expectedVersion: listed.version });
  expect(stale.status).toBe(409);
  expect(stale.json.error.code).toBe('STALE_VERSION');
  await ceo.ctx.dispose();

  // The UI still holds the previous version: STALE_VERSION closes the confirmation and reloads People.
  const reloaded = page.waitForResponse((r) => r.url().includes('/api/v1/users?') && r.request().method() === 'GET');
  const confirmAgain = await openResend(page);
  await reserveAccountLink();
  await confirmAgain.getByRole('button', { name: 'Resend invitation' }).click();
  await expect(page.getByText(`${person.name} changed since this list loaded`, { exact: true })).toBeVisible();
  await expect(confirmAgain).toBeHidden();
  await reloaded;
  await context.close();
});

test('signed-out redemption of the newest link; old links and reuse fail; resend disappears', async ({ browser }) => {
  test.setTimeout(90_000);
  const newest = tokens.at(-1) ?? '';
  const anon = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await anon.newPage();

  const setPassword = async (token: string) => {
    await page.goto(`/redeem?token=${encodeURIComponent(token)}`);
    await page.getByLabel('New password').fill(PASSWORD);
    await page.getByLabel('Confirm password').fill(PASSWORD);
    await reserveRedeem();
    await page.getByRole('button', { name: 'Set password' }).click();
  };

  // The first link was replaced by a resend.
  await setPassword(tokens[0] ?? '');
  await expect(page.getByText('This link has expired or was already used.')).toBeVisible();

  await setPassword(newest);
  await expect(page.getByText('Your password is set')).toBeVisible();
  await page.getByLabel('Email').fill(person.email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('main h1')).toContainText('Rita');
  await anon.close();

  // Reuse of the redeemed link fails.
  const again = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const reusePage = await again.newPage();
  await reusePage.goto(`/redeem?token=${encodeURIComponent(newest)}`);
  await reusePage.getByLabel('New password').fill(PASSWORD);
  await reusePage.getByLabel('Confirm password').fill(PASSWORD);
  await reserveRedeem();
  await reusePage.getByRole('button', { name: 'Set password' }).click();
  await expect(reusePage.getByText('This link has expired or was already used.')).toBeVisible();
  await again.close();

  // The CEO now sees an active account without the resend action; the API refuses a resend.
  const ceoContext = await browser.newContext({ storageState: stateFile('ceo') });
  const ceoPage = await ceoContext.newPage();
  await ceoPage.goto('/admin?tab=users&dept=software');
  const row = await findRow(ceoPage);
  await expect(row.getByText('Invitation pending')).toHaveCount(0);
  await row.getByRole('button', { name: `Actions for ${person.name}` }).click();
  await expect(ceoPage.getByRole('menuitem', { name: /Send password reset email/ })).toBeVisible();
  await expect(ceoPage.getByRole('menuitem', { name: /Resend invitation/ })).toHaveCount(0);
  await ceoContext.close();

  const ceo = await apiAs('ceo');
  const listed = (await ceo.call('GET', '/users?domain=software&limit=100')).json.items.find((u: { name: string }) => u.name === person.name);
  expect(listed.canResendInvite).toBe(false);
  const refused = await ceo.call('POST', `/users/${listed.id}/resend-invite`, { expectedVersion: listed.version });
  expect(refused.status).toBe(409);
  expect(refused.json.error.code).toBe('INVITE_NOT_PENDING');
  await ceo.ctx.dispose();
});
