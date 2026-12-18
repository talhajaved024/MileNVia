import { Building2, Copy, KeyRound, MailPlus, MoreHorizontal, ShieldOff, UserPlus, UserX, Wrench } from 'lucide-react';
import { Tabs } from 'radix-ui';
import { useEffect, useId, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useInviteUser, useUserActions, useUsers } from '@/api/account';
import type { AccountDomain, InvitationDelivery, Invite, Role, Specialty, User } from '@/api/contract';
import { type Catalog, useCatalog } from '@/api/lookups';
import { describeError, fieldErrors, isApiError, MARKETING_REASSIGN_COPY } from '@/api/errors';
import { flattenPages } from '@/api/queries';
import { useIdentity } from '@/auth/session';
import { Avatar } from '@/design-system/avatar';
import { Badge, RoleBadge, SpecialtyTag } from '@/design-system/badge';
import { Button, IconButton } from '@/design-system/button';
import { ConfirmDialog, Dialog, DialogContent } from '@/design-system/dialog';
import { ChoiceField, type ChoiceOption } from '@/design-system/choice';
import { Field, Input } from '@/design-system/field';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/design-system/menu';
import { Panel } from '@/design-system/page';
import { EmptyState, ErrorState, ListSkeleton, LoadMore } from '@/design-system/states';
import { toast } from '@/design-system/toast';
import { formatInstant } from '@/lib/format';
import { reportWriteError } from '../tasks/shared';

/*
 * People management by domain (contract 0.10.0, BE-PEOPLE-02; vocabulary from GET /lookups, 0.21.0). Every account has
 * an immutable `domain`. Domains with `isDepartment` are tabs, each a server-filtered list with its own cursor; the
 * others (the organization, for CEOs) are separate sections. Domains, roles, specialties, their labels and order and
 * each role's `acceptsSpecialty`/`canBeAssignee` come from the catalog; nothing here enumerates role codes.
 */

/** Directory page size: each list pages independently under its own query key. */
export const PEOPLE_PAGE_SIZE = 25;
const toSpecialty = (value: string): Specialty => (value === '' ? null : (value as Specialty));

/** The department's specialties (server order), "Not specified", and a saved one no longer offered shown disabled. */
function specialtyChoices(catalog: Catalog, domain: AccountDomain | string, current?: string | null): ChoiceOption[] {
  const options = catalog.specialtiesIn(domain).map((sp) => ({ id: sp.code, label: sp.label }));
  const obsolete = current && !options.some((o) => o.id === current) ? [{ id: current, label: `${catalog.specialtyLabel(current)} (no longer offered)`, disabled: true }] : [];
  return [{ id: '', label: 'Not specified' }, ...obsolete, ...options];
}

/**
 * Role change / deactivation failures. A REASSIGN_FIRST on a marketing account means brands and open tracker tasks
 * must be handed off first (contract 0.9.0), which the generic copy does not explain.
 */
function reportAccountError(error: unknown, fallback: string, marketing: boolean) {
  if (marketing && isApiError(error) && error.code === 'REASSIGN_FIRST') {
    toast.error(MARKETING_REASSIGN_COPY.account.title, MARKETING_REASSIGN_COPY.account.message);
  } else {
    reportWriteError(error, fallback);
  }
}

/**
 * Confirmation copy for a role change, from the catalog's role metadata. A move between a role that can be given work
 * and one that cannot (e.g. into or out of Bug Reporter) needs an empty project list first (REMOVE_MEMBERSHIP_FIRST).
 */
export function roleChangeCopy(user: User, role: Role, department: string, catalog: Catalog): string {
  const base = `They stay in ${department}. Their permissions change immediately.`;
  const from = catalog.role(user.role);
  const to = catalog.role(role);
  if (!from || !to || from.canBeAssignee === to.canBeAssignee) return base;
  const into = to.canBeAssignee
    ? `As ${to.label} they can be given work.`
    : `As ${to.label} they can no longer be given work${to.acceptsSpecialty ? '' : ', and their specialty is cleared'}.`;
  return `${base} ${into} Remove them from every active project first; the server refuses the change while they still belong to one.`;
}

