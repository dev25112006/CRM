'use client';

import { useCallback, useEffect, useState } from 'react';
import { crmApiFetch } from '../../lib/api-client';

type Organization = { id: string; name: string; role?: string };
type AuthState = 'checking' | 'signed-in' | 'signed-out' | 'unavailable';

function parseOrganization(value: string | null): Organization | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<Organization>;
    return typeof parsed.id === 'string' && typeof parsed.name === 'string' ? { id: parsed.id, name: parsed.name, role: parsed.role } : null;
  } catch { return null; }
}

function roleLabel(role?: string) {
  if (role === 'owner') return 'Workspace owner';
  if (role === 'admin') return 'CRM admin';
  if (!role) return 'Workspace member';
  return role.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export default function WorkspaceSwitcher() {
  const [open, setOpen] = useState(false);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [active, setActive] = useState<Organization | null>(null);
  const [accountName, setAccountName] = useState('');
  const [authState, setAuthState] = useState<AuthState>('checking');
  const [retry, setRetry] = useState(0);

  const loadWorkspaces = useCallback(async (signal: AbortSignal) => {
    const saved = parseOrganization(sessionStorage.getItem('myr.organization'));
    const requestController = new AbortController();
    const abortRequest = () => requestController.abort();
    signal.addEventListener('abort', abortRequest, { once: true });
    const timeout = window.setTimeout(() => requestController.abort(), 8_000);
    try {
      const cachedUser = JSON.parse(sessionStorage.getItem('myr.user') ?? 'null') as { name?: unknown } | null;
      if (typeof cachedUser?.name === 'string') setAccountName(cachedUser.name);
    } catch { /* Ignore invalid cached profile data. */ }
    if (saved) setActive(saved);
    try {
      const response = await crmApiFetch('/auth/me', { signal: requestController.signal });
      if (requestController.signal.aborted) return;
      if (response.status === 401) {
        setAuthState('signed-out');
        setOrganizations([]);
        if (!saved) setActive(null);
        return;
      }
      if (!response.ok) throw new Error('Workspace details are temporarily unavailable.');
      const payload = await response.json();
      if (!Array.isArray(payload?.organizations)) throw new Error('Workspace details are temporarily unavailable.');
      if (requestController.signal.aborted) return;
      if (typeof payload.user?.name === 'string') setAccountName(payload.user.name);
      const accessible: Organization[] = (payload.organizations as unknown[]).filter((item: unknown): item is Organization =>
        Boolean(item) && typeof item === 'object' && typeof (item as Organization).id === 'string' && typeof (item as Organization).name === 'string',
      );
      setAuthState('signed-in');
      setOrganizations(accessible);
      if (!accessible.length) { setActive(null); return; }
      const selected = accessible.find((organization) => organization.id === saved?.id) ?? accessible[0]!;
      setActive(selected);
      sessionStorage.setItem('myr.organization', JSON.stringify(selected));
      if (selected.id !== saved?.id) window.dispatchEvent(new CustomEvent('myr:organization-changed', { detail: { initial: !saved, organizationId: selected.id } }));
    } catch {
      if (!signal.aborted) setAuthState('unavailable');
    } finally {
      window.clearTimeout(timeout);
      signal.removeEventListener('abort', abortRequest);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadWorkspaces(controller.signal);
    return () => controller.abort();
  }, [loadWorkspaces, retry]);

  useEffect(() => {
    const syncSelectedWorkspace = () => {
      const selected = parseOrganization(sessionStorage.getItem('myr.organization'));
      if (!selected) return;
      setActive(selected);
      setOrganizations((current) => current.map((item) => item.id === selected.id ? selected : item));
    };
    window.addEventListener('myr:organization-changed', syncSelectedWorkspace);
    return () => window.removeEventListener('myr:organization-changed', syncSelectedWorkspace);
  }, []);

  function selectWorkspace(organization: Organization) {
    const previousOrganizationId = active?.id;
    setActive(organization);
    sessionStorage.setItem('myr.organization', JSON.stringify(organization));
    window.dispatchEvent(new CustomEvent('myr:organization-changed', { detail: { initial: false, previousOrganizationId, organizationId: organization.id } }));
    setOpen(false);
  }

  const activeName = active?.role === 'owner' && accountName ? accountName : active?.name ?? (authState === 'checking' ? 'Loading workspace…' : 'Workspace');
  const activeLabel = active?.role === 'owner' ? 'Your workspace' : active?.role ? roleLabel(active.role) : authState === 'checking' ? 'Loading…' : authState === 'unavailable' ? 'Connection unavailable' : 'Not signed in';
  return <div className="workspace-control">
    <button className="workspace-switcher" type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      <span className="workspace-avatar">{activeName.slice(0, 1).toUpperCase()}</span>
      <span className="workspace-copy"><strong>{activeName}</strong><small>{activeLabel}</small></span>
      <span className="switcher-chevron" aria-hidden="true">⌄</span>
    </button>
    {open && <div className="workspace-menu" role="menu">
      <span className="workspace-menu-title">WORKSPACES YOU CAN ACCESS</span>
      {organizations.length ? organizations.map((organization) => <button type="button" role="menuitem" key={organization.id} className={organization.id === active?.id ? 'selected' : ''} onClick={() => selectWorkspace(organization)}>
        <span>{organization.name.slice(0, 1).toUpperCase()}</span>
        <span className="workspace-choice-copy"><strong>{organization.name}</strong><small>{roleLabel(organization.role)}</small></span>
        {organization.id === active?.id && <b aria-label="Current workspace">✓</b>}
      </button>) : authState === 'checking' ? <p>Loading your workspaces…</p>
        : authState === 'unavailable' ? <><p>Couldn’t load workspaces. Your sign-in is unchanged.</p><button type="button" role="menuitem" onClick={() => setRetry((value) => value + 1)}>Retry</button></>
          : authState === 'signed-out' ? <><p>Sign in to see your workspaces.</p><a href="/sign-in">Sign in to your account →</a></>
            : <p>No workspaces are available for this account.</p>}
    </div>}
  </div>;
}
