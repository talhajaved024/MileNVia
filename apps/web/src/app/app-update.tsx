import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/design-system/button';

/** The build this tab is running (vite.config.ts writes the same id to /version.json). */
export const RUNNING_BUILD: string = __APP_BUILD__;
const CHECK_EVERY_MS = 5 * 60_000;

/** The id of the build the server currently serves, or null when unknown (offline, dev server, malformed file). */
async function servedBuild(): Promise<string | null> {
  try {
    const res = await fetch('/version.json', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    const build = (body as { build?: unknown } | null)?.build;
    return typeof build === 'string' && build ? build : null;
  } catch {
    return null;
  }
}

/**
 * Detects a deployment while the tab is open: checks /version.json on start, every five minutes, and whenever the tab
 * becomes visible or the network returns. Returns the newer build id, or null. A deployment never signs anyone out
 * (sessions live in the database and survive restarts), so this only offers a reload.
 */
export function useAppUpdate({
  running = RUNNING_BUILD,
  everyMs = CHECK_EVERY_MS,
  // The dev server reloads by itself and has no version.json.
  enabled = !import.meta.env.DEV,
}: { running?: string; everyMs?: number; enabled?: boolean } = {}): string | null {
  const [available, setAvailable] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const check = () => {
      if (document.visibilityState === 'hidden') return;
      void servedBuild().then((build) => {
        if (alive && build && build !== running) setAvailable(build);
      });
    };
    check();
    const timer = window.setInterval(check, everyMs);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('online', check);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('online', check);
    };
  }, [running, everyMs, enabled]);
  return available;
}

/**
 * "mile&via was updated" banner. Reload is the person's choice, so nothing they are typing is lost; "Later" hides it
 * until an even newer build is deployed.
 */
export function UpdateBanner({ build, onReload = () => window.location.reload() }: { build: string | null; onReload?: () => void }) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  const show = build !== null && build !== dismissed;
  return (
    <div role="status" aria-live="polite" className="sticky top-14 z-20">
      {show ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-info-soft px-3 py-2 text-sm md:px-5">
          <RefreshCw className="size-4 shrink-0 text-info" aria-hidden="true" />
          <p className="min-w-0 flex-1">
            <span className="font-medium">mile&amp;via was updated.</span> Reload to get the latest version. You stay signed in; save what you are typing first.
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setDismissed(build)}>Later</Button>
            <Button size="sm" variant="primary" onClick={onReload}>Reload</Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
