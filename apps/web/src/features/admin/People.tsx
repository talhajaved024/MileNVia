import { Building2, Copy, KeyRound, MoreHorizontal, UserPlus, UserX, Wrench } from 'lucide-react';
import { Tabs } from 'radix-ui';
import { useId, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useInviteUser, useUserActions, useUsers } from '@/api/account';
import { accountDomain, type AccountDomain, type Department, DEPARTMENTS, type Invite, type Role, ROLES_BY_DOMAIN, type Specialty, SPECIALTIES_BY_DOMAIN, type User } from '@/api/contract';
import { describeError, fieldErrors, isApiError, MARKETING_REASSIGN_COPY } from '@/api/errors';
import { flattenPages } from '@/api/queries';
import { useIdentity } from '@/auth/session';
import { Avatar } from '@/design-system/avatar';
import { Badge, DOMAIN_LABEL, RoleBadge, roleLabelIn, SPECIALTY_LABEL, SpecialtyTag } from '@/design-system/badge';
import { Button, IconButton } from '@/design-system/button';
import { ConfirmDialog, Dialog, DialogContent } from '@/design-system/dialog';
import { Field, Input, Select } from '@/design-system/field';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/design-system/menu';
import { Panel } from '@/design-system/page';
import { EmptyState, ErrorState, ListSkeleton, LoadMore } from '@/design-system/states';
import { toast } from '@/design-system/toast';
import { formatInstant } from '@/lib/format';
import { reportWriteError } from '../tasks/shared';

/*
 * People management by department (contract 0.10.0, BE-PEOPLE-02). Every account has an immutable `domain`:
 * Software Development and Marketing are tabs, each a server-filtered list with its own cursor; CEOs
 * (`organization`) are a separate section. Role and specialty options always come from the person's domain.
 */

/** Directory page size: each list pages independently under its own query key. */
export const PEOPLE_PAGE_SIZE = 25;
const toSpecialty = (value: string): Specialty => (value === '' ? null : (value as Specialty));

