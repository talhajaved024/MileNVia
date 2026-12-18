import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { apiAs, hasRole, stateFile, uniqueKey } from './fixtures';

/* Spec §03 widths, WCAG 2.2 AA (axe incl. color contrast) in both themes, no page-level horizontal overflow. */
const WIDTHS = [320, 390, 768, 1024, 1440, 1920];
const SHOT_DIR = 'test-results/screenshots';
let projectId = '';
let projectName = '';

test.use({ storageState: stateFile('ceo') });

test.beforeAll(async () => {
  const ceo = await apiAs('ceo');
  const key = uniqueKey('UI');
  const project = (await ceo.call('POST', '/projects', { key, name: `Responsive ${key}` })).json;
  projectId = project.id;
  projectName = project.name;
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  let i = 0;
  for (const title of ['Draft onboarding checklist', 'Wire up audit log export with a deliberately long title that must wrap cleanly', 'Fix flaky date picker']) {
    const task = (await ceo.call('POST', `/projects/${projectId}/tasks`, { title, startDate: day(i - 3) })).json;
    await ceo.call('PATCH', `/tasks/${task.id}/plan`, { expectedVersion: task.version, dueDate: day(i * 3), estimateMinutes: 90 });
    i += 1;
  }
  const sprint = (await ceo.call('POST', `/projects/${projectId}/sprints`, { name: 'Sprint A', goal: 'Responsive coverage', startsOn: day(-2), endsOn: day(11) })).json;
  await ceo.call('POST', `/projects/${projectId}/sprints/${sprint.id}/start`, { expectedVersion: sprint.version });
});

async function expectNoPageOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'page-level horizontal overflow (px)').toBeLessThanOrEqual(0);
}

async function axe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const violations = results.violations.map((v) => `${v.id} [${v.impact}] ${v.help}: ${v.nodes.slice(0, 3).map((n) => `${n.target.join(' ')} ${n.html.slice(0, 160)}`).join(' | ')}`);
  expect(violations).toEqual([]);
}

const routes = () => [
  ['home', '/'],
  ['analytics', '/analytics'],
  ['marketing-analytics', '/marketing/analytics'],
  ['my-work', '/my-work'],
  ['projects', '/projects'],
  ['overview', `/projects/${projectId}`],
  ['list', `/projects/${projectId}/list`],
  ['board', `/projects/${projectId}/board`],
  ['calendar', `/projects/${projectId}/calendar`],
  ['timeline', `/projects/${projectId}/timeline`],
  ['sprints', `/projects/${projectId}/sprints`],
  ['planning', `/planning?project=${projectId}`],
  ['reports', `/reports?project=${projectId}`],
  ['settings', '/settings'],
  ['admin', '/admin'],
  ['audit', '/admin?tab=audit'],
];

for (const width of WIDTHS) {
  test(`layout at ${width}px`, async ({ browser }) => {
    const context = await browser.newContext({ storageState: stateFile('ceo'), viewport: { width, height: width < 768 ? 800 : 900 } });
    const page = await context.newPage();
    for (const [name, path] of routes()) {
      await page.goto(path!);
      await expect(page.locator('main h1')).toBeVisible();
      await page.waitForLoadState('networkidle');
      await expectNoPageOverflow(page);
      if (width >= 768) {
        // Rail (4rem = 56px at the 14px base) on tablet, full sidebar (248px) from laptop up, measured before capture.
        const box = await page.getByRole('complementary', { name: 'Primary' }).boundingBox();
        expect(box?.width).toBe(width >= 1024 ? 248 : 56);
      }
      // Full-page capture resizes the emulated viewport; disable transitions so frames are not mid-animation.
      if (['home', 'analytics', 'marketing-analytics', 'board', 'list', 'calendar', 'timeline', 'sprints', 'reports'].includes(name ?? '')) await page.screenshot({ path: `${SHOT_DIR}/${name}-${width}.png`, fullPage: true, animations: 'disabled' });
    }
    // Navigation pattern per breakpoint.
    if (width < 768) await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'More' })).toBeVisible();
    else await expect(page.getByRole('complementary', { name: 'Primary' })).toBeVisible();
    await context.close();
  });
}

for (const theme of ['light', 'dark'] as const) {
  for (const width of [390, 1440]) {
    test(`axe WCAG 2.2 AA — ${theme} theme at ${width}px`, async ({ page }) => {
      test.setTimeout(60_000); // 18 routes + the task sheet (two analytics routes added in 0.11.0)
      await page.addInitScript((t) => localStorage.setItem('pm.ui-preferences.v1', JSON.stringify({ theme: t, density: 'comfortable' })), theme);
      // The server's saved preference ('system' for seeded accounts) replaces the local one after sign-in, so the
      // OS scheme is emulated too, and the resolved theme is asserted: a silent fallback to light must fail.
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: 900 });
      for (const [, path] of routes()) {
        await page.goto(path!);
        await expect(page.locator('main h1')).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await page.waitForLoadState('networkidle');
        await axe(page);
      }
      await page.goto(`/projects/${projectId}/list`);
      await page.getByRole('link', { name: 'Fix flaky date picker' }).click();
      await expect(page.getByRole('dialog', { name: 'Task details' })).toBeVisible();
      await page.waitForLoadState('networkidle');
      await axe(page);
      await page.screenshot({ path: `${SHOT_DIR}/task-drawer-${theme}-${width}.png` });
    });
  }
}

