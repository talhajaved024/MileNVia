import { AlertCircle } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useRedeem } from '@/api/account';
import { describeError, isApiError } from '@/api/errors';
import { Button } from '@/design-system/button';
import { Field, Input } from '@/design-system/field';
import { APP_SLOGAN, Logo } from '@/layout/Logo';
import { NEW_PASSWORD_HINT, newPasswordError } from './password-policy';

/** Read the one-time token once, then drop it from the address bar so it is not kept in history or shared. */
function takeToken(): string {
  const url = new URL(window.location.href);
  const token = url.searchParams.get('token') ?? '';
  if (token) {
    url.searchParams.delete('token');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }
  return token;
}

/** Public page for invitation and password-reset links: choose a password (rule in ./password-policy). */
export function RedeemPage() {
  const [token] = useState(takeToken);
  const redeem = useRedeem();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>({});

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next: typeof errors = {};
    next.password = newPasswordError(password);
    if (confirm !== password) next.confirm = 'The passwords do not match.';
    setErrors(next);
    if (next.password || next.confirm) return;
    redeem.mutate({ token, password }, { onSuccess: () => navigate('/login?redeemed=1', { replace: true }) });
  };
  const error = redeem.error;
  const message = !error ? null : isApiError(error) && (error.code === 'INVALID_TOKEN' || error.kind === 'not_found') ? 'This link has expired or was already used. Request a new one with "Forgot password?" on the sign-in page, or ask an administrator.' : describeError(error).message;

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-[400px]">
        <div className="mb-8 flex flex-col items-center gap-2.5">
          <Logo size="lg" />
          <p className="text-center text-base font-medium tracking-[0.02em] text-muted">{APP_SLOGAN}</p>
        </div>
        <main className="rounded-xl border border-border bg-surface p-6 shadow-sm sm:p-8">
          <h1 className="text-xl font-semibold">Set your password</h1>
          {!token ? (
            <>
              <p className="mt-2 text-base text-muted">This page needs the link from your invitation or password-reset message. Open the full link, or ask an administrator for a new one.</p>
              <Link to="/login" className="mt-6 inline-block font-medium text-accent hover:underline">Back to sign in</Link>
            </>
          ) : (
            <form className="mt-6 flex flex-col gap-4" onSubmit={submit} noValidate>
              {message ? (
                <div role="alert" className="flex items-start gap-2 rounded-md bg-danger-soft px-3 py-2.5 text-sm text-danger">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>{message}</span>
                </div>
              ) : null}
              <Field label="New password" error={errors.password} hint={NEW_PASSWORD_HINT}>
                {(p) => <Input {...p} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />}
              </Field>
              <Field label="Confirm password" error={errors.confirm}>
                {(p) => <Input {...p} type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />}
              </Field>
              <Button type="submit" variant="primary" className="mt-2 w-full" loading={redeem.isPending}>Set password</Button>
            </form>
          )}
        </main>
      </div>
    </div>
  );
}
