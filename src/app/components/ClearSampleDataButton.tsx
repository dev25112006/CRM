'use client';

import { useEffect, useState } from 'react';
import { crmApiFetch } from '../../lib/api-client';

export default function ClearSampleDataButton() {
  const [visible, setVisible] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [loadingSamples, setLoadingSamples] = useState(false);
  const [samplesLoaded, setSamplesLoaded] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let controller: AbortController | null = null;
    const checkSampleData = () => {
      controller?.abort();
      controller = new AbortController();
      const activeController = controller;
      setVisible(false);
      void (async () => {
        try {
          const userResponse = await crmApiFetch('/auth/me', { signal: activeController.signal });
          if (!userResponse.ok) return;
          const userPayload: unknown = await userResponse.json();
          if (!userPayload || typeof userPayload !== 'object' || !('organizations' in userPayload) || !Array.isArray(userPayload.organizations)) return;
          let selectedId = '';
          try {
            const stored = sessionStorage.getItem('myr.organization');
            const selected = stored ? JSON.parse(stored) as { id?: unknown } : null;
            if (selected && typeof selected.id === 'string') selectedId = selected.id;
          } catch { /* Ignore invalid cached workspace data. */ }
          const organizations = userPayload.organizations as { id?: unknown; role?: unknown }[];
          const selectedOrganization = organizations.find((organization) => organization.id === selectedId) ?? organizations[0];
          if (selectedOrganization?.role !== 'owner') return;

          // Keep the admin control available even if the sample-status endpoint
          // is temporarily unavailable. The clear endpoint is independently
          // protected and only removes records tagged as demo data.
          setVisible(true);

          const statusResponse = await crmApiFetch('/demo-data/status', { signal: activeController.signal });
          if (!statusResponse.ok) return;
          const statusPayload: unknown = await statusResponse.json();
          if (!statusPayload || typeof statusPayload !== 'object' || !('data' in statusPayload)) return;
          const data = (statusPayload as { data?: unknown }).data;
          if (data && typeof data === 'object' && 'loaded' in data && !activeController.signal.aborted) {
            if ('cleared' in data && data.cleared === true) {
              setVisible(false);
              return;
            }
            setVisible(true);
            setSamplesLoaded(data.loaded === true);
            if (data.loaded === true) window.dispatchEvent(new Event('myr:demo-data-changed'));
          }
        } catch {
          // The control remains visible to workspace administrators if status fails.
        }
      })();
    };
    checkSampleData();
    window.addEventListener('myr:organization-changed', checkSampleData);
    return () => {
      window.removeEventListener('myr:organization-changed', checkSampleData);
      controller?.abort();
    };
  }, []);

  async function clearSampleData() {
    if (!window.confirm('Clear the example data from this workspace? Your real CRM records will not be changed.')) return;
    setClearing(true);
    setError('');
    try {
      const response = await crmApiFetch('/demo-data/clear', { method: 'DELETE' });
      if (!response.ok) throw new Error('Could not clear sample data. Please try again.');
      setSamplesLoaded(false);
      setVisible(false);
      window.dispatchEvent(new Event('myr:demo-data-changed'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not clear sample data. Please try again.');
    } finally {
      setClearing(false);
    }
  }

  async function loadSampleData() {
    setLoadingSamples(true);
    setError('');
    try {
      const response = await crmApiFetch('/demo-data/load', { method: 'POST' });
      if (!response.ok) throw new Error('Could not load sample data. Please try again.');
      setSamplesLoaded(true);
      window.dispatchEvent(new Event('myr:demo-data-changed'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load sample data. Please try again.');
    } finally {
      setLoadingSamples(false);
    }
  }

  if (!visible) return null;

  return <>{samplesLoaded
    ? <button className="clear-sample-data-button" type="button" onClick={() => void clearSampleData()} disabled={clearing}>{clearing ? 'Clearing sample data…' : 'Clear sample data'}</button>
    : <button className="clear-sample-data-button" type="button" onClick={() => void loadSampleData()} disabled={loadingSamples}>{loadingSamples ? 'Loading sample data…' : 'Load sample data'}</button>}
    {error && <span className="clear-sample-data-error" role="alert">{error}</span>}
  </>;
}
