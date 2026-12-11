import { expect, test } from '@playwright/test';
import { stateFile } from './fixtures';

// After a deployment, open tabs offer a reload; nobody is signed out (sessions survive restarts).
test('a tab learns about a new deployment, keeps the session, and reloads into it', async ({ browser }) => {
  const context = await browser.newContext({ storageState: stateFile('ceo') });
  const page = await context.newPage();

  // The production build publishes its own id; with nothing new deployed there is no banner.
  const served = await (await page.request.get('/version.json')).json();
  expect(typeof served.build).toBe('string');
  await page.goto('/');
  await expect(page.locator('main h1')).toBeVisible();
  await expect(page.getByText('mile&via was updated.')).toHaveCount(0);

  // Simulate a deployment: the server now names a different build.
  await page.route('**/version.json', (route) => route.fulfill({ json: { build: `${served.build}-next` } }));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const banner = page.getByRole('status').filter({ hasText: 'mile&via was updated.' });
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('You stay signed in');

  // Later hides it; Reload loads the page again and the session is still valid.
  await banner.getByRole('button', { name: 'Later' }).click();
  await expect(page.getByText('mile&via was updated.')).toHaveCount(0);
  // An even newer deployment brings it back.
  await page.unroute('**/version.json');
  await page.route('**/version.json', (route) => route.fulfill({ json: { build: `${served.build}-newer` } }));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(banner).toBeVisible();
  await banner.getByRole('button', { name: 'Reload' }).click();
  await page.unroute('**/version.json');
  await expect(page).not.toHaveURL(/\/login/);
  await expect(page.locator('main h1')).toBeVisible();
  await expect(page.getByText('mile&via was updated.')).toHaveCount(0);
  await context.close();
});