test('login page passes axe and fits 320px', async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 320, height: 700 } });
  const page = await context.newPage();
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await axe(page);
  await expectNoPageOverflow(page);
  await page.screenshot({ path: `${SHOT_DIR}/login-320.png` });
  await context.close();
});

test('keyboard: command palette, skip link, focus restoration', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.locator('main h1')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('main#main')).toBeFocused();

  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette.getByRole('combobox')).toBeFocused();
  await page.keyboard.type(projectName);
  await expect(palette.getByRole('option', { selected: true })).toContainText(projectName);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));

  // Task drawer: Esc closes and focus returns to the invoking link.
  await page.goto(`/projects/${projectId}/list`);
  const link = page.getByRole('link', { name: 'Fix flaky date picker' });
  await link.focus();
  await page.keyboard.press('Enter');
  const drawer = page.getByRole('dialog', { name: 'Task details' });
  await expect(drawer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(link).toBeFocused();
  await expect(page).not.toHaveURL(/task=/);
});

test('reduced motion disables non-essential animation', async ({ browser }) => {
  const context = await browser.newContext({ storageState: stateFile('ceo'), reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.locator('main h1')).toBeVisible();
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Command palette' });
  await expect(dialog).toBeVisible();
  const duration = await dialog.evaluate((el) => getComputedStyle(el).animationDuration);
  expect(['0s', '0ms']).toContain(duration);
  await context.close();
});

test('mobile: bottom navigation and full-screen task sheet at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/projects/${projectId}/list`);
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'More' }).click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await menu.getByRole('link', { name: 'Reports' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible();
  await expect(menu).toHaveCount(0);
  await page.goto(`/projects/${projectId}/list`);
  await page.getByRole('link', { name: /Fix flaky date picker/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Task details' });
  const box = await sheet.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(389);
  await page.screenshot({ path: `${SHOT_DIR}/task-sheet-390.png` });
});

// Bug Reporter workspace (contract 0.20.0): the seeded reporter's stored session (never signed in again), as a member
// of the sweep project with one report, so the list, the form and Settings are covered at every width and theme.
test.describe('Bugs workspace', () => {
  test.skip(() => !hasRole('bug_reporter'), 'credentials file has no bug_reporter (seed a fresh database)');
  test.use({ storageState: stateFile('bug_reporter') });

  test.beforeAll(async () => {
    if (!hasRole('bug_reporter')) return;
    const reporter = await apiAs('bug_reporter');
    const reporterId = (await reporter.call('GET', '/auth/me')).json.id as string;
    const ceo = await apiAs('ceo');
    const project = (await ceo.call('GET', `/projects/${projectId}`)).json;
    await ceo.call('POST', `/projects/${projectId}/members`, { expectedVersion: project.version, userId: reporterId });
    const res = await reporter.ctx.fetch(`/api/v1/bugs/projects/${projectId}/reports`, {
      method: 'POST',
      headers: { 'X-CSRF-Token': reporter.csrf, 'Idempotency-Key': crypto.randomUUID() },
      multipart: { feature: 'Sign-in page', title: 'A deliberately long bug title that has to wrap cleanly on the narrowest phone screens', description: 'Actual result:\nThe button overlaps the footer' },
    });
    expect(res.status()).toBe(200);
  });

  const bugRoutes = () => [
    ['bugs-project', `/bugs/${projectId}`],
    ['bugs-new', `/bugs/${projectId}/new`],
    ['bugs-settings', '/settings'],
  ];

  for (const width of WIDTHS) {
    test(`Bugs layout at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: width < 768 ? 800 : 900 });
      await page.goto('/bugs'); // one project opens directly; several (a reused database) are listed
      await expect(page.locator('main h1')).toBeVisible();
      await expectNoPageOverflow(page);
      for (const [name, path] of bugRoutes()) {
        await page.goto(path!);
        await expect(page.locator('main h1')).toBeVisible();
        await page.waitForLoadState('networkidle');
        await expectNoPageOverflow(page);
        await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'More' })).toHaveCount(0); // no bottom bar
        if (name !== 'bugs-settings') await page.screenshot({ path: `${SHOT_DIR}/${name}-${width}.png`, fullPage: true, animations: 'disabled' });
      }
    });
  }

  for (const theme of ['light', 'dark'] as const) {
    for (const width of [390, 1440]) {
      test(`Bugs axe WCAG 2.2 AA — ${theme} theme at ${width}px`, async ({ page }) => {
        await page.addInitScript((t) => localStorage.setItem('pm.ui-preferences.v1', JSON.stringify({ theme: t, density: 'comfortable' })), theme);
        await page.emulateMedia({ colorScheme: theme });
        await page.setViewportSize({ width, height: 900 });
        for (const [, path] of bugRoutes()) {
          await page.goto(path!);
          await expect(page.locator('main h1')).toBeVisible();
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          await page.waitForLoadState('networkidle');
          await axe(page);
        }
      });
    }
  }
});

