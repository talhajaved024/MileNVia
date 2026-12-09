/*
 * Device-local UI preferences (theme, density, sidebar state).
 *
 * These are presentation-only and are NOT authoritative user data. Contract 0.3.0 exposes /me/preferences;
 * syncing is slice FE-S3-PREFS, after which this becomes a pre-paint cache only. Nothing related to
 * authentication or domain data may be stored here.
 */
export type ThemePreference = 'system' | 'light' | 'dark';
export type Density = 'comfortable' | 'compact';

export interface UiPreferences {
  theme: ThemePreference;
  density: Density;
  sidebarCollapsed: boolean;
}

const KEY = 'pm.ui-preferences.v1';
const DEFAULTS: UiPreferences = { theme: 'system', density: 'comfortable', sidebarCollapsed: false };

function storage(): Storage | null {
  try {
    // eslint-disable-next-line no-restricted-properties -- the single sanctioned, non-sensitive use
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readUiPreferences(): UiPreferences {
  const raw = storage()?.getItem(KEY);
  if (!raw) return DEFAULTS;
  try {
    const parsed = JSON.parse(raw) as Partial<UiPreferences>;
    return {
      theme: parsed.theme === 'light' || parsed.theme === 'dark' ? parsed.theme : 'system',
      density: parsed.density === 'compact' ? 'compact' : 'comfortable',
      sidebarCollapsed: parsed.sidebarCollapsed === true,
    };
  } catch {
    return DEFAULTS;
  }
}

export function writeUiPreferences(prefs: UiPreferences): void {
  storage()?.setItem(KEY, JSON.stringify(prefs));
}

export function resolveTheme(theme: ThemePreference): 'light' | 'dark' {
  if (theme !== 'system') return theme;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyUiPreferences(prefs: UiPreferences): void {
  const root = document.documentElement;
  root.dataset.theme = resolveTheme(prefs.theme);
  root.dataset.density = prefs.density;
}
