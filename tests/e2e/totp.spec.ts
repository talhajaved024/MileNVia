import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page, request, test } from '@playwright/test';
import { apiAs, BASE, nextTotpStep, reserveRedeem, totp, uniqueKey } from './fixtures';

/*
 * Six-box two-factor challenge (docs/backend/claude-bugs-and-totp.md) against the real API, with throwaway accounts
 * enrolled through the API: typed and pasted codes submit once on their own, a wrong or reused code empties the field,
 * recovery codes have their own mode, repeated failures get the server's wait, and signing in again ends the other
 * session. The server counts failed factors per account and address (5 per 15 minutes), so each scenario stays under
 * that, except the one that tests it, on its own account.
 */
test.describe.configure({ mode: 'serial' });

const run = uniqueKey('TF');
const PASSWORD = 'two-factor-e2e-pass';
const account = { email: `otp-${run.toLowerCase()}@example.test`, secret: '', codes: [] as string[] };
const limited = { email: `otp-limit-${run.toLowerCase()}@example.test`, secret: '', codes: [] as string[] };

async function enrolled(target: typeof account, name: string) {
  const ceo = await apiAs('ceo');
  const invite = await ceo.call('POST', '/users/invite', { name, email: target.email, domain: 'software', role: 'junior' });
  expect(invite.status, 'invite').toBe(200);
  await ceo.ctx.dispose();
  const ctx = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
  let { csrfToken } = await (await ctx.get('/api/v1/auth/csrf')).json();
  await reserveRedeem();
  const redeemed = await ctx.post('/api/v1/auth/redeem', { headers: { 'X-CSRF-Token': csrfToken }, data: { token: invite.json.token, password: PASSWORD } });
  expect(redeemed.ok(), `redeem: ${redeemed.status()} ${await redeemed.text()}`).toBe(true);
  ({ csrfToken } = await (await ctx.get('/api/v1/auth/csrf')).json());
  const login = await ctx.post('/api/v1/auth/login', { headers: { 'X-CSRF-Token': csrfToken }, data: { email: target.email, password: PASSWORD } });
  const csrf = (await login.json()).csrfToken as string;
  const enroll = await (await ctx.post('/api/v1/auth/mfa/enroll', { headers: { 'X-CSRF-Token': csrf }, data: { password: PASSWORD } })).json();
  target.secret = enroll.secret;
  const confirmed = await ctx.post('/api/v1/auth/mfa/confirm', { headers: { 'X-CSRF-Token': csrf }, data: { otp: totp(target.secret) } });
  expect(confirmed.status(), 'confirm factor').toBe(200);
  target.codes = (await confirmed.json()).codes;
  await ctx.dispose();
}

async function toChallenge(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Two-factor verification' })).toBeVisible();
  await expect(page.getByLabel('Verification code')).toBeFocused();
  return page;
}

/** Login requests the page sends after the password step (the first one answers MFA_REQUIRED). */
function countLogins(page: Page) {
  const bodies: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/auth/login')) bodies.push(r.postData() ?? '');
  });
  return bodies;
}

