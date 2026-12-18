import { expect, type Locator, type Page } from '@playwright/test';

/*
 * Drives the design-system pickers like a person: ChoiceField (button + listbox), ComboField (combobox + listbox) and
 * the date fields (one spinbutton per segment). Never touches the hidden native <select> React Aria keeps for forms.
 */

type Scope = Page | Locator;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const pageOf = (scope: Scope): Page => ('page' in scope && typeof scope.page === 'function' ? scope.page() : (scope as Page));

/** The picker labelled `label`: a ComboField input, or a ChoiceField trigger (its name is "<value> <label>"). */
export function picker(scope: Scope, label: string): Locator {
  const choice = scope.getByRole('button', { name: new RegExp(`(^|\\s)${escape(label)}$`) }).and(scope.locator('[aria-haspopup="listbox"]:not([aria-label])'));
  return scope.getByRole('combobox', { name: label, exact: true }).or(choice);
}

const isCombo = (p: Locator) => p.evaluate((el) => el.getAttribute('role') === 'combobox');

/** Chooses `option` (its label, exact) in the picker labelled `label`. A ComboField is filtered by typing first. */
export async function choose(scope: Scope, label: string, option: string) {
  const p = picker(scope, label);
  if (await isCombo(p)) {
    await p.click();
    await p.fill(option);
  } else {
    await p.click();
  }
  await pageOf(scope).getByRole('listbox').getByRole('option', { name: option, exact: true }).click();
  await expect(pageOf(scope).getByRole('listbox')).toHaveCount(0);
}

/** The option labels in display order (the description line excluded); closes the list again. */
export async function pickerOptions(scope: Scope, label: string): Promise<string[]> {
  const p = picker(scope, label);
  await p.click();
  const list = pageOf(scope).getByRole('listbox');
  await expect(list).toBeVisible();
  const labels = await list.getByRole('option').evaluateAll((els) => els.map((e) => (e.querySelector('.truncate') ?? e).textContent?.trim() ?? ''));
  await pageOf(scope).keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  return labels;
}

/** Asserts the value shown by the picker (a ChoiceField's trigger text or a ComboField's input). */
export async function expectPickerValue(scope: Scope, label: string, text: string) {
  const p = picker(scope, label);
  if (await isCombo(p)) await expect(p).toHaveValue(text);
  else await expect(p.locator('.truncate').first()).toHaveText(text);
}

/** Types an ISO date (YYYY-MM-DD) into the date field labelled `label`, segment by segment (en-US order). */
export async function setDate(scope: Scope, label: string, iso: string) {
  const [year, month, day] = iso.split('-');
  const group = scope.getByRole('group', { name: label, exact: true });
  const page = pageOf(scope);
  for (const [segment, value] of [['month', month], ['day', day], ['year', year]] as const) {
    await group.getByRole('spinbutton', { name: new RegExp(`^${segment}`, 'i') }).click();
    await page.keyboard.type(value ?? '');
  }
}

/** Ticks a design-system checkbox by clicking its visible box/label (the real input is visually hidden), then verifies it. */
export async function tick(scope: Scope, name: string | RegExp) {
  const box = scope.getByRole('checkbox', { name });
  if (!(await box.isChecked())) await box.locator('xpath=ancestor::label[1]').click();
  await expect(box).toBeChecked();
}
