'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, Building2, Check, CheckCircle2, CreditCard, XCircle } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/providers';

interface PaymentMethodInfo {
  id: string;
  name: string;
  configured: boolean;
  availableForSubscription: boolean;
  detail: string;
}

interface PaymentMethods {
  testMode?: boolean;
  tenantStatus: string;
  subscriptionStatus: string | null;
  plan: { id: number; name: string; priceMonthly: number; currency: string; stripeReady?: boolean; testMode?: boolean; onlineBillingReady: boolean } | null;
  methods: PaymentMethodInfo[];
}

const STEPS = ['Workspace', 'Payment', 'Complete'];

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

export default function TenantSetupWizardPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const [data, setData] = useState<PaymentMethods | null>(null);
  const [step, setStep] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.push('/login?next=/dashboard/admin/setup-wizard');
      return;
    }
    if (user.principal !== 'admin') {
      router.push('/dashboard');
      return;
    }
    if (user.adminRole === 'super_admin') {
      router.push('/dashboard/superadmin');
      return;
    }
    api<PaymentMethods>('/billing/payment-methods')
      .then(setData)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load payment options'))
      .finally(() => setLoading(false));
  }, [user, authLoading, router]);

  const payWithStripe = async () => {
    setBusy(true);
    setError(null);
    try {
      const { url } = await api<{ url: string }>('/billing/checkout', { method: 'POST' });
      window.location.href = url;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Failed to start checkout');
      setBusy(false);
    }
  };

  if (authLoading || loading) {
    return <div className="container-page py-20 text-center text-muted">Loading setup…</div>;
  }

  const plan = data?.plan ?? null;
  const isPaid = data?.subscriptionStatus === 'active' || data?.subscriptionStatus === 'trialing';

  return (
    <div className="container-page max-w-2xl py-10">
      <Link href="/dashboard/admin" className="flex items-center gap-1.5 text-sm text-muted hover:text-brand">
        <ArrowLeft className="h-4 w-4" /> Admin console
      </Link>
      <div className="mt-2">
        <h1 className="font-display text-3xl font-semibold tracking-tight text-ink">Set up your workspace</h1>
        <p className="mt-1 text-sm text-muted">
          Your workspace is created. Review the payment methods below and pay for your plan to activate it — that’s
          all you need to do here. Gateway keys are configured by the platform operator in one place.
        </p>
      </div>

      <div className="mt-6 grid gap-2 sm:grid-cols-3">
        {STEPS.map((title, index) => (
          <div key={title} className={`rounded-xl border p-3 text-sm font-semibold ${step === index ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-card text-muted'}`}>
            <span className="mr-2">{index + 1}.</span>{title}
          </div>
        ))}
      </div>

      {error && <p className="mt-4 rounded-xl bg-red-500/10 px-4 py-3 text-sm text-red-600">{error}</p>}

      <section className="mt-5 rounded-2xl border border-line bg-card p-5 shadow-sm sm:p-7">
        {step === 0 && (
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-ink"><Building2 className="h-5 w-5 text-brand" /> Your workspace</h2>
            {plan ? (
              <div className="mt-5 space-y-3 rounded-xl bg-surface p-4 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-muted">Plan</span>
                  <span className="font-semibold text-ink">{plan.name} — {planPrice(plan.priceMonthly, plan.currency)}/mo</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted">Status</span>
                  {isPaid ? (
                    <span className="badge bg-green-500/15 text-green-600">Active</span>
                  ) : (
                    <span className="badge bg-amber-500/15 text-amber-600">Payment pending</span>
                  )}
                </div>
              </div>
            ) : (
              <p className="mt-5 rounded-xl bg-amber-500/10 p-4 text-sm text-amber-700">No plan is assigned yet — contact the platform operator.</p>
            )}
            <p className="mt-3 text-sm text-muted">
              {isPaid
                ? 'Payment received — your workspace is active. You can finish the remaining steps or go straight to your dashboard.'
                : 'Next, choose how to pay. Your plan activates as soon as payment succeeds.'}
            </p>
          </div>
        )}

        {step === 1 && (
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-ink"><CreditCard className="h-5 w-5 text-brand" /> Payment methods</h2>
            <p className="mt-1 text-sm text-muted">All payment methods available on the platform:</p>

            <div className="mt-5 divide-y divide-line rounded-xl border border-line bg-surface">
              {(data?.methods ?? []).map((method) => (
                <div key={method.id} className="flex items-center justify-between gap-3 p-4">
                  <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                    {method.configured ? <CheckCircle2 className="h-4 w-4 text-green-600" /> : <XCircle className="h-4 w-4 text-muted" />}
                    {method.name}
                    {method.availableForSubscription && <span className="badge bg-brand/15 text-brand">Pay plan</span>}
                  </div>
                  <div className="text-right">
                    <span className={`badge ${method.configured ? 'bg-green-500/15 text-green-600' : 'bg-amber-500/15 text-amber-600'}`}>{method.configured ? 'Configured' : 'Not configured'}</span>
                    <p className="mt-1 font-mono text-xs text-muted">{method.detail}</p>
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted">Razorpay and PayPal are storefront checkout methods for your learners; subscription payment above is collected via Stripe.</p>

            {plan && (
              <div className="mt-5 rounded-xl bg-brand-soft p-4 text-sm">
                {isPaid ? (
                  <p className="font-semibold text-green-700">Payment received — {plan.name} is active.</p>
                ) : (
                  <>
                    <p className="font-semibold text-ink">Pay {plan.name} — {planPrice(plan.priceMonthly, plan.currency)}/mo</p>
                    {plan.onlineBillingReady ? (
                      <button type="button" className="btn-primary mt-3" disabled={busy} onClick={() => void payWithStripe()}>
                        {busy ? 'Starting checkout…' : plan.stripeReady ? 'Pay with Stripe' : 'Pay with Test Payment'}
                      </button>
                    ) : (
                      <p className="mt-2 text-amber-700">Online billing isn’t set up for this plan yet (no Stripe price) — contact the platform operator to pay manually; they will activate your workspace once received.</p>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {step === 2 && (
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-ink">
              {isPaid ? <Check className="h-5 w-5 text-green-600" /> : <CreditCard className="h-5 w-5 text-brand" />}
              {isPaid ? 'You’re all set' : 'Almost there'}
            </h2>
            <p className="mt-2 text-sm text-muted">
              {isPaid
                ? 'Your plan is active — welcome aboard. Head to your admin console to add courses and branding.'
                : 'Your workspace is created and waiting for payment. Pay from Billing any time to activate it; the setup wizard will keep greeting you until then.'}
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              {!isPaid && plan?.onlineBillingReady && (
                <button type="button" className="btn-primary" disabled={busy} onClick={() => void payWithStripe()}>{busy ? 'Starting checkout…' : plan.stripeReady ? 'Pay with Stripe' : 'Pay with Test Payment'}</button>
              )}
              <Link href="/dashboard/admin/billing" className="btn-ghost inline-flex">Go to Billing</Link>
              <Link href="/dashboard/admin" className="btn-primary inline-flex">Go to admin console</Link>
            </div>
          </div>
        )}

        <div className="mt-7 flex flex-wrap justify-between gap-3 border-t border-line pt-5">
          <button type="button" className="btn-ghost" disabled={step === 0 || busy} onClick={() => { setError(null); setStep((current) => Math.max(current - 1, 0)); }}>
            <ArrowLeft className="mr-1 h-4 w-4" /> Back
          </button>
          {step < 2 && (
            <button type="button" className="btn-primary" disabled={busy} onClick={() => { setError(null); setStep((current) => Math.min(current + 1, 2)); }}>
              Continue <ArrowRight className="ml-1 h-4 w-4" />
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
