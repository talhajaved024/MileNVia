import { type CalendarDate, type CalendarDateTime, parseDate, parseDateTime } from '@internationalized/date';
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import {
  Button,
  Calendar,
  CalendarCell,
  CalendarGrid,
  CalendarGridBody,
  CalendarGridHeader,
  CalendarHeaderCell,
  DateInput,
  DatePicker,
  DateRangePicker,
  DateSegment,
  Dialog,
  Group,
  Heading,
  RangeCalendar,
} from 'react-aria-components';
import { cn } from '@/lib/cn';
import { FieldLabel, FieldText, PickerPopover, triggerClass } from './choice';
import { ESCAPE_OWNER_ATTR, useReturnFocusOnClose } from './overlay-container';

/*
 * Themed date controls (React Aria DatePicker / DateRangePicker): typed segments (keyboard entry, arrows, leap days),
 * a calendar popover with a month heading, named Previous/Next buttons, Monday-first weeks, today marked apart from the
 * selection, min/max limits and a Clear button when the value is optional. Date-only values round-trip as YYYY-MM-DD
 * through CalendarDate (no UTC conversion); date-times as YYYY-MM-DDTHH:mm in the wall clock of the stated zone.
 */

const parse = <T,>(value: string, parser: (v: string) => T): T | null => {
  if (!value) return null;
  try {
    return parser(value);
  } catch {
    return null;
  }
};
const toDate = (value: string | null | undefined) => parse(value ?? '', parseDate);
const toDateTime = (value: string | null | undefined) => parse(value ?? '', parseDateTime);

const SIZE = { md: 'h-control', sm: 'h-8 text-sm' } as const;
const groupClass = (size: keyof typeof SIZE) =>
  cn(triggerClass, SIZE[size], 'cursor-text gap-1 py-0 pr-1 focus-within:border-accent focus-within:ring-3 focus-within:ring-accent/25 data-disabled:cursor-not-allowed data-disabled:bg-surface-2 data-invalid:border-danger');
const segmentClass =
  'rounded-sm px-0.5 tabular-nums text-ink caret-transparent outline-none data-placeholder:text-muted data-[type=literal]:px-0 data-[type=literal]:text-muted focus:bg-accent focus:text-accent-ink data-disabled:text-muted';
const iconButton =
  'touch-target flex size-7 shrink-0 items-center justify-center rounded-md text-muted outline-none hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50';
const navButton =
  'touch-target flex size-8 items-center justify-center rounded-md text-muted outline-none hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent data-disabled:opacity-40';

function Segments({ slot }: { slot?: 'start' | 'end' }) {
  return (
    <DateInput slot={slot} className="flex min-w-0 items-center overflow-hidden whitespace-nowrap">
      {(segment) => <DateSegment segment={segment} className={segmentClass} />}
    </DateInput>
  );
}

const cellClass = ({ isSelected, isToday, isOutsideMonth, isDisabled, isUnavailable, isFocusVisible, isSelectionStart, isSelectionEnd }: { isSelected: boolean; isToday: boolean; isOutsideMonth: boolean; isDisabled: boolean; isUnavailable: boolean; isFocusVisible: boolean; isSelectionStart?: boolean; isSelectionEnd?: boolean }) =>
  cn(
    'flex size-9 cursor-default items-center justify-center rounded-md text-sm tabular-nums outline-none pointer-coarse:size-10',
    isOutsideMonth && 'text-muted/60',
    !isSelected && !isDisabled && 'hover:bg-surface-2',
    isToday && !isSelected && 'font-semibold text-accent ring-1 ring-inset ring-accent/50',
    isSelected && 'bg-accent-soft text-accent-soft-ink',
    (isSelectionStart || isSelectionEnd || (isSelected && isSelectionStart === undefined)) && 'bg-accent font-semibold text-accent-ink',
    // React Aria disables other-month days too: those are only dimmed; struck-through means outside min/max.
    (isUnavailable || (isDisabled && !isOutsideMonth)) && 'cursor-not-allowed text-muted/50 line-through',
    isFocusVisible && 'ring-2 ring-accent ring-offset-1 ring-offset-surface',
  );

function CalendarHeader() {
  return (
    <header className="mb-2 flex items-center gap-1">
      <Button slot="previous" className={navButton}><ChevronLeft aria-hidden="true" className="size-4" /></Button>
      <Heading className="flex-1 text-center text-base font-semibold" />
      <Button slot="next" className={navButton}><ChevronRight aria-hidden="true" className="size-4" /></Button>
    </header>
  );
}

