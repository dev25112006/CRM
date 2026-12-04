'use client';

import { useEffect, useState } from 'react';
import { crmApiFetch } from '../../../lib/api-client';
import styles from './report.module.css';

export default function ClearModuleDataButton({ module, title }: { module: string; title: string }) {
  const [owner, setOwner] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let controller: AbortController | null = null;
    const loadRole = () => {
      controller?.abort();
      controller = new AbortController();
      const requestController = controller;
      setOwner(false);
      crmApiFetch('/auth/me', { signal: requestController.signal }).then((response) => response.json()).then((payload) => {
        if (requestController.signal.aborted) return;
        const organizations = payload?.organizations;
        if (!Array.isArray(organizations)) return;
        let selectedId = '';
        try { selectedId = JSON.parse(sessionStorage.getItem('myr.organization') ?? 'null')?.id ?? ''; } catch { /* no selected workspace yet */ }
        const selected = organizations.find((item: { id?: string }) => item.id === selectedId) ?? organizations[0];
        setOwner(selected?.role === 'owner');
      }).catch(() => undefined);
    };
    loadRole();
    window.addEventListener('myr:organization-changed', loadRole);
    return () => { window.removeEventListener('myr:organization-changed', loadRole); controller?.abort(); };
  }, []);

  async function clear() {
    if (!window.confirm(`Clear all ${title} records in this workspace? This cannot be undone.`)) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await crmApiFetch(`/demo-data/module/${module}`, { method: 'DELETE' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error?.message ?? 'Could not clear these records.');
      window.dispatchEvent(new Event('myr:demo-data-changed'));
      setMessage(`${title} records cleared.`);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Could not clear these records.');
    } finally { setBusy(false); }
  }

  if (!owner) return null;
  return <div className={styles.clearAction}><div><strong>Clear {title} data</strong><span>Removes all {title.toLowerCase()} records from this workspace.</span></div><button type="button" className="button button-secondary" onClick={() => void clear()} disabled={busy}>{busy ? 'Clearing…' : `Clear ${title}`}</button>{message && <p role="status">{message}</p>}</div>;
}
