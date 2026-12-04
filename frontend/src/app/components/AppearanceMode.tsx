'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

type ColorMode = 'light' | 'dark';
type AppearanceContextValue = { mode: ColorMode; toggle: () => void };

const STORAGE_KEY = 'myr.color-mode';
const AppearanceContext = createContext<AppearanceContextValue | null>(null);

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<ColorMode>('light');

  useEffect(() => {
    const savedMode = localStorage.getItem(STORAGE_KEY);
    const initialMode: ColorMode = savedMode === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.colorMode = initialMode;
    setMode(initialMode);
  }, []);

  function toggle() {
    setMode((current) => {
      const next: ColorMode = current === 'light' ? 'dark' : 'light';
      document.documentElement.dataset.colorMode = next;
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch (error) {
        console.warn('Could not save appearance preference.', error);
      }
      return next;
    });
  }

  return <AppearanceContext.Provider value={{ mode, toggle }}>{children}</AppearanceContext.Provider>;
}

export function AppearanceToggle() {
  const appearance = useContext(AppearanceContext);
  if (!appearance) throw new Error('AppearanceToggle must be used within AppearanceProvider.');

  return (
    <button className="appearance-toggle" type="button" onClick={appearance.toggle} aria-label="Toggle color theme" title="Toggle color theme" aria-pressed={appearance.mode === 'dark'}>
      <span aria-hidden="true">{appearance.mode === 'light' ? '☾' : '☼'}</span>
    </button>
  );
}
