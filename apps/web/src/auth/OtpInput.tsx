import { type ClipboardEvent, forwardRef, type KeyboardEvent, useImperativeHandle, useRef, useState } from 'react';
import { cn } from '@/lib/cn';

export const OTP_LENGTH = 6;
export const isCompleteCode = (value: string) => /^[0-9]{6}$/.test(value);

/**
 * Accepts a change only if it can still become a code: ASCII digits, at most six. Spaces that authenticator apps show
 * between groups ("123 456") are dropped. Anything else (letters, a seventh digit, a longer pasted string) is
 * refused as a whole, never clipped: clipping "1234567" to "123456" would submit a code the person did not enter.
 */
export function acceptOtpChange(raw: string): { ok: true; value: string } | { ok: false; reason: 'format' | 'length' } {
  const value = raw.replace(/\s/g, '');
  if (!/^[0-9]*$/.test(value)) return { ok: false, reason: 'format' };
  if (value.length > OTP_LENGTH) return { ok: false, reason: 'length' };
  return { ok: true, value };
}

export interface OtpInputProps {
  id: string;
  value: string;
  /** A refused change (wrong characters or too long); the value stays as it was. */
  onReject: (reason: 'format' | 'length') => void;
  onChange: (value: string) => void;
  /** Called from the input event itself with the exact six digits, once per completing change. */
  onComplete: (code: string) => void;
  pending: boolean;
  invalid: boolean;
  describedBy?: string;
}

/**
 * Six-digit verification code: ONE real text input (label, autofill, paste, screen readers and native editing all
 * work on it), drawn as six boxes. The input lies transparently over the boxes; the boxes only mirror its value and
 * caret, and the slot the next digit goes into is highlighted.
 */
export const OtpInput = forwardRef<HTMLInputElement, OtpInputProps>(function OtpInput({ id, value, onChange, onReject, onComplete, pending, invalid, describedBy }, forwarded) {
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(forwarded, () => input.current as HTMLInputElement);
  const [focused, setFocused] = useState(false);
  const [caret, setCaret] = useState(value.length);
  const syncCaret = () => setCaret(input.current?.selectionStart ?? value.length);

  const apply = (raw: string) => {
    const result = acceptOtpChange(raw);
    if (!result.ok) return onReject(result.reason);
    onChange(result.value);
    if (isCompleteCode(result.value)) onComplete(result.value);
  };

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    // A paste replaces the whole code, so a correct code pasted into a half-filled field is not refused as too long.
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    e.preventDefault();
    if (pending) return;
    apply(text);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Home/End and arrows move between boxes natively; keep the highlight in step.
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) requestAnimationFrame(syncCaret);
  };

  const active = Math.min(caret, OTP_LENGTH - 1);
  return (
    <div className={cn('otp-field relative', pending && 'opacity-70')}>
      <div aria-hidden="true" className="grid grid-cols-6 gap-1.5 sm:gap-2">
        {Array.from({ length: OTP_LENGTH }, (_, i) => {
          const digit = value[i] ?? '';
          const current = focused && !pending && i === active;
          return (
            <div
              key={i}
              data-slot={i}
              className={cn(
                'otp-slot flex h-12 min-w-0 items-center justify-center rounded-md border bg-surface font-mono text-xl font-semibold tabular-nums text-ink shadow-sm transition-[border-color,box-shadow] transition-base',
                invalid ? 'border-danger' : 'border-control',
                current && (invalid ? 'ring-3 ring-danger/30' : 'border-accent ring-3 ring-accent/30'),
              )}
            >
              {digit || (current ? <span className="otp-caret h-6 w-0.5 rounded-full bg-accent" /> : null)}
            </div>
          );
        })}
      </div>
      <input
        ref={input}
        id={id}
        name="otp"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        readOnly={pending}
        value={value}
        onChange={(e) => {
          apply(e.target.value);
          syncCaret();
        }}
        onPaste={onPaste}
        onKeyDown={onKeyDown}
        onSelect={syncCaret}
        onFocus={() => {
          setFocused(true);
          // Clicks land anywhere over the boxes: continue at the end of what is typed.
          requestAnimationFrame(() => {
            const el = input.current;
            if (el && document.activeElement === el) {
              el.setSelectionRange(el.value.length, el.value.length);
              syncCaret();
            }
          });
        }}
        onBlur={() => setFocused(false)}
        className="otp-input absolute inset-0 size-full cursor-text rounded-md border-0 bg-transparent text-[16px] text-transparent caret-transparent outline-none selection:bg-transparent"
      />
    </div>
  );
});
