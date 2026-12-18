import { Code2, Megaphone, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Link, NavLink } from 'react-router';
import { useAccess } from '@/auth/access';
import { IconButton } from '@/design-system/button';
import { Tooltip } from '@/design-system/tooltip';
import { cn } from '@/lib/cn';
import { APP_NAME, APP_SLOGAN, Logo } from './Logo';
import { BrandMotif } from './BrandMotif';
import { SWITCHABLE_WORKSPACES, useNavItems, WORKSPACES } from './nav-items';
import { type DepartmentWorkspace, useWorkspace } from './workspace';

export function NavList({ collapsed = false, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  const items = useNavItems();
  return (
    <ul className="flex flex-col gap-0.5">
      {items.map(({ to, label, icon: Icon, end }) => {
        const link = (
          <NavLink
            to={to}
            end={end}
            onClick={onNavigate}
            className={({ isActive }) =>
              cn(
                'touch-target flex h-9 items-center gap-3 rounded-md px-2.5 text-base font-medium text-muted transition-colors transition-base hover:bg-surface-2 hover:text-ink',
                isActive && 'nav-active bg-accent-soft text-accent-soft-ink hover:bg-accent-soft hover:text-accent-soft-ink',
                collapsed && 'justify-center px-0',
              )
            }
            aria-label={collapsed ? label : undefined}
          >
            <Icon className="size-[18px] shrink-0" aria-hidden="true" />
            {collapsed ? null : <span className="truncate">{label}</span>}
          </NavLink>
        );
        return (
          <li key={to}>
            {collapsed ? (
              <Tooltip content={label} side="right">
                {link}
              </Tooltip>
            ) : (
              link
            )}
          </li>
        );
      })}
    </ul>
  );
}

const WORKSPACE_ICON: Record<DepartmentWorkspace, typeof Code2> = { software: Code2, marketing: Megaphone };

/**
 * Department switcher (contract 0.9.0): only for people with access to both workspaces (the CEO). Two links, the
 * current one marked with aria-current; each lands on that workspace's home.
 */
export function WorkspaceSwitcher({ collapsed = false, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  const access = useAccess();
  const current = useWorkspace();
  if (!access.software || !access.marketing) return null;
  return (
    <nav aria-label="Workspace" className="px-2 pt-2">
      <ul className={cn('flex gap-1 rounded-lg bg-surface-2 p-1', collapsed && 'flex-col')}>
        {SWITCHABLE_WORKSPACES.map((w) => {
          const Icon = WORKSPACE_ICON[w];
          const active = w === current;
          const label = `${WORKSPACES[w].label} workspace`;
          const link = (
            <Link
              to={WORKSPACES[w].home}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              aria-label={collapsed ? label : undefined}
              className={cn(
                'touch-target flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md text-sm font-medium transition-colors transition-base',
                active ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink',
              )}
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              {collapsed ? null : WORKSPACES[w].label}
            </Link>
          );
          return (
            <li key={w} className="flex flex-1">
              {collapsed ? <Tooltip content={label} side="right">{link}</Tooltip> : link}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Persistent sidebar (>=1024px) that collapses to an icon rail; always a rail at 768-1023px. */
export function Sidebar({ collapsed, onToggle, canToggle }: { collapsed: boolean; onToggle: () => void; canToggle: boolean }) {
  const workspace = useWorkspace();
  return (
    <aside
      className={cn(
        'sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-[var(--dur-base)] md:flex',
        collapsed ? 'w-16' : 'w-[248px]',
      )}
      aria-label="Primary"
    >
      <div className={cn('flex h-14 items-center border-b border-border', collapsed ? 'justify-center px-2' : 'justify-between px-4')}>
        <NavLink to={WORKSPACES[workspace].home} aria-label={`${APP_NAME} home`} className="rounded-md">
          <Logo withText={!collapsed} />
        </NavLink>
        {canToggle && !collapsed ? <IconButton size="sm" label="Collapse sidebar" icon={<PanelLeftClose />} onClick={onToggle} /> : null}
      </div>
      <WorkspaceSwitcher collapsed={collapsed} />
      <nav className="flex-1 overflow-y-auto p-2" aria-label="Main navigation">
        <NavList collapsed={collapsed} />
      </nav>
      {collapsed ? null : (
        <div>
          <p className="px-4 pt-2 text-xs font-medium tracking-[0.02em] text-muted">{APP_SLOGAN}</p>
          <BrandMotif />
        </div>
      )}
      {canToggle && collapsed ? (
        <div className="flex justify-center border-t border-border p-2">
          <IconButton size="sm" label="Expand sidebar" icon={<PanelLeftOpen />} onClick={onToggle} />
        </div>
      ) : null}
    </aside>
  );
}
