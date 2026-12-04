'use client';

import { createContext, type Dispatch, type ReactNode, type SetStateAction, useContext, useEffect, useState } from 'react';
import { readWorkspacePreference, writeWorkspacePreference } from '../../lib/workspace-preferences';

const REFRESH_INTERVAL_MS = 45_000;
const WorkspaceAutoRefreshContext = createContext<{ enabled: boolean; setEnabled: (enabled: boolean) => void }>({
  enabled: true,
  setEnabled: () => undefined,
});

export function WorkspaceAutoRefreshProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabledState] = useState(true);

  useEffect(() => {
    const loadPreference = () => {
      const saved = readWorkspacePreference('auto-refresh.enabled');
      setEnabledState(saved === null ? true : saved === 'true');
    };
    loadPreference();
    window.addEventListener('myr:organization-changed', loadPreference);
    return () => window.removeEventListener('myr:organization-changed', loadPreference);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState !== 'visible' || document.querySelector('[role="dialog"]')) return;
      window.dispatchEvent(new Event('myr:workspace-refresh'));
    }, REFRESH_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [enabled]);

  function setEnabled(nextEnabled: boolean) {
    setEnabledState(nextEnabled);
    writeWorkspacePreference('auto-refresh.enabled', String(nextEnabled));
  }

  return <WorkspaceAutoRefreshContext.Provider value={{ enabled, setEnabled }}>{children}</WorkspaceAutoRefreshContext.Provider>;
}

export function WorkspaceAutoRefreshControl() {
  const { enabled, setEnabled } = useContext(WorkspaceAutoRefreshContext);
  return (
    <button
      className={`workspace-auto-refresh${enabled ? ' is-enabled' : ''}`}
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label="Automatically refresh workspace data every 45 seconds"
      title={enabled ? 'Workspace data refreshes every 45 seconds. Click to pause.' : 'Workspace auto refresh is paused. Click to enable.'}
      onClick={() => setEnabled(!enabled)}
    >
      <span className="workspace-auto-refresh-icon" aria-hidden="true">↻</span>
      <span className="workspace-auto-refresh-label">Auto refresh</span>
      <span className="workspace-auto-refresh-state">{enabled ? '45s' : 'Off'}</span>
    </button>
  );
}

export function useWorkspaceAutoRefresh(setRefresh: Dispatch<SetStateAction<number>>) {
  useEffect(() => {
    const refresh = () => setRefresh((value) => value + 1);
    window.addEventListener('myr:workspace-refresh', refresh);
    return () => window.removeEventListener('myr:workspace-refresh', refresh);
  }, [setRefresh]);
}
