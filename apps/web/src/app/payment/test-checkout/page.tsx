'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CheckCircle2, CreditCard, ShieldCheck } from 'lucide-react';
import { API_BASE } from '@/lib/api';

interface TestPaymentPayload {
  tenantId: number;
  planId: number;
  planName: string;
  amountMinor: number;
  currency: string;
  returnTo: string;
  exp: number;
}

function decodePayload(token: string): TestPaymentPayload | null {
  try {
    const [body] = token.split('.');
    if (!body) return null;
    const json = atob(body.replace(/-/g, '+').replace(/_/g, '/'));
    const parsed = JSON.parse(json) as TestPaymentPayload;
    if (typeof parsed.tenantId !== 'number' || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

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

export default function TestCheckoutPage() {
  const params = useSearchParams();
  const token = params.get('token') ?? '';
  const payload = useMemo(() => decodePayload(token), [token]);
  const [paying, setPaying] = useState(false);
  const [paid, setPaid] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const returnTo = payload && payload.returnTo.startsWith('/') && !payload.returnTo.startsWith('//')
    ? payload.returnTo
    : '/dashboard/admin';
  const cancelHref = `${returnTo}${returnTo.includes('?') ? '&' : '?'}payment=canceled`;

  const pay = async () => {
    setPaying(true);
    setError(null);
    try {
      // Raw fetch (not the authed api client): confirming payment must never
      // trigger token refresh/logout — the signed token is the credential.
      const res = await fetch(`${API_BASE}/billing/test-confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null) as { message?: string } | null;
        throw new Error(data?.message ?? 'Payment failed');
      }
      setPaid(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Payment failed');
    } finally {
      setPaying(false);
    }
  };

  return (
    <div className="container-page py-16">
      <div className="mx-auto max-w-md">
        <div className="card p-6 sm:p-8">
          <div className="flex items-center justify-between">
            <h1 className="flex items-center gap-2 text-xl font-bold text-ink"><CreditCard className="h-5 w-5 text-brand" /> Test Payment App</h1>
            <span className="badge bg-amber-500/15 text-amber-600">TEST MODE</span>
          </div>
          <p className="mt-1 text-sm text-muted">Simulated checkout for testing — no real card is charged.</p>

          {!payload ? (
            <p className="mt-6 rounded-xl bg-red-500/10 p-4 text-sm text-red-600">This test checkout link is invalid or expired. Go back and open payment again.</p>
          ) : paid ? (
            <div className="mt-6 text-center">
              <CheckCircle2 className="mx-auto h-12 w-12 text-green-600" />
              <p className="mt-3 font-semibold text-ink">Payment successful (test)</p>
              <p className="mt-1 text-sm text-muted">{payload.planName} is now active for workspace #{payload.tenantId}.</p>
              <Link href={returnTo} className="btn-primary mt-5 inline-flex w-full justify-center">Continue</Link>
            </div>
          ) : (
            <>
              <div className="mt-6 rounded-xl bg-surface p-4 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-muted">{payload.planName} plan</span>
                  <span className="font-bold text-ink">{planPrice(payload.amountMinor, payload.currency)}/mo</span>
                </div>
              </div>

              <div className="mt-5 space-y-4">
                <div>
                  <label className="label" htmlFor="test-card">Card number (test)</label>
                  <input id="test-card" className="input font-mono" defaultValue="4242 4242 4242 4242" />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="label" htmlFor="test-exp">Expiry</label>
                    <input id="test-exp" className="input font-mono" defaultValue="12/34" />
                  </div>
                  <div>
                    <label className="label" htmlFor="test-cvc">CVC</label>
                    <input id="test-cvc" className="input font-mono" defaultValue="123" />
                  </div>
                </div>
              </div>

              {error && <p role="alert" className="mt-4 rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-600">{error}</p>}

              <button type="button" className="btn-primary mt-6 w-full justify-center" disabled={paying} onClick={() => void pay()}>
                {paying ? 'Processing…' : `Pay ${planPrice(payload.amountMinor, payload.currency)} (test)`}
              </button>
              <Link href={cancelHref} className="btn-ghost mt-2 w-full justify-center">Cancel payment</Link>
              <p className="mt-4 flex items-center justify-center gap-1.5 text-xs text-muted"><ShieldCheck className="h-3.5 w-3.5" /> Simulated — confirms instantly, no real charge.</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
