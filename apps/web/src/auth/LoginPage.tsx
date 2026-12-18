import { AlertCircle } from 'lucide-react';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import type { Identity } from '@/api/contract';
import { describeError, isApiError, SESSION_REPLACED_MESSAGE } from '@/api/errors';
import { sessionInstance } from '@/api/session-instance';
import { Button } from '@/design-system/button';
import { Field, Input } from '@/design-system/field';
import { Spinner } from '@/design-system/spinner';
import { APP_SLOGAN, Logo } from '@/layout/Logo';
import { AuthBackdrop } from './AuthBackdrop';
import { useGlassTilt } from './glass';
import { isCompleteCode, OtpInput } from './OtpInput';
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

/**
 * Where a signed-in identity goes. A Bug Reporter (contract 0.20.0) has only the Bugs workspace and its own settings:
 * any other destination, including a `next` from another account's tab, lands on Bugs.
 */
export function destinationFor(identity: Pick<Identity, 'canReportBugs'>, next: string): string {
  if (identity.canReportBugs !== true) return next;
  return /^\/(bugs|settings)(\/|\?|#|$)/.test(next) ? next : '/bugs';
}

type Step = 'password' | 'code' | 'recovery';
const CODE_REJECTED = 'That code was not accepted. Enter the current code from your authenticator app, or use a recovery code.';
const RECOVERY_REJECTED = 'That recovery code was not accepted. Each recovery code works once.';

export function LoginPage() {
  const session = useSession();
  const login = useLogin();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // Second step after a correct password for an MFA-enrolled account (401 MFA_REQUIRED): six digits from the
  // authenticator, or (separately) a recovery code. Codes live only in this component's state.
  const [step, setStep] = useState<Step>('password');
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string; otp?: string }>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [waitUntil, setWaitUntil] = useState<number | null>(null);
  const { cardRef, stageProps } = useGlassTilt();
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const recoveryRef = useRef<HTMLInputElement>(null);
  // Synchronous guard shared by auto-submit, Enter and the buttons: one sign-in request at a time, never repeated.
  const inflight = useRef(false);
  const codeId = useId();
  const challenge = step !== 'password';
  const redeemed = params.get('redeemed') === '1';
  const passwordChanged = params.get('notice') === 'password-changed';
  // 0.13.0: "Sign in again" shows the form in a tab that still has a session; a failed attempt leaves it intact.
  const reauth = params.get('reauth') === '1';
  // Read once per mount: the displaced state persists across refreshes until an explicit login clears it.
  const [replaced] = useState(() => sessionInstance.isDisplaced());
  // Focus moves after React has rendered the step it targets (a frame callback could run before that render).
  const focusNext = useRef<'email' | 'password' | Step | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const requestFocus = (target: 'email' | 'password' | Step) => {
    focusNext.current = target;
    setFocusTick((t) => t + 1);
  };
  useEffect(() => {
    const target = focusNext.current;
    focusNext.current = null;
    if (target) ({ email: emailRef, password: passwordRef, code: codeRef, recovery: recoveryRef })[target].current?.focus();
  }, [focusTick]);
  useEffect(() => clearSignOutDestination(), []);
  useEffect(() => {
    if (waitUntil === null) return;
    const t = setTimeout(() => setWaitUntil(null), Math.max(0, waitUntil - Date.now()));
    return () => clearTimeout(t);
  }, [waitUntil]);

  if (session.data && !reauth) return <Navigate to={destinationFor(session.data, next)} replace />;
  const signedInAs = reauth ? session.data?.name : undefined;

  /** Back to the password step, forgetting every secret typed so far. */
  const restart = (message: string | null) => {
    setStep('password');
    setPassword('');
    setCode('');
    setRecovery('');
    setFieldErrors({});
    setNotice(message);
    login.reset();
    requestFocus(message ? 'password' : 'email');
  };

  const focusChallenge = (target: Step) => requestFocus(target);

  /** Switch between the authenticator code and a recovery code; both values are cleared on every switch. */
  const switchMode = (target: Step) => {
    setStep(target);
    setCode('');
    setRecovery('');
    setFieldErrors({});
    setNotice(null);
    login.reset();
    focusChallenge(target);
  };

  const signIn = (otp?: string) => {
    if (inflight.current || waitUntil !== null) return;
    inflight.current = true;
    setNotice(null);
    login.mutate(
      { email: email.trim(), password, ...(otp === undefined ? {} : { otp }) },
      {
        // Navigate only now: the server accepted the sign-in and useLogin has installed the identity.
        onSuccess: (identity) => {
          setPassword('');
          setCode('');
          setRecovery('');
          navigate(destinationFor(identity, next), { replace: true });
        },
        onError: (err) => {
          if (!isApiError(err)) return;
          if (err.code === 'MFA_REQUIRED' && !challenge) {
            // The password was right; ask for the second factor. Nothing is submitted until the person enters it.
            setStep('code');
            setFieldErrors({});
            focusChallenge('code');
            return;
          }
          if (challenge && (err.code === 'INVALID_FACTOR' || err.code === 'MFA_REQUIRED')) {
            // Wrong, expired or already used. Keep the challenge, empty the field, refocus it; never retry.
            setFieldErrors({ otp: step === 'recovery' ? RECOVERY_REJECTED : CODE_REJECTED });
            setCode('');
            setRecovery('');
            focusChallenge(step);
            return;
          }
          if (challenge && (err.code === 'BAD_CSRF' || err.code === 'BAD_ORIGIN' || isApiError(err, 'unauthenticated'))) {
            restart('Your sign-in expired. Enter your password again.');
            return;
          }
          if (isApiError(err, 'rate_limited')) setWaitUntil(Date.now() + (err.retryAfterSeconds ?? 60) * 1000);
          if (challenge && isApiError(err, 'network')) {
            // The answer was lost: the code may or may not have been used. Only the person decides to try again.
            setNotice('The server could not be reached, so sign-in was not confirmed. Check your connection, then select Verify. If the code was already used, enter the next one.');
          }
        },
        onSettled: () => {
          inflight.current = false;
        },
      },
    );
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (step === 'code') {
      if (!isCompleteCode(code)) {
        setFieldErrors({ otp: 'Enter all 6 digits.' });
        codeRef.current?.focus();
        return;
      }
      return signIn(code);
    }
    if (step === 'recovery') {
      const value = recovery.replace(/\s+/g, '');
      if (!value) {
        setFieldErrors({ otp: 'Enter one of your recovery codes.' });
        recoveryRef.current?.focus();
        return;
      }
      return signIn(value);
    }
    const errors: typeof fieldErrors = {};
    if (!email.trim()) errors.email = 'Enter your email address.';
    if (!password) errors.password = 'Enter your password.';
    setFieldErrors(errors);
    if (errors.email || errors.password) {
      emailRef.current?.focus();
      return;
    }
    signIn();
  };

  // Generic failure copy: never reveal whether the account exists (spec §11).
  const error = login.error;
  const errorMessage =
    notice ??
    (!error || (isApiError(error) && ['MFA_REQUIRED', 'INVALID_FACTOR', 'BAD_CSRF', 'BAD_ORIGIN'].includes(error.code)) || (challenge && isApiError(error, 'network'))
      ? null
      : isApiError(error, 'unauthenticated') || isApiError(error, 'validation')
        ? 'The email or password is incorrect.'
        : describeError(error).message);
  const waiting = waitUntil !== null;
  const otpErrorId = `${codeId}-error`;
  const otpHintId = `${codeId}-hint`;

  return (
    <div {...stageProps} className="auth-stage flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <AuthBackdrop />
      <div className="w-full max-w-[400px]">
        <div className="glass-logo mb-8 flex flex-col items-center gap-2.5">
          <Logo size="lg" tone="light" />
          <p className="auth-slogan">{APP_SLOGAN}</p>
        </div>
        <div ref={cardRef} className="glass-card p-7 sm:p-9">
          <h1 className="text-2xl font-semibold tracking-[-0.01em]">{challenge ? 'Two-factor verification' : 'Sign in'}</h1>
          <p className="mt-1 text-base text-muted">
            {step === 'code'
              ? 'Enter the 6-digit code from your authenticator app.'
              : step === 'recovery'
                ? 'Enter one of the recovery codes you saved when you set up two-factor. Each one works once.'
                : 'Use the account your administrator invited.'}
          </p>
          {replaced && !signedInAs && !challenge ? <p role="alert" className="mt-4 rounded-md bg-warning-soft px-3 py-2.5 text-sm">{SESSION_REPLACED_MESSAGE}</p> : null}
          {signedInAs && !challenge ? (
            <p role="status" className="mt-4 rounded-md bg-info-soft px-3 py-2.5 text-sm">
              You are signed in as {signedInAs}. Signing in here ends your other sessions of this account, including other tabs. <Link to={destinationFor(session.data ?? {}, next)} className="font-medium underline underline-offset-2">Stay signed in</Link>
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
              {step === 'code' ? (
                <>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor={codeId} className="text-sm font-medium text-ink">Verification code</label>
                    <OtpInput
                      ref={codeRef}
                      id={codeId}
                      value={code}
                      pending={login.isPending}
                      invalid={Boolean(fieldErrors.otp)}
                      describedBy={fieldErrors.otp ? `${otpErrorId} ${otpHintId}` : otpHintId}
                      onChange={(value) => {
                        setCode(value);
                        if (fieldErrors.otp) setFieldErrors({});
                      }}
                      onReject={(reason) => setFieldErrors({ otp: reason === 'length' ? 'A code has exactly 6 digits. Paste or type only the code.' : 'Use digits only.' })}
                      onComplete={(value) => signIn(value)}
                    />
                    {fieldErrors.otp ? <p id={otpErrorId} role="alert" className="text-sm text-danger">{fieldErrors.otp}</p> : null}
                    <p id={otpHintId} className="text-xs text-muted">Signs in as soon as all 6 digits are in. A code works once and changes every 30 seconds.</p>
                  </div>
                  <Button type="submit" variant="primary" className="glass-button mt-2 w-full" loading={login.isPending} disabled={waiting}>{login.isPending ? 'Verifying…' : 'Verify'}</Button>
                  <Button type="button" variant="ghost" className="w-full" disabled={login.isPending} onClick={() => switchMode('recovery')}>Use a recovery code</Button>
                  <Button type="button" variant="ghost" className="w-full" disabled={login.isPending} onClick={() => restart(null)}>Use a different account</Button>
                </>
              ) : step === 'recovery' ? (
                <>
                  <Field label="Recovery code" error={fieldErrors.otp}>
                    {(p) => <Input {...p} ref={recoveryRef} name="recovery-code" autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={80} value={recovery} readOnly={login.isPending} onChange={(e) => { setRecovery(e.target.value); if (fieldErrors.otp) setFieldErrors({}); }} className="font-mono tracking-widest" />}
                  </Field>
                  <Button type="submit" variant="primary" className="glass-button mt-2 w-full" loading={login.isPending} disabled={waiting}>{login.isPending ? 'Verifying…' : 'Verify and sign in'}</Button>
                  <Button type="button" variant="ghost" className="w-full" disabled={login.isPending} onClick={() => switchMode('code')}>Use your authenticator app</Button>
                  <Button type="button" variant="ghost" className="w-full" disabled={login.isPending} onClick={() => restart(null)}>Use a different account</Button>
                </>
              ) : (
                <>
                  <Field label="Email" error={fieldErrors.email}>
                    {(p) => <Input ref={emailRef} {...p} type="email" name="email" autoComplete="username" inputMode="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />}
                  </Field>
                  <Field label="Password" error={fieldErrors.password}>
                    {(p) => <Input ref={passwordRef} {...p} type="password" name="password" autoComplete="current-password" maxLength={256} value={password} onChange={(e) => setPassword(e.target.value)} />}
                  </Field>
                  <Link to="/forgot-password" state={{ email: email.trim() }} className="-mt-2 self-end text-sm font-medium text-accent underline-offset-2 hover:underline">Forgot password?</Link>
                  <Button type="submit" variant="primary" className="glass-button mt-2 w-full" loading={login.isPending} disabled={waiting}>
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
