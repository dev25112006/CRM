'use client';

import { useEffect, useState } from 'react';
import { crmApiFetch } from '../../lib/api-client';

type User = { name: string; email: string };
type AuthState = 'checking' | 'signed-in' | 'signed-out' | 'unavailable';

function parseUser(value: string | null): User | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<User>;
    return typeof parsed.name === 'string' && typeof parsed.email === 'string' ? { name: parsed.name, email: parsed.email } : null;
  } catch { return null; }
}

export default function ProfileMenu() {
  const [open, setOpen] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authState, setAuthState] = useState<AuthState>('checking');

  useEffect(() => {
    const storedUser = parseUser(sessionStorage.getItem('myr.user'));
    if (storedUser) { setUser(storedUser); setAuthState('signed-in'); }
    crmApiFetch('/auth/me')
      .then(async (response) => {
        if (response.status === 401) { setAuthState('signed-out'); return null; }
        if (!response.ok) { setAuthState('unavailable'); return null; }
        return response.json();
      })
      .then((payload) => {
        if (!payload?.user) return;
        setAuthState('signed-in');
        setUser(payload.user);
        sessionStorage.setItem('myr.user', JSON.stringify(payload.user));
      })
      .catch(() => setAuthState('unavailable'));
  }, []);

  async function signOut() {
    try { await crmApiFetch('/auth/logout', { method: 'POST' }); } catch { /* Local sign-out still clears this browser session. */ }
    sessionStorage.removeItem('myr.user');
    sessionStorage.removeItem('myr.organization');
    window.location.assign('/sign-in');
  }

  const displayName = user?.name ?? (authState === 'checking' ? 'Loading account…' : 'Account');
  return <div className="profile-control"><button className="profile-button" type="button" aria-label={`Account: ${displayName}`} title={displayName} aria-expanded={open} onClick={() => setOpen((value) => !value)}><span className="avatar avatar-maya">{user?.name.split(/\s+/).map((part) => part[0]).slice(0, 2).join('') ?? '·'}</span><span className="profile-copy"><strong>{displayName}</strong><small>{user?.email ?? (authState === 'unavailable' ? 'Connection unavailable' : '')}</small></span><span className="profile-more" aria-hidden="true">···</span></button>{open && <div className="profile-menu" role="menu">{user && <div className="profile-menu-user"><strong>{user.name}</strong><span>{user.email}</span></div>}{authState === 'signed-in' ? <button type="button" role="menuitem" onClick={signOut}>Sign out <span>↗</span></button> : authState === 'signed-out' ? <a href="/sign-in">Sign in <span>→</span></a> : <span role="status">{authState === 'checking' ? 'Checking account…' : 'Account details unavailable'}</span>}</div>}</div>;
}
