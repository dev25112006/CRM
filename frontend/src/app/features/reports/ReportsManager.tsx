'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { crmApiFetch } from '../../../lib/api-client';
import styles from './ReportsManager.module.css';
import { formatConvertedWorkspaceCurrency, useWorkspaceCurrency, useWorkspaceExchangeRate } from '../../../lib/use-workspace-currency';
import { useWorkspaceModuleAccess } from '../../components/WorkspaceModuleAccess';
import { useWorkspaceAutoRefresh } from '../../components/WorkspaceAutoRefresh';

type Summary = {
  generatedAt: string;
  metrics: {
    totalLeads: number;
    openDeals: number;
    openPipelineValue: string;
    wonRevenue: string;
    openActivities: number;
    completedActivities: number;
  };
  leadsByStatus: Array<{ status: string; count: number }>;
  dealsByStatus: Array<{ status: string; count: number; value: string }>;
  activitiesByStatus: Array<{ status: string; count: number }>;
  moduleReports?: { contactsByOwner: Array<{status:string;count:number}>; companiesByStatus: Array<{status:string;count:number}>; vendorsByStatus: Array<{status:string;count:number}>; automationsByStatus: Array<{status:string;count:number}>; emailsByStatus: Array<{status:string;count:number}>; invoicesByStatus: Array<{status:string;count:number;value:string}>; teamByRole: Array<{status:string;count:number}>; pipelinesByType: Array<{status:string;count:number}>; auditByAction: Array<{status:string;count:number}> };
};

function errorMessage(payload: unknown) {
  if (!payload || typeof payload !== 'object') return 'Something went wrong. Please try again.';
  const result = payload as { error?: { message?: unknown }; message?: unknown };
  const message = result.error?.message ?? result.message;
  return typeof message === 'string' ? message : 'Something went wrong. Please try again.';
}

