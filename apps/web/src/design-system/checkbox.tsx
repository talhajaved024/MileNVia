import { Check, Minus } from 'lucide-react';
import type { ReactNode } from 'react';
import { Checkbox as AriaCheckbox, Label, Radio, RadioGroup, Text } from 'react-aria-components';
import { cn } from '@/lib/cn';

/*
 * Themed checkbox and swatch radio (React Aria): a real input underneath (keyboard, forms, screen readers), a drawn box
 * with a check or a dash for the indeterminate state, readable focus and disabled states, and 44px touch targets on
 * coarse pointers when `touch` is set.
 */

export interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  indeterminate?: boolean;
  disabled?: boolean;
  /** Visible label; without it, pass `aria-label`. */
  children?: ReactNode;
  'aria-label'?: string;
  /** Enlarge the hit area to 44px on touch screens (table rows, checklists). */
  touch?: boolean;
  className?: string;
}

export function Checkbox({ checked, onChange, indeterminate, disabled, children, touch, className, ...aria }: CheckboxProps) {
  return (
    <AriaCheckbox
      isSelected={checked}
      isIndeterminate={indeterminate}
      onChange={onChange}
      isDisabled={disabled}
      aria-label={aria['aria-label']}
      className={cn('group inline-flex cursor-default items-center gap-2 text-base data-disabled:cursor-not-allowed data-disabled:opacity-60', touch && 'pointer-coarse:min-h-11 pointer-coarse:min-w-11 justify-center', className)}
    >
      {({ isSelected, isIndeterminate }) => (
        <>
          <span
            aria-hidden="true"
            className={cn(
              'flex size-4 shrink-0 items-center justify-center rounded border border-control bg-surface text-accent-ink transition-base',
              'group-data-hovered:border-ink/60 group-data-focus-visible:ring-3 group-data-focus-visible:ring-accent/40 group-data-focus-visible:ring-offset-1 group-data-focus-visible:ring-offset-surface',
              (isSelected || isIndeterminate) && 'border-accent bg-accent group-data-hovered:border-accent',
            )}
          >
            {isIndeterminate ? <Minus className="size-3" strokeWidth={3} /> : isSelected ? <Check className="size-3" strokeWidth={3} /> : null}
          </span>
          {children}
        </>
      )}
    </AriaCheckbox>
  );
}

export interface SwatchOption {
  id: string;
  /** Accessible name (e.g. the colour's catalog label). */
  label: string;
  color: string;
}

/** Colour choice drawn as swatches; each swatch is a radio named by its label, never by colour alone. */
export function SwatchRadioGroup({ label, options, value, onChange, error, required }: { label: string; options: readonly SwatchOption[]; value: string; onChange: (id: string) => void; error?: string | null; required?: boolean }) {
  return (
    <RadioGroup value={value || null} onChange={onChange} isRequired={required} isInvalid={Boolean(error)} validationBehavior="aria" orientation="horizontal" className="flex flex-col gap-2">
      <span className="text-sm font-medium text-ink"><Label>{label}</Label>{required ? <span className="text-danger" aria-hidden="true"> *</span> : null}</span>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <Radio key={o.id} value={o.id} aria-label={o.label} className="group relative rounded-full outline-none pointer-coarse:p-2">
            <span
              title={o.label}
              className="block size-7 rounded-full border-2 border-transparent ring-offset-2 ring-offset-surface group-data-selected:ring-2 group-data-selected:ring-ink group-data-focus-visible:outline-2 group-data-focus-visible:outline-offset-2 group-data-focus-visible:outline-accent"
              style={{ backgroundColor: o.color }}
            />
          </Radio>
        ))}
      </div>
      {error ? <Text slot="errorMessage" role="alert" className="text-sm text-danger">{error}</Text> : null}
    </RadioGroup>
  );
}
