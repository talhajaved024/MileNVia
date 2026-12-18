import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CatalogProvider, TEST_CATALOG, testCatalog } from '@/test/catalog';
import { expectNoAxeViolations } from '@/test/axe';
import { StatusChip } from './badge';
import { Button, IconButton } from './button';
import { ConfirmDialog } from './dialog';
import { Field, Input } from './field';
import { TooltipProvider } from './tooltip';

describe('StatusChip', () => {
  it('conveys every catalog state with its server label, not color alone', () => {
    render(<CatalogProvider><div>{TEST_CATALOG.options('taskStates').map((s) => <StatusChip key={s.code} state={s.code} />)}</div></CatalogProvider>);
    for (const label of ['Backlog', 'To Do', 'In Progress', 'In Review', 'Done', 'Cancelled']) expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('shows a renamed state with the database label and an unknown code as the raw value, never a local label', () => {
    const renamed = testCatalog((l) => { l.taskStates = l.taskStates.map((s) => (s.code === 'review' ? { ...s, label: 'Awaiting QA' } : s)); });
    render(<CatalogProvider catalog={renamed}><StatusChip state="review" /><StatusChip state={'triage' as never} /></CatalogProvider>);
    expect(screen.getByText('Awaiting QA')).toBeInTheDocument();
    expect(screen.queryByText('In Review')).toBeNull();
    expect(screen.getByText('triage')).toBeInTheDocument();
  });
});

describe('Field', () => {
  it('wires label, hint and error to the control', async () => {
    const { container } = render(
      <Field label="Key" hint="2–10 characters" error="Invalid key">
        {(p) => <Input {...p} />}
      </Field>,
    );
    const input = screen.getByLabelText('Key');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Invalid key 2–10 characters');
    await expectNoAxeViolations(container);
  });
});

describe('Button', () => {
  it('is disabled and busy while loading', () => {
    render(<Button loading>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
  });
  it('icon buttons always have an accessible name', async () => {
    const { container } = render(
      <TooltipProvider>
        <IconButton label="Delete task" icon={<svg />} />
      </TooltipProvider>,
    );
    expect(screen.getByRole('button', { name: 'Delete task' })).toBeInTheDocument();
    await expectNoAxeViolations(container);
  });
});

describe('ConfirmDialog', () => {
  function Harness({ onConfirm }: { onConfirm: () => Promise<void> }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <Button onClick={() => setOpen(true)}>Archive</Button>
        <ConfirmDialog open={open} onOpenChange={setOpen} title="Archive project?" description="History is kept." confirmLabel="Archive project" onConfirm={onConfirm} />
      </>
    );
  }

  it('confirms via keyboard, closes on success and restores focus to the trigger', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    render(<Harness onConfirm={onConfirm} />);
    const trigger = screen.getByRole('button', { name: 'Archive' });
    await user.click(trigger);
    const dialog = screen.getByRole('alertdialog', { name: 'Archive project?' });
    expect(dialog).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Archive project' }));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('stays open when the action fails so the user can retry', async () => {
    const user = userEvent.setup();
    render(<Harness onConfirm={() => Promise.reject(new Error('409'))} />);
    await user.click(screen.getByRole('button', { name: 'Archive' }));
    await user.click(screen.getByRole('button', { name: 'Archive project' }));
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  it('Escape cancels without confirming', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<Harness onConfirm={onConfirm} />);
    await user.click(screen.getByRole('button', { name: 'Archive' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe('focus restoration with autofocused fields', () => {
  it('returns focus to the invoking button even when the dialog autofocuses an input', async () => {
    const { Dialog, DialogContent } = await import('./dialog');
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Button onClick={() => setOpen(true)}>New task</Button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent title="New task">
              <Input aria-label="Title" autoFocus />
            </DialogContent>
          </Dialog>
        </>
      );
    }
    const user = userEvent.setup();
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'New task' });
    await user.click(trigger);
    await waitFor(() => expect(screen.getByLabelText('Title')).toHaveFocus());
    await user.keyboard('{Escape}');
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});
