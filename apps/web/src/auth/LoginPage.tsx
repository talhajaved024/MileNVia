import { AlertCircle } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { describeError, isApiError, SESSION_REPLACED_MESSAGE } from '@/api/errors';
import { sessionInstance } from '@/api/session-instance';
import { Button } from '@/design-system/button';
import { Field, Input } from '@/design-system/field';
import { Spinner } from '@/design-system/spinner';
import { APP_SLOGAN, Logo } from '@/layout/Logo';
import { AuthBackdrop } from './AuthBackdrop';
import { useGlassTilt } from './glass';
import { clearSignOutDestination, useLogin, useSession } from './session';

/** Only same-app relative paths are accepted as post-login destinations (no open redirects). */
export function safeNext(raw: string | null): string {
  // Browsers drop tabs/newlines and treat "\" as "/", so "/\t/evil.example" would become "//evil.example".
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return '/';
  for (const ch of raw) if (ch === '\\' || ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f) return '/';
  try {
    if (new URL(raw, 'https://app.invalid').origin !== 'https://app.invalid') return '/';
  } catch {
    return '/';
  }
  return raw;
}

export function LoginPage() {
  const session = useSession();
  const login = useLogin();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  // Second step after a correct password for an MFA-enrolled account (401 MFA_REQUIRED).
  const [challenge, setChallenge] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string; otp?: string }>({});
  const { cardRef, stageProps } = useGlassTilt();
  const emailRef = useRef<HTMLInputElement>(null);
  const redeemed = params.get('redeemed') === '1';
  const passwordChanged = params.get('notice') === 'password-changed';
  // 0.13.0: "Sign in again" shows the form in a tab that still has a session; a failed attempt leaves it intact.
  const reauth = params.get('reauth') === '1';
  // Read once per mount: the displaced state persists across refreshes until an explicit login clears it.
  const [replaced] = useState(() => sessionInstance.isDisplaced());
  useEffect(() => clearSignOutDestination(), []);

  if (session.data && !reauth) return <Navigate to={next} replace />;
  const signedInAs = reauth ? session.data?.name : undefined;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const errors: typeof fieldErrors = {};
    if (challenge) {
      if (!otp.trim()) errors.otp = 'Enter the code from your authenticator app or a recovery code.';
    } else {
      if (!email.trim()) errors.email = 'Enter your email address.';
      if (!password) errors.password = 'Enter your password.';
    }
    setFieldErrors(errors);
    if (errors.email || errors.password) {
      emailRef.current?.focus();
      return;
    }
    if (errors.otp) return;
    login.mutate(
      { email: email.trim(), password, ...(challenge ? { otp: otp.replace(/\s+/g, '') } : {}) },
      {
        onSuccess: () => navigate(next, { replace: true }),
        onError: (err) => {
          // MFA_REQUIRED: the password was right and a code is needed. INVALID_FACTOR: the password was right but the
          // code or recovery code was wrong or already used, so the error belongs to the code field, not the password.
          if (isApiError(err) && (err.code === 'MFA_REQUIRED' || err.code === 'INVALID_FACTOR')) {
            if (challenge || err.code === 'INVALID_FACTOR') setFieldErrors({ otp: 'That code was not accepted. Try again or use a recovery code.' });
            setChallenge(true);
            setOtp('');
          }
        },
      },
    );
  };

  // Generic failure copy: never reveal whether the account exists (spec §11).
  const error = login.error;
  const errorMessage = !error || (isApiError(error) && (error.code === 'MFA_REQUIRED' || error.code === 'INVALID_FACTOR'))
    ? null
    : isApiError(error, 'unauthenticated') || isApiError(error, 'validation')
      ? 'The email or password is incorrect.'
      : describeError(error).message;

  return (
    <div
      {...stageProps}
      className="auth-stage flex min-h-dvh flex-col items-center justify-center px-4 py-10"
    >
      <AuthBackdrop />
      <div className="w-full max-w-[400px]">
        <div className="glass-logo mb-8 flex flex-col items-center gap-2.5">
          <Logo size="lg" tone="light" />
          <p className="auth-slogan">{APP_SLOGAN}</p>
        </div>
        <div ref={cardRef} className="glass-card p-7 sm:p-9">
          <h1 className="text-2xl font-semibold tracking-[-0.01em]">{challenge ? 'Two-factor verification' : 'Sign in'}</h1>
          <p className="mt-1 text-base text-muted">{challenge ? 'Enter the 6-digit code from your authenticator app, or one of your recovery codes.' : 'Use the account your administrator invited.'}</p>
          {replaced && !signedInAs && !challenge ? <p role="alert" className="mt-4 rounded-md bg-warning-soft px-3 py-2.5 text-sm">{SESSION_REPLACED_MESSAGE}</p> : null}
          {signedInAs && !challenge ? (
            <p role="status" className="mt-4 rounded-md bg-info-soft px-3 py-2.5 text-sm">
              You are signed in as {signedInAs}. Signing in here ends your other sessions of this account, including other tabs. <Link to={next} className="font-medium underline underline-offset-2">Stay signed in</Link>
            </p>
          ) : null}
          {redeemed && !challenge ? <p role="status" className="mt-4 rounded-md bg-success-soft px-3 py-2.5 text-sm">Your password is set. Sign in to continue.</p> : null}
          {passwordChanged && !challenge ? <p role="status" className="mt-4 rounded-md bg-success-soft px-3 py-2.5 text-sm">Your password was changed and you were signed out on every device. Sign in with your new password.</p> : null}
          {session.isPending ? (
            <div className="mt-6 flex justify-center text-muted"><Spinner label="Checking session" /></div>
          ) : (
            <form className="mt-6 flex flex-col gap-4" onSubmit={onSubmit} noValidate>
              {errorMessage ? (
                <div role="alert" className="flex items-start gap-2 rounded-md bg-danger-soft px-3 py-2.5 text-sm text-danger">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>{errorMessage}</span>
                </div>
              ) : null}
              {challenge ? (
                <>
                  <Field label="Verification code" error={fieldErrors.otp}>
                    {(p) => <Input {...p} name="otp" autoComplete="one-time-code" inputMode="text" maxLength={80} value={otp} onChange={(e) => setOtp(e.target.value)} autoFocus className="font-mono tracking-widest" />}
                  </Field>
                  <Button type="submit" variant="primary" className="glass-button mt-2 w-full" loading={login.isPending}>{login.isPending ? 'Verifying…' : 'Verify and sign in'}</Button>
                  <Button type="button" variant="ghost" className="w-full" onClick={() => { setChallenge(false); setPassword(''); setOtp(''); setFieldErrors({}); login.reset(); }}>Use a different account</Button>
                </>
              ) : (
                <>
                  <Field label="Email" error={fieldErrors.email}>
                    {(p) => <Input ref={emailRef} {...p} type="email" name="email" autoComplete="username" inputMode="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />}
                  </Field>
                  <Field label="Password" error={fieldErrors.password}>
                    {(p) => <Input {...p} type="password" name="password" autoComplete="current-password" maxLength={256} value={password} onChange={(e) => setPassword(e.target.value)} />}
                  </Field>
                  <Link to="/forgot-password" state={{ email: email.trim() }} className="-mt-2 self-end text-sm font-medium text-accent underline-offset-2 hover:underline">Forgot password?</Link>
                  <Button type="submit" variant="primary" className="glass-button mt-2 w-full" loading={login.isPending}>
                    {login.isPending ? 'Signing in…' : 'Sign in'}
                  </Button>
                </>
              )}
            </form>
          )}
          <p className="mt-6 border-t border-border pt-4 text-center text-xs text-muted">No public registration. Ask your CEO for an invitation.</p>
        </div>
      </div>
    </div>
  );
}
