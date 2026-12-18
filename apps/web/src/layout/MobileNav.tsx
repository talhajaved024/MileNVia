import { ChartPie, FolderKanban, Home, Megaphone, Menu as MenuIcon, Search, Settings, SquareCheckBig } from 'lucide-react';
import { NavLink } from 'react-router';
import { cn } from '@/lib/cn';
import { useWorkspace } from './workspace';

const SOFTWARE_LINKS = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/my-work', label: 'My Work', icon: SquareCheckBig },
  { to: '/projects', label: 'Projects', icon: FolderKanban },
];
const MARKETING_LINKS = [
  { to: '/marketing', label: 'Tracker', icon: Megaphone, end: true },
  { to: '/marketing/analytics', label: 'Analytics', icon: ChartPie, end: false },
  { to: '/settings', label: 'Settings', icon: Settings, end: false },
];

/**
 * Bottom navigation for <768px (spec §03): the current workspace's primary destinations. Search belongs to the
 * software workspace only (contract 0.9.0 gates search on software access).
 */
export function MobileNav({ onOpenMenu, onOpenSearch }: { onOpenMenu: () => void; onOpenSearch: () => void }) {
  const workspace = useWorkspace();
  const item = 'relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-muted';
  // Bugs-only accounts (contract 0.20.0) have one destination, already the page they are on; the header keeps the
  // account menu (settings, sign-out). A bar with a single entry would only take space from the report form.
  if (workspace === 'bugs') return null;
  const links = workspace === 'marketing' ? MARKETING_LINKS : SOFTWARE_LINKS;
  return (
    <nav aria-label="Primary" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
      {links.map(({ to, label, icon: Icon, end }) => (
        <NavLink key={to} to={to} end={end} className={({ isActive }) => cn(item, isActive && 'nav-active-top text-accent')}>
          <Icon className="size-5" aria-hidden="true" />
          {label}
        </NavLink>
      ))}
      {workspace === 'software' ? (
        <button type="button" className={item} onClick={onOpenSearch}>
          <Search className="size-5" aria-hidden="true" />
          Search
        </button>
      ) : null}
      <button type="button" className={item} onClick={onOpenMenu}>
        <MenuIcon className="size-5" aria-hidden="true" />
        More
      </button>
    </nav>
  );
}
