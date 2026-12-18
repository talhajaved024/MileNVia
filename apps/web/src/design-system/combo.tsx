import { ChevronDown, RotateCcw } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { Button, ComboBox, Input, type Key, ListBox, useFilter } from 'react-aria-components';
import { cn } from '@/lib/cn';
import { useReturnFocusOnClose } from './overlay-container';
import { ChoiceItem, type ChoiceOption, choiceKey, FieldLabel, FieldText, keyed, PickerPopover, triggerClass } from './choice';

/*
 * Searchable single choice (React Aria ComboBox) for long loaded lists: time zones, projects, people. The search text
 * is separate from the chosen id: typing filters the list locally, only a listed option can be chosen, and leaving the
 * field without choosing restores the chosen label (arbitrary text is never saved as an id). Loading, empty and failed
 * states are distinct; a failure offers Retry.
 */

export interface ComboFieldProps {
  label: string;
  hideLabel?: boolean;
  options: readonly ChoiceOption[];
  value: string | null | undefined;
  onChange: (id: string) => void;
  placeholder?: string;
  hint?: ReactNode;
  error?: string | null;
  required?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Records still loading: the field is disabled and says so. */
  loading?: boolean;
  /** The list failed to load: shown with Retry; no stale or invented options are offered. */
  loadError?: string | null;
  onRetry?: () => void;
  emptyText?: string;
  size?: 'sm' | 'md';
  className?: string;
}

const fromKey = (key: Key | null) => (key == null ? null : key === choiceKey('') ? '' : String(key));

export function ComboField({ label, hideLabel, options, value, onChange, placeholder = 'Search…', hint, error, required, disabled, autoFocus, loading, loadError, onRetry, emptyText = 'No matches', size = 'md', className }: ComboFieldProps) {
  const { contains } = useFilter({ sensitivity: 'base' });
  const { ref: returnRef, onOpenChange: returnFocus } = useReturnFocusOnClose<HTMLInputElement>();
  const items = useMemo(() => keyed(options), [options]);
  const selected = value != null && options.some((o) => o.id === value) ? choiceKey(value) : null;
  const selectedLabel = selected ? (options.find((o) => o.id === value)?.label ?? '') : '';
  // Search text while the person types; null means "show the chosen label".
  const [query, setQuery] = useState<string | null>(null);
  const inputValue = query ?? selectedLabel;
  const shown = useMemo(() => (query ? items.filter((o) => contains(o.label, query) || (o.description ? contains(o.description, query) : false)) : items), [items, query, contains]);

  return (
    <ComboBox
      className={cn('flex min-w-0 flex-col gap-1.5', className)}
      items={shown}
      value={selected}
      onChange={(key) => {
        setQuery(null);
        const id = fromKey(key);
        if (id !== null && id !== value) onChange(id);
      }}
      inputValue={inputValue}
      onInputChange={(text) => setQuery(text === selectedLabel ? null : text)}
      onOpenChange={(open) => { if (!open) setQuery(null); returnFocus(open); }}
      menuTrigger="focus"
      isDisabled={disabled || loading || Boolean(loadError)}
      isRequired={required}
      isInvalid={Boolean(error)}
      autoFocus={autoFocus}
      allowsEmptyCollection
      validationBehavior="aria"
    >
      <FieldLabel label={label} hideLabel={hideLabel} required={required} />
      <div className={cn(triggerClass, 'relative p-0', size === 'sm' ? 'h-8 text-sm' : 'h-control', 'focus-within:border-accent focus-within:ring-3 focus-within:ring-accent/25')}>
        <Input ref={returnRef} placeholder={loading ? 'Loading…' : placeholder} onFocus={(e) => e.currentTarget.select()} className="h-full min-w-0 flex-1 rounded-md bg-transparent pl-3 pr-1 text-inherit outline-none placeholder:text-muted disabled:cursor-not-allowed" />
        <Button className="touch-target flex h-full shrink-0 items-center px-2 text-muted outline-none hover:text-ink focus-visible:text-ink">
          <ChevronDown aria-hidden="true" className="size-4" />
        </Button>
      </div>
      {loadError ? (
        <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-danger">
          {loadError}
          {onRetry ? (
            <button type="button" className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-accent hover:bg-accent-soft" onClick={onRetry}>
              <RotateCcw aria-hidden="true" className="size-3.5" /> Retry
            </button>
          ) : null}
        </p>
      ) : null}
      <FieldText hint={hint} error={error} />
      <PickerPopover>
        <ListBox className="outline-none" renderEmptyState={() => <p className="px-2 py-1.5 text-sm text-muted">{emptyText}</p>}>
          {(option: ChoiceOption) => <ChoiceItem option={option} />}
        </ListBox>
      </PickerPopover>
    </ComboBox>
  );
}