function Grid({ range }: { range?: boolean }) {
  return (
    <CalendarGrid className="border-separate border-spacing-0.5" weekdayStyle="short">
      <CalendarGridHeader>{(day) => <CalendarHeaderCell className="pb-1 text-xs font-medium text-muted">{day}</CalendarHeaderCell>}</CalendarGridHeader>
      <CalendarGridBody>{(date) => <CalendarCell date={date} className={(state) => cellClass(range ? state : { ...state, isSelectionStart: undefined, isSelectionEnd: undefined })} />}</CalendarGridBody>
    </CalendarGrid>
  );
}

interface CommonProps {
  label: string;
  hideLabel?: boolean;
  hint?: ReactNode;
  error?: string | null;
  required?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  size?: keyof typeof SIZE;
  className?: string;
}

export interface DateFieldProps extends CommonProps {
  /** YYYY-MM-DD, or '' for no date. */
  value: string | null | undefined;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
}

/** A calendar date (deadline, start, due). Clearing gives ''. */
export function DateField({ label, hideLabel, value, onChange, min, max, hint, error, required, disabled, autoFocus, size = 'md', className }: DateFieldProps) {
  const { ref: returnRef, onOpenChange: returnFocus } = useReturnFocusOnClose<HTMLButtonElement>();
  const current = toDate(value);
  return (
    <DatePicker<CalendarDate>
      onOpenChange={returnFocus}
      className={cn('flex min-w-0 flex-col gap-1.5', className)}
      value={current}
      onChange={(d) => onChange(d ? d.toString() : '')}
      minValue={toDate(min) ?? undefined}
      maxValue={toDate(max) ?? undefined}
      firstDayOfWeek="mon"
      granularity="day"
      isRequired={required}
      isDisabled={disabled}
      isInvalid={Boolean(error)}
      autoFocus={autoFocus}
      validationBehavior="aria"
      shouldForceLeadingZeros
    >
      <FieldLabel label={label} hideLabel={hideLabel} required={required} />
      <Group className={groupClass(size)}>
        <Segments />
        <span className="flex-1" />
        {current && !required ? (
          <Button slot={null} aria-label={`Clear ${label}`} className={iconButton} onPress={() => onChange('')}><X aria-hidden="true" className="size-3.5" /></Button>
        ) : null}
        <Button ref={returnRef} className={iconButton}><CalendarDays aria-hidden="true" className="size-4" /></Button>
      </Group>
      <FieldText hint={hint} error={error} />
      <PickerPopover className="min-w-0 max-h-none overflow-visible p-3">
        <Dialog className="outline-none">
          <Calendar firstDayOfWeek="mon">
            <CalendarHeader />
            <Grid />
          </Calendar>
        </Dialog>
      </PickerPopover>
    </DatePicker>
  );
}

export interface DateRangeFieldProps extends CommonProps {
  from: string;
  to: string;
  /** Both ends change together (a closed range). */
  onChange: (range: { from: string; to: string }) => void;
  max?: string;
}

/** A closed date range (report window): both ends are set together from one calendar. */
export function DateRangeField({ label, hideLabel, from, to, onChange, max, hint, error, required, disabled, size = 'md', className }: DateRangeFieldProps) {
  const { ref: returnRef, onOpenChange: returnFocus } = useReturnFocusOnClose<HTMLButtonElement>();
  const start = toDate(from);
  const end = toDate(to);
  return (
    <DateRangePicker<CalendarDate>
      onOpenChange={returnFocus}
      className={cn('flex min-w-0 flex-col gap-1.5', className)}
      value={start && end ? { start, end } : null}
      onChange={(range) => { if (range) onChange({ from: range.start.toString(), to: range.end.toString() }); }}
      maxValue={toDate(max) ?? undefined}
      firstDayOfWeek="mon"
      isRequired={required}
      isDisabled={disabled}
      isInvalid={Boolean(error)}
      validationBehavior="aria"
      shouldForceLeadingZeros
    >
      <FieldLabel label={label} hideLabel={hideLabel} required={required} />
      <Group className={cn(groupClass(size), 'w-auto')}>
        <Segments slot="start" />
        <span aria-hidden="true" className="px-1 text-muted">–</span>
        <Segments slot="end" />
        <span className="flex-1" />
        <Button ref={returnRef} className={iconButton}><CalendarDays aria-hidden="true" className="size-4" /></Button>
      </Group>
      <FieldText hint={hint} error={error} />
      <PickerPopover className="min-w-0 max-h-none overflow-visible p-3">
        <Dialog className="outline-none">
          <RangeCalendar firstDayOfWeek="mon">
            <CalendarHeader />
            <Grid range />
          </RangeCalendar>
        </Dialog>
      </PickerPopover>
    </DateRangePicker>
  );
}

export interface DateTimeFieldProps extends CommonProps {
  /** YYYY-MM-DDTHH:mm (wall clock in `timeZoneLabel`), or ''. */
  value: string;
  onChange: (value: string) => void;
  /** Shown next to the field so the wall-clock time is unambiguous. */
  timeZoneLabel: string;
}