async function pasteInto(page: Page, label: string, text: string) {
  await page.getByLabel(label).evaluate((el, value) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

test.beforeAll(async () => {
  await enrolled(account, `Otto Two Factor ${run}`);
  await enrolled(limited, `Lim Two Factor ${run}`);
});

test('six boxes over one input; a wrong code empties and refocuses; a typed code plus Enter signs in once (axe clean)', async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await toChallenge(browser, account.email);
  const logins = countLogins(page);
  const code = page.getByLabel('Verification code');
  await expect(code).toHaveAttribute('inputmode', 'numeric');
  await expect(code).toHaveAttribute('autocomplete', 'one-time-code');
  await expect(page.locator('[data-slot]')).toHaveCount(6);
  // Both themes pass axe (incl. contrast); at 320px (also 200% zoom of 640px) the six boxes fit without overflow.
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(results.violations.map((v) => `${scheme} ${v.id}`)).toEqual([]);
  }
  await page.setViewportSize({ width: 320, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  const slots = await page.locator('[data-slot]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
  expect(Math.min(...slots)).toBeGreaterThanOrEqual(32);
  await page.screenshot({ path: 'test-results/screenshots/totp-challenge-320.png' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.screenshot({ path: 'test-results/screenshots/totp-challenge.png' });

  const wrong = totp(account.secret) === '000000' ? '111111' : '000000';
  await code.pressSequentially(wrong);
  await expect(page.getByText(/That code was not accepted/)).toBeVisible();
  await expect(code).toHaveValue('');
  await expect(code).toBeFocused();
  await expect(code).toHaveAttribute('aria-invalid', 'true');
  await page.screenshot({ path: 'test-results/screenshots/totp-rejected.png' });
  expect(logins).toHaveLength(1);

  await nextTotpStep(page); // the enrolment confirmed the current step's code
  const valid = totp(account.secret);
  await code.pressSequentially(valid);
  await code.press('Enter'); // Enter while the automatic submission is in flight sends nothing more
  await expect(page.locator('main h1')).toBeVisible();
  await expect(page).not.toHaveURL(/\/login/);
  expect(logins).toHaveLength(2);
  expect(JSON.parse(logins[1] ?? '{}').otp).toBe(valid);

  // The same code again, in another browser, is refused: each step is accepted once.
  const replay = await toChallenge(browser, account.email);
  await replay.getByLabel('Verification code').pressSequentially(valid);
  await expect(replay.getByText(/That code was not accepted/)).toBeVisible();
  await replay.context().close();
  await page.context().close();
});

test('a pasted code with a space signs in; a recovery code later ends that session', async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await toChallenge(browser, account.email);
  const logins = countLogins(page);
  await pasteInto(page, 'Verification code', 'abc');
  await expect(page.getByText('Use digits only.')).toBeVisible();
  await nextTotpStep(page);
  const valid = totp(account.secret);
  await pasteInto(page, 'Verification code', `${valid.slice(0, 3)} ${valid.slice(3)}`);
  await expect(page).not.toHaveURL(/\/login/);
  expect(logins.map((b) => JSON.parse(b).otp)).toEqual([valid]);

  const other = await toChallenge(browser, account.email);
  await other.getByRole('button', { name: 'Use a recovery code' }).click();
  const recovery = other.getByLabel('Recovery code');
  await expect(recovery).toBeFocused();
  await recovery.fill(account.codes[0] ?? '');
  await other.screenshot({ path: 'test-results/screenshots/totp-recovery.png' });
  await other.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(other).not.toHaveURL(/\/login/);

  // One live session per account: the first browser is signed out with the notice.
  await page.reload();
  await expect(page.getByText('You were signed out because your account was signed in somewhere else.')).toBeVisible();
  await page.context().close();

  // A used recovery code is refused, and the field is emptied.
  const third = await toChallenge(browser, account.email);
  await third.getByRole('button', { name: 'Use a recovery code' }).click();
  await third.getByLabel('Recovery code').fill(account.codes[0] ?? '');
  await third.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(third.getByText(/That recovery code was not accepted/)).toBeVisible();
  await expect(third.getByLabel('Recovery code')).toHaveValue('');
  await third.context().close();
  await other.context().close();
});

test('repeated wrong codes get the server wait: Verify is disabled and nothing is retried', async ({ browser }) => {
  const page = await toChallenge(browser, limited.email);
  const logins = countLogins(page);
  const code = page.getByLabel('Verification code');
  const wrong = totp(limited.secret) === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) {
    await code.pressSequentially(wrong);
    await expect(code).toHaveValue('');
  }
  await code.pressSequentially(wrong);
  await expect(page.getByText(/Please wait 60 seconds|Wait 60 seconds|60 seconds/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Verify' })).toBeDisabled();
  await page.screenshot({ path: 'test-results/screenshots/totp-rate-limited.png' });
  await page.waitForTimeout(1_000);
  expect(logins).toHaveLength(6);
  await page.context().close();
});
