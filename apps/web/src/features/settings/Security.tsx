import { Copy, KeyRound, LockKeyhole, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useChangePassword, useConfirmMfa, useDisableMfa, useEnrollMfa, useMfaStatus, useResetMfa } from '@/api/account';
import { describeError, fieldErrors, isApiError } from '@/api/errors';
import { useNavigate } from 'react-router';
import { stashRecoveryCodes } from '@/auth/recovery-codes';
import { NEW_PASSWORD_HINT, newPasswordError } from '@/auth/password-policy';
import { useEndLocalSession, useIdentity } from '@/auth/session';
import { otpauthUri, QrCode } from './qr-code';
import { APP_NAME } from '@/layout/Logo';
import { Badge } from '@/design-system/badge';
import { Button } from '@/design-system/button';
import { Dialog, DialogContent } from '@/design-system/dialog';
import { Field, Input } from '@/design-system/field';
import { ErrorState, Skeleton } from '@/design-system/states';
import { toast } from '@/design-system/toast';

type Step = { kind: 'password' } | { kind: 'code'; secret: string; expiresAt: number };

function groups(secret: string) {
  return secret.replace(/\s+/g, '').match(/.{1,4}/g)?.join(' ') ?? secret;
}

/**
 * TOTP enrollment: password → secret → 6-digit confirmation → recovery codes (public page) → sign in again.
 * `reset` (contract 0.15.0) replaces an enrolled authenticator: the first step also asks for a current code or an
 * unused recovery code, and the old authenticator keeps working until the new key is confirmed.
 */
