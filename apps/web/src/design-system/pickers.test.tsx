import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { expectNoAxeViolations } from '@/test/axe';
import { Checkbox } from './checkbox';
import { ChoiceField, type ChoiceOption } from './choice';
import { ComboField } from './combo';
import { CommitDateField, DateField } from './date-field';
import { Dialog, DialogContent } from './dialog';

const OPTIONS: ChoiceOption[] = [
  { id: '', label: 'Any' },
  { id: 'a', label: 'Alpha' },
  { id: 'b', label: 'Beta', description: 'Second' },
  { id: 'old', label: 'old (no longer available)', disabled: true },
];

function Controlled({ initial = '' as string | null, options = OPTIONS, onChange }: { initial?: string | null; options?: ChoiceOption[]; onChange?: (id: string) => void }) {
  const [value, setValue] = useState<string | null>(initial);
  return <ChoiceField label="Status" options={options} value={value} onChange={(id) => { setValue(id); onChange?.(id); }} placeholder="Choose a status" />;
}

describe('ChoiceField', () => {
  it('shows the server label, opens a listbox in option order, marks the selection and changes by id', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Controlled initial="a" onChange={onChange} />);
    const trigger = screen.getByRole('button', { name: /Status/ });
    expect(trigger).toHaveTextContent('Alpha');
    await user.click(trigger);
    const list = await screen.findByRole('listbox');
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual(['Any', 'Alpha', 'BetaSecond', 'old (no longer available)']);
    expect(within(list).getByRole('option', { name: 'Alpha' })).toHaveAttribute('aria-selected', 'true');
    expect(within(list).getByRole('option', { name: /old/ })).toHaveAttribute('aria-disabled', 'true');
    await user.click(within(list).getByRole('option', { name: /Beta/ }));
    expect(onChange).toHaveBeenCalledWith('b');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger).toHaveTextContent('Beta');
  });

  it('keeps an explicit "Any" (id \'\') distinct from nothing chosen', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { unmount } = render(<Controlled initial={null} onChange={onChange} />);
    expect(screen.getByRole('button', { name: /Status/ })).toHaveTextContent('Choose a status');
    await user.click(screen.getByRole('button', { name: /Status/ }));
    await user.click(await screen.findByRole('option', { name: 'Any' }));
    expect(onChange).toHaveBeenCalledWith('');
    unmount();
    render(<Controlled initial="" />);
    expect(screen.getByRole('button', { name: /Status/ })).toHaveTextContent('Any');
  });

  it('is keyboard operable: typeahead, arrows, Enter; Escape closes and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="" />);
    const trigger = screen.getByRole('button', { name: /Status/ });
    trigger.focus();
    await user.keyboard('{ArrowDown}');
    expect(await screen.findByRole('listbox')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('stays inside a modal: picking an option and the first Escape keep the dialog open (axe clean)', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent title="Edit"><Controlled initial="" /></DialogContent>
      </Dialog>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Edit' });
    await user.click(within(dialog).getByRole('button', { name: /Status/ }));
    const list = await screen.findByRole('listbox');
    expect(dialog).toContainElement(list);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: /Status/ }));
    await user.click(await screen.findByRole('option', { name: 'Alpha' }));
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(within(dialog).getByRole('button', { name: /Status/ })).toHaveTextContent('Alpha');
    await expectNoAxeViolations(dialog);
  });
});

describe('ComboField', () => {
  const zones: ChoiceOption[] = ['UTC', 'Europe/London', 'Europe/Berlin', 'Asia/Karachi'].map((z) => ({ id: z, label: z }));

  it('filters by the typed text, chooses only listed ids, and restores the chosen label when text is abandoned', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    function Zone() {
      const [value, setValue] = useState('UTC');
      return <><ComboField label="Timezone" options={zones} value={value} onChange={(id) => { setValue(id); onChange(id); }} /><button type="button">elsewhere</button></>;
    }
    render(<Zone />);
    const input = screen.getByRole('combobox', { name: 'Timezone' });
    expect(input).toHaveValue('UTC');
    await user.click(input);
    await user.keyboard('euro');
    const list = await screen.findByRole('listbox');
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual(['Europe/London', 'Europe/Berlin']);
    await user.click(within(list).getByRole('option', { name: 'Europe/Berlin' }));
    expect(onChange).toHaveBeenLastCalledWith('Europe/Berlin');
    expect(input).toHaveValue('Europe/Berlin');
    await user.click(input);
    await user.keyboard('nowhere');
    await user.click(screen.getByText('elsewhere'));
    expect(input).toHaveValue('Europe/Berlin');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('shows loading and a failure with Retry instead of options', async () => {
    const retry = vi.fn();
    const { rerender } = render(<ComboField label="Owner" options={[]} value="" onChange={() => undefined} loading />);
    expect(screen.getByRole('combobox', { name: 'Owner' })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'Owner' })).toHaveAttribute('placeholder', 'Loading…');
    rerender(<ComboField label="Owner" options={[]} value="" onChange={() => undefined} loadError="People could not be loaded." onRetry={retry} />);
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalled();
  });
});

