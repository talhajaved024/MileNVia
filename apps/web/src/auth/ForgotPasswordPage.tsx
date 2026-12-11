import { AlertCircle, MailCheck } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { useForgotPassword } from '@/api/account';
import { describeError, isApiError } from '@/api/errors';
import { Button } from '@/design-system/button';
import { Field, Input } from '@/design-system/field';
import { APP_SLOGAN, Logo } from '@/layout/Logo';

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Public "Forgot password?" page (contract 0.16.0). The server emails a one-hour reset link only to a registered,
 * active account, and answers the same for any address, so the confirmation never says whether the account exists.
 * The link opens /redeem, where the person chooses a new password and then signs in (two-factor still applies).
 */
export function ForgotPasswordPage() {
  const location = useLocation();
  const prefill = (location.state as { email?: unknown } | null)?.email;
  const [email, setEmail] = useState(typeof prefill === 'string' ? prefill : '');
  const [fieldError, setFieldError] = useState<string>();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const forgot = useForgotPassword();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const value = email.trim();
    if (!EMAIL.test(value)) return setFieldError('Enter the email address you sign in with.');
    setFieldError(undefined);
    forgot.mutate(value, { onSuccess: () => setSentTo(value) });
  };
  const error = forgot.error;
  const message = !error
    ? null
    : isApiError(error, 'rate_limited')
      ? 'Too many requests from this network. Wait a few minutes, then try again.'
      : describeError(error).message;

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-[400px]">
        <div className="mb-8 flex flex-col items-center gap-2.5">
          <Logo size="lg" />
          <p className="text-center text-base font-medium tracking-[0.02em] text-muted">{APP_SLOGAN}</p>
        </div>
        <main className="rounded-xl border border-border bg-surface p-6 shadow-sm sm:p-8">
          {sentTo ? (
            <>
              <MailCheck className="size-8 text-success" aria-hidden="true" />
              <h1 className="mt-3 text-xl font-semibold">Check your email</h1>
              <p role="status" className="mt-2 text-base text-muted">
                If <span className="font-medium text-ink">{sentTo}</span> belongs to an account, a link to reset its password is on its way. The link expires in one hour and works once.
              </p>
              <p className="mt-3 text-sm text-muted">Nothing after a few minutes? Check your spam folder and the spelling of the address, or ask your administrator to send you a reset email.</p>
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <Link to="/login" className="font-medium text-accent hover:underline">Back to sign in</Link>
                <Button variant="ghost" onClick={() => { setSentTo(null); forgot.reset(); }}>Use a different email</Button>
              </div>
            </>
          ) : (
            <>
              <h1 className="text-xl font-semibold">Forgot your password?</h1>
              <p className="mt-2 text-base text-muted">Enter the email you sign in with. We will send you a link to choose a new password.</p>
              <form className="mt-6 flex flex-col gap-4" onSubmit={submit} noValidate>
                {message ? (
                  <div role="alert" className="flex items-start gap-2 rounded-md bg-danger-soft px-3 py-2.5 text-sm text-danger">
                    <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span>{message}</span>
                  </div>
                ) : null}
                <Field label="Email" error={fieldError}>
                  {(p) => <Input {...p} type="email" name="email" autoComplete="username" inputMode="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />}
                </Field>
                <Button type="submit" variant="primary" className="mt-2 w-full" loading={forgot.isPending}>Send reset link</Button>
              </form>
              <Link to="/login" className="mt-6 inline-block font-medium text-accent hover:underline">Back to sign in</Link>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
