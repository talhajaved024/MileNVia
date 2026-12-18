import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { apiAs, stateFile, uniqueKey } from './fixtures';
import { expectPickerValue, picker } from './pickers';

/*
 * Design-system pickers against the real API (docs/backend/claude-themed-controls.md): React Aria listboxes and
 * calendars inside Radix modals (the first Escape closes only the picker), a calendar pick saves one exact
 * YYYY-MM-DD and nothing is saved by opening or browsing, no page overflow with a popover open at the spec widths,
 * and axe stays clean with an open picker in both themes.
 */

const WIDTHS = [320, 390, 768, 1024, 1440, 1920];

async function axe(page: Page) {
  // Measure a settled page: the popover's fade-in and the theme's colour transitions (the server preference is applied
  // after sign-in) would otherwise lower the measured contrast mid-animation.
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity) && !document.querySelector('[data-entering]'));
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

async function seedTask(title: string) {
  const ceo = await apiAs('ceo');
  const project = (await ceo.call('POST', '/projects', { key: uniqueKey('CTL'), name: 'Controls project' })).json;
  const task = (await ceo.call('POST', `/projects/${project.id}/tasks`, { title })).json;
  return { ceo, project, task };
}

/** The 15th of next month: its ISO date and its calendar cell name without the weekday. */
function fifteenthOfNextMonth(today = new Date()) {
  const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 15));
  return { iso: d.toISOString().slice(0, 10), name: d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) };
}

test.describe('pickers in modals', () => {
  test.use({ storageState: stateFile('ceo') });

  test('the first Escape closes the open listbox or calendar, the second closes the dialog; focus returns to the trigger', async ({ page }) => {
    await page.goto('/projects');
    await page.getByRole('button', { name: 'New project' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Create project' });
    await expect(dialog).toBeVisible();

    // Listbox: rendered inside the dialog, Escape closes it only.
    await picker(dialog, 'Status').click();
    const list = page.getByRole('listbox');
    await expect(list).toBeVisible();
    expect(await dialog.getByRole('listbox').count()).toBe(1);
    await axe(page);
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(picker(dialog, 'Status')).toBeFocused();
    await expectPickerValue(dialog, 'Status', 'Not set'); // nothing chosen silently

    // Calendar: Monday first, Escape closes it only.
    await dialog.getByRole('group', { name: 'Start date', exact: true }).getByRole('button', { name: 'Calendar' }).click();
    const grid = page.getByRole('grid');
    await expect(grid).toBeVisible();
    await expect(grid.locator('th').first()).toHaveText(/^Mon/);
    // Named month navigation (React Aria also keeps hidden duplicates for screen readers; these are the visible ones).
    await expect(dialog.locator('button[slot="previous"]')).toHaveAccessibleName('Previous');
    await expect(dialog.locator('button[slot="next"]')).toHaveAccessibleName('Next');
    await axe(page);
    await page.keyboard.press('Escape');
    await expect(grid).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('group', { name: 'Start date', exact: true }).getByRole('button', { name: 'Calendar' })).toBeFocused();

    // A searchable list filters and only offers listed values.
    const zone = picker(dialog, 'Timezone');
    await zone.click();
    await zone.fill('zzzz-not-a-zone');
    await expect(page.getByRole('listbox')).toContainText('No matches');
    await expect(page.getByRole('listbox').getByRole('option', { name: 'UTC' })).toHaveCount(0);
    // Each Escape undoes one step: the typed text reverts to the chosen zone, then the list closes, then the dialog.
    await page.keyboard.press('Escape');
    await expect(zone).toHaveValue('UTC');
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await expect(dialog).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('a calendar pick in the task drawer saves one exact date; opening and browsing save nothing', async ({ page }) => {
    const { ceo, project, task } = await seedTask('Pick a due date');
    const writes: string[] = [];
    page.on('request', (r) => { if (r.method() === 'PATCH' && r.url().includes(`/tasks/${task.id}`)) writes.push(r.url()); });
    await page.goto(`/projects/${project.id}/list`);
    await page.getByRole('link', { name: 'Pick a due date' }).click();
    const drawer = page.getByRole('dialog', { name: 'Task details' });
    await expect(drawer).toBeVisible();

    const due = drawer.getByRole('group', { name: 'Due date', exact: true });
    await due.getByRole('button', { name: 'Calendar' }).click();
    const grid = page.getByRole('grid');
    await expect(grid).toBeVisible();
    await page.locator('button[slot="next"]').click();
    expect(writes).toEqual([]); // opening and browsing months saved nothing
    // Escape closes the calendar only; the drawer stays.
    await page.keyboard.press('Escape');
    await expect(grid).toHaveCount(0);
    await expect(drawer).toBeVisible();
    expect(writes).toEqual([]);

    const target = fifteenthOfNextMonth();
    await due.getByRole('button', { name: 'Calendar' }).click();
    await page.locator('button[slot="next"]').click();
    await page.getByRole('grid').getByRole('button', { name: new RegExp(target.name.replace(/^\w+, /, '')) }).click();
    await expect(page.getByText('Due date updated').first()).toBeVisible();
    await expect.poll(async () => (await ceo.call('GET', `/tasks/${task.id}`)).json.dueDate).toBe(target.iso);
    expect(writes).toHaveLength(1);

    // Typing a segment is a draft: Escape restores the saved date and nothing is written.
    await due.getByRole('spinbutton', { name: /^day/i }).click();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Escape');
    await expect(due.getByRole('spinbutton', { name: /^day/i })).toHaveAttribute('aria-valuenow', '15');
    await expect(drawer).toBeVisible();
    expect(writes).toHaveLength(1);
    await ceo.ctx.dispose();
  });
});

for (const width of WIDTHS) {
  test(`an open picker causes no page overflow at ${width}px`, async ({ browser }) => {
    const context = await browser.newContext({ storageState: stateFile('manager'), viewport: { width, height: 800 } });
    const page = await context.newPage();
    await page.goto('/my-work');
    await expect(page.locator('main h1')).toBeVisible();
    await picker(page, 'Status').click();
    const list = page.getByRole('listbox');
    await expect(list).toBeVisible();
    const box = await list.boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= width).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.keyboard.press('Escape');
    await page.getByRole('group', { name: 'Due from', exact: true }).getByRole('button', { name: 'Calendar' }).click();
    const grid = page.getByRole('grid');
    await expect(grid).toBeVisible();
    const cal = await grid.boundingBox();
    expect(cal && cal.x >= 0 && cal.x + cal.width <= width).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await context.close();
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`open pickers pass axe in the ${theme} theme`, async ({ browser }) => {
    const context = await browser.newContext({ storageState: stateFile('manager'), colorScheme: theme, viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.addInitScript((t) => localStorage.setItem('pm.ui-preferences.v1', JSON.stringify({ theme: t, density: 'comfortable' })), theme);
    await page.goto('/my-work');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await picker(page, 'Sort').click();
    await expect(page.getByRole('listbox')).toBeVisible();
    await axe(page);
    await page.keyboard.press('Escape');
    await page.getByRole('group', { name: 'Due to', exact: true }).getByRole('button', { name: 'Calendar' }).click();
    await expect(page.getByRole('grid')).toBeVisible();
    await axe(page);
    await page.screenshot({ path: `test-results/screenshots/controls-calendar-${theme}.png` });
    await context.close();
  });
}