function SpecialtyOptions({ domain }: { domain: AccountDomain }) {
  return (
    <>
      <option value="">Not specified</option>
      {SPECIALTIES_BY_DOMAIN[domain].map((sp) => <option key={sp} value={sp}>{SPECIALTY_LABEL[sp]}</option>)}
    </>
  );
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

/** One-time link display for invitations and password resets (the token is never stored by the UI). */
function LinkDialog({ title, invite, onClose }: { title: string; invite: Invite; onClose: () => void }) {
  const link = `${window.location.origin}/redeem?token=${encodeURIComponent(invite.token)}`;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={title} description="Send this link to the person through a trusted channel. It is shown only once." footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
        <div className="flex flex-col gap-3">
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

type InviteDomain = Department | 'organization';
type InviteErrors = Partial<Record<'name' | 'email' | 'domain' | 'role' | 'specialty' | 'form', string>>;

/**
 * Invite into a department (department first, then only its roles and specialties) or, from the organization
 * section, a CEO. Changing the department clears the role and specialty chosen for the previous one.
 */
function InviteDialog({ initialDomain, onClose, onInvited }: { initialDomain: InviteDomain; onClose: () => void; onInvited: (invite: Invite) => void }) {
  const invite = useInviteUser();
  const organization = initialDomain === 'organization';
  const [v, setV] = useState({ name: '', email: '', domain: initialDomain, role: (organization ? 'ceo' : '') as Role | '', specialty: null as Specialty });
  const [errors, setErrors] = useState<InviteErrors>({});
  const set = (patch: Partial<typeof v>) => {
    setV((current) => ({ ...current, ...patch }));
    setErrors((e) => ({ ...e, ...Object.fromEntries(Object.keys(patch).map((k) => [k, undefined])), form: undefined }));
  };

  const submit = () => {
    const next: InviteErrors = {};
    if (!v.name.trim()) next.name = 'Enter a name.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email.trim())) next.email = 'Enter a valid email address.';
    if (!v.role) next.role = 'Choose a role.';
    setErrors(next);
    if (Object.keys(next).length || !v.role) return;
    invite.mutate(
      { name: v.name.trim(), email: v.email.trim(), domain: v.domain, role: v.role, ...(v.specialty ? { specialty: v.specialty } : {}) },
      {
        onSuccess: onInvited,
        onError: (e) => {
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
        title={organization ? 'Invite a CEO' : 'Invite a person'}
        description={organization ? 'CEOs work across the organization, separately from both departments.' : 'Choose the department first: it is permanent and decides the roles and specialties on offer.'}
        footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="invite-form" loading={invite.isPending}>Create invitation</Button></>}
      >
        <form id="invite-form" noValidate className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          {errors.form ? <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{errors.form}</p> : null}
          {organization ? (
            <p className="text-sm"><span className="text-muted">Department: </span>Organization · role CEO</p>
          ) : (
            <Field label="Department" required error={errors.domain} hint="Permanent. A person's role can later change only within this department.">
              {(p) => (
                <Select {...p} value={v.domain} autoFocus onChange={(e) => set({ domain: e.target.value as Department, role: '', specialty: null })}>
                  {DEPARTMENTS.map((d) => <option key={d} value={d}>{DOMAIN_LABEL[d]}</option>)}
                </Select>
              )}
            </Field>
          )}
          <Field label="Name" required error={errors.name}>{(p) => <Input {...p} value={v.name} maxLength={200} autoFocus={organization} onChange={(e) => set({ name: e.target.value })} />}</Field>
          <Field label="Email" required error={errors.email}>{(p) => <Input {...p} type="email" value={v.email} maxLength={254} onChange={(e) => set({ email: e.target.value })} />}</Field>
          {organization ? null : (
            <>
              <Field label="Role" required error={errors.role}>
                {(p) => (
                  <Select {...p} value={v.role} onChange={(e) => set({ role: e.target.value as Role })}>
                    <option value="">Choose a role</option>
                    {ROLES_BY_DOMAIN[v.domain].map((r) => <option key={r} value={r}>{roleLabelIn(r, v.domain)}</option>)}
                  </Select>
                )}
              </Field>
              <Field label="Primary specialty" error={errors.specialty} hint="Optional and separate from the role. It does not change permissions.">
                {(p) => <Select {...p} value={v.specialty ?? ''} onChange={(e) => set({ specialty: toSpecialty(e.target.value) })}><SpecialtyOptions domain={v.domain} /></Select>}
              </Field>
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
  const [value, setValue] = useState<string>(user.specialty ?? '');
  const [error, setError] = useState<string>();
  const unchanged = toSpecialty(value) === user.specialty;
  const submit = () =>
    changeSpecialty.mutate({ user, specialty: toSpecialty(value) }, {
      onSuccess: (saved) => { toast.success(saved.specialty ? 'Specialty updated' : 'Specialty cleared', `${saved.name}: ${saved.specialty ? SPECIALTY_LABEL[saved.specialty] : 'not specified'}`); onClose(); },
      onError: (e) => {
        if (isApiError(e) && e.code === 'INVALID_SPECIALTY') setError(describeError(e).message);
        else if (isApiError(e, 'conflict') && e.code === 'STALE_VERSION') { toast.error(`${user.name} changed since this list loaded`, 'The latest details are loaded. Open the dialog again to edit.'); onClose(); }
        else reportWriteError(e, 'Specialty not changed');
      },
    });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Specialty for ${user.name}`} description={`Role stays ${roleLabelIn(user.role, accountDomain(user))}. Specialty is descriptive and grants no permissions.`}
        footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="specialty-form" loading={changeSpecialty.isPending} disabled={unchanged}>Save</Button></>}>
        <form id="specialty-form" noValidate className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (!unchanged) submit(); }}>
          <p className="text-sm"><span className="text-muted">Department: </span>{DOMAIN_LABEL[accountDomain(user)]} <span className="text-muted">(permanent)</span></p>
          <Field label="Primary specialty" error={error}>{(p) => <Select {...p} value={value} autoFocus onChange={(e) => { setValue(e.target.value); setError(undefined); }}><SpecialtyOptions domain={accountDomain(user)} /></Select>}</Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** One server-filtered list (`GET /users?domain=`), with its own cursor and row actions limited to the domain. */
function PeopleList({ domain, onLink }: { domain: AccountDomain; onLink: (title: string, invite: Invite) => void }) {
  const identity = useIdentity();
  const users = useUsers(true, domain, PEOPLE_PAGE_SIZE);
  const { changeRole, deactivate, resetLink } = useUserActions();
  const [roleFor, setRoleFor] = useState<{ user: User; role: Role } | null>(null);
  const [deactivating, setDeactivating] = useState<User | null>(null);
  const [specialtyFor, setSpecialtyFor] = useState<User | null>(null);
  const items = flattenPages(users.data);
  const label = DOMAIN_LABEL[domain];

  if (users.isPending) return <ListSkeleton rows={4} label={`Loading ${label} people`} />;
  if (users.isError) return <ErrorState error={users.error} onRetry={() => void users.refetch()} />;
  return (
    <>
      {items.length === 0 ? (
        <EmptyState compact title={`No people in ${label} yet`}>Invite someone to this department.</EmptyState>
      ) : (
        <ul className="divide-y divide-border" aria-label={`${label} people`}>
          {items.map((u) => {
            const otherRoles = ROLES_BY_DOMAIN[accountDomain(u)].filter((r) => r !== u.role);
            const specialties = SPECIALTIES_BY_DOMAIN[accountDomain(u)].length > 0;
            return (
              <li key={u.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                <Avatar name={u.name} id={u.id} decorative />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{u.name}{u.id === identity.id ? <span className="text-muted"> (you)</span> : null}</div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="sr-only">Role: </span><RoleBadge role={u.role} domain={domain} />
                    {/* Older CEO profiles may keep a previously recorded specialty: shown, never editable. */}
                    <SpecialtyTag specialty={u.specialty} />
                    {u.active ? null : <Badge tone="danger">Deactivated</Badge>}
                  </div>
                </div>
                {u.active ? (
                  <Menu>
                    <MenuTrigger asChild><IconButton label={`Actions for ${u.name}`} icon={<MoreHorizontal />} /></MenuTrigger>
                    <MenuContent align="end">
                      {otherRoles.length ? (
                        <>
                          <MenuLabel>Change role in {label}</MenuLabel>
                          {otherRoles.map((r) => <MenuItem key={r} onSelect={() => setRoleFor({ user: u, role: r })}>{roleLabelIn(r, domain)}</MenuItem>)}
                          <MenuSeparator />
                        </>
                      ) : null}
                      {specialties ? <MenuItem onSelect={() => setSpecialtyFor(u)}><Wrench aria-hidden="true" /> {u.specialty ? 'Change specialty…' : 'Set specialty…'}</MenuItem> : null}
                      <MenuItem onSelect={() => resetLink.mutate(u, { onSuccess: (invite) => onLink(`Password reset link for ${u.name}`, invite), onError: (e) => reportWriteError(e, 'Reset link not created') })}><KeyRound aria-hidden="true" /> Create password reset link</MenuItem>
                      {u.id !== identity.id ? <MenuItem tone="danger" onSelect={() => setDeactivating(u)}><UserX aria-hidden="true" /> Deactivate</MenuItem> : null}
                    </MenuContent>
                  </Menu>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <LoadMore hasMore={Boolean(users.hasNextPage)} loading={users.isFetchingNextPage} onLoadMore={() => void users.fetchNextPage()} label={`More ${label} people`} />
      {roleFor ? (
        <ConfirmDialog open onOpenChange={(o) => !o && setRoleFor(null)} tone="primary" title={`Make ${roleFor.user.name} ${roleLabelIn(roleFor.role, domain)}?`}
          description={`They stay in ${label}. Their permissions change immediately.`}
          confirmLabel="Change role"
          onConfirm={() => changeRole.mutateAsync(roleFor).then(() => toast.success('Role changed'), (e) => { reportAccountError(e, 'Role not changed', domain === 'marketing'); throw e; })} />
      ) : null}
      {specialtyFor ? <SpecialtyDialog user={specialtyFor} onClose={() => setSpecialtyFor(null)} /> : null}
      {deactivating ? (
        <ConfirmDialog open onOpenChange={(o) => !o && setDeactivating(null)} title={`Deactivate ${deactivating.name}?`}
          description="They are signed out and can no longer sign in. Their history is kept. Reassign their open work first if the server asks."
          confirmLabel="Deactivate"
          onConfirm={() => deactivate.mutateAsync(deactivating).then(() => toast.success(`${deactivating.name} deactivated`), (e) => { reportAccountError(e, 'Not deactivated', domain === 'marketing'); throw e; })} />
      ) : null}
    </>
  );
}

const subTabClass = 'relative h-10 px-3 text-sm font-medium text-muted hover:text-ink data-[state=active]:text-ink after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full data-[state=active]:after:bg-accent';

/** Admin → People: the organization (CEO) section, then one tab per department. */
export function PeopleTab() {
  const [params, setParams] = useSearchParams();
  const department: Department = params.get('dept') === 'marketing' ? 'marketing' : 'software';
  const [inviting, setInviting] = useState<InviteDomain | null>(null);
  const [link, setLink] = useState<{ title: string; invite: Invite } | null>(null);
  const showLink = (title: string, invite: Invite) => setLink({ title, invite });
  const orgHeading = useId();

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby={orgHeading} className="rounded-xl border border-border bg-surface">
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
          <div>
            <h2 id={orgHeading} className="flex items-center gap-2 text-base font-semibold"><Building2 className="size-4 text-muted" aria-hidden="true" /> Organization</h2>
            <p className="text-sm text-muted">CEOs, separate from both departments.</p>
          </div>
          <Button size="sm" onClick={() => setInviting('organization')}><UserPlus aria-hidden="true" /> Invite CEO</Button>
        </div>
        <PeopleList domain="organization" onLink={showLink} />
      </section>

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
            {DEPARTMENTS.map((d) => <Tabs.Trigger key={d} value={d} className={subTabClass}>{DOMAIN_LABEL[d]}</Tabs.Trigger>)}
          </Tabs.List>
          {DEPARTMENTS.map((d) => (
            <Tabs.Content key={d} value={d} className="focus-visible:outline-none">
              <PeopleList domain={d} onLink={showLink} />
            </Tabs.Content>
          ))}
        </Tabs.Root>
      </Panel>

      {inviting ? <InviteDialog key={inviting} initialDomain={inviting} onClose={() => setInviting(null)} onInvited={(invite) => { setInviting(null); setLink({ title: 'Invitation link', invite }); }} /> : null}
      {link ? <LinkDialog title={link.title} invite={link.invite} onClose={() => setLink(null)} /> : null}
    </div>
  );
}
