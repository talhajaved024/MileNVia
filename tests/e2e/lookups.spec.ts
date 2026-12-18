import { expect, type Page, test } from '@playwright/test';
import { hasRole, type RoleName, stateFile } from './fixtures';
import { picker, pickerOptions } from './pickers';

/*
 * Database-driven vocabulary against the real API (contract 0.21.x, docs/backend/claude-lookups.md):
 *  - every role tested here loads GET /api/v1/lookups once and its screens show the server's options, in the server's
 *    order, with the server's labels (CEO, software manager, marketing user, Bug Reporter);
 *  - a changed catalog response appears after a page refresh with the same built web app (no rebuild);
 *  - a failed catalog request shows Retry and Sign out and never fills lists from local data.
 * The catalog change is made to the real response in flight: the API has no write operation for lookups, and the UI
 * never edits SQLite (CLAUDE.md). A database-level edit is a separate, owner-approved step (docs/frontend/status.md).
 */

type Option = { code: string; label: string };
type Lookups = Record<string, unknown> & { taskStates: Option[]; myWorkStates: Option[]; themes: Option[]; domains: Array<Option & { isDepartment: boolean }> };

const LOOKUPS = '**/api/v1/lookups';

/** Opens a page and returns the catalog the API actually served to it. */
async function openWithCatalog(page: Page, path: string): Promise<Lookups> {
  const response = page.waitForResponse((r) => r.url().endsWith('/api/v1/lookups') && r.request().method() === 'GET');
  await page.goto(path);
  const served = await response;
  expect(served.status()).toBe(200);
  return (await served.json()) as Lookups;
}

const optionTexts = (page: Page, name: string) => pickerOptions(page, name);

async function expectThemes(page: Page, lookups: Lookups) {
  await page.goto('/settings');
  const themes = page.getByRole('radiogroup', { name: 'Theme' });
  await expect(themes.getByRole('radio')).toHaveCount(lookups.themes.length);
  for (const [i, t] of lookups.themes.entries()) await expect(themes.getByRole('radio').nth(i)).toHaveAccessibleName(new RegExp(`^${t.label}`));
}

const ROLE_CHECKS: Array<{ role: RoleName; title: string; check: (page: Page) => Promise<void> }> = [
  {
    role: 'ceo',
    title: 'CEO: People sections and department tabs follow the catalog domains',
    check: async (page) => {
      const lookups = await openWithCatalog(page, '/admin?tab=users');
      for (const d of lookups.domains.filter((x) => !x.isDepartment)) await expect(page.getByRole('region', { name: d.label })).toBeVisible();
      await expect(page.getByRole('tablist', { name: 'Departments' }).getByRole('tab')).toHaveText(lookups.domains.filter((x) => x.isDepartment).map((x) => x.label));
      await expectThemes(page, lookups);
    },
  },
  {
    role: 'manager',
    title: 'software manager: My Work statuses are the catalog myWorkStates in server order',
    check: async (page) => {
      const lookups = await openWithCatalog(page, '/my-work');
      expect(await optionTexts(page, 'Status')).toEqual(['All statuses', ...lookups.myWorkStates.map((s) => s.label)]);
    },
  },
  {
    role: 'marketing_contributor',
    title: 'marketing user: appearance choices come from the catalog',
    check: async (page) => {
      const lookups = await openWithCatalog(page, '/marketing');
      await expectThemes(page, lookups);
    },
  },
  {
    role: 'bug_reporter',
    title: 'Bug Reporter: the Bugs workspace loads behind the catalog',
    check: async (page) => {
      await openWithCatalog(page, '/bugs');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByText('The workspace could not load its settings')).toHaveCount(0);
    },
  },
];

for (const { role, title, check } of ROLE_CHECKS) {
  test.describe(() => {
    test.use({ storageState: stateFile(role) });
    test(title, async ({ page }) => {
      test.skip(!hasRole(role), `no seeded ${role} account`);
      await check(page);
    });
  });
}

test.describe('catalog changes and failures', () => {
  test.use({ storageState: stateFile('manager') });

  test('a renamed and reordered catalog appears after a refresh, with the same built app', async ({ page }) => {
    const original = await openWithCatalog(page, '/my-work');
    const before = await optionTexts(page, 'Status');
    const changed = structuredClone(original);
    changed.myWorkStates = [...original.myWorkStates].reverse().map((s) => (s.code === 'review' ? { ...s, label: 'Awaiting QA' } : s));
    await page.route(LOOKUPS, async (route) => {
      const real = await route.fetch();
      await route.fulfill({ response: real, json: { ...(await real.json()), myWorkStates: changed.myWorkStates } });
    });
    await page.reload();
    await expect.poll(() => optionTexts(page, 'Status')).toEqual(['All statuses', ...changed.myWorkStates.map((s) => s.label)]);
    expect(await optionTexts(page, 'Status')).toContain('Awaiting QA');
    // Back to the database's own values on the next refresh.
    await page.unroute(LOOKUPS);
    await page.reload();
    await expect.poll(() => optionTexts(page, 'Status')).toEqual(before);
  });

  test('a failed catalog request offers Retry and Sign out and shows no fallback lists', async ({ page }) => {
    await page.route(LOOKUPS, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'UNAVAILABLE', message: 'Temporarily unavailable', details: [] }, requestId: 'e2e' }) }));
    await page.goto('/my-work');
    const alert = page.getByRole('alert').filter({ hasText: 'The workspace could not load its settings' });
    await expect(alert).toBeVisible({ timeout: 20_000 });
    await expect(alert.getByRole('button', { name: 'Sign out' })).toBeEnabled();
    await expect(picker(page, 'Status')).toHaveCount(0);
    await page.unroute(LOOKUPS);
    // Retry, not Sign out: the stored session is shared with other specs.
    await alert.getByRole('button', { name: 'Retry' }).click();
    await expect(picker(page, 'Status')).toBeVisible();
  });
});
