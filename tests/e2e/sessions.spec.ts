import { type Browser, type BrowserContext, expect, type Page, request, test } from '@playwright/test';
import { apiAs, BASE, reserveRedeem } from './fixtures';

/*
 * Contract 0.13.0 browser acceptance, BE-AUTH-04 (docs/backend/api-handoff.md): one live session per account.
 * Throwaway accounts only (CEO invite → redeem), so the seeded sessions other specs rely on are never replaced.
 *  - Two independent browsers: a failed password leaves the first working; a successful second login shows the
 *    notice in the first without interaction (software: event stream); the winner can still write; the displaced
 *    browser stays displaced after a refresh, and its logout is refused without touching the winner.
 *  - Two tabs sharing cookies: "Sign in again" in the second tab (a wrong password first) displaces the first.
 *  - A marketing account (no event stream) is detected by the bounded identity check.
 *  - Another user's session stays live throughout.
 */
test.describe.configure({ mode: 'serial' });

const NOTICE = 'You were signed out because your account was signed in somewhere else.';
const PASSWORD = 'session-e2e-pass-1';

async function freshAccount(label: string, role: string, domain: 'software' | 'marketing') {
  const email = `sess-${label}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}@example.test`;
  const ceo = await apiAs('ceo');
  const invite = await ceo.call('POST', '/users/invite', { email, name: `Sam Session ${label}`, role, domain });
  expect(invite.status, 'invite').toBe(200);
  await ceo.ctx.dispose();
  const anon = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
  const { csrfToken } = await (await anon.get('/api/v1/auth/csrf')).json();
  await reserveRedeem();
  const redeem = await anon.post('/api/v1/auth/redeem', { headers: { 'X-CSRF-Token': csrfToken }, data: { token: invite.json.token, password: PASSWORD } });
  expect(redeem.ok(), 'redeem').toBe(true);
  await anon.dispose();
  return email;
}

async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

async function browserFor(browser: Browser, email: string, path: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await ctx.newPage();
  await page.goto(`/login?next=${encodeURIComponent(path)}`);
  await signIn(page, email);
  await expect(page.locator('main h1')).toBeVisible();
  return { ctx, page };
}

/** A real write through the UI: the theme preference is saved on the server. */
async function saveTheme(page: Page, theme: 'Dark' | 'Light') {
  await page.goto('/settings');
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/v1/me/preferences') && r.request().method() === 'PATCH');
  await page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: new RegExp(theme) }).click();
  expect((await saved).status()).toBe(200);
}

async function expectOtherUserLive() {
  const ceo = await apiAs('ceo');
  expect((await ceo.call('GET', '/auth/me')).status).toBe(200);
  await ceo.ctx.dispose();
}

test('two browsers, software account: failed attempt harmless, second login displaces the first', async ({ browser }) => {
  test.setTimeout(120_000);
  const email = await freshAccount('sw', 'junior', 'software');
  const first = await browserFor(browser, email, '/my-work');

  // A wrong password in another browser leaves the first session working.
  const secondCtx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const second = await secondCtx.newPage();
  await second.goto('/login?next=%2Fsettings');
  await signIn(second, email, 'not-the-password');
  await expect(second.getByRole('alert')).toHaveText('The email or password is incorrect.');
  await first.page.reload();
  await expect(first.page.getByRole('heading', { level: 1, name: 'My Work' })).toBeVisible();
  await expect(first.page.getByText(NOTICE)).toHaveCount(0);

  // The correct password replaces the first session; the first browser is told without any interaction.
  await signIn(second, email);
  await expect(second.locator('main h1')).toBeVisible();
  await expect(first.page.getByText(NOTICE)).toBeVisible({ timeout: 15_000 });
  await expect(first.page).toHaveURL(/\/login/);

  // The winner can still write.
  await saveTheme(second, 'Dark');

  // The displaced browser stays displaced after a refresh, and its logout is refused without ending the winner.
  await first.page.reload();
  await expect(first.page.getByText(NOTICE)).toBeVisible();
  await expect(first.page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  const logout = await first.page.evaluate(async () => {
    const marker = sessionStorage.getItem('pm.session-instance.v1') ?? '';
    const res = await fetch('/api/v1/auth/logout', { method: 'POST', headers: { 'X-Session-Instance': marker, 'X-CSRF-Token': 'stale' }, credentials: 'same-origin' });
    return { status: res.status, code: ((await res.json()) as { error?: { code?: string } }).error?.code };
  });
  // Refused either way: 401 (replaced session) or 403 (this tab holds no usable CSRF token any more).
  expect([401, 403]).toContain(logout.status);
  await saveTheme(second, 'Light');
  await expectOtherUserLive();
  await first.ctx.close();
  await secondCtx.close();
});

test('two tabs sharing cookies: "Sign in again" in the second tab displaces the first', async ({ browser }) => {
  test.setTimeout(120_000);
  const email = await freshAccount('tabs', 'junior', 'software');
  const { ctx, page: tab1 } = await browserFor(browser, email, '/my-work');

  // A new tab adopts the session it finds.
  const tab2 = await ctx.newPage();
  await tab2.goto('/settings');
  await expect(tab2.locator('main h1')).toBeVisible();

  // Explicit sign-in again from the second tab: a wrong password keeps both tabs working.
  await tab2.getByRole('button', { name: /Account menu/ }).click();
  await tab2.getByRole('menuitem', { name: 'Sign in again…' }).click();
  await expect(tab2.getByRole('status').filter({ hasText: 'You are signed in as' })).toBeVisible();
  await signIn(tab2, email, 'not-the-password');
  await expect(tab2.getByRole('alert')).toHaveText('The email or password is incorrect.');
  await saveTheme(tab2, 'Dark'); // the tab's session CSRF survived the failed attempt
  await tab1.reload();
  await expect(tab1.getByRole('heading', { level: 1, name: 'My Work' })).toBeVisible();

  // The correct password: tab 2 wins, tab 1 gets the notice, and keeps it after a refresh.
  await tab2.getByRole('button', { name: /Account menu/ }).click();
  await tab2.getByRole('menuitem', { name: 'Sign in again…' }).click();
  await signIn(tab2, email);
  await expect(tab2.locator('main h1')).toBeVisible();
  await expect(tab1.getByText(NOTICE)).toBeVisible({ timeout: 15_000 });
  await tab1.reload();
  await expect(tab1.getByText(NOTICE)).toBeVisible();
  await saveTheme(tab2, 'Light');
  await expectOtherUserLive();
  await ctx.close();
});

test('marketing account without an event stream: the bounded identity check shows the notice', async ({ browser }) => {
  test.setTimeout(150_000);
  const email = await freshAccount('mk', 'marketing_contributor', 'marketing');
  const first = await browserFor(browser, email, '/marketing');
  const second = await browserFor(browser, email, '/marketing');
  // No stream for marketing accounts: the 30 s visible-tab check (or a focus check) finds the replacement.
  await expect(first.page.getByText(NOTICE)).toBeVisible({ timeout: 45_000 });
  await saveTheme(second.page, 'Dark');
  await expectOtherUserLive();
  await first.ctx.close();
  await second.ctx.close();
});