function EnrollDialog({ onClose, reset = false }: { onClose: () => void; reset?: boolean }) {
  const identity = useIdentity();
  const enroll = useEnrollMfa();
  const replace = useResetMfa();
  const confirm = useConfirmMfa();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>({ kind: 'password' });
  // Closing a replacement before the new code is verified keeps the current authenticator: say so, because the new QR
  // code on screen suggests the old one is already gone.
  const close = () => {
    if (reset && step.kind === 'code' && !confirm.isSuccess) toast.info('Nothing changed', 'Your current authenticator and recovery codes still work.');
    onClose();
  };
  const [password, setPassword] = useState('');
  const [current, setCurrent] = useState('');
  const [otp, setOtp] = useState('');
  const [error, setError] = useState<string | null>(null);
  const starting = reset ? replace.isPending : enroll.isPending;
  const uri = step.kind === 'code' ? otpauthUri(step.secret, APP_NAME, identity.name) : '';

  const submitPassword = () => {
    if (!password) return setError('Enter your current password.');
    const proof = current.trim();
    if (reset && !proof) return setError('Enter a code from your current authenticator app, or one of your recovery codes.');
    setError(null);
    const onSuccess = (e: { secret: string; expiresAt: number }) => { setPassword(''); setCurrent(''); setStep({ kind: 'code', secret: e.secret, expiresAt: e.expiresAt }); };
    const onError = (e: unknown) => {
      if (isApiError(e) && e.code === 'INVALID_FACTOR') return setError('That code was not accepted. Use the current code from your authenticator app, or an unused recovery code.');
      setError(isApiError(e, 'unauthenticated') || isApiError(e, 'forbidden') ? 'The password is incorrect.' : describeError(e).message);
    };
    if (reset) replace.mutate({ password, otp: proof }, { onSuccess, onError });
    else enroll.mutate(password, { onSuccess, onError });
  };
  const submitCode = () => {
    if (!/^\d{6}$/.test(otp)) return setError('Enter the 6-digit code shown in your authenticator app.');
    setError(null);
    confirm.mutate(otp, {
      // The server revoked every session: show the codes on a public page, then sign in again.
      onSuccess: (r) => { stashRecoveryCodes(r.codes); navigate('/mfa/recovery-codes', { replace: true }); },
      onError: (e) => setError(describeError(e).message),
    });
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent
        title={reset ? 'Replace authenticator' : 'Set up two-factor authentication'}
        description={
          step.kind === 'password'
            ? reset
              ? 'Confirm your password and your current authenticator. If you lost your phone, use one of your recovery codes instead. Your current authenticator keeps working until you finish.'
              : 'Confirm your password to begin.'
            : reset
              ? 'Scan the new QR code with your authenticator app, then enter the code it shows. Your old key and recovery codes will stop working, you will be signed out everywhere and shown new recovery codes.'
              : 'Scan the QR code with an authenticator app, then enter the code it shows. You will be signed out everywhere and shown recovery codes.'
        }
        footer={
          step.kind === 'password' ? <><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="mfa-form" loading={starting}>Continue</Button></>
          : <><Button onClick={close}>Cancel</Button><Button variant="primary" type="submit" form="mfa-form" loading={confirm.isPending}>Verify</Button></>
        }
      >
        <form id="mfa-form" noValidate className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (step.kind === 'password') submitPassword(); else submitCode(); }}>
          {error ? <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
          {step.kind === 'password' ? (
            <>
              <Field label="Current password">{(p) => <Input {...p} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />}</Field>
              {reset ? (
                <Field label="Current code or recovery code" hint="The 6-digit code from your authenticator app. A recovery code is used up.">
                  {(p) => <Input {...p} autoComplete="one-time-code" autoCapitalize="off" spellCheck={false} maxLength={80} value={current} onChange={(e) => setCurrent(e.target.value)} className="font-mono" />}
                </Field>
              ) : null}
            </>
          ) : (
            <>
              <div className="flex flex-col items-center gap-2 rounded-lg border border-border bg-surface-2 p-3 text-center">
                <span className="text-sm">Scan this QR code with Google Authenticator, Microsoft Authenticator or another authenticator app.</span>
                <QrCode value={uri} label="QR code for your authenticator app" />
                <span className="text-xs text-muted">The code expires {new Date(step.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.</span>
              </div>
              <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
                <span className="text-sm text-muted">Can't scan? Enter this setup key in the app instead (time-based, 6 digits):</span>
                <code className="break-all font-mono text-base tracking-wider">{groups(step.secret)}</code>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => void navigator.clipboard?.writeText(step.secret).then(() => toast.success('Key copied'), () => toast.error('Could not copy'))}><Copy aria-hidden="true" /> Copy key</Button>
                  {/* On a phone, this opens the authenticator app directly. */}
                  <a className="inline-flex h-8 items-center rounded-md px-2 text-sm font-medium text-accent hover:underline" href={uri}>Open in authenticator app</a>
                </div>
              </div>
              <Field label="6-digit code">{(p) => <Input {...p} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} autoFocus className="font-mono tracking-[0.3em]" />}</Field>
            </>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

type PasswordErrors = { current?: string; next?: string; confirm?: string; form?: string };

/**
 * Self-service password change (contract 0.7.0, POST /auth/password). Passwords are kept verbatim (whitespace
 * included) and only in component state. Success revokes every session, so the browser signs out locally and the
 * sign-in page confirms the change.
 */
function ChangePasswordDialog({ onClose }: { onClose: () => void }) {
  const change = useChangePassword();
  const endLocalSession = useEndLocalSession();
  const navigate = useNavigate();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<PasswordErrors>({});

  const submit = () => {
    const local: PasswordErrors = {};
    if (!current) local.current = 'Enter your current password.';
    local.next = newPasswordError(next);
    if (!local.next && current && next === current) local.next = 'Choose a password different from your current one.';
    if (!local.next && confirm !== next) local.confirm = 'The passwords do not match.';
    setErrors(local);
    if (local.current || local.next || local.confirm) return;
    change.mutate(
      { currentPassword: current, newPassword: next },
      {
        onSuccess: () => {
          endLocalSession('/login?notice=password-changed');
          navigate('/login?notice=password-changed', { replace: true });
        },
        onError: (e) => {
          if (isApiError(e) && e.code === 'INVALID_CURRENT_PASSWORD') return setErrors({ current: 'The current password is incorrect.' });
          if (isApiError(e) && e.code === 'PASSWORD_UNCHANGED') return setErrors({ next: 'Choose a password different from your current one.' });
          const fields = fieldErrors(e);
          if (fields.currentPassword || fields.newPassword) return setErrors({ current: fields.currentPassword, next: fields.newPassword });
          setErrors({ form: describeError(e).message });
        },
      },
    );
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !change.isPending) onClose(); }}>
      <DialogContent
        title="Change password"
        description="You will be signed out on every device, including this one, and sign in again with the new password."
        footer={<><Button onClick={onClose} disabled={change.isPending}>Cancel</Button><Button variant="primary" type="submit" form="password-form" loading={change.isPending}>Change password</Button></>}
      >
        <form id="password-form" noValidate className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          {errors.form ? <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{errors.form}</p> : null}
          <Field label="Current password" error={errors.current}>
            {(p) => <Input {...p} type="password" name="current-password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} autoFocus />}
          </Field>
          <Field label="New password" error={errors.next} hint={NEW_PASSWORD_HINT}>
            {(p) => <Input {...p} type="password" name="new-password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />}
          </Field>
          <Field label="Confirm new password" error={errors.confirm}>
            {(p) => <Input {...p} type="password" name="confirm-password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />}
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PasswordRow() {
  const [changing, setChanging] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-3 p-4">
      <LockKeyhole className="size-5 text-muted" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="font-medium">Password</div>
        <p className="text-sm text-muted">Changing it signs you out on every device.</p>
      </div>
      <Button onClick={() => setChanging(true)}>Change password</Button>
      {changing ? <ChangePasswordDialog onClose={() => setChanging(false)} /> : null}
    </div>
  );
}

export function SecuritySection() {
  return (
    <div className="divide-y divide-border">
      <PasswordRow />
      <MfaRow />
    </div>
  );
}

function DisableFactorDialog({ onClose }: { onClose: () => void }) {
  const disable = useDisableMfa();
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !disable.isPending) onClose(); }}>
      <DialogContent title="Turn off two-factor authentication?" description="Future sign-ins will use your password alone. Your authenticator and recovery codes will stop working."
        footer={<><Button onClick={onClose} disabled={disable.isPending}>Cancel</Button><Button variant="danger" type="submit" form="disable-factor" loading={disable.isPending}>Turn off two-factor</Button></>}>
        <form id="disable-factor" className="flex flex-col gap-4" onSubmit={(event) => {
          event.preventDefault();
          disable.mutate({ password, otp: otp.trim() }, { onSuccess: () => { toast.success('Two-factor authentication turned off'); onClose(); } });
        }}>
          {disable.isError ? <p role="alert">{isApiError(disable.error) && disable.error.code === 'FORBIDDEN' ? 'The password is incorrect.' : describeError(disable.error).message}</p> : null}
          <Field label="Current password">{(p) => <Input {...p} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />}</Field>
          <Field label="Current code or recovery code">{(p) => <Input {...p} autoComplete="one-time-code" required maxLength={80} value={otp} onChange={(e) => setOtp(e.target.value)} />}</Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function MfaRow() {
  const status = useMfaStatus();
  const [dialog, setDialog] = useState<'setup' | 'reset' | 'disable' | null>(null);
  if (status.isPending) return <div className="p-4"><Skeleton className="h-10" /></div>;
  if (status.isError) return <ErrorState compact error={status.error} onRetry={() => void status.refetch()} />;
  const s = status.data;
  return (
    <div className="flex flex-wrap items-center gap-3 p-4">
      {s.enrolled ? <ShieldCheck className="size-5 text-success" aria-hidden="true" /> : <KeyRound className="size-5 text-muted" aria-hidden="true" />}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 font-medium">Two-factor authentication {s.enrolled ? <Badge tone="success">On</Badge> : <Badge>Off</Badge>}</div>
        <p className="text-sm text-muted">
          {s.enrolled ? `${s.recoveryCodesRemaining} recovery code${s.recoveryCodesRemaining === 1 ? '' : 's'} left.${s.recoveryCodesRemaining <= 2 ? ' Replace your authenticator to get new recovery codes.' : ''} Replace it to move to a new phone or authenticator app.` : 'Require a code from an authenticator app when you sign in.'}
        </p>
      </div>
      {s.enrolled ? <Button onClick={() => setDialog('reset')}>Replace authenticator</Button> : <Button variant="primary" onClick={() => setDialog('setup')}>Set up</Button>}
      {s.enrolled ? <Button onClick={() => setDialog('disable')}>Turn off two-factor</Button> : null}
      {dialog === 'disable' ? <DisableFactorDialog onClose={() => setDialog(null)} /> : dialog ? <EnrollDialog reset={dialog === 'reset'} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}
