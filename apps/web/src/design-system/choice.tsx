import { Check, ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button, type Key, Label, ListBox, ListBoxItem, Popover, Select, SelectValue, Text } from 'react-aria-components';
import { cn } from '@/lib/cn';
import { PICKER_POPOVER_ATTR, useOverlayContainer, useReturnFocusOnClose } from './overlay-container';

/*
 * Themed choice controls (docs/backend/claude-themed-controls.md) on React Aria: a labelled trigger with a chevron, a
 * listbox popover with a visible check on the selected row, typeahead, arrow keys, Home/End and scroll-to-selection.
 * Options are data (`ChoiceOption[]`) built from the catalog or scoped records, never from children; the value is the
 * option id. An explicit "All"/"Unassigned" choice is an ordinary option with id `''`; a required field with nothing
 * chosen shows the placeholder instead.
 */

export interface ChoiceOption {
  id: string;
  label: string;
  disabled?: boolean;
  /** Optional secondary line (e.g. a role or a count). */
  description?: string;
}

/** React Aria keys cannot be empty: an option with id '' uses this key. */
const NONE = '∅';
export const choiceKey = (id: string): string => (id === '' ? NONE : id);
const fromKey = (key: Key | null): string | null => (key == null ? null : key === NONE ? '' : String(key));

export const triggerClass =
  'flex w-full min-w-0 items-center gap-2 rounded-md border border-control bg-surface px-3 text-left text-base text-ink shadow-sm transition-[border-color,box-shadow] transition-base hover:border-ink/60 focus-visible:border-accent focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent/25 disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-muted data-[invalid]:border-danger';

export const popoverClass =
  'pointer-events-auto z-50 max-h-80 min-w-(--trigger-width) max-w-[calc(100vw-1rem)] overflow-auto rounded-lg border border-border bg-surface p-1 text-ink shadow-lg outline-none data-entering:animate-scale-in';

const SIZE = { md: 'h-control', sm: 'h-8 text-sm' } as const;

/** Popover for a picker: inside the nearest modal when there is one, sized to its trigger, marked for Escape handling. */
export function PickerPopover({ children, className, placement }: { children: ReactNode; className?: string; placement?: 'bottom start' | 'bottom end' }) {
  const container = useOverlayContainer();
  return (
    <Popover UNSTABLE_portalContainer={container} placement={placement ?? 'bottom start'} offset={4} className={cn(popoverClass, className)} {...{ [PICKER_POPOVER_ATTR]: '' }}>
      {children}
    </Popover>
  );
}

export function ChoiceItem({ option }: { option: ChoiceOption }) {
  return (
    <ListBoxItem
      id={choiceKey(option.id)}
      textValue={option.label}
      isDisabled={option.disabled}
      className={({ isFocused, isSelected, isDisabled }) =>
        cn(
          'flex min-h-9 cursor-default select-none items-center gap-2 rounded-md px-2 py-1.5 text-base outline-none pointer-coarse:min-h-11',
          isFocused && 'bg-surface-2',
          isSelected && 'bg-accent-soft text-accent-soft-ink',
          isDisabled && 'cursor-not-allowed text-muted',
        )
      }
    >
      {({ isSelected }) => (
        <>
          <span className="flex min-w-0 flex-1 flex-col">
            <Text slot="label" className="truncate">{option.label}</Text>
            {option.description ? <Text slot="description" className="truncate text-xs text-muted">{option.description}</Text> : null}
          </span>
          <Check aria-hidden="true" className={cn('size-4 shrink-0', isSelected ? 'opacity-100' : 'opacity-0')} />
        </>
      )}
    </ListBoxItem>
  );
}

/** Collection items keyed for React Aria (an id '' becomes a non-empty key). */
export const keyed = (options: readonly ChoiceOption[]): ChoiceOption[] => options.map((o) => ({ ...o, id: choiceKey(o.id) }));

export function FieldText({ hint, error }: { hint?: ReactNode; error?: string | null }) {
  return (
    <>
      {error ? <Text slot="errorMessage" className="text-sm text-danger">{error}</Text> : null}
      {hint ? <Text slot="description" className="text-xs text-muted">{hint}</Text> : null}
    </>
  );
}

export function FieldLabel({ label, hideLabel, required }: { label: string; hideLabel?: boolean; required?: boolean }) {
  // The asterisk sits outside <Label>: while a popover is open React Aria hides the label from assistive technology,
  // and a hidden label's whole text (aria-hidden parts included) would become the field's name ("Timezone *").
  if (hideLabel) return <Label className="sr-only">{label}</Label>;
  return (
    <span className="text-sm font-medium text-ink">
      <Label>{label}</Label>
      {required ? <span className="text-danger" aria-hidden="true"> *</span> : null}
    </span>
  );
}

export interface ChoiceFieldProps {
  label: string;
  /** Toolbar use: the label is announced but not shown; the trigger shows the value. */
  hideLabel?: boolean;
  options: readonly ChoiceOption[];
  /** The chosen option id; null, undefined or an id no option has shows the placeholder. */
  value: string | null | undefined;
  onChange: (id: string) => void;
  placeholder?: string;
  /** Text before the value in the trigger, e.g. "Sort: ". */
  valuePrefix?: string;
  hint?: ReactNode;
  error?: string | null;
  required?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  size?: keyof typeof SIZE;
  className?: string;
  triggerClassName?: string;
}

/** Single choice from a short or medium list (statuses, roles, sorts, sprints, members). */
export function ChoiceField({ label, hideLabel, options, value, onChange, placeholder = 'Choose…', valuePrefix, hint, error, required, disabled, autoFocus, size = 'md', className, triggerClassName }: ChoiceFieldProps) {
  const selected = value != null && options.some((o) => o.id === value) ? choiceKey(value) : null;
  const { ref: returnRef, onOpenChange: returnFocus } = useReturnFocusOnClose<HTMLButtonElement>();
  return (
    <Select
      onOpenChange={returnFocus}
      className={cn('flex min-w-0 flex-col gap-1.5', className)}
      value={selected}
      onChange={(key) => {
        const id = fromKey(key);
        if (id !== null && id !== value) onChange(id);
      }}
      placeholder={placeholder}
      isDisabled={disabled}
      isRequired={required}
      isInvalid={Boolean(error)}
      autoFocus={autoFocus}
      validationBehavior="aria"
    >
      <FieldLabel label={label} hideLabel={hideLabel} required={required} />
      <Button ref={returnRef} className={cn(triggerClass, SIZE[size], triggerClassName)}>
        <SelectValue className="min-w-0 flex-1 truncate">
          {({ isPlaceholder, selectedText }) => (isPlaceholder ? <span className="text-muted">{placeholder}</span> : `${valuePrefix ?? ''}${selectedText ?? ''}`)}
        </SelectValue>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted" />
      </Button>
      <FieldText hint={hint} error={error} />
      <PickerPopover>
        <ListBox items={keyed(options)} className="outline-none">
          {(option) => <ChoiceItem option={option} />}
        </ListBox>
      </PickerPopover>
    </Select>
  );
}
