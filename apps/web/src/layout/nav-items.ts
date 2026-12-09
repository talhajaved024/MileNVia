import { BarChart3, CalendarRange, ChartPie, FolderKanban, Home, type LucideIcon, Megaphone, Settings, ShieldCheck, SquareCheckBig } from 'lucide-react';
import { useSession } from '@/auth/session';
import { useWorkspace, type Workspace } from './workspace';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  /** Shown only when the server grants `canManageUsers`. */
  admin?: boolean;
}

/** Software workspace destinations (spec §02 application shell; Analytics first, contract 0.11.0). */
export const NAV_ITEMS: NavItem[] = [
  { to: '/analytics', label: 'Analytics', icon: ChartPie },
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/my-work', label: 'My Work', icon: SquareCheckBig },
  { to: '/projects', label: 'Projects', icon: FolderKanban },
  { to: '/planning', label: 'Planning', icon: CalendarRange },
  { to: '/reports', label: 'Reports', icon: BarChart3 },
  { to: '/settings', label: 'Settings', icon: Settings },
  { to: '/admin', label: 'Admin', icon: ShieldCheck, admin: true },
];

/** Marketing workspace destinations (contract 0.9.0, BE-MKT-01). Settings and Admin are shared by both departments. */
export const MARKETING_NAV_ITEMS: NavItem[] = [
  { to: '/marketing/analytics', label: 'Analytics', icon: ChartPie },
  { to: '/marketing', label: 'Brand tracker', icon: Megaphone, end: true },
  { to: '/settings', label: 'Settings', icon: Settings },
  { to: '/admin', label: 'Admin', icon: ShieldCheck, admin: true },
];

export const WORKSPACES: Record<Workspace, { label: string; home: string }> = {
  software: { label: 'Software', home: '/' },
  marketing: { label: 'Marketing', home: '/marketing' },
};

/** Destinations visible to the current identity in the current workspace (capabilities come from the server). */
export function useNavItems(): NavItem[] {
  const { data } = useSession();
  const workspace = useWorkspace();
  return (workspace === 'marketing' ? MARKETING_NAV_ITEMS : NAV_ITEMS).filter((n) => !n.admin || data?.canManageUsers === true);
}
