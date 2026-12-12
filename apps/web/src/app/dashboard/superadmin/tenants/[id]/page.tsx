'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Globe, Palette, Pencil, Trash2 } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/providers';
import { SuperAdminShell } from '@/components/superadmin-shell';
import { TenantStatusBadge } from '@/components/tenant-status-badge';
import { ImageUpload } from '@/components/image-upload';
import type { TenantRow, Branding, PlanRow } from '@/lib/types';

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

type DomainStatus = 'none' | 'pending' | 'verified' | 'failed';

interface DomainInfo {
  customDomain: string | null;
  domainStatus: DomainStatus;
  verificationRecord: { name: string; type: string; value: string } | null;
}

const DOMAIN_STATUS_STYLE: Record<DomainStatus, string> = {
  none: 'bg-gray-500/15 text-gray-500',
  pending: 'bg-amber-500/15 text-amber-600',
  failed: 'bg-red-500/15 text-red-500',
  verified: 'bg-green-500/15 text-green-600',
};

const DOMAIN_STATUS_LABEL: Record<DomainStatus, string> = {
  none: 'Not set',
  pending: 'Pending verification',
  failed: 'Verification failed',
  verified: 'Verified',
};

export default function TenantDetailPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const [tenant, setTenant] = useState<TenantRow | null>(null);
  const [domain, setDomain] = useState<DomainInfo | null>(null);
  const [domainInput, setDomainInput] = useState('');
  const [domainBusy, setDomainBusy] = useState(false);
  const [domainMsg, setDomainMsg] = useState<string | null>(null);
  const [domainErr, setDomainErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Workspace details (name, slug, plan) — standard edit/update.
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState({ tenantName: '', slug: '', planId: '' });
  const [editBusy, setEditBusy] = useState(false);
  const [editMsg, setEditMsg] = useState<string | null>(null);
  const [editErr, setEditErr] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // White-label branding for this tenant's admin (managed on their behalf).
  const [brand, setBrand] = useState<Branding | null>(null);
  const [brandBusy, setBrandBusy] = useState(false);
  const [brandMsg, setBrandMsg] = useState<string | null>(null);
  const [brandErr, setBrandErr] = useState<string | null>(null);

  const load = useCallback(() => {
    api<TenantRow>(`/admin/tenants/${params.id}`)
      .then((t) => {
        setTenant(t);
        setEditForm({
          tenantName: t.name,
          slug: t.slug,
          planId: t.subscription ? String(t.subscription.plan.id) : '',
        });
      })
      .catch((e) => setErr(e instanceof ApiError ? e.message : 'Failed to load tenant'));
    api<DomainInfo>(`/admin/tenants/${params.id}/domain`).then((d) => { setDomain(d); setDomainInput(d.customDomain ?? ''); }).catch(() => {});
    api<Branding>(`/admin/tenants/${params.id}/branding`).then(setBrand).catch(() => {});
    api<PlanRow[]>('/admin/plans').then(setPlans).catch(() => {});
  }, [params.id]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.push(`/login?next=/dashboard/superadmin/tenants/${params.id}`); return; }
    if (user.principal !== 'admin' || user.adminRole !== 'super_admin') { router.push('/dashboard'); return; }
    load();
  }, [user, authLoading]);

  const toggleSuspend = async () => {
    if (!tenant) return;
    setBusy(true);
    setErr(null);
    try {
      const action = tenant.status === 'suspended' ? 'reactivate' : 'suspend';
      await api(`/admin/tenants/${tenant.id}/${action}`, { method: 'POST' });
      load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenant) return;
    setEditBusy(true); setEditMsg(null); setEditErr(null);
    try {
      const updated = await api<TenantRow>(`/admin/tenants/${tenant.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          tenantName: editForm.tenantName.trim(),
          slug: editForm.slug.trim(),
          ...(editForm.planId ? { planId: Number(editForm.planId) } : {}),
        }),
      });
      setTenant(updated);
      setEditing(false);
      setEditMsg('Workspace updated.');
      load();
    } catch (e) {
      setEditErr(e instanceof ApiError ? e.message : 'Failed to update workspace');
    } finally {
      setEditBusy(false);
    }
  };

  const deleteTenant = async () => {
    if (!tenant) return;
    if (!window.confirm(`Delete the "${tenant.name}" workspace? This cannot be undone.`)) return;
    setDeleteBusy(true); setEditErr(null);
    try {
      await api(`/admin/tenants/${tenant.id}`, { method: 'DELETE' });
      router.push('/dashboard/superadmin/tenants');
    } catch (e) {
      setEditErr(e instanceof ApiError ? e.message : 'Failed to delete workspace');
      setDeleteBusy(false);
    }
  };

  const setDomainSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenant) return;
    setDomainBusy(true); setDomainMsg(null); setDomainErr(null);
    try {
      const d = await api<DomainInfo>(`/admin/tenants/${tenant.id}/domain`, { method: 'POST', body: JSON.stringify({ domain: domainInput }) });
      setDomain(d);
      setDomainMsg('Domain saved — add the DNS record below, then verify.');
    } catch (e) {
      setDomainErr(e instanceof ApiError ? e.message : 'Failed to save domain');
    } finally {
      setDomainBusy(false);
    }
  };

  const verifyDomain = async () => {
    if (!tenant) return;
    setDomainBusy(true); setDomainMsg(null); setDomainErr(null);
    try {
      const d = await api<DomainInfo>(`/admin/tenants/${tenant.id}/domain/verify`, { method: 'POST' });
      setDomain(d);
      setDomainMsg(d.domainStatus === 'verified' ? 'Domain verified!' : "Couldn't find that TXT record yet — DNS changes can take a while to propagate. Try again shortly.");
    } catch (e) {
      setDomainErr(e instanceof ApiError ? e.message : 'Failed to verify domain');
    } finally {
      setDomainBusy(false);
    }
  };

  const copy = (text: string) => navigator.clipboard?.writeText(text).catch(() => {});

  const saveBrand = async () => {
    if (!tenant || !brand) return;
    setBrandBusy(true); setBrandMsg(null); setBrandErr(null);
    try {
      const updated = await api<Branding>(`/admin/tenants/${tenant.id}/branding`, {
        method: 'PUT',
        body: JSON.stringify({ ...brand, commissionRate: String(brand.commissionRate) }),
      });
      setBrand(updated);
      setBrandMsg('White-label settings saved for this admin.');
    } catch (e) {
      setBrandErr(e instanceof ApiError ? e.message : 'Failed to save branding');
    } finally {
      setBrandBusy(false);
    }
  };

  const resetBrand = async () => {
    if (!tenant) return;
    if (!confirm('Reset this workspace branding to platform defaults?')) return;
    setBrandBusy(true); setBrandMsg(null); setBrandErr(null);
    try {
      const updated = await api<Branding>(`/admin/tenants/${tenant.id}/branding/reset`, { method: 'PUT' });
      setBrand(updated);
      setBrandMsg('Branding reset to platform defaults.');
    } catch (e) {
      setBrandErr(e instanceof ApiError ? e.message : 'Failed to reset branding');
    } finally {
      setBrandBusy(false);
    }
  };

  if (authLoading || !tenant) return <div className="container-page py-20 text-center text-muted">{err ?? 'Loading…'}</div>;

  const domainStatus = domain?.domainStatus ?? 'none';

  return (
    <SuperAdminShell>
      <Link href="/dashboard/superadmin/tenants" className="flex items-center gap-1.5 text-sm text-muted hover:text-brand">
        <ArrowLeft className="h-4 w-4" /> Sub-accounts
      </Link>

      <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-4xl font-semibold tracking-tight text-ink">{tenant.name}</h1>
          <p className="mt-1 text-sm text-muted">/{tenant.slug}</p>
        </div>
        <TenantStatusBadge status={tenant.status} />
      </div>

      {err && <p className="mt-4 rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-500">{err}</p>}

      <div className="mt-6 rounded-2xl border border-line bg-card p-6 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-ink">Workspace details</h2>
          {!editing && (
            <button
              type="button"
              onClick={() => { setEditing(true); setEditMsg(null); setEditErr(null); }}
              className="btn-ghost inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm"
            >
              <Pencil className="h-3.5 w-3.5" /> Edit
            </button>
          )}
        </div>

        {editMsg && <p className="mb-4 rounded-xl bg-green-500/10 px-4 py-2.5 text-sm text-green-600">{editMsg}</p>}
        {editErr && <p className="mb-4 rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-500">{editErr}</p>}

        {editing ? (
          <form onSubmit={saveEdit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="edit-tenant-name">Workspace name</label>
                <input
                  id="edit-tenant-name"
                  required
                  className="input"
                  value={editForm.tenantName}
                  onChange={(e) => setEditForm((f) => ({ ...f, tenantName: e.target.value }))}
                />
              </div>
              <div>
                <label className="label" htmlFor="edit-tenant-slug">Slug</label>
                <input
                  id="edit-tenant-slug"
                  required
                  className="input"
                  value={editForm.slug}
                  onChange={(e) => setEditForm((f) => ({ ...f, slug: e.target.value }))}
                />
              </div>
              <div>
                <label className="label" htmlFor="edit-tenant-plan">Plan</label>
                <select
                  id="edit-tenant-plan"
                  className="input"
                  value={editForm.planId}
                  onChange={(e) => setEditForm((f) => ({ ...f, planId: e.target.value }))}
                >
                  {editForm.planId === '' && <option value="">No plan</option>}
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {planPrice(p.priceMonthly, p.currency)}/mo
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <button disabled={editBusy} className="btn-primary rounded-full px-6 disabled:opacity-60">
                {editBusy ? 'Saving…' : 'Save changes'}
              </button>
              <button
                type="button"
                onClick={() => { setEditing(false); setEditErr(null); }}
                className="btn-ghost rounded-full px-5"
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-3">
            <Row label="Owner" value={`${tenant.owner.name} (${tenant.owner.email})`} />
            <Row label="Plan" value={tenant.subscription ? `${tenant.subscription.plan.name} — ${planPrice(tenant.subscription.plan.priceMonthly, tenant.subscription.plan.currency)}/mo` : 'None'} />
            <Row label="Subscription status" value={tenant.subscription?.status ?? 'none'} />
            <Row label="Created" value={new Date(tenant.createdAt).toLocaleString()} />
          </div>
        )}
      </div>

      <div className="mt-6 rounded-2xl border border-line bg-card p-6 shadow-sm sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-lg font-bold text-ink"><Globe className="h-5 w-5 text-brand" /> Custom domain</h2>
          <span className={`rounded-full px-3 py-1 text-xs font-bold ${DOMAIN_STATUS_STYLE[domainStatus]}`}>{DOMAIN_STATUS_LABEL[domainStatus]}</span>
        </div>
        <p className="mt-1 text-sm text-muted">Serve this tenant&apos;s site on its own domain instead of the shared platform URL.</p>

        {(domainStatus === 'pending' || domainStatus === 'failed') && domain?.customDomain && (
          <div className="mt-4 rounded-xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-700">
            <strong>SSL / HTTPS will not work</strong> until this domain is verified. Visitors will see{' '}
            <code className="rounded bg-amber-500/15 px-1 font-mono text-xs">ERR_SSL_PROTOCOL_ERROR</code> until you
            add the DNS TXT record below and click <strong>Verify domain</strong>.
          </div>
        )}

        {domainMsg && <p className="mt-4 rounded-xl bg-green-500/10 px-4 py-2.5 text-sm text-green-600">{domainMsg}</p>}
        {domainErr && <p className="mt-4 rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-500">{domainErr}</p>}

        <form onSubmit={setDomainSubmit} className="mt-4 flex flex-col gap-3 sm:flex-row">
          <input
            required
            className="input flex-1"
            placeholder="learn.tenantbrand.com"
            value={domainInput}
            onChange={(e) => setDomainInput(e.target.value)}
          />
          <button disabled={domainBusy} className="btn-primary shrink-0 rounded-full px-6">
            {domainBusy ? 'Saving…' : domain?.customDomain ? 'Change' : 'Set domain'}
          </button>
        </form>

        {domain?.verificationRecord && domainStatus !== 'verified' && (
          <div className="mt-5 space-y-3 border-t border-line pt-5">
            <p className="text-sm text-muted">
              Add this TXT record at the domain&apos;s DNS provider, then verify. DNS changes can take anywhere from a
              few minutes to a few hours to propagate.
            </p>
            <DnsField label="Type" value={domain.verificationRecord.type} onCopy={copy} />
            <DnsField label="Name / Host" value={domain.verificationRecord.name} onCopy={copy} />
            <DnsField label="Value" value={domain.verificationRecord.value} onCopy={copy} />
            <button onClick={verifyDomain} disabled={domainBusy} className="btn-primary rounded-full px-6">
              {domainBusy ? 'Checking…' : 'Verify domain'}
            </button>
          </div>
        )}

        {domainStatus === 'verified' && (
          <p className="mt-5 border-t border-line pt-5 text-sm text-muted">
            Ownership verified. Point <strong>{domain?.customDomain}</strong>&apos;s A/CNAME record at your hosting to
            start serving traffic there — TLS/SSL setup is a separate infrastructure step, not handled here.
          </p>
        )}
      </div>

      <div className="mt-6 rounded-2xl border border-line bg-card p-6 shadow-sm sm:p-8">
        <h2 className="flex items-center gap-2 text-lg font-bold text-ink"><Palette className="h-5 w-5 text-brand" /> White label — admin branding</h2>
        <p className="mt-1 text-sm text-muted">This tenant admin&apos;s brand identity: name, logo, colors, currency and commission. Same settings the admin sees under White label.</p>

        {brandMsg && <p className="mt-4 rounded-xl bg-green-500/10 px-4 py-2.5 text-sm text-green-600">{brandMsg}</p>}
        {brandErr && <p className="mt-4 rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-500">{brandErr}</p>}

        {brand ? (
          <div className="mt-4 space-y-4">
            <div>
              <label className="label">Company / brand name</label>
              <input className="input" value={brand.name} onChange={(e) => setBrand({ ...brand, name: e.target.value })} placeholder="Tenant Brand" />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <ImageUpload label="Logo" value={brand.logo} onChange={(v) => setBrand({ ...brand, logo: v })} />
              <ImageUpload label="Favicon" value={brand.favicon} onChange={(v) => setBrand({ ...brand, favicon: v })} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label">Primary accent</label>
                <div className="flex items-center gap-3">
                  <input type="color" value={brand.primaryColor} onChange={(e) => setBrand({ ...brand, primaryColor: e.target.value })} className="h-11 w-14 cursor-pointer rounded-lg border border-line bg-card" />
                  <input className="input" value={brand.primaryColor} onChange={(e) => setBrand({ ...brand, primaryColor: e.target.value })} />
                </div>
              </div>
              <div>
                <label className="label">Secondary accent</label>
                <div className="flex items-center gap-3">
                  <input type="color" value={brand.secondaryColor} onChange={(e) => setBrand({ ...brand, secondaryColor: e.target.value })} className="h-11 w-14 cursor-pointer rounded-lg border border-line bg-card" />
                  <input className="input" value={brand.secondaryColor} onChange={(e) => setBrand({ ...brand, secondaryColor: e.target.value })} />
                </div>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label">Currency</label>
                <select className="input" value={brand.currency} onChange={(e) => setBrand({ ...brand, currency: e.target.value })}>
                  {['USD', 'EUR', 'GBP', 'INR', 'AUD', 'CAD', 'AED', 'SGD'].map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <label className="label">Platform commission (%)</label>
                <input type="number" min="0" max="100" className="input" value={brand.commissionRate}
                  onChange={(e) => setBrand({ ...brand, commissionRate: Number(e.target.value) })} />
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <button onClick={saveBrand} disabled={brandBusy} className="btn-primary rounded-full px-6 disabled:opacity-60">
                {brandBusy ? 'Saving…' : 'Save white label'}
              </button>
              <button onClick={resetBrand} disabled={brandBusy} className="btn-ghost rounded-full px-6">
                Reset to defaults
              </button>
            </div>
          </div>
        ) : (
          <p className="mt-4 text-sm text-muted">Loading branding…</p>
        )}
      </div>

      <div className="mt-6 rounded-2xl border border-line bg-card p-6 shadow-sm sm:p-8">
        <h2 className="text-lg font-bold text-ink">Access</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          Suspending immediately blocks this tenant&apos;s admin, instructors, and students from logging in or using
          already-issued sessions — enforced on every request, not just at login.
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <button
            onClick={toggleSuspend}
            disabled={busy}
            className={`inline-flex items-center justify-center gap-2 rounded-full px-6 py-2.5 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-60 ${tenant.status === 'suspended' ? 'bg-green-600' : 'bg-amber-600'}`}
          >
            {busy ? 'Working…' : tenant.status === 'suspended' ? 'Reactivate workspace' : 'Suspend workspace'}
          </button>
          <button
            onClick={deleteTenant}
            disabled={deleteBusy}
            className="inline-flex items-center justify-center gap-2 rounded-full border border-red-500/40 px-6 py-2.5 text-sm font-semibold text-red-500 transition hover:bg-red-500/10 disabled:opacity-60"
          >
            <Trash2 className="h-4 w-4" /> {deleteBusy ? 'Deleting…' : 'Delete workspace'}
          </button>
        </div>
        <p className="mt-3 text-xs text-muted">
          A workspace can only be deleted before it has users, courses, or orders. Otherwise suspend it.
        </p>
      </div>
    </SuperAdminShell>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between border-b border-line pb-3 last:border-0 last:pb-0">
      <span className="text-sm text-muted">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}

function DnsField({ label, value, onCopy }: { label: string; value: string; onCopy: (v: string) => void }) {
  return (
    <div>
      <label className="label">{label}</label>
      <div className="flex items-center gap-2">
        <code className="input flex-1 overflow-x-auto whitespace-nowrap text-xs">{value}</code>
        <button type="button" onClick={() => onCopy(value)} className="btn-ghost shrink-0 px-3 py-2 text-sm">Copy</button>
      </div>
    </div>
  );
}