function label(value: string) {
  return value.toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export default function ReportsManager() {
  const workspaceCurrency = useWorkspaceCurrency();
  const exchangeRate = useWorkspaceExchangeRate(workspaceCurrency);
  const enabledModules = useWorkspaceModuleAccess();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useWorkspaceAutoRefresh(setRefresh);
  const [selectedReport, setSelectedReport] = useState('leads');

  useEffect(() => {
    let controller: AbortController | null = null;
    let active = true;
    async function load() {
      controller?.abort();
      controller = new AbortController();
      const requestController = controller;
      setLoading(true);
      setError('');
      setSummary(null);
      try {
        const response = await crmApiFetch('/reports/summary', { signal: requestController.signal });
        const payload = await response.json();
        if (!response.ok) throw new Error(errorMessage(payload));
        if (active) setSummary(payload.data as Summary);
      } catch (cause) {
        if (!active || (cause instanceof Error && cause.name === 'AbortError')) return;
        setError(cause instanceof Error && cause.message.includes('fetch')
          ? 'Could not reach the CRM API. Start the API server and try again.'
          : cause instanceof Error ? cause.message : 'Could not load reports.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    window.addEventListener('myr:organization-changed', load);
    return () => { active = false; window.removeEventListener('myr:organization-changed', load); controller?.abort(); };
  }, [refresh]);

  const maximum = Math.max(
    1,
    ...(summary?.leadsByStatus.map((item) => item.count) ?? []),
    ...(summary?.dealsByStatus.map((item) => item.count) ?? []),
    ...(summary?.activitiesByStatus.map((item) => item.count) ?? []),
  );

  function reportRows<T extends { status: string; count: number }>(items: T[], value?: (item: T) => string) {
    if (!items.length) return <p className={styles.empty}>No active records yet.</p>;
    return <ul className={styles.breakdown}>{items.map((item) => <li key={item.status}>
      <div className={styles.rowLabel}><span>{label(item.status)}</span><strong>{item.count}{value ? ` · ${value(item)}` : ''}</strong></div>
      <div className={styles.track} role="progressbar" aria-label={`${label(item.status)} count`} aria-valuemin={0} aria-valuemax={maximum} aria-valuenow={item.count}>
        <span style={{ width: `${Math.min(100, item.count / maximum * 100)}%` }} />
      </div>
    </li>)}</ul>;
  }

  const metrics = summary?.metrics;
  const allModuleCards: Array<[string, string, string, number | undefined]> = [
    ['leads', 'leads', 'Leads', summary?.metrics.totalLeads],
    ['deals', 'deals', 'Deals', summary?.dealsByStatus.reduce((total, item) => total + item.count, 0)],
    ['activities', 'activities', 'Activities', summary?.activitiesByStatus.reduce((total, item) => total + item.count, 0)],
    ['contacts', 'contacts', 'Contacts', summary?.moduleReports?.contactsByOwner.reduce((sum, item) => sum + item.count, 0)],
    ['companies', 'companies', 'Companies', summary?.moduleReports?.companiesByStatus.reduce((sum, item) => sum + item.count, 0)],
    ['vendors', 'vendors', 'Vendors', summary?.moduleReports?.vendorsByStatus.reduce((sum, item) => sum + item.count, 0)],
    ['automation', 'automation', 'Automation', summary?.moduleReports?.automationsByStatus.reduce((sum, item) => sum + item.count, 0)],
    ['email', 'email', 'Email', summary?.moduleReports?.emailsByStatus.reduce((sum, item) => sum + item.count, 0)],
    ['billing-invoicing', 'billing-invoicing', 'Billing & invoicing', summary?.moduleReports?.invoicesByStatus.reduce((sum, item) => sum + item.count, 0)],
    ['team', 'team', 'Team', summary?.moduleReports?.teamByRole.reduce((sum, item) => sum + item.count, 0)],
    ['pipelines', 'deals', 'Pipelines', summary?.moduleReports?.pipelinesByType.reduce((sum, item) => sum + item.count, 0)],
    ['audit-logs', 'audit-logs', 'Audit logs', summary?.moduleReports?.auditByAction.reduce((sum, item) => sum + item.count, 0)],
  ];
  const moduleCards = enabledModules === null ? [] : allModuleCards.filter(([, feature]) => enabledModules.includes(feature));

  return <section className={styles.feature}>
    <header className={styles.heading}>
      <div><p className="date-label">WORKSPACE / REPORTS</p><h1>Reports</h1><p className="welcome-copy">A live view of pipeline, lead, and team activity.</p></div>
      <button className="button button-secondary" type="button" onClick={() => setRefresh((value) => value + 1)} disabled={loading} aria-label="Refresh reports">↻ Refresh</button>
    </header>
    <section aria-labelledby="module-reports-title">
      <div className={styles.moduleHeading}><div><p>WORKSPACE ACTIVITY</p><h2 id="module-reports-title">Reports by module</h2></div><span>LIVE RECORD COUNTS</span></div>
      <div className={styles.reportPicker} aria-busy={loading || enabledModules === null}>
        <label htmlFor="module-report-select">Choose a module report<select id="module-report-select" value={moduleCards.some(([slug]) => slug === selectedReport) ? selectedReport : moduleCards[0]?.[0] ?? ''} onChange={(event) => setSelectedReport(event.target.value)} disabled={!moduleCards.length || enabledModules === null}>{moduleCards.map(([slug, , name]) => <option key={slug} value={slug}>{name}</option>)}</select></label>
        {moduleCards.map(([slug, , name, count]) => slug === (moduleCards.some(([itemSlug]) => itemSlug === selectedReport) ? selectedReport : moduleCards[0]?.[0]) ? <div className={styles.selectedReport} key={slug}><span>{loading ? 'Loading…' : `${Number(count ?? 0).toLocaleString()} records`}</span><Link className="button button-primary" href={`/reports/${slug}`}>Open {name} report</Link></div> : null)}
      </div>
    </section>
    {error && <div className="leads-error" role="alert"><span>{error}</span>{error.toLowerCase().includes('token') || error.toLowerCase().includes('authenticated') ? <Link href="/sign-in">Sign in</Link> : <button type="button" onClick={() => setRefresh((value) => value + 1)}>Retry</button>}</div>}
    {enabledModules?.some((module) => ['leads', 'deals', 'activities'].includes(module)) && <div className={styles.metricGrid} aria-label="Workspace report metrics" aria-busy={loading}>
      {enabledModules?.includes('deals') && <><article className={styles.metric}><span>Open pipeline</span><strong>{loading ? '...' : formatConvertedWorkspaceCurrency(metrics?.openPipelineValue ?? '0', workspaceCurrency, exchangeRate)}</strong><small>{metrics?.openDeals ?? 0} open deals</small></article>
      <article className={styles.metric}><span>Won revenue</span><strong>{loading ? '...' : formatConvertedWorkspaceCurrency(metrics?.wonRevenue ?? '0', workspaceCurrency, exchangeRate)}</strong><small>From won deals</small></article></>}
      {enabledModules?.includes('leads') && <article className={styles.metric}><span>Active leads</span><strong>{loading ? '...' : metrics?.totalLeads ?? 0}</strong><small>Across all lead statuses</small></article>}
      {enabledModules?.includes('activities') && <><article className={styles.metric}><span>Open activities</span><strong>{loading ? '...' : metrics?.openActivities ?? 0}</strong><small>Open or in progress</small></article>
      <article className={styles.metric}><span>Completed activities</span><strong>{loading ? '...' : metrics?.completedActivities ?? 0}</strong><small>Marked completed</small></article></>}
    </div>}
    <div className={styles.reportGrid} aria-busy={loading}>
      {enabledModules?.includes('leads') && <section className={styles.reportPanel} aria-labelledby="lead-breakdown-title"><div className={styles.panelHeading}><div><p>ACQUISITION</p><h2 id="lead-breakdown-title">Lead status</h2></div><span>LEADS</span></div>{loading ? <p className={styles.empty}>Loading report...</p> : reportRows(summary?.leadsByStatus ?? [])}</section>}
      {enabledModules?.includes('deals') && <section className={styles.reportPanel} aria-labelledby="deal-breakdown-title"><div className={styles.panelHeading}><div><p>PIPELINE</p><h2 id="deal-breakdown-title">Deal outcomes</h2></div><span>DEALS</span></div>{loading ? <p className={styles.empty}>Loading report...</p> : reportRows(summary?.dealsByStatus ?? [], (item) => formatConvertedWorkspaceCurrency(item.value, workspaceCurrency, exchangeRate))}</section>}
      {enabledModules?.includes('activities') && <section className={styles.reportPanel} aria-labelledby="activity-breakdown-title"><div className={styles.panelHeading}><div><p>TEAM WORKLOAD</p><h2 id="activity-breakdown-title">Activity status</h2></div><span>ACTIVITIES</span></div>{loading ? <p className={styles.empty}>Loading report...</p> : reportRows(summary?.activitiesByStatus ?? [])}</section>}
    </div>
    {summary?.generatedAt && <p className={styles.timestamp}>Updated {new Date(summary.generatedAt).toLocaleString()}</p>}
  </section>;
}
