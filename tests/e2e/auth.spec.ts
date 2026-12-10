import { type Browser, expect, type Page, request, test } from '@playwright/test';
import { apiAs, BASE, reserveRedeem } from './fixtures';

test.describe('authentication and session', () => {
  test('protected routes redirect to sign-in and keep the destination', async ({ page }) => {
    await page.goto('/projects?x=1');
    await expect(page).toHaveURL(/\/login\?next=%2Fprojects%3Fx%3D1$/);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  });

  test('client validation and generic failure message', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Enter your email address.')).toBeVisible();
    await expect(page.getByLabel('Email')).toHaveAttribute('aria-invalid', 'true');
    await page.getByLabel('Email').fill('nobody@dev.invalid');
    await page.getByLabel('Password').fill('wrong-password-123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toHaveText('The email or password is incorrect.');
  });

  test('sign in, reach the destination, sign out clears the session', async ({ page }) => {
    // 0.13.0 allows one live session per account: a throwaway account keeps the seeded sessions of other specs valid.
    const password = 'signin-pass-1';
    const email = await freshAccount('Sid Signin', password);
    await page.goto('/my-work');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/my-work$/);
    await expect(page.getByRole('heading', { level: 1, name: 'My Work' })).toBeVisible();
    // No credentials or tokens in web storage. The only stored session datum is the tab's non-secret
    // sessionInstance marker (ADR 0002), which is neither the CSRF token nor the cookie.
    const storage = await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } }));
    expect(JSON.stringify(storage.local)).not.toMatch(/csrf|token|password|session/i);
    expect(Object.keys(storage.session).sort()).toEqual(['pm.session-instance.v1']);
    const me = (await (await page.request.get('/api/v1/auth/me')).json()) as { csrfToken: string; sessionInstance: string };
    expect(storage.session['pm.session-instance.v1']).toBe(me.sessionInstance);
    const cookie = (await page.context().cookies()).find((c) => c.name === 'pm_session')?.value ?? '';
    expect(cookie).not.toBe('');
    expect(JSON.stringify(storage)).not.toContain(cookie);
    expect(JSON.stringify(storage)).not.toContain(me.csrfToken);
    expect(JSON.stringify(storage)).not.toContain(password);

    await page.getByRole('button', { name: /Account menu/ }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);
    // Revisiting a protected page after sign-out requires signing in again (no cached data shown).
    await page.goto('/my-work');
    await expect(page).toHaveURL(/\/login\?next=%2Fmy-work$/);
    await expect(page.getByRole('heading', { name: 'My Work' })).toHaveCount(0);
    expect((await page.request.get('/api/v1/auth/me')).status()).toBe(401);
  });
});

/** A throwaway account (invite → redeem through the API), so seeded logins in the credentials file stay valid. */
async function freshAccount(name: string, password: string) {
  const email = `pw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.test`;
  const ceo = await apiAs('ceo');
  const invite = await ceo.call('POST', '/users/invite', { email, name, role: 'junior' });
  expect(invite.status).toBe(200);
  await ceo.ctx.dispose();
  const anon = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
  const { csrfToken } = await (await anon.get('/api/v1/auth/csrf')).json();
  await reserveRedeem();
  const redeem = await anon.post('/api/v1/auth/redeem', { headers: { 'X-CSRF-Token': csrfToken }, data: { token: invite.json.token, password } });
  expect(redeem.ok()).toBe(true);
  await anon.dispose();
  return email;
}

async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

async function signedInPage(browser: Browser, email: string, password: string) {
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await ctx.newPage();
  await page.goto('/login');
  await signIn(page, email, password);
  await expect(page.locator('main h1')).toBeVisible();
  return { ctx, page };
}

test('change own password: wrong current password, success signs out everywhere, new password works', async ({ browser }) => {
  test.setTimeout(90_000);
  // Both exactly 10 characters, the 0.7.0 minimum (redeem and change). The new one has significant outer spaces.
  const oldPassword = 'tenchars!1';
  const newPassword = ' 10 chars ';
  const email = await freshAccount('Pat Passwordchange', oldPassword);
  // 0.13.0: the second browser's login replaces the first one's session; the change runs in the live session.
  const first = await signedInPage(browser, email, oldPassword);
  const second = await signedInPage(browser, email, oldPassword);

  const page = second.page;
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Change password' }).click();
  const dialog = page.getByRole('dialog', { name: 'Change password' });

  // Wrong current password: inline error, still signed in.
  await dialog.getByLabel('Current password', { exact: true }).fill('not my password');
  await dialog.getByLabel('New password', { exact: true }).fill(newPassword);
  await dialog.getByLabel('Confirm new password').fill(newPassword);
  await dialog.getByRole('button', { name: 'Change password' }).click();
  await expect(dialog.getByText('The current password is incorrect.')).toBeVisible();
  await expect(dialog.getByLabel('Current password', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  expect((await page.request.get('/api/v1/auth/me')).status()).toBe(200);

  // Success: signed out locally with a confirmation on the sign-in page.
  await dialog.getByLabel('Current password', { exact: true }).fill(oldPassword);
  await dialog.getByRole('button', { name: 'Change password' }).click();
  await expect(page).toHaveURL(/\/login\?notice=password-changed$/);
  await expect(page.getByRole('status')).toContainText('Your password was changed');
  expect(page.url()).not.toContain('chars');

  // The other (already replaced) browser has no session either: its next request sends it to sign-in.
  await first.page.goto('/my-work');
  await expect(first.page).toHaveURL(/\/login\?next=%2Fmy-work$/);

  // The old password no longer works; the new one (whitespace preserved) does.
  await signIn(page, email, oldPassword);
  await expect(page.getByRole('alert')).toHaveText('The email or password is incorrect.');
  await page.getByLabel('Password').fill(newPassword);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('main h1')).toContainText('Pat');
  await first.ctx.close();
  await second.ctx.close();
});
