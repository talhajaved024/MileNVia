import { Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Outlet } from 'react-router';
import { useLiveState, useLiveUpdates } from '@/api/live';
import { UpdateBanner, useAppUpdate } from '@/app/app-update';
import { LookupsGate } from '@/app/LookupsGate';
import { usePreferences } from '@/app/preferences';
import { useAccess } from '@/auth/access';
import { useIdentity, useSession } from '@/auth/session';
import { useSessionWatch } from '@/auth/session-watch';
import { Kbd } from '@/design-system/kbd';
import { Sheet } from '@/design-system/sheet';
import { MQ, useMediaQuery } from '@/lib/use-media-query';
import { Breadcrumbs } from './Breadcrumbs';
import { CommandPalette } from './CommandPalette';
import { Logo } from './Logo';
import { MobileNav } from './MobileNav';
import { NotificationsMenu } from './NotificationsMenu';
import { NavList, Sidebar, WorkspaceSwitcher } from './Sidebar';
import { UserMenu } from './UserMenu';

/** Apply the account's theme/density when the identity's preferences change (sign-in, update elsewhere). */
function useAdoptServerPreferences() {
  const { data } = useSession();
  const { update } = usePreferences();
  const server = data?.preferences;
  useEffect(() => {
    if (server) update({ theme: server.theme, density: server.density });
  }, [server, update]);
}

/** The signed-in app, rendered once the database catalog (contract 0.21.0) is available. */
export function AppShell() {
  return (
    <LookupsGate>
      <Shell />
    </LookupsGate>
  );
}

function Shell() {
  const { sidebarCollapsed, update } = usePreferences();
  const isLaptop = useMediaQuery(MQ.laptop);
  const newBuild = useAppUpdate();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  // Contract 0.9.0: dashboard and search are software-department features. 0.14.0: notifications and the live stream
  // serve each department its own events (the CEO gets both).
  // 0.20.0: a Bug Reporter has neither: no dashboard, search, shortcuts, notifications or live stream.
  const { software, marketing, bugs } = useAccess();
  const { id: userId } = useIdentity();
  // One authenticated SSE stream per session: resync → refetch visible queries; task.changed / marketing.changed →
  // invalidate the affected views.
  useLiveUpdates(software || marketing);
  // 0.13.0: a replaced session is detected by the live stream when it is open, otherwise by a bounded identity check.
  const live = useLiveState();
  useSessionWatch((software || marketing) && live === 'live');
  useAdoptServerPreferences();

  useEffect(() => {
    if (!software) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [software]);

  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

  return (
    <div className="relative isolate flex min-h-dvh">
      <div className="app-ambient" aria-hidden="true" />
      <div className="brand-hairline pointer-events-none fixed inset-x-0 top-0 z-40 h-[2px]" aria-hidden="true" />
      <a href="#main" className="sr-only z-[70] rounded-md bg-accent px-3 py-2 text-accent-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to content
      </a>
      <Sidebar collapsed={isLaptop ? sidebarCollapsed : true} canToggle={isLaptop} onToggle={() => update({ sidebarCollapsed: !sidebarCollapsed })} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-3 border-b border-border bg-surface/95 px-3 backdrop-blur-sm md:px-5">
          <span className="md:hidden">
            <Logo withText={false} />
          </span>
          <div className="min-w-0 flex-1">
            <Breadcrumbs />
          </div>
          {software ? (
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="hidden h-8 w-64 items-center gap-2 rounded-md border border-border bg-canvas px-2.5 text-base text-muted transition-colors transition-base hover:border-border-strong md:flex"
            aria-keyshortcuts={isMac ? 'Meta+K' : 'Control+K'}
          >
            <Search className="size-4" aria-hidden="true" />
            <span className="flex-1 text-left">Search…</span>
            <Kbd>{isMac ? '⌘' : 'Ctrl'}</Kbd>
            <Kbd>K</Kbd>
          </button>
          ) : null}
          {software || marketing ? <NotificationsMenu software={software} marketingUserId={marketing ? userId : null} /> : null}
          <UserMenu />
        </header>
        <UpdateBanner build={newBuild} />
        <main id="main" tabIndex={-1} className={`min-w-0 flex-1 focus:outline-none md:pb-0 ${bugs ? '' : 'pb-16'}`}>
          <Outlet />
        </main>
      </div>
      <MobileNav onOpenMenu={() => setMobileMenuOpen(true)} onOpenSearch={() => setPaletteOpen(true)} />
      <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen} title="Menu" side="left">
        <WorkspaceSwitcher onNavigate={() => setMobileMenuOpen(false)} />
        <nav aria-label="All destinations" className="p-2">
          <NavList onNavigate={() => setMobileMenuOpen(false)} />
        </nav>
      </Sheet>
      {software && paletteOpen ? <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} /> : null}
    </div>
  );
}