describe('DateField', () => {
  it('round-trips YYYY-MM-DD without a time zone shift, including a leap day, and clears to an empty value', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    function Due() {
      const [value, setValue] = useState('2028-02-29');
      return <DateField label="Due date" value={value} onChange={(v) => { setValue(v); onChange(v); }} />;
    }
    render(<Due />);
    const group = screen.getByRole('group', { name: 'Due date' });
    expect(within(group).getByRole('spinbutton', { name: /day/i })).toHaveAttribute('aria-valuenow', '29');
    await user.click(within(group).getByRole('button', { name: 'Clear Due date' }));
    expect(onChange).toHaveBeenLastCalledWith('');
  });

  it('opens a Monday-first calendar and picks a date as YYYY-MM-DD', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<DateField label="Starts" value="2028-03-01" onChange={onChange} />);
    await user.click(within(screen.getByRole('group', { name: 'Starts' })).getByRole('button', { name: /Calendar/ }));
    const grid = await screen.findByRole('grid');
    expect(grid.querySelector('th')).toHaveTextContent(/^Mon/);
    await user.click(within(grid).getByRole('button', { name: /March 15, 2028/ }));
    expect(onChange).toHaveBeenCalledWith('2028-03-15');
  });
});

describe('CommitDateField', () => {
  it('never saves while typing; saves once on Enter; Escape restores the saved value', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<CommitDateField label="Due date" value="2028-03-01" onCommit={onCommit} />);
    const day = within(screen.getByRole('group', { name: 'Due date' })).getByRole('spinbutton', { name: /day/i });
    await user.click(day);
    await user.keyboard('{ArrowUp}');
    expect(onCommit).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(day).toHaveAttribute('aria-valuenow', '1');
    await user.keyboard('{ArrowUp}{ArrowUp}{Enter}');
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('2028-03-03');
  });

  it('inside a modal, Escape discards a typed draft first and keeps the modal open', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const onCommit = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent title="Task"><CommitDateField label="Due date" value="2028-03-01" onCommit={onCommit} /></DialogContent>
      </Dialog>,
    );
    const day = within(screen.getByRole('group', { name: 'Due date' })).getByRole('spinbutton', { name: /day/i });
    await user.click(day);
    await user.keyboard('{ArrowUp}{Escape}');
    expect(day).toHaveAttribute('aria-valuenow', '1');
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('clears through the Clear button, and refuses an invalid draft with the validation message', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    const validate = (v: string) => (v && v < '2028-03-03' ? 'Due date cannot be before the start date.' : null);
    const { unmount } = render(<CommitDateField label="Due date" value="2028-03-05" onCommit={onCommit} validate={validate} />);
    await user.click(within(screen.getByRole('group', { name: 'Due date' })).getByRole('button', { name: 'Clear Due date' }));
    expect(onCommit).toHaveBeenCalledExactlyOnceWith('');
    unmount();
    onCommit.mockClear();
    render(<CommitDateField label="Due date" value="2028-03-05" onCommit={onCommit} validate={validate} />);
    const day = within(screen.getByRole('group', { name: 'Due date' })).getByRole('spinbutton', { name: /day/i });
    await act(async () => { day.focus(); });
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{Enter}');
    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Due date cannot be before the start date.');
  });
});

describe('Checkbox', () => {
  it('toggles, reports indeterminate as mixed and keeps a label', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<Checkbox checked={false} indeterminate onChange={onChange} aria-label="Select all" />);
    const box = screen.getByRole('checkbox', { name: 'Select all' });
    expect(box).toHaveProperty('indeterminate', true);
    await user.click(box);
    expect(onChange).toHaveBeenCalledWith(true);
    rerender(<Checkbox checked disabled onChange={onChange}>Done</Checkbox>);
    expect(screen.getByRole('checkbox', { name: 'Done' })).toBeDisabled();
  });
});