/** The only role a domain offers (the organization: CEO), or undefined when the person has to choose. */
const soleRole = (catalog: Catalog, domain: string) => {
  const roles = catalog.rolesIn(domain);
  return roles.length === 1 ? roles[0] : undefined;
};

type LinkView = { title: string; invite: Invite; notice?: string };

/**
 * One-time link display for password resets and for invitations the server did not email (the token is never stored
 * by the UI). `notice` explains why the link is shown, e.g. an email whose delivery could not be confirmed.
 */
function LinkDialog({ title, invite, notice, onClose }: LinkView & { onClose: () => void }) {
  const link = `${window.location.origin}/redeem?token=${encodeURIComponent(invite.token)}`;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={title} description="Send this link to the person through a trusted channel. It is shown only once." footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
        <div className="flex flex-col gap-3">
          {notice ? <p className="rounded-md bg-warning-soft px-3 py-2 text-sm text-ink">{notice}</p> : null}
          <code className="break-all rounded-md border border-border bg-surface-2 p-3 font-mono text-sm">{link}</code>
          <div className="flex items-center gap-3">
            <Button size="sm" onClick={() => void navigator.clipboard?.writeText(link).then(() => toast.success('Link copied'), () => toast.error('Could not copy the link'))}><Copy aria-hidden="true" /> Copy link</Button>
            <span className="text-xs text-muted">Expires {formatInstant(invite.expiresAt, undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

type InviteDomain = AccountDomain;
type InviteErrors = Partial<Record<'name' | 'email' | 'domain' | 'role' | 'specialty' | 'form', string>>;
/** Which account-link write produced a delivery result. */
type LinkKind = 'invite' | 'resend' | 'reset';
/** Who an account-link write was for: `email` is known only when creating (User rows carry no address). */
type Recipient = { name: string; email?: string; kind: LinkKind };
type OnDelivered = (result: InvitationDelivery, to: Recipient) => void;

/**
 * Feedback for an invitation or password-reset write (contracts 0.12.0 BE-INV-01, 0.13.0 BE-AUTH-04). `accepted`:
 * Gmail took the message, so only a confirmation and never the link. `unconfirmed`: the write is saved but the email
 * may not arrive, so the link stays available to copy. `manual`: mail is not configured, so the link is shared by
 * hand, as before. Nothing is retried.
 */
function deliveryFeedback(result: InvitationDelivery, to: Recipient): { toast: { title: string; message: string } } | { link: LinkView } {
  const previous = to.kind === 'invite' ? '' : ' The previous link no longer works.';
  const address = to.email ?? `the address registered for ${to.name}`;
  // 0.13.1: the server returns the token only when the link has to be shared by hand (never after Gmail accepted it).
  const token = result.token;
  if (result.delivery !== 'accepted' && !token) return { toast: { title: 'Link not available', message: 'The server did not return a link to share. Create a new one.' } };
  const invite: Invite = { id: result.id, token: token ?? '', expiresAt: result.expiresAt };
  if (to.kind === 'reset') {
    switch (result.delivery) {
      case 'accepted':
        return { toast: { title: 'Password reset email sent', message: `Gmail accepted the password reset email for ${to.name}. The link expires in one hour.${previous}` } };
      case 'unconfirmed':
        return { link: { title: 'Email delivery not confirmed', invite, notice: `The password reset was created, but delivery of the email to ${address} could not be confirmed.${previous} You can copy the link below and share it instead.` } };
      default:
        return { link: { title: `Password reset link for ${to.name}`, invite, notice: `Email delivery is not set up on this server.${previous}` } };
    }
  }
  const resend = to.kind === 'resend';
  switch (result.delivery) {
    case 'accepted':
      return { toast: { title: resend ? 'Invitation resent' : 'Invitation emailed', message: `Gmail accepted the invitation for ${address}. The link expires in one hour.${previous}` } };
    case 'unconfirmed':
      return {
        link: {
          title: 'Email delivery not confirmed',
          invite,
          notice: `${resend ? 'A new invitation was created' : `${to.name} was registered`}, but delivery of the email to ${address} could not be confirmed.${previous} You can copy the link below and share it instead.`,
        },
      };
    default:
      return { link: { title: resend ? `New invitation link for ${to.name}` : 'Invitation link', invite, notice: previous ? `Email delivery is not set up on this server.${previous}` : undefined } };
  }
}

/**
 * Account-link actions (invite, resend, reset) share one server limit of 20 a minute per session. After a 429 they
 * stay disabled for the server's `Retry-After`, which `ApiError.retryAfterSeconds` carries.
 */
type Cooldown = { active: boolean; onRateLimited: (error: unknown) => boolean };
function useLinkCooldown(): Cooldown {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!seconds) return;
    const timer = setTimeout(() => setSeconds(0), seconds * 1000);
    return () => clearTimeout(timer);
  }, [seconds]);
  return {
    active: seconds > 0,
    onRateLimited: (error) => {
      if (!isApiError(error, 'rate_limited')) return false;
      const seconds = error.retryAfterSeconds ?? 60;
      setSeconds(seconds);
      toast.error('Too many account emails', `Wait ${seconds} seconds before sending another invitation or reset.`);
      return true;
    },
  };
}