/** Date and time to the minute (manual time log), in the person's stated time zone. */
export function DateTimeField({ label, hideLabel, value, onChange, timeZoneLabel, hint, error, required, disabled, size = 'md', className }: DateTimeFieldProps) {
  const { ref: returnRef, onOpenChange: returnFocus } = useReturnFocusOnClose<HTMLButtonElement>();
  const current = toDateTime(value);
  return (
    <DatePicker<CalendarDateTime>
      onOpenChange={returnFocus}
      className={cn('flex min-w-0 flex-col gap-1.5', className)}
      value={current}
      onChange={(d) => onChange(d ? d.toString().slice(0, 16) : '')}
      granularity="minute"
      firstDayOfWeek="mon"
      isRequired={required}
      isDisabled={disabled}
      isInvalid={Boolean(error)}
      validationBehavior="aria"
      shouldForceLeadingZeros
    >
      <FieldLabel label={`${label} (${timeZoneLabel})`} hideLabel={hideLabel} required={required} />
      <Group className={groupClass(size)}>
        <Segments />
        <span className="flex-1" />
        <Button ref={returnRef} className={iconButton}><CalendarDays aria-hidden="true" className="size-4" /></Button>
      </Group>
      <FieldText hint={hint} error={error} />
      <PickerPopover className="min-w-0 max-h-none overflow-visible p-3">
        <Dialog className="outline-none">
          <Calendar firstDayOfWeek="mon">
            <CalendarHeader />
            <Grid />
          </Calendar>
        </Dialog>
      </PickerPopover>
    </DatePicker>
  );
}

export interface CommitDateFieldProps {
  label: string;
  /** Saved YYYY-MM-DD, or ''. */
  value: string;
  /** Called once per deliberate change: a calendar pick, Enter, Clear, or leaving the field with a new complete date. */
  onCommit: (value: string) => void;
  validate?: (value: string) => string | null;
  disabled?: boolean;
  size?: keyof typeof SIZE;
}

/**
 * In-place date editing (task properties). Typing in the segments or opening the calendar never saves; the draft is
 * saved once on a calendar pick, Enter, Clear or when focus leaves the field, after `validate`. Escape restores the
 * saved value. The draft follows the saved value whenever it changes on the server (e.g. a conflict rollback).
 */
export function CommitDateField({ label, value, onCommit, validate, disabled, size = 'sm' }: CommitDateFieldProps) {
  const { ref: returnRef, onOpenChange: returnFocus } = useReturnFocusOnClose<HTMLButtonElement>();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const shown = draft ?? value;
  const commit = (next: string) => {
    setDraft(null);
    if (next === value) return setError(null);
    const problem = validate?.(next) ?? null;
    setError(problem);
    if (!problem) onCommit(next);
  };
  const current = toDate(shown);
  return (
    <DatePicker<CalendarDate>
      className="flex min-w-0 flex-col gap-1"
      aria-label={label}
      value={current}
      isOpen={open}
      onOpenChange={(o) => { setOpen(o); returnFocus(o); }}
      onChange={(d) => {
        const next = d ? d.toString() : '';
        // A pick in the open calendar is deliberate; segment edits stay a draft until Enter or blur.
        if (open) commit(next);
        else setDraft(next);
      }}
      firstDayOfWeek="mon"
      granularity="day"
      isDisabled={disabled}
      isInvalid={Boolean(error)}
      validationBehavior="aria"
      shouldForceLeadingZeros
    >
      {/* Key and focus handling sits on a wrapper: React Aria's segments and Group consume these events. */}
      <div
        className="contents"
        {...(draft !== null ? { [ESCAPE_OWNER_ATTR]: '' } : {})}
        onKeyDownCapture={(e) => {
          if (e.key === 'Enter' && draft !== null) { e.preventDefault(); e.stopPropagation(); commit(draft); }
          if (e.key === 'Escape' && draft !== null) { e.preventDefault(); e.stopPropagation(); setDraft(null); setError(null); }
        }}
        onBlur={(e) => {
          if (draft !== null && !open && !e.currentTarget.contains(e.relatedTarget as Node | null)) commit(draft);
        }}
      >
        <Group className={groupClass(size)}>
          <Segments />
          <span className="flex-1" />
          {current ? (
            <Button slot={null} aria-label={`Clear ${label}`} className={iconButton} onPress={() => commit('')}><X aria-hidden="true" className="size-3.5" /></Button>
          ) : null}
          <Button ref={returnRef} className={iconButton}><CalendarDays aria-hidden="true" className="size-4" /></Button>
        </Group>
      </div>
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <PickerPopover className="min-w-0 max-h-none overflow-visible p-3">
        <Dialog className="outline-none">
          <Calendar firstDayOfWeek="mon">
            <CalendarHeader />
            <Grid />
          </Calendar>
        </Dialog>
      </PickerPopover>
    </DatePicker>
  );
}
