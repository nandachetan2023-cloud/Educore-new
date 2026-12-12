'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, CreditCard, Globe, Pencil, Plus, Trash2 } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/providers';
import { SuperAdminShell } from '@/components/superadmin-shell';
import type { PlanRow } from '@/lib/types';

const CURRENCIES = [
  { code: 'usd', label: 'USD ($)', placeholder: '49.00' },
  { code: 'inr', label: 'INR (₹)', placeholder: '3999.00' },
] as const;

type CurrencyCode = (typeof CURRENCIES)[number]['code'];

interface PlanForm {
  name: string;
  priceMonthly: string;
  currency: CurrencyCode;
}

const EMPTY_FORM: PlanForm = { name: '', priceMonthly: '', currency: 'usd' };

/** Formats a plan's minor-unit amount in its own currency ($ or ₹). */
function planPrice(amountMinor: number, currency: string): string {
  const value = (amountMinor ?? 0) / 100;
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: (currency || 'usd').toUpperCase(),
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${(currency || 'usd').toUpperCase()} ${value.toFixed(2)}`;
  }
}

function toForm(p: PlanRow): PlanForm {
  return {
    name: p.name,
    priceMonthly: (p.priceMonthly / 100).toFixed(2),
    currency: ((p.currency || 'usd').toLowerCase() as CurrencyCode),
  };
}

export default function PlansPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const [plans, setPlans] = useState<PlanRow[]>([]);
  // Plan ids shown on the platform homepage; null = never chosen, so every active plan shows.
  const [shownIds, setShownIds] = useState<number[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<PlanForm>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editForm, setEditForm] = useState<PlanForm>(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [rowBusy, setRowBusy] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => {
    setErr(null);
    return Promise.all([
      api<PlanRow[]>('/admin/plans'),
      api<{ planIds: number[] | null }>('/admin/landing/plan-selection'),
    ])
      .then(([rows, sel]) => {
        setPlans(rows);
        setShownIds(sel.planIds);
      })
      .catch((e) => {
        setPlans([]);
        setErr(e instanceof ApiError ? `Could not load plans: ${e.message}` : 'Could not load plans');
      })
      .finally(() => setLoading(false));
  }, []);

  const onWebsite = (p: PlanRow) => p.isActive && (shownIds == null || shownIds.includes(p.id));

  const toggleWebsite = async (p: PlanRow) => {
    setMsg(null); setErr(null); setRowBusy(p.id);
    const activeIds = plans.filter((x) => x.isActive).map((x) => x.id);
    const current = (shownIds ?? activeIds).filter((id) => activeIds.includes(id));
    const wasShown = onWebsite(p);
    const next = wasShown ? current.filter((id) => id !== p.id) : [...current, p.id];
    try {
      const res = await api<{ planIds: number[] }>('/admin/landing/plan-selection', {
        method: 'PUT',
        body: JSON.stringify({ planIds: next }),
      });
      setShownIds(res.planIds);
      setMsg(wasShown ? `"${p.name}" is no longer shown on the website.` : `"${p.name}" is now shown on the website.`);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Failed to update the website plans');
    } finally {
      setRowBusy(null);
    }
  };

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.push('/login?next=/dashboard/superadmin/plans'); return; }
    if (user.principal !== 'admin' || user.adminRole !== 'super_admin') { router.push('/dashboard'); return; }
    load();
  }, [user, authLoading, load, router]);

  /** Converts the form's major-unit price string to minor units (cents/paise). */
  const toMinor = (value: string) => Math.round(Number(value) * 100);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null); setErr(null); setBusy(true);
    try {
      await api('/admin/plans', {
        method: 'POST',
        body: JSON.stringify({ name: form.name, priceMonthly: toMinor(form.priceMonthly), currency: form.currency }),
      });
      setForm({ ...EMPTY_FORM, currency: form.currency });
      setMsg(shownIds == null ? 'Plan created.' : 'Plan created. Switch on "Show on website" to list it on the homepage.');
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Failed to create plan');
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (p: PlanRow) => {
    setMsg(null); setErr(null);
    setEditingId(p.id);
    setEditForm(toForm(p));
  };

  const saveEdit = async (e: React.FormEvent, id: number) => {
    e.preventDefault();
    setMsg(null); setErr(null); setRowBusy(id);
    try {
      await api(`/admin/plans/${id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editForm.name,
          priceMonthly: toMinor(editForm.priceMonthly),
          currency: editForm.currency,
        }),
      });
      setEditingId(null);
      setMsg('Plan updated.');
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Failed to update plan');
    } finally {
      setRowBusy(null);
    }
  };

  const toggleActive = async (p: PlanRow) => {
    setMsg(null); setErr(null); setRowBusy(p.id);
    try {
      await api(`/admin/plans/${p.id}`, { method: 'PUT', body: JSON.stringify({ isActive: !p.isActive }) });
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Failed to update plan');
    } finally {
      setRowBusy(null);
    }
  };

  const remove = async (p: PlanRow) => {
    if (!window.confirm(`Delete the "${p.name}" plan? This cannot be undone.`)) return;
    setMsg(null); setErr(null); setRowBusy(p.id);
    try {
      await api(`/admin/plans/${p.id}`, { method: 'DELETE' });
      if (editingId === p.id) setEditingId(null);
      setMsg('Plan deleted.');
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Failed to delete plan');
    } finally {
      setRowBusy(null);
    }
  };

  if (authLoading || loading) return <div className="container-page py-20 text-center text-muted">Loading…</div>;

  const selectedCurrency = CURRENCIES.find((c) => c.code === form.currency) ?? CURRENCIES[0];

  return (
    <SuperAdminShell>
      <Link href="/dashboard/superadmin" className="flex items-center gap-1.5 text-sm text-muted hover:text-brand">
        <ArrowLeft className="h-4 w-4" /> Superadmin
      </Link>
      <h1 className="mt-1 font-display text-4xl font-semibold tracking-tight text-ink">Plans</h1>
      <p className="mt-1.5 max-w-2xl text-[15px] text-muted">
        What you sell tenants. Prices can be in US dollars or Indian rupees. A Stripe Product/Price is created (or
        updated) automatically when
        <code className="mx-1 rounded bg-line px-1.5 py-0.5 text-xs">STRIPE_SECRET_KEY</code>
        is configured; without it, plans still work for manual tenant assignment. Switch on &ldquo;Show on
        website&rdquo; for each plan the platform homepage should list.
      </p>

      {err && <p role="alert" className="mt-4 rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-500">{err}</p>}
      {msg && <p className="mt-4 rounded-xl bg-green-500/10 px-4 py-2.5 text-sm text-green-600">{msg}</p>}

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        {plans.length === 0 && (
          <div className="rounded-2xl border border-dashed border-line bg-card p-10 text-center text-sm text-muted sm:col-span-2">
            No plans yet. Create one below.
          </div>
        )}
        {plans.map((p) => {
          const isEditing = editingId === p.id;
          const isBusy = rowBusy === p.id;
          return (
            <div key={p.id} className="rounded-2xl border border-line bg-card p-6 shadow-sm">
              <div className="flex items-start justify-between">
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-brand-soft text-brand">
                  <CreditCard className="h-5 w-5" />
                </span>
                <div className="flex flex-wrap justify-end gap-1.5">
                  {onWebsite(p) && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-3 py-1 text-xs font-bold text-brand">
                      <Globe className="h-3 w-3" aria-hidden /> On website
                    </span>
                  )}
                  <span className={`rounded-full px-3 py-1 text-xs font-bold ${p.isActive ? 'bg-green-500/10 text-green-600' : 'bg-slate-500/10 text-slate-500'}`}>
                    {p.isActive ? 'Active' : 'Inactive'}
                  </span>
                </div>
              </div>

              {isEditing ? (
                <form onSubmit={(e) => saveEdit(e, p.id)} className="mt-4 space-y-3">
                  <div>
                    <label className="label" htmlFor={`edit-name-${p.id}`}>Plan name</label>
                    <input
                      id={`edit-name-${p.id}`}
                      required
                      className="input"
                      value={editForm.name}
                      onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="label" htmlFor={`edit-price-${p.id}`}>Price / month</label>
                      <input
                        id={`edit-price-${p.id}`}
                        required
                        type="number"
                        min="0"
                        step="0.01"
                        className="input"
                        value={editForm.priceMonthly}
                        onChange={(e) => setEditForm((f) => ({ ...f, priceMonthly: e.target.value }))}
                      />
                    </div>
                    <div>
                      <label className="label" htmlFor={`edit-currency-${p.id}`}>Currency</label>
                      <select
                        id={`edit-currency-${p.id}`}
                        className="input"
                        value={editForm.currency}
                        onChange={(e) => setEditForm((f) => ({ ...f, currency: e.target.value as CurrencyCode }))}
                      >
                        {CURRENCIES.map((c) => (
                          <option key={c.code} value={c.code}>{c.label}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button disabled={isBusy} className="btn-primary rounded-full px-5 py-2 text-sm disabled:opacity-60">
                      {isBusy ? 'Saving…' : 'Save changes'}
                    </button>
                    <button type="button" onClick={() => setEditingId(null)} className="btn-ghost rounded-full px-4 py-2 text-sm">
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <h3 className="mt-4 text-lg font-bold text-ink">{p.name}</h3>
                  <p className="text-sm text-muted">
                    {planPrice(p.priceMonthly, p.currency)}/mo · {(p.currency || 'usd').toUpperCase()}
                  </p>
                  <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-line px-4 py-3">
                    <span>
                      <span id={`web-${p.id}`} className="block text-sm font-semibold text-ink">Show on website</span>
                      <span className="block text-xs text-muted">
                        {p.isActive ? 'Listed in the pricing section of the homepage.' : 'Activate the plan to show it on the website.'}
                      </span>
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={onWebsite(p)}
                      aria-labelledby={`web-${p.id}`}
                      onClick={() => toggleWebsite(p)}
                      disabled={isBusy || !p.isActive}
                      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${
                        onWebsite(p) ? 'bg-brand' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        aria-hidden
                        className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${onWebsite(p) ? 'translate-x-6' : 'translate-x-1'}`}
                      />
                    </button>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleActive(p)}
                      disabled={isBusy}
                      className="btn-ghost rounded-full px-4 py-2 text-sm disabled:opacity-60"
                    >
                      {p.isActive ? 'Deactivate' : 'Activate'}
                    </button>
                    <button
                      type="button"
                      onClick={() => startEdit(p)}
                      disabled={isBusy}
                      className="btn-ghost inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm disabled:opacity-60"
                    >
                      <Pencil className="h-3.5 w-3.5" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => remove(p)}
                      disabled={isBusy}
                      className="inline-flex items-center gap-1.5 rounded-full border border-red-500/40 px-4 py-2 text-sm font-semibold text-red-500 transition hover:bg-red-500/10 disabled:opacity-60"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete
                    </button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>

      <form onSubmit={create} className="mt-6 rounded-2xl border border-line bg-card p-6 shadow-sm sm:p-8">
        <h2 className="text-lg font-bold text-ink">Add a plan</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div>
            <label className="label" htmlFor="plan-name">Plan name</label>
            <input
              id="plan-name"
              required
              className="input"
              placeholder="Growth"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            />
          </div>
          <div>
            <label className="label" htmlFor="plan-price">Price / month</label>
            <input
              id="plan-price"
              required
              type="number"
              min="0"
              step="0.01"
              className="input"
              placeholder={selectedCurrency.placeholder}
              value={form.priceMonthly}
              onChange={(e) => setForm((f) => ({ ...f, priceMonthly: e.target.value }))}
            />
          </div>
          <div>
            <label className="label" htmlFor="plan-currency">Currency</label>
            <select
              id="plan-currency"
              className="input"
              value={form.currency}
              onChange={(e) => setForm((f) => ({ ...f, currency: e.target.value as CurrencyCode }))}
            >
              {CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>{c.label}</option>
              ))}
            </select>
          </div>
        </div>
        <button disabled={busy} className="btn-primary mt-4 rounded-full px-8 disabled:opacity-60">
          <Plus className="h-4 w-4" /> {busy ? 'Creating…' : 'Create plan'}
        </button>
      </form>
    </SuperAdminShell>
  );
}
