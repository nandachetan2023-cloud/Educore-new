'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/providers';
import { ImageUpload } from '@/components/image-upload';
import type { Branding, PlanRow } from '@/lib/types';

/** Formats a DB plan's minor-unit amount in its own currency ($ or ₹). */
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

/**
 * The platform's own white label (Super Admin). This is the brand on the main
 * platform domain — and on any tenant domain that isn't verified yet. Each
 * tenant's own branding and custom domain are managed per tenant, under
 * Tenants.
 */
export default function WhiteLabelPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();

  const [form, setForm] = useState<Branding>({
    name: '', logo: '', favicon: '', primaryColor: '#4f46e5', secondaryColor: '#0ea5e9', currency: 'INR', commissionRate: 20,
  });
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState(false);
  // Active DB plans feed the platform homepage pricing table automatically
  // (synced server-side) — there is no manual plan editing here.
  const [dbPlans, setDbPlans] = useState<PlanRow[]>([]);
  // Plans chosen for the homepage pricing table (null until loaded).
  const [selected, setSelected] = useState<Set<number> | null>(null);

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading) return;
    if (!user || user.principal !== 'admin' || user.adminRole !== 'super_admin') { router.push('/login?next=/dashboard/superadmin/white-label'); return; }
    // Loaded independently: one failing request must never leave the form on
    // blank defaults (saving that would overwrite the real platform branding).
    Promise.all([
      api<Branding>('/admin/branding').then(setForm).catch(() => setLoadErr(true)),
      Promise.all([
        api<PlanRow[]>('/admin/plans'),
        api<{ planIds: number[] | null }>('/admin/landing/plan-selection'),
      ]).then(([plans, sel]) => {
        setDbPlans(plans);
        // No saved selection yet = every active plan is shown.
        setSelected(new Set(sel.planIds ?? plans.filter((p) => p.isActive).map((p) => p.id)));
      }).catch(() => {}),
    ]).finally(() => setLoading(false));
  }, [user, authLoading]);

  const set = (k: keyof Branding) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  const activePlans = dbPlans.filter((p) => p.isActive);
  const togglePlan = (id: number) => setSelected((s) => {
    const next = new Set(s ?? []);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const save = async () => {
    setBusy(true); setMsg(null); setErr(null);
    try {
      await api('/admin/branding', {
        method: 'PUT',
        body: JSON.stringify({ ...form, commissionRate: String(form.commissionRate) }),
      });
      if (selected) {
        await api('/admin/landing/plan-selection', {
          method: 'PUT',
          body: JSON.stringify({ planIds: activePlans.filter((p) => selected.has(p.id)).map((p) => p.id) }),
        });
      }
      setMsg('Saved. Applying…');
      setTimeout(() => window.location.assign('/dashboard/superadmin/white-label'), 700);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Failed to save');
      setBusy(false);
    }
  };

  const reset = async () => {
    if (!confirm('Reset the platform branding to the defaults?')) return;
    await api('/admin/branding/reset', { method: 'PUT' });
    window.location.assign('/dashboard/superadmin/white-label');
  };

  if (authLoading || loading) return <div className="container-page py-20 text-center text-muted">Loading…</div>;

  const previewHost = typeof window !== 'undefined' ? window.location.host : 'your-platform.com';

  return (
    <div className="container-page max-w-6xl py-10">
      <Link href="/dashboard/superadmin" className="text-sm text-muted hover:text-brand">← Platform console</Link>
      <h1 className="mt-3 text-3xl font-extrabold">White label</h1>
      <p className="mt-1 max-w-3xl text-muted">
        The platform&apos;s own brand: what visitors see on the main platform domain, and on any tenant domain
        that isn&apos;t verified yet. Each tenant&apos;s students and instructors see that tenant&apos;s own
        branding, set under <Link href="/dashboard/superadmin/tenants" className="font-semibold text-brand hover:underline">Tenants</Link>.
      </p>

      {loadErr && (
        <p className="mt-4 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-500">
          Couldn&apos;t load the current branding. Reload the page before saving, or the saved brand will be replaced with these blank fields.
        </p>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          {/* Brand Identity */}
          <div className="card space-y-6 p-6">
            <h2 className="font-bold">Platform brand</h2>

            <div>
              <label className="label">Platform name</label>
              <input className="input" value={form.name} onChange={(e) => set('name')(e.target.value)} placeholder="Your platform" />
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <ImageUpload label="Logo (PNG/JPG/SVG — shown in header & footer)" value={form.logo} onChange={set('logo')} />
              <ImageUpload label="Favicon (browser tab icon)" value={form.favicon} onChange={set('favicon')} />
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <ColorField label="Primary accent" value={form.primaryColor} onChange={set('primaryColor')} />
              <ColorField label="Secondary accent" value={form.secondaryColor} onChange={set('secondaryColor')} />
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <label className="label">Currency</label>
                <select className="input" value={form.currency} onChange={(e) => set('currency')(e.target.value)}>
                  {['USD', 'EUR', 'GBP', 'INR', 'AUD', 'CAD', 'AED', 'SGD'].map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <label className="label">Platform commission (%)</label>
                <input type="number" min="0" max="100" className="input" value={form.commissionRate}
                  onChange={(e) => setForm((f) => ({ ...f, commissionRate: Number(e.target.value) }))} />
              </div>
            </div>
          </div>

          {/* Homepage plans — synced from Plans */}
          <div className="card space-y-4 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-bold">Homepage plans</h2>
                <p className="mt-1 text-sm text-muted">
                  Select the plans shown in the &ldquo;Launch your own branded academy&rdquo; pricing table on the
                  platform homepage. Names, monthly prices and currencies come from each plan. A visitor&apos;s
                  plan button opens the contact form with that plan filled in. Tenant sites never show this table.
                </p>
              </div>
              {selected && activePlans.length > 0 && (
                <span className="shrink-0 text-sm font-semibold text-muted">{activePlans.filter((p) => selected.has(p.id)).length} of {activePlans.length} selected</span>
              )}
            </div>
            {activePlans.length === 0 ? (
              <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-700">
                No active plans to select. Create one under{' '}
                <Link href="/dashboard/superadmin/plans" className="font-semibold underline">Plans</Link> first.
              </p>
            ) : (
              <>
                <ul className="divide-y divide-line rounded-xl border border-line">
                  {activePlans.map((dp) => (
                    <li key={dp.id}>
                      <label className="flex cursor-pointer items-center gap-3 px-4 py-3 text-sm hover:bg-line/30">
                        <input type="checkbox" className="h-4 w-4 accent-brand"
                          checked={selected?.has(dp.id) ?? false} disabled={!selected}
                          onChange={() => togglePlan(dp.id)} />
                        <span className="flex-1 font-semibold text-ink">{dp.name}</span>
                        <span className="text-muted">{planPrice(dp.priceMonthly, dp.currency)}/mo · {dp.currency.toUpperCase()}</span>
                      </label>
                    </li>
                  ))}
                </ul>
                {selected && activePlans.every((p) => !selected.has(p.id)) && (
                  <p className="text-sm text-amber-700">No plans selected — the homepage pricing table will be hidden.</p>
                )}
                <p className="text-xs text-muted">Saved with &ldquo;Save changes&rdquo;.</p>
              </>
            )}
          </div>

          {/* Domains */}
          <div className="card p-6">
            <h2 className="font-bold">Domains</h2>
            <p className="mt-1 text-sm text-muted">
              The platform&apos;s own domain is set where the platform is deployed (hosting and DNS), not here. Custom
              domains belong to tenants: open a tenant under{' '}
              <Link href="/dashboard/superadmin/tenants" className="font-semibold text-brand hover:underline">Tenants</Link>{' '}
              to set its domain, get its DNS record and verify it. Until a tenant&apos;s domain is verified, that domain
              shows this platform brand and HTTPS won&apos;t work there.
            </p>
          </div>
        </div>

        {/* Right column: live preview + save/reset */}
        <div className="space-y-4 lg:sticky lg:top-6 lg:self-start">
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted">Live preview</h2>
          <div className="card overflow-hidden">
            <div className="flex items-center gap-1.5 border-b border-line bg-card px-3 py-2">
              <span className="h-2 w-2 rounded-full bg-red-400" />
              <span className="h-2 w-2 rounded-full bg-amber-400" />
              <span className="h-2 w-2 rounded-full bg-green-400" />
              <span className="ml-2 flex-1 truncate rounded-md bg-line/60 px-2 py-1 text-[10px] text-muted">{previewHost}</span>
            </div>
            <div className="p-4">
              <div className="flex items-center gap-2 border-b border-line pb-3">
                {form.logo ? (
                  <img src={form.logo} alt="" className="h-6 w-auto max-w-[90px] object-contain" />
                ) : (
                  <span className="grid h-6 w-6 place-items-center rounded-md text-xs font-bold text-white" style={{ background: form.primaryColor }}>
                    {form.name?.[0] ?? 'Y'}
                  </span>
                )}
                <span className="truncate text-sm font-extrabold">{form.name || 'Your platform'}</span>
              </div>
              <div className="mt-3 flex justify-end">
                <span className="rounded-lg px-3 py-1.5 text-[11px] font-semibold text-white" style={{ background: form.primaryColor }}>
                  Action button
                </span>
              </div>
              <div className="mt-3 h-2.5 w-2/3 rounded bg-line/70" />
              <div className="mt-2 h-2.5 w-1/2 rounded bg-line/50" />
              <div className="mt-3 grid grid-cols-2 gap-2">
                <div className="h-12 rounded-lg" style={{ background: `${form.primaryColor}22` }} />
                <div className="h-12 rounded-lg" style={{ background: `${form.secondaryColor}22` }} />
              </div>
            </div>
          </div>

          {msg && <p className="rounded-lg bg-green-500/10 px-3 py-2 text-sm text-green-600">{msg}</p>}
          {err && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-500">{err}</p>}

          <button onClick={save} disabled={busy || loadErr} className="btn-primary w-full">{busy ? 'Saving…' : 'Save changes'}</button>
          <button onClick={reset} className="btn-ghost w-full">Reset to defaults</button>
        </div>
      </div>
    </div>
  );
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label className="label">{label}</label>
      <div className="flex items-center gap-3">
        <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="h-11 w-14 cursor-pointer rounded-lg border border-line bg-card" />
        <input className="input" value={value} onChange={(e) => onChange(e.target.value)} />
      </div>
    </div>
  );
}
