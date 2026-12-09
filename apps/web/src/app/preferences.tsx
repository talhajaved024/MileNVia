import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { applyUiPreferences, readUiPreferences, type UiPreferences, writeUiPreferences } from '@/lib/ui-preferences';

interface PreferencesContextValue extends UiPreferences {
  update: (patch: Partial<UiPreferences>) => void;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<UiPreferences>(readUiPreferences);

  useEffect(() => {
    applyUiPreferences(prefs);
    if (prefs.theme !== 'system') return;
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyUiPreferences(prefs);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [prefs]);

  const update = useCallback((patch: Partial<UiPreferences>) => {
    setPrefs((current) => {
      const next = { ...current, ...patch };
      writeUiPreferences(next);
      return next;
    });
  }, []);

  const value = useMemo(() => ({ ...prefs, update }), [prefs, update]);
  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesContextValue {
  const ctx = useContext(PreferencesContext);
  if (!ctx) throw new Error('usePreferences must be used within PreferencesProvider');
  return ctx;
}
