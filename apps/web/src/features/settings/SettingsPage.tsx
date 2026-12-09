import { Check } from 'lucide-react';
import { RadioGroup } from 'radix-ui';
import type { ReactNode } from 'react';
import { usePreferences } from '@/app/preferences';
import { useIdentity } from '@/auth/session';
import { DOMAIN_LABEL, RoleBadge, specialtyLabel } from '@/design-system/badge';
import { PageHeader, Panel } from '@/design-system/page';
import { Link } from 'react-router';
import { useServerPreferences, useUpdatePreferences } from '@/api/account';
import { accountDomain, type Preferences, SPECIALTIES_BY_DOMAIN } from '@/api/contract';
import { Select } from '@/design-system/field';
import { toast } from '@/design-system/toast';
import { TIMEZONES } from '@/lib/timezones';
import { SecuritySection } from './Security';
import type { Density, ThemePreference } from '@/lib/ui-preferences';

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: T; label: string; hint: string }>; onChange: (v: T) => void }) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-base font-medium">{label}</legend>
      <RadioGroup.Root value={value} onValueChange={(v) => onChange(v as T)} className="grid gap-2 sm:grid-cols-3" aria-label={label}>
        {options.map((o) => (
          <RadioGroup.Item
            key={o.value}
            value={o.value}
            className="group flex items-start gap-2.5 rounded-lg border border-control bg-surface px-3 py-2.5 text-left transition-colors transition-base hover:bg-surface-2 data-[state=checked]:border-accent data-[state=checked]:bg-accent-soft"
          >
            {/* Selection is shown by shape (filled check), not by colour alone (WCAG 1.4.1). */}
            <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border border-control group-data-[state=checked]:border-accent group-data-[state=checked]:bg-accent" aria-hidden="true">
              <RadioGroup.Indicator><Check className="size-3 text-accent-ink" strokeWidth={3} /></RadioGroup.Indicator>
            </span>
            <span className="flex flex-col gap-0.5">
              <span className="font-medium">{o.label}</span>
              <span className="text-sm text-muted">{o.hint}</span>
            </span>
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
    </fieldset>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 px-4 py-3 sm:grid-cols-[160px_1fr] sm:items-center">
      <dt className="text-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Local preferences apply instantly; the account copy (/me/preferences) is updated with expectedVersion. */
function useSyncedPreferences() {
  const prefs = usePreferences();
  const server = useServerPreferences();
  const save = useUpdatePreferences();
  const push = (patch: Partial<Pick<Preferences, 'theme' | 'density' | 'timezone'>>) => {
    const current = server.data;
    if (!current) return;
    save.mutate(
      { theme: current.theme, density: current.density, timezone: current.timezone, ...patch, expectedVersion: current.version },
      { onError: (e) => toast.fromError(e, 'Preference not saved to your account') },
    );
  };
  return {
    prefs,
    server,
    saving: save.isPending,
    setTheme: (theme: ThemePreference) => { prefs.update({ theme }); push({ theme }); },
    setDensity: (density: Density) => { prefs.update({ density }); push({ density }); },
    setTimezone: (timezone: string) => push({ timezone }),
  };
}

export function SettingsPage() {
  const identity = useIdentity();
  const { prefs, server, saving, setTheme, setDensity, setTimezone } = useSyncedPreferences();
  return (
    <>
      <PageHeader title="Settings" />
      <div className="flex max-w-4xl flex-col gap-4 p-4 md:p-6">
        <Panel title="Profile">
          <dl className="divide-y divide-border">
            <Row label="Name">{identity.name}</Row>
            <Row label="Department">{DOMAIN_LABEL[accountDomain(identity)]}</Row>
            <Row label="Role"><RoleBadge role={identity.role} /></Row>
            {/* Departments with specialties (0.10.0); a CEO sees one only if an older profile recorded it. */}
            {identity.specialty || SPECIALTIES_BY_DOMAIN[accountDomain(identity)].length ? <Row label="Specialty"><span className={identity.specialty ? undefined : 'text-muted'}>{specialtyLabel(identity.specialty)}</span></Row> : null}
            <Row label="Timezone">
              <Select aria-label="Timezone" className="w-full max-w-xs" value={server.data?.timezone ?? identity.timezone} disabled={!server.data || saving} onChange={(e) => setTimezone(e.target.value)}>
                {[...new Set([server.data?.timezone ?? identity.timezone, ...TIMEZONES])].map((tz) => <option key={tz} value={tz}>{tz}</option>)}
              </Select>
            </Row>
          </dl>
        </Panel>
        <Panel title="Appearance">
          <div className="flex flex-col gap-6 p-4">
            <Choice<ThemePreference>
              label="Theme"
              value={prefs.theme}
              onChange={setTheme}
              options={[
                { value: 'system', label: 'System', hint: 'Follow your device' },
                { value: 'light', label: 'Light', hint: 'Bright canvas' },
                { value: 'dark', label: 'Dark', hint: 'Low-light canvas' },
              ]}
            />
            <Choice<Density>
              label="Density"
              value={prefs.density}
              onChange={setDensity}
              options={[
                { value: 'comfortable', label: 'Comfortable', hint: '40px rows' },
                { value: 'compact', label: 'Compact', hint: '32px rows' },
              ]}
            />
            <p className="text-xs text-muted" aria-live="polite">{saving ? 'Saving to your account…' : server.isError ? 'Saved on this device; your account copy could not be loaded.' : 'Saved to your account and applied on every device you sign in to.'}</p>
          </div>
        </Panel>
        <Panel title="Security">
          <SecuritySection />
        </Panel>
        {identity.canManageUsers ? (
          <Panel title="Administration">
            <p className="p-4 text-sm">Manage users, roles, the audit log and backups in <Link to="/admin" className="font-medium text-accent hover:underline">Admin</Link>.</p>
          </Panel>
        ) : null}
      </div>
    </>
  );
}
