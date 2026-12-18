import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/*
 * Test helpers for the design-system pickers (ChoiceField = button + listbox, ComboField = combobox + listbox).
 * They operate the controls like a person does (click the trigger, click an option), never through the hidden
 * native <select> React Aria keeps for forms.
 */

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const asRegExp = (label: string | RegExp) => (typeof label === 'string' ? new RegExp(escape(label)) : label);

/** The trigger of a ChoiceField (button) or the input of a ComboField (combobox) named by its label. */
export function picker(scope: HTMLElement, label: string | RegExp): HTMLElement {
  const name = asRegExp(label);
  const combo = within(scope).queryAllByRole('combobox', { name });
  const found = combo[0] ?? within(scope).queryAllByRole('button', { name }).find((b) => b.getAttribute('aria-haspopup') === 'listbox');
  if (!found) throw new Error(`No picker labelled ${String(label)}`);
  return found;
}

export const queryPicker = (scope: HTMLElement, label: string | RegExp) => {
  try { return picker(scope, label); } catch { return null; }
};

/** The shown value: the trigger's text (ChoiceField) or the input's value (ComboField). */
export function pickerValue(trigger: HTMLElement): string {
  if (trigger instanceof HTMLInputElement) return trigger.value;
  const value = trigger.querySelector('.truncate') ?? trigger;
  return (value.textContent ?? '').trim();
}

async function open(trigger: HTMLElement) {
  const user = userEvent.setup();
  await user.click(trigger);
  return { user, list: await screen.findByRole('listbox') };
}

/** Opens the picker, returns its option labels (first line of each option) and closes it again. */
export async function pickerOptions(trigger: HTMLElement): Promise<string[]> {
  const { user, list } = await open(trigger);
  const labels = within(list).getAllByRole('option').map((o) => (o.querySelector('.truncate') ?? o).textContent ?? '');
  await user.keyboard('{Escape}');
  return labels;
}

/** Opens the picker and chooses the option with this name. */
export async function choose(trigger: HTMLElement, option: string | RegExp) {
  const { user, list } = await open(trigger);
  await user.click(within(list).getByRole('option', { name: typeof option === 'string' ? new RegExp(`^${escape(option)}`) : option }));
}

/** Whether the picker's field is marked invalid (React Aria sets data-invalid on the field root). */
export const pickerInvalid = (trigger: HTMLElement) => Boolean(trigger.closest('[data-invalid]')) || trigger.getAttribute('aria-invalid') === 'true';
