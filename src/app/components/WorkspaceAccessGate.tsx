'use client';

import { createContext, ReactNode, useContext, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { crmApiFetch } from '../../lib/api-client';
import { billingIntervalLabel } from '../../lib/billing-interval';
import { postPayUCheckout } from '../../lib/payu-checkout';

export type WorkspaceSubscription = {
  planCode: string | null;
  status: string;
  startsAt: string | null;
  endsAt: string | null;
  provider: string | null;
};

type RenewalPlan = {
  code: string;
  name: string;
  monthlyPrice: number;
  currency: string;
  billingInterval: number;
  features: string[];
};

type ActivationRequest = {
  id: string;
  planCode: string;
  requestType: 'activation';
  requestedAt: string;
};

type WorkspaceAccess = {
  organizationName: string;
  subscription: WorkspaceSubscription;
  plans: RenewalPlan[];
  activationRequest: ActivationRequest | null;
  canManageBilling: boolean;
  payuEnabled: boolean;
  partnerPlansUrl: string | null;
};

const SubscriptionContext = createContext<WorkspaceAccess | null>(null);
const DAY_MS = 24 * 60 * 60 * 1000;
const ACCESS_CACHE_TTL_MS = 60_000;

function accessCacheKey() {
  try {
    const saved = sessionStorage.getItem('myr.organization');
    const organization = saved ? JSON.parse(saved) as { id?: unknown } : null;
    return `myr.workspace-access:${typeof organization?.id === 'string' ? organization.id : 'default'}`;
  } catch { return 'myr.workspace-access:default'; }
}

function readCachedAccess(): WorkspaceAccess | null {
  try {
    const value = sessionStorage.getItem(accessCacheKey());
    const cached = value ? JSON.parse(value) as { savedAt?: unknown; access?: WorkspaceAccess } : null;
    if (!cached || typeof cached.savedAt !== 'number' || Date.now() - cached.savedAt > ACCESS_CACHE_TTL_MS || !cached.access?.subscription) return null;
    const endTime = cached.access.subscription.endsAt ? new Date(cached.access.subscription.endsAt).getTime() : 0;
    if (cached.access.subscription.status === 'active' && (!Number.isFinite(endTime) || endTime <= Date.now())) return null;
    return cached.access;
  } catch { return null; }
}

export function subscriptionDaysRemaining(endsAt: string, now = Date.now()) {
  const endTime = new Date(endsAt).getTime();
  if (!Number.isFinite(endTime)) return null;
  return Math.max(0, Math.ceil((endTime - now) / DAY_MS));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function WorkspaceAccessGate({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [access, setAccess] = useState<WorkspaceAccess | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [accessCheckResult, setAccessCheckResult] = useState<'idle' | 'checking' | 'still-paused'>('idle');
  const isUngatedRoute = [
    '/sign-in',
    '/sign-up',
    '/forgot-password',
    '/reset-password',
    '/verify-email',
    '/activate-account',
    '/join-workspace',
    '/control-panel',
  ].some((route) => pathname === route || pathname.startsWith(`${route}/`));

  useEffect(() => {
    function refreshWorkspaceAccess(event: Event) {
      if (event.type === 'myr:organization-changed') setAccess(null);
      setRefreshKey((value) => value + 1);
    }
    window.addEventListener('myr:organization-changed', refreshWorkspaceAccess);
    window.addEventListener('myr:workspace-refresh', refreshWorkspaceAccess);
    return () => {
      window.removeEventListener('myr:organization-changed', refreshWorkspaceAccess);
      window.removeEventListener('myr:workspace-refresh', refreshWorkspaceAccess);
    };
  }, []);

  async function signOut() {
    try {
      await crmApiFetch('/auth/logout', { method: 'POST' });
    } catch {
      // Clear this browser session even if the API is unreachable.
    }
    sessionStorage.removeItem('myr.session');
    sessionStorage.removeItem('myr.user');
    sessionStorage.removeItem('myr.organization');
    window.location.assign('/sign-in');
  }

  function checkAccessNow() {
    setAccessCheckResult('checking');
    setRefreshKey((value) => value + 1);
  }

  useEffect(() => {
    if (isUngatedRoute) {
      setAccess(null);
      return;
    }
    const controller = new AbortController();
    async function checkAccess() {
      const cached = readCachedAccess();
      if (cached) setAccess(cached);
      try {
        const response = await crmApiFetch('/billing/current', { signal: controller.signal });
        let payload: unknown;
        try {
          payload = await response.json();
        } catch (caught) {
          if (!(caught instanceof SyntaxError)) throw caught;
          throw new Error(`The CRM API returned an empty or invalid response (HTTP ${response.status}). Check that the API server is running and try again.`);
        }
        if (response.status === 401) {
          window.location.assign('/sign-in');
          return;
        }
        if (!response.ok) {
          const body = isRecord(payload) && isRecord(payload.error) ? payload.error : {};
          throw new Error(typeof body.message === 'string' ? body.message : 'Could not verify workspace access.');
        }
        const data = isRecord(payload) && isRecord(payload.data) ? payload.data : null;
        const organization = data && isRecord(data.organization) ? data.organization : null;
        const current = data && isRecord(data.subscription) ? data.subscription : null;
        if (!data || !organization || typeof organization.name !== 'string' || !current) {
          throw new Error('The billing API returned an invalid response.');
        }
        if (organization.status !== 'active') {
          throw new Error('This workspace has been suspended. Contact your account administrator.');
        }
        const endsAt = typeof current.endsAt === 'string' ? current.endsAt : null;
        const status = String(current.status);
        const validEndDate = endsAt !== null && new Date(endsAt).getTime() > Date.now();
        const active = status === 'active' && validEndDate;
        const expired = status !== 'active' || !validEndDate;
        if (active) setAccessCheckResult('idle');
        if (!active && !expired) {
          window.location.assign('/dashboard');
          return;
        }
        const activation = data && 'activationRequest' in data ? data.activationRequest : null;
        const nextAccess: WorkspaceAccess = {
          organizationName: organization.name,
          subscription: {
            planCode: typeof current.planCode === 'string' ? current.planCode : null,
            status: expired ? 'expired' : status,
            startsAt: typeof current.startsAt === 'string' ? current.startsAt : null,
            endsAt,
            provider: typeof current.provider === 'string' ? current.provider : null,
          },
          plans: Array.isArray(data.plans) ? data.plans.filter((plan): plan is RenewalPlan =>
            isRecord(plan) && typeof plan.code === 'string' && typeof plan.name === 'string' &&
            typeof plan.monthlyPrice === 'number' && typeof plan.currency === 'string' &&
            typeof plan.billingInterval === 'number' && Number.isSafeInteger(plan.billingInterval) && plan.billingInterval > 0 &&
            Array.isArray(plan.features) && plan.features.every((feature) => typeof feature === 'string'),
          ) : [],
          activationRequest: isRecord(activation) && typeof activation.id === 'string' &&
            typeof activation.planCode === 'string' && typeof activation.requestedAt === 'string' &&
            activation.requestType === 'activation'
            ? activation as ActivationRequest : null,
          canManageBilling: data && data.canManageBilling === true,
          payuEnabled: data && data.payuEnabled === true,
          partnerPlansUrl: typeof data.partnerPlansUrl === 'string' && /^https:\/\//i.test(data.partnerPlansUrl) ? data.partnerPlansUrl : null,
        };
        setAccess(nextAccess);
        try { sessionStorage.setItem(accessCacheKey(), JSON.stringify({ savedAt: Date.now(), access: nextAccess })); } catch { /* Browser storage is optional. */ }
      } catch (caught) {
        if (!controller.signal.aborted && !readCachedAccess()) setAccess(null);
      } finally {
        if (!controller.signal.aborted) {
          setAccessCheckResult((current) => current === 'checking' ? 'still-paused' : current);
        }
      }
    }
    void checkAccess();
    return () => controller.abort();
  }, [isUngatedRoute, refreshKey]);

  useEffect(() => {
    const subscription = access?.subscription;
    if (!subscription || subscription.status !== 'active' || !subscription.endsAt) return;
    const expiryTime = new Date(subscription.endsAt).getTime();
    if (!Number.isFinite(expiryTime)) return;
    const delay = Math.min(Math.max(50, expiryTime - Date.now() + 50), 2_147_000_000);
    const timer = window.setTimeout(() => {
      setRefreshKey((value) => value + 1);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [access]);

  if (isUngatedRoute) return children;

  // Billing is refreshed in the background; API guards enforce subscription access.
  if (!access) return <SubscriptionContext.Provider value={null}>{children}</SubscriptionContext.Provider>;
  const isExpired = access.subscription.status !== 'active';
  return (
    <SubscriptionContext.Provider value={access}>
      {isExpired ? (
        <>
          <div className="workspace-expired-background" aria-hidden="true" inert>{children}</div>
          <ExpiredSubscriptionOverlay access={access} accessCheckResult={accessCheckResult} onCheckAccess={checkAccessNow} onSignOut={signOut} onRequest={(activationRequest) => setAccess((current) => current ? { ...current, activationRequest } : current)} />
        </>
      ) : children}
    </SubscriptionContext.Provider>
  );
}

function ExpiredSubscriptionOverlay({ access, accessCheckResult, onCheckAccess, onSignOut, onRequest }: { access: WorkspaceAccess; accessCheckResult: 'idle' | 'checking' | 'still-paused'; onCheckAccess: () => void; onSignOut: () => Promise<void>; onRequest: (request: ActivationRequest) => void }) {
  const [busyPlan, setBusyPlan] = useState('');
  const [checkoutStage, setCheckoutStage] = useState<'connecting' | 'redirecting' | ''>('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const canPayWithPayU = access.canManageBilling && access.payuEnabled;

  async function requestRenewal(plan: RenewalPlan) {
    setBusyPlan(plan.code);
    setError('');
    setMessage('');
    try {
      const response = await crmApiFetch('/billing/request-activation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planCode: plan.code }),
      });
      const payload: unknown = await response.json();
      const data = isRecord(payload) && isRecord(payload.data) ? payload.data : null;
      if (!response.ok || !data || typeof data.id !== 'string' || typeof data.planCode !== 'string' || typeof data.requestedAt !== 'string') {
        const apiError = isRecord(payload) && isRecord(payload.error) ? payload.error : {};
        throw new Error(typeof apiError.message === 'string' ? apiError.message : 'Could not request plan renewal.');
      }
      const request = { id: data.id, planCode: data.planCode, requestType: 'activation' as const, requestedAt: data.requestedAt };
      onRequest(request);
      setMessage('Renewal request sent. The platform team must verify payment and approve it before access is restored.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not request plan renewal.');
    } finally {
      setBusyPlan('');
    }
  }

  async function payForPlan(plan: RenewalPlan) {
    const normalizedPhone = phone.trim().replace(/[\s()-]/g, '');
    if (!/^\+?[1-9]\d{6,14}$/.test(normalizedPhone)) {
      setError('Enter a valid phone number for PayU checkout.');
      return;
    }
    setBusyPlan(plan.code);
    setCheckoutStage('connecting');
    setError('');
    setMessage('');
    try {
      const response = await crmApiFetch('/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planCode: plan.code, purchaseType: 'plan', phone: normalizedPhone }),
        signal: AbortSignal.timeout(60_000),
      });
      const responseText = await response.text();
      let payload: { error?: { message?: unknown }; data?: unknown } | null = null;
      try { payload = JSON.parse(responseText) as { error?: { message?: unknown }; data?: unknown }; } catch { /* Keep the API response readable. */ }
      if (!response.ok) {
        const apiMessage = payload?.error?.message;
        const plainTextMessage = responseText.trim().startsWith('<') ? '' : responseText.trim().slice(0, 180);
        throw new Error(typeof apiMessage === 'string' ? apiMessage : plainTextMessage || `Could not start PayU checkout (HTTP ${response.status}).`);
      }
      const checkout = isRecord(payload?.data) ? payload.data : null;
      if (!checkout || typeof checkout.checkoutUrl !== 'string' || !isRecord(checkout.fields)) {
        throw new Error('PayU returned an invalid checkout response.');
      }
      setCheckoutStage('redirecting');
      await postPayUCheckout(checkout.checkoutUrl, checkout.fields);
    } catch (caught) {
      const timedOut = caught instanceof DOMException && caught.name === 'TimeoutError';
      setError(timedOut
        ? 'The billing service did not respond in time. Check your connection and retry.'
        : caught instanceof Error ? caught.message : 'Could not start PayU checkout.');
      setBusyPlan('');
      setCheckoutStage('');
    }
  }

  return (
    <div className="workspace-expired-overlay" role="presentation">
      <section className="workspace-expired-dialog" role="dialog" aria-modal="true" aria-labelledby="workspace-expired-title">
        <p className="date-label">WORKSPACE SUBSCRIPTION</p>
        <h1 id="workspace-expired-title">{access.organizationName} is paused</h1>
        <p className="workspace-expired-copy">{access.subscription.status === 'pending' ? 'Your subscription is waiting for payment verification.' : 'Your subscription is inactive.'} {access.subscription.status === 'pending' ? 'Access will begin after your partner confirms the payment.' : 'Your organization must have an active plan to continue using your CRM.'} Your data remains private and retained.</p>
        {access.activationRequest && !canPayWithPayU && (
          <p className="workspace-renewal-status" role="status">A renewal request for {access.plans.find((plan) => plan.code === access.activationRequest?.planCode)?.name ?? access.activationRequest.planCode} is awaiting platform review.</p>
        )}
        {message && <p className="workspace-renewal-status" role="status">{message}</p>}
        {error && <p className="workspace-renewal-error" role="alert">{error}</p>}
        {accessCheckResult === 'still-paused' && <p className="workspace-renewal-status" role="status">Workspace access is still paused. If you just paid, wait for PayU verification to finish, then check again. Otherwise, choose a plan to restore access.</p>}
        {canPayWithPayU && <div className="subscription-checkout-box subscription-checkout-plans-box">
          <p>Pay securely with PayU to restore workspace access. Your saved workspace data will remain in place.</p>
          <label>Phone number for PayU<input type="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="Enter your phone number" /></label>
        </div>}
        {(!access.partnerPlansUrl || canPayWithPayU) && <div className="workspace-renewal-plans">
          {access.plans.map((plan) => (
            <article className="workspace-renewal-plan" key={plan.code}>
              <h2>{plan.name}</h2>
              <p><strong>{plan.currency} {plan.monthlyPrice.toLocaleString('en-IN')}</strong> / {billingIntervalLabel(plan.billingInterval)}</p>
              <ul>{plan.features.slice(0, 3).map((feature) => <li key={feature}>{feature}</li>)}</ul>
              {canPayWithPayU ? (
                <button className="button button-primary" type="button" disabled={Boolean(busyPlan)} onClick={() => void payForPlan(plan)}>
                  {busyPlan === plan.code ? checkoutStage === 'connecting' ? 'Connecting to billing…' : 'Redirecting to PayU…' : `Pay ${plan.currency} ${plan.monthlyPrice.toLocaleString('en-IN')} with PayU`}
                </button>
              ) : access.canManageBilling && !access.partnerPlansUrl ? (
                <button className="button button-primary" type="button" disabled={Boolean(busyPlan) || Boolean(access.activationRequest)} onClick={() => void requestRenewal(plan)}>
                  {busyPlan === plan.code ? 'Sending request…' : access.activationRequest ? 'Request pending' : 'Request renewal'}
                </button>
              ) : <p className="workspace-renewal-owner-note">Ask your workspace owner or administrator to renew.</p>}
            </article>
          ))}
        </div>}
        {access.partnerPlansUrl && !canPayWithPayU && <p className="workspace-renewal-status">Choose a plan on your subscription provider’s website. CRM access returns after payment is verified.</p>}
        {(!access.partnerPlansUrl || canPayWithPayU) && !access.plans.length && <p className="workspace-renewal-status">No plans are available. Contact your platform administrator.</p>}
        <footer className="workspace-expired-actions">
          <button className="button button-secondary" type="button" onClick={() => void onSignOut()}>Sign out</button>
          <button className="button button-secondary" type="button" disabled={accessCheckResult === 'checking'} onClick={onCheckAccess}>{accessCheckResult === 'checking' ? 'Checking…' : 'Check access'}</button>
          {access.partnerPlansUrl && <a className="button button-primary" href={access.partnerPlansUrl} target="_blank" rel="noopener noreferrer">View Plans / Renew</a>}
        </footer>
      </section>
    </div>
  );
}

export function SubscriptionExpiryBanner() {
  const access = useContext(SubscriptionContext);
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  if (!access?.subscription.endsAt || access.subscription.status !== 'active' || now === null) return null;
  const daysLeft = subscriptionDaysRemaining(access.subscription.endsAt, now);
  if (daysLeft === null) return null;

  return (
    <div className={`subscription-expiry-banner${daysLeft <= 3 ? ' is-urgent' : ''}`} role="status" aria-live="polite">
      <strong>{daysLeft}</strong>
      <span>{daysLeft === 0 ? 'Plan expires today' : `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} until plan expiry`}</span>
      <a href="/subscription" aria-label="Open subscription and renew your plan">Renew</a>
    </div>
  );
}
