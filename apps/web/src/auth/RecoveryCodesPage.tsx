import { Copy, Download } from 'lucide-react';
import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { Button } from '@/design-system/button';
import { toast } from '@/design-system/toast';
import { APP_SLUG, Logo } from '@/layout/Logo';
import { takeRecoveryCodes } from './recovery-codes';
import { useEndLocalSession } from './session';

/** Public page shown right after MFA enrollment (the server revoked the session): save codes, then sign in. */
export function RecoveryCodesPage() {
  const [codes] = useState(takeRecoveryCodes);
  const [saved, setSaved] = useState(false);
  const endLocalSession = useEndLocalSession();
  const navigate = useNavigate();
  if (!codes) return <Navigate to="/login" replace />;
  const text = codes.join('\n');
  const finish = () => {
    endLocalSession();
    navigate('/login', { replace: true });
  };
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-[440px]">
        <div className="mb-8 flex justify-center"><Logo size="lg" /></div>
        <main className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-6 shadow-sm sm:p-8">
          <h1 className="text-xl font-semibold">Save your recovery codes</h1>
          <p className="text-base text-muted">Two-factor authentication is on and you were signed out everywhere. Each code below works once if you lose your authenticator. They are not shown again.</p>
          <ol aria-label="Recovery codes" className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-surface-2 p-3 font-mono text-sm sm:grid-cols-2">{codes.map((c) => <li key={c} className="break-all">{c}</li>)}</ol>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void navigator.clipboard?.writeText(text).then(() => toast.success('Codes copied'), () => toast.error('Could not copy'))}><Copy aria-hidden="true" /> Copy</Button>
            <Button size="sm" onClick={() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([`${text}\n`], { type: 'text/plain' })); a.download = `${APP_SLUG}-recovery-codes.txt`; a.click(); URL.revokeObjectURL(a.href); }}><Download aria-hidden="true" /> Download</Button>
          </div>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-4 accent-[var(--accent)]" checked={saved} onChange={(e) => setSaved(e.target.checked)} /> I saved my recovery codes somewhere safe.</label>
          <Button variant="primary" disabled={!saved} onClick={finish}>Continue to sign in</Button>
        </main>
      </div>
    </div>
  );
}