/**
 * Invite into a department (department first, then only its roles and specialties) or, from a section that is not a
 * department (the organization), into that domain. Changing the department clears the role and specialty chosen for
 * the previous one. A domain with a single role shows that role explicitly instead of a one-item picker.
 */
function InviteDialog({ initialDomain, cooldown, onClose, onInvited }: { initialDomain: InviteDomain; cooldown: Cooldown; onClose: () => void; onInvited: OnDelivered }) {
  const invite = useInviteUser();
  const catalog = useCatalog();
  const departmentDomain = catalog.departments.some((d) => d.code === initialDomain);
  const fixedRole = departmentDomain ? undefined : soleRole(catalog, initialDomain);
  const [v, setV] = useState({ name: '', email: '', domain: initialDomain, role: (fixedRole?.code ?? '') as Role | '', specialty: null as Specialty });
  const roles = catalog.rolesIn(v.domain);
  const takesSpecialty = v.role ? catalog.acceptsSpecialty(v.role) : true;
  const [errors, setErrors] = useState<InviteErrors>({});
  const set = (patch: Partial<typeof v>) => {
    setV((current) => ({ ...current, ...patch }));
    setErrors((e) => ({ ...e, ...Object.fromEntries(Object.keys(patch).map((k) => [k, undefined])), form: undefined }));
  };

  const submit = () => {
    const next: InviteErrors = {};
    if (!v.name.trim()) next.name = 'Enter a name.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email.trim())) next.email = 'Enter a valid email address.';
    if (!v.role || !roles.some((r) => r.code === v.role)) next.role = 'Choose a role.';
    setErrors(next);
    if (Object.keys(next).length || !v.role) return;
    const name = v.name.trim();
    const email = v.email.trim();
    invite.mutate(
      { name, email, domain: v.domain, role: v.role, ...(v.specialty && catalog.acceptsSpecialty(v.role) && catalog.specialtiesIn(v.domain).some((sp) => sp.code === v.specialty) ? { specialty: v.specialty } : {}) },
      {
        onSuccess: (result) => onInvited(result, { name, email, kind: 'invite' }),
        onError: (e) => {
          if (cooldown.onRateLimited(e)) return;
          // The response was lost: the invitation may exist. People is reloaded (useInviteUser); nothing is resent.
          if (isApiError(e, 'network')) return setErrors({ form: 'The server did not answer, so the invitation may already have been created. People has been reloaded: check the list before trying again.' });
          if (isApiError(e) && e.code === 'DOMAIN_ROLE_MISMATCH') return setErrors({ role: describeError(e).message });
          if (isApiError(e) && e.code === 'INVALID_SPECIALTY') return setErrors({ specialty: describeError(e).message });
          const f = fieldErrors(e);
          if (Object.keys(f).length) setErrors({ ...f, form: f[''] });
          else if (isApiError(e, 'conflict')) setErrors({ email: 'An account with this email already exists.' });
          else toast.fromError(e, 'Invitation not created');
        },
      },
    );
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={fixedRole ? `Invite a ${fixedRole.label}` : departmentDomain ? 'Invite a person' : `Invite to ${catalog.domainLabel(initialDomain)}`}
        description={departmentDomain ? 'Choose the department first: it is permanent and decides the roles and specialties on offer.' : `${catalog.domainLabel(initialDomain)} is separate from the departments.`}
        footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="invite-form" loading={invite.isPending} disabled={cooldown.active}>Create invitation</Button></>}
      >
        <form id="invite-form" noValidate className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          {errors.form ? <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{errors.form}</p> : null}
          {!departmentDomain ? (
            <p className="text-sm"><span className="text-muted">Department: </span>{catalog.domainLabel(initialDomain)}{fixedRole ? ` · role ${fixedRole.label}` : ''}</p>
          ) : (
            <ChoiceField label="Department" required autoFocus error={errors.domain} hint="Permanent. A person's role can later change only within this department."
              options={catalog.departments.map((d) => ({ id: d.code, label: d.label }))} value={v.domain} placeholder="Choose a department"
              onChange={(domain) => set({ domain: domain as AccountDomain, role: '', specialty: null })} />
          )}
          <Field label="Name" required error={errors.name}>{(p) => <Input {...p} value={v.name} maxLength={200} autoFocus={!departmentDomain} onChange={(e) => set({ name: e.target.value })} />}</Field>
          <Field label="Email" required error={errors.email}>{(p) => <Input {...p} type="email" value={v.email} maxLength={254} onChange={(e) => set({ email: e.target.value })} />}</Field>
          {fixedRole ? null : (
            <>
              {/* A role without specialties (`acceptsSpecialty: false`) clears any earlier choice. */}
              <ChoiceField label="Role" required error={errors.role} placeholder="Choose a role"
                options={roles.map((r) => ({ id: r.code, label: catalog.roleLabel(r.code, v.domain) }))} value={v.role || null}
                onChange={(code) => { const role = code as Role; set(!catalog.acceptsSpecialty(role) ? { role, specialty: null } : { role }); }} />
              {!takesSpecialty ? (
                <p className="rounded-md bg-surface-2 px-3 py-2 text-sm text-muted">
                  {catalog.roleLabel(v.role, v.domain)} has no specialty{v.role && !catalog.canBeAssignee(v.role) ? ' and never receives assigned work' : ''}.
                </p>
              ) : catalog.specialtiesIn(v.domain).length === 0 ? null : (
                <ChoiceField label="Primary specialty" error={errors.specialty} hint="Optional and separate from the role. It does not change permissions."
                  options={specialtyChoices(catalog, v.domain)} value={v.specialty ?? ''} onChange={(code) => set({ specialty: toSpecialty(code) })} />
              )}
            </>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Set or clear a person's primary specialty from their department's list (`changeSpecialty`, expectedVersion). */
function SpecialtyDialog({ user, onClose }: { user: User; onClose: () => void }) {
  const { changeSpecialty } = useUserActions();
  const catalog = useCatalog();
  const domain = catalog.domainOf(user) ?? '';
  const [value, setValue] = useState<string>(user.specialty ?? '');
  const [error, setError] = useState<string>();
  const unchanged = toSpecialty(value) === user.specialty;
  const submit = () =>
    changeSpecialty.mutate({ user, specialty: toSpecialty(value) }, {
      onSuccess: (saved) => { toast.success(saved.specialty ? 'Specialty updated' : 'Specialty cleared', `${saved.name}: ${catalog.specialtyLabel(saved.specialty) ?? 'not specified'}`); onClose(); },
      onError: (e) => {
        if (isApiError(e) && e.code === 'INVALID_SPECIALTY') setError(describeError(e).message);
        else if (isApiError(e, 'conflict') && e.code === 'STALE_VERSION') { toast.error(`${user.name} changed since this list loaded`, 'The latest details are loaded. Open the dialog again to edit.'); onClose(); }
        else reportWriteError(e, 'Specialty not changed');
      },
    });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Specialty for ${user.name}`} description={`Role stays ${catalog.roleLabel(user.role, domain)}. Specialty is descriptive and grants no permissions.`}
        footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="specialty-form" loading={changeSpecialty.isPending} disabled={unchanged}>Save</Button></>}>
        <form id="specialty-form" noValidate className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (!unchanged) submit(); }}>
          <p className="text-sm"><span className="text-muted">Department: </span>{catalog.domainLabel(domain)} <span className="text-muted">(permanent)</span></p>
          <ChoiceField label="Primary specialty" error={error} autoFocus options={specialtyChoices(catalog, domain, user.specialty)} value={value} onChange={(code) => { setValue(code); setError(undefined); }} />
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * CEO removes another person's two-factor (contract 0.16.0), e.g. after a lost phone. The CEO confirms with their own
 * password; the person is signed out, emailed a notice, and sets two-factor up again in Settings after signing in.
 */
function ResetFactorDialog({ user, onClose }: { user: User; onClose: () => void }) {
  const { resetFactor } = useUserActions();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const submit = () => {
    if (!password) return setError('Enter your password to confirm.');
    setError(undefined);
    resetFactor.mutate({ user, password }, {
      onSuccess: (saved) => { toast.success('Two-factor reset', `${saved.name} is signed out and can set it up again after signing in with their password.`); onClose(); },
      onError: (e) => {
        if (isApiError(e, 'forbidden')) setError('Your password is incorrect.');
        else if (isApiError(e, 'conflict')) { toast.error('Two-factor not reset', describeError(e).message); onClose(); }
        else reportWriteError(e, 'Two-factor not reset');
      },
    });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !resetFactor.isPending && onClose()}>
      <DialogContent title={`Reset two-factor for ${user.name}?`}
        description="Their authenticator and recovery codes stop working and they are signed out. They sign in with their password alone, then set up two-factor again in Settings → Security. They are told by email. Do this only after confirming who asked, for example a lost phone."
        footer={<><Button onClick={onClose} disabled={resetFactor.isPending}>Cancel</Button><Button variant="danger" type="submit" form="reset-factor-form" loading={resetFactor.isPending}>Reset two-factor</Button></>}>
        <form id="reset-factor-form" noValidate className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <Field label="Your password" error={error}>
            {(p) => <Input {...p} type="password" autoComplete="current-password" maxLength={256} value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />}
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** One server-filtered list (`GET /users?domain=`), with its own cursor and row actions limited to the domain. */
const LINK_ACTION = {
  resend: {
    title: (name: string) => `Resend the invitation to ${name}?`,
    description: 'A new link is emailed to the address saved for them. The previous link stops working immediately, and the new one expires after one hour.',
    confirm: 'Resend invitation',
    lost: ['Resend not confirmed', 'a new link may already have been sent'],
    failed: 'Invitation not resent',
  },
  reset: {
    title: (name: string) => `Send a password reset email to ${name}?`,
    description: 'A one-time link is emailed to the address saved for them. It expires after one hour, and any earlier reset link stops working. Setting a new password signs them out.',
    confirm: 'Send reset email',
    lost: ['Reset email not confirmed', 'a reset link may already have been sent'],
    failed: 'Password reset not sent',
  },
} as const;

/**
 * Confirmation for the per-person account-link writes: resend an invitation (0.12.0) or send a password reset email
 * (0.13.0). Both send the row's `expectedVersion`, report delivery the same way and are never retried. A stale row,
 * a no-longer-pending invitation or a lost response closes the dialog after People reloads, so the CEO acts again
 * from fresh data. A 429 starts the shared cooldown. Other failures keep the dialog open.
 */
function LinkActionDialog({ user, kind, cooldown, onClose, onDelivered }: { user: User; kind: 'resend' | 'reset'; cooldown: Cooldown; onClose: () => void; onDelivered: OnDelivered }) {
  const { resendInvite, resetPassword } = useUserActions();
  const copy = LINK_ACTION[kind];
  const write = kind === 'resend' ? resendInvite : resetPassword;
  return (
    <ConfirmDialog open onOpenChange={(o) => !o && onClose()} tone="primary" title={copy.title(user.name)} description={copy.description} confirmLabel={copy.confirm}
      onConfirm={() => write.mutateAsync(user).then(
        (result) => onDelivered(result, { name: user.name, kind }),
        (e) => {
          if (isApiError(e, 'conflict') && (e.code === 'STALE_VERSION' || e.code === 'INVITE_NOT_PENDING')) {
            toast.error(e.code === 'STALE_VERSION' ? `${user.name} changed since this list loaded` : describeError(e).title, 'The latest details are loaded. Check the list, then choose the action again.');
            return;
          }
          if (isApiError(e, 'network')) {
            toast.error(copy.lost[0], `The server did not answer, so ${copy.lost[1]}. People has been reloaded: check it before trying again.`);
            return;
          }
          if (cooldown.onRateLimited(e)) return;
          toast.fromError(e, copy.failed);
          throw e;
        },
      )} />
  );
}

function PeopleList({ domain, cooldown, onDelivered }: { domain: AccountDomain; cooldown: Cooldown; onDelivered: OnDelivered }) {
  const identity = useIdentity();
  const catalog = useCatalog();
  const users = useUsers(true, domain, PEOPLE_PAGE_SIZE);
  const { changeRole, activate, deactivate } = useUserActions();
  const [roleFor, setRoleFor] = useState<{ user: User; role: Role } | null>(null);
  const [activating, setActivating] = useState<User | null>(null);
  const [deactivating, setDeactivating] = useState<User | null>(null);
  const [linkFor, setLinkFor] = useState<{ user: User; kind: 'resend' | 'reset' } | null>(null);
  const coolingDown = cooldown.active;
  const [specialtyFor, setSpecialtyFor] = useState<User | null>(null);
  const [factorFor, setFactorFor] = useState<User | null>(null);
  const items = flattenPages(users.data);
  const label = catalog.domainLabel(domain);
  const department = catalog.departments.some((d) => d.code === domain);

  if (users.isPending) return <ListSkeleton rows={4} label={`Loading ${label} people`} />;
  if (users.isError) return <ErrorState error={users.error} onRetry={() => void users.refetch()} />;
  return (
    <>
      {items.length === 0 ? (
        <EmptyState compact title={`No people in ${label} yet`}>Invite someone to this department.</EmptyState>
      ) : (
        <ul className="divide-y divide-border" aria-label={`${label} people`}>
          {items.map((u) => {
            const accountDomain = catalog.domainOf(u) ?? domain;
            const otherRoles = catalog.rolesIn(accountDomain).filter((r) => r.code !== u.role);
            // Roles without specialties (e.g. Bug Reporter) keep an older recorded one visible, not editable.
            const specialties = catalog.specialtiesIn(accountDomain).length > 0 && catalog.acceptsSpecialty(u.role);
            // Only a pending (unredeemed) invitation can be resent (0.12.0): such rows are inactive but not deactivated.
            const pending = u.canResendInvite === true;
            const isYou = u.id === identity.id;
            return (
              <li key={u.id} className={`flex flex-wrap items-center gap-3 border-l-[3px] py-2.5 pl-[13px] pr-4 ${isYou ? 'border-l-accent bg-accent-soft/60' : 'border-l-transparent'}`}>
                <Avatar name={u.name} id={u.id} decorative />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2"><span className="truncate font-medium">{u.name}</span>{isYou ? <Badge tone="accent">You</Badge> : null}</div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="sr-only">Role: </span><RoleBadge role={u.role} domain={domain} />
                    {/* Older CEO profiles may keep a previously recorded specialty: shown, never editable. */}
                    <SpecialtyTag specialty={u.specialty} />
                    {pending ? <Badge tone="info">Invitation pending</Badge> : u.active ? null : <Badge tone="danger">Deactivated</Badge>}
                  </div>
                </div>
                {department && u.active && typeof u.online === 'boolean' ? (
                  <span title="Online means this account connected within the last two minutes." className={`inline-flex items-center gap-1.5 text-xs font-medium ${u.online ? 'text-success' : 'text-muted'}`}>
                    <span aria-hidden="true" className={`size-2 rounded-full ${u.online ? 'bg-success' : 'border border-current'}`} />
                    {u.online ? 'Online' : 'Offline'}
                  </span>
                ) : null}
                {u.active || pending ? (
                  <Menu>
                    <MenuTrigger asChild><IconButton label={`Actions for ${u.name}`} icon={<MoreHorizontal />} /></MenuTrigger>
                    <MenuContent align="end">
                      {pending ? <MenuItem disabled={coolingDown} onSelect={() => setLinkFor({ user: u, kind: 'resend' })}><MailPlus aria-hidden="true" /> Resend invitation…</MenuItem> : null}
                      {/* Other account actions stay limited to active accounts; their effect on invitees is not specified (HR-0014). */}
                      {u.active ? <>
                      {pending ? <MenuSeparator /> : null}
                      {otherRoles.length ? (
                        <>
                          <MenuLabel>Change role in {label}</MenuLabel>
                          {otherRoles.map((r) => <MenuItem key={r.code} onSelect={() => setRoleFor({ user: u, role: r.code })}>{catalog.roleLabel(r.code, domain)}</MenuItem>)}
                          <MenuSeparator />
                        </>
                      ) : null}
                      {specialties ? <MenuItem onSelect={() => setSpecialtyFor(u)}><Wrench aria-hidden="true" /> {u.specialty ? 'Change specialty…' : 'Set specialty…'}</MenuItem> : null}
                      <MenuItem disabled={coolingDown} onSelect={() => setLinkFor({ user: u, kind: 'reset' })}><KeyRound aria-hidden="true" /> Send password reset email…</MenuItem>
                      {/* Whether an account's factor may be reset is the server's call (409 CEO_FACTOR has its own copy). */}
                      {u.mfaEnrolled && u.id !== identity.id ? <MenuItem onSelect={() => setFactorFor(u)}><ShieldOff aria-hidden="true" /> Reset two-factor…</MenuItem> : null}
                      {u.id !== identity.id ? <MenuItem tone="danger" onSelect={() => setDeactivating(u)}><UserX aria-hidden="true" /> Deactivate</MenuItem> : null}
                      </> : null}
                    </MenuContent>
                  </Menu>
                ) : <Button size="sm" onClick={() => setActivating(u)}>Activate</Button>}
              </li>
            );
          })}
        </ul>
      )}
      <LoadMore hasMore={Boolean(users.hasNextPage)} loading={users.isFetchingNextPage} onLoadMore={() => void users.fetchNextPage()} label={`More ${label} people`} />
      {roleFor ? (
        <ConfirmDialog open onOpenChange={(o) => !o && setRoleFor(null)} tone="primary" title={`Make ${roleFor.user.name} ${catalog.roleLabel(roleFor.role, domain)}?`}
          description={roleChangeCopy(roleFor.user, roleFor.role, label, catalog)}
          confirmLabel="Change role"
          onConfirm={() => changeRole.mutateAsync(roleFor).then(() => toast.success('Role changed'), (e) => { reportAccountError(e, 'Role not changed', domain === 'marketing'); throw e; })} />
      ) : null}
      {specialtyFor ? <SpecialtyDialog user={specialtyFor} onClose={() => setSpecialtyFor(null)} /> : null}
      {factorFor ? <ResetFactorDialog user={factorFor} onClose={() => setFactorFor(null)} /> : null}
      {activating ? (
        <ConfirmDialog open onOpenChange={(o) => !o && setActivating(null)} tone="primary" title={`Activate ${activating.name}?`}
          description="This restores access with their existing role. If they never set a password, resend their invitation afterward."
          confirmLabel="Activate"
          onConfirm={() => activate.mutateAsync(activating).then((user) => toast.success(user.canResendInvite ? 'Invitation restored. Resend it to finish setup.' : `${user.name} activated`), (e) => { reportAccountError(e, 'Activation failed', false); throw e; })} />
      ) : null}
      {deactivating ? (
        <ConfirmDialog open onOpenChange={(o) => !o && setDeactivating(null)} title={`Deactivate ${deactivating.name}?`}
          description="They are signed out and can no longer sign in. Their history is kept. Reassign their open work first if the server asks."
          confirmLabel="Deactivate"
          onConfirm={() => deactivate.mutateAsync(deactivating).then(() => toast.success(`${deactivating.name} deactivated`), (e) => { reportAccountError(e, 'Not deactivated', domain === 'marketing'); throw e; })} />
      ) : null}
      {linkFor ? <LinkActionDialog {...linkFor} cooldown={cooldown} onClose={() => setLinkFor(null)} onDelivered={onDelivered} /> : null}
    </>
  );
}

/** A domain outside the departments (the organization): its own list and invite button. */
function DomainSection({ domain, cooldown, onInvite, onDelivered }: { domain: AccountDomain; cooldown: Cooldown; onInvite: () => void; onDelivered: OnDelivered }) {
  const catalog = useCatalog();
  const heading = useId();
  const label = catalog.domainLabel(domain);
  const only = soleRole(catalog, domain);
  return (
    <section aria-labelledby={heading} className="rounded-xl border border-border bg-surface">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
        <div>
          <h2 id={heading} className="flex items-center gap-2 text-base font-semibold"><Building2 className="size-4 text-muted" aria-hidden="true" /> {label}</h2>
          <p className="text-sm text-muted">{only ? `${only.label} accounts, separate from the departments.` : 'Separate from the departments.'}</p>
        </div>
        <Button size="sm" onClick={onInvite}><UserPlus aria-hidden="true" /> {only ? `Invite ${only.label}` : `Invite to ${label}`}</Button>
      </div>
      <PeopleList domain={domain} cooldown={cooldown} onDelivered={onDelivered} />
    </section>
  );
}

const subTabClass = 'relative h-10 px-3 text-sm font-medium text-muted hover:text-ink data-[state=active]:text-ink after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full data-[state=active]:after:bg-accent';

/** Admin → People: a section per domain that is not a department (the organization, for CEOs), then one tab per department. */
export function PeopleTab() {
  const [params, setParams] = useSearchParams();
  const catalog = useCatalog();
  const sections = catalog.lookups.domains.filter((d) => !d.isDepartment);
  // The open tab (navigation state, not a submitted value): the URL's department when the catalog has it.
  const department = catalog.departments.find((d) => d.code === params.get('dept'))?.code ?? catalog.departments[0]?.code;
  const [inviting, setInviting] = useState<InviteDomain | null>(null);
  const [link, setLink] = useState<LinkView | null>(null);
  const cooldown = useLinkCooldown();
  const delivered: OnDelivered = (result, to) => {
    const outcome = deliveryFeedback(result, to);
    if ('toast' in outcome) toast.success(outcome.toast.title, outcome.toast.message);
    else setLink(outcome.link);
  };

  return (
    <div className="flex flex-col gap-6">
      {sections.map((d) => <DomainSection key={d.code} domain={d.code} cooldown={cooldown} onInvite={() => setInviting(d.code)} onDelivered={delivered} />)}

      {department ? (
      <Panel title="Departments" actions={<Button size="sm" variant="primary" onClick={() => setInviting(department)}><UserPlus aria-hidden="true" /> Invite</Button>}>
        <Tabs.Root
          value={department}
          onValueChange={(d) => {
            const next = new URLSearchParams(params);
            next.set('dept', d);
            setParams(next, { replace: true });
          }}
        >
          <Tabs.List aria-label="Departments" className="flex gap-1 border-b border-border px-2">
            {catalog.departments.map((d) => <Tabs.Trigger key={d.code} value={d.code} className={subTabClass}>{d.label}</Tabs.Trigger>)}
          </Tabs.List>
          {catalog.departments.map((d) => (
            <Tabs.Content key={d.code} value={d.code} className="focus-visible:outline-none">
              <PeopleList domain={d.code} cooldown={cooldown} onDelivered={delivered} />
            </Tabs.Content>
          ))}
        </Tabs.Root>
      </Panel>
      ) : null}

      {inviting ? <InviteDialog key={inviting} initialDomain={inviting} cooldown={cooldown} onClose={() => setInviting(null)} onInvited={(result, to) => { setInviting(null); delivered(result, to); }} /> : null}
      {link ? <LinkDialog {...link} onClose={() => setLink(null)} /> : null}
    </div>
  );
}
