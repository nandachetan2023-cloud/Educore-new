'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/providers';
import type { PlanRow } from '@/lib/types';

interface MyBilling {
  subscription: {
    status: string;
    stripeCustomerId?: string | null;
    currentPeriodEnd?: string | null;
    cancelAtPeriodEnd: boolean;
    plan: PlanRow;
  } | null;
}

/** Formats a plan's minor-unit amount in its own currency ($ or ₹). */
function planPrice(amountMinor: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: (currency || 'inr').toUpperCase(),
    }).format(amountMinor / 100);
  } catch {
    return `${(currency || 'inr').toUpperCase()} ${(amountMinor / 100).toFixed(2)}`;
  }
}

const STATUS_LABEL: Record<string, string> = {
  incomplete: 'Incomplete',
  trialing: 'Trialing',
  active: 'Active',
  past_due: 'Past due',
  canceled: 'Canceled',
  unpaid: 'Unpaid',
};

export default function BillingPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const [tenant, setTenant] = useState<MyBilling | null>(null);
  const [plans, setPlans] = useState<PlanRow[]>([
    { id: 1, name: 'Starter', slug: 'starter', priceMonthly: 2900, currency: 'usd', stripePriceId: 'price_1', isActive: true },
    { id: 2, name: 'Pro', slug: 'pro', priceMonthly: 9900, currency: 'usd', stripePriceId: 'price_2', isActive: true },
    { id: 3, name: 'Enterprise', slug: 'enterprise', priceMonthly: 29900, currency: 'usd', stripePriceId: 'price_3', isActive: true },
  ]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [testMode, setTestMode] = useState(false);

  const load = useCallback(() => {
    Promise.all([
      api<MyBilling>('/billing/me'),
      api<PlanRow[]>('/admin/plans'),
      api<{ testMode?: boolean }>('/billing/payment-methods').catch(() => null),
    ])
      .then(([me, planRows, pm]) => { setTenant(me); setPlans(planRows); setTestMode(Boolean(pm?.testMode)); })
      .catch((e) => setErr(e instanceof ApiError ? e.message : 'Failed to load billing info'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!user || user.principal !== 'admin') { router.push('/login?next=/dashboard/admin/billing'); return; }
    if (user.adminRole === 'super_admin') { router.push('/dashboard/superadmin'); return; }
    load();
  }, [user, authLoading]);

  const checkout = async () => {
    setBusy(true); setErr(null);
    try {
      const { url } = await api<{ url: string }>('/billing/checkout', { method: 'POST' });
      window.location.href = url;
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Failed to start checkout');
      setBusy(false);
    }
  };

  const openPortal = async () => {
    setBusy(true); setErr(null);
    try {
      const { url } = await api<{ url: string }>('/billing/portal', { method: 'POST' });
      window.location.href = url;
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Failed to open billing portal');
      setBusy(false);
    }
  };

  if (authLoading || loading) return <div className="container-page py-20 text-center text-muted">Loading…</div>;

  const sub = tenant?.subscription;
  const plan = sub?.plan;
  const success = params.get('success');
  const canceled = params.get('canceled');
  const hasStripeCustomer = !!sub?.stripeCustomerId;
  const planHasPrice = !!plan?.stripePriceId;

  return (
    <div className="container-page max-w-2xl py-10">
      <Link href="/dashboard/admin" className="text-sm text-muted hover:text-brand">← Admin console</Link>
      <h1 className="mt-3 text-3xl font-extrabold">Billing</h1>
      <p className="mt-1 text-muted">Your subscription to the platform.</p>

      {success && <p className="mt-4 rounded-lg bg-green-500/10 px-3 py-2 text-sm text-green-600">Subscription updated — this can take a few seconds to reflect below.</p>}
      {canceled && <p className="mt-4 rounded-lg bg-gray-500/10 px-3 py-2 text-sm text-muted">Checkout canceled.</p>}
      {err && <p className="mt-4 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-500">{err}</p>}

      <div className="card mt-6 p-6">
        {plan ? (
          <>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-lg font-bold">{plan.name}</div>
                <div className="text-sm text-muted">
                  {planPrice(plan.priceMonthly, plan.currency)}/mo
                </div>
              </div>
              <span className={`badge ${sub?.status === 'active' || sub?.status === 'trialing' ? 'bg-green-500/15 text-green-600' : 'bg-amber-500/15 text-amber-600'}`}>
                {STATUS_LABEL[sub?.status ?? ''] ?? sub?.status}
              </span>
            </div>

            {sub?.currentPeriodEnd && (
              <p className="mt-3 text-sm text-muted">
                {sub.cancelAtPeriodEnd ? 'Cancels' : 'Renews'} on {new Date(sub.currentPeriodEnd).toLocaleDateString()}
              </p>
            )}

            <div className="mt-6 flex gap-3">
              {hasStripeCustomer ? (
                <button onClick={openPortal} disabled={busy} className="btn-primary">
                  {busy ? 'Opening…' : 'Manage billing'}
                </button>
              ) : planHasPrice ? (
                <button onClick={checkout} disabled={busy} className="btn-primary">
                  {busy ? 'Starting…' : 'Subscribe with Stripe'}
                </button>
              ) : testMode ? (
                <button onClick={checkout} disabled={busy} className="btn-primary">
                  {busy ? 'Starting…' : 'Pay with Test Payment'}
                </button>
              ) : (
                <p className="text-sm text-muted">This plan isn&apos;t set up for online billing yet — contact the platform operator.</p>
              )}
            </div>
          </>
        ) : (
          <p className="text-muted">No plan assigned yet — contact the platform operator.</p>
        )}
      </div>

      {plans.length > 0 && (
        <div className="mt-8">
          <h2 className="font-bold">Available plans</h2>
          <div className="card mt-3 divide-y divide-line">
            {plans.filter((p) => p.isActive).map((p) => (
              <div key={p.id} className="flex items-center justify-between p-4">
                <div>
                  <div className="font-semibold">{p.name}</div>
                  <div className="text-sm text-muted">{planPrice(p.priceMonthly, p.currency)}/mo</div>
                </div>
                {plan?.id === p.id && <span className="badge bg-brand/15 text-brand">Current</span>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
