'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Building2,
  CreditCard,
  ExternalLink,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/providers';
import { SuperAdminShell } from '@/components/superadmin-shell';
import { TenantStatusBadge } from '@/components/tenant-status-badge';
import type { PlanRow, TenantRow } from '@/lib/types';

interface CreateForm {
  tenantName: string;
  slug: string;
  adminName: string;
  adminEmail: string;
  adminPassword: string;
  planId: string;
}

interface EditForm {
  tenantName: string;
  slug: string;
  planId: string;
}

const EMPTY_CREATE: CreateForm = {
  tenantName: '',
  slug: '',
  adminName: '',
  adminEmail: '',
  adminPassword: '',
  planId: '',
};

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

export default function TenantsPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();

  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState<CreateForm>(EMPTY_CREATE);
  const [createBusy, setCreateBusy] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);

  const [editTarget, setEditTarget] = useState<TenantRow | null>(null);
  const [editForm, setEditForm] = useState<EditForm>({ tenantName: '', slug: '', planId: '' });
  const [editBusy, setEditBusy] = useState(false);
  const [editErr, setEditErr] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<TenantRow | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteErr, setDeleteErr] = useState<string | null>(null);
  const [activateBusyId, setActivateBusyId] = useState<number | null>(null);

  const load = useCallback(() => {
    setErr(null);
    return Promise.all([api<TenantRow[]>('/admin/tenants'), api<PlanRow[]>('/admin/plans')])
      .then(([tenantRows, planRows]) => {
        setTenants(tenantRows);
        setPlans(planRows);
        const firstActive = planRows.find((p) => p.isActive);
        setCreateForm((f) => ({ ...f, planId: f.planId || (firstActive ? String(firstActive.id) : '') }));
      })
      .catch((e) => setErr(e instanceof ApiError ? e.message : 'Could not load workspaces'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.push('/login?next=/dashboard/superadmin/tenants'); return; }
    if (user.principal !== 'admin' || user.adminRole !== 'super_admin') { router.push('/dashboard'); return; }
    load();
  }, [user, authLoading, load, router]);

  const openCreate = () => {
    setMsg(null); setErr(null); setCreateErr(null);
    const firstActive = plans.find((p) => p.isActive);
    setCreateForm({ ...EMPTY_CREATE, planId: firstActive ? String(firstActive.id) : '' });
    setCreateOpen(true);
  };

  const submitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateBusy(true); setCreateErr(null);
    try {
      const tenant = await api<TenantRow>('/admin/tenants', {
        method: 'POST',
        body: JSON.stringify({
          tenantName: createForm.tenantName.trim(),
          adminName: createForm.adminName.trim(),
          adminEmail: createForm.adminEmail.trim(),
          adminPassword: createForm.adminPassword,
          planId: Number(createForm.planId),
          ...(createForm.slug.trim() ? { slug: createForm.slug.trim() } : {}),
        }),
      });
      setTenants((current) => [tenant, ...current]);
      setCreateOpen(false);
      setMsg(`${tenant.name} created.`);
    } catch (e) {
      setCreateErr(e instanceof ApiError ? e.message : 'Failed to create workspace');
    } finally {
      setCreateBusy(false);
    }
  };

  const openEdit = (t: TenantRow) => {
    setMsg(null); setErr(null); setEditErr(null);
    setEditTarget(t);
    setEditForm({
      tenantName: t.name,
      slug: t.slug,
      planId: t.subscription ? String(t.subscription.plan.id) : '',
    });
  };

  const submitEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setEditBusy(true); setEditErr(null);
    try {
      const updated = await api<TenantRow>(`/admin/tenants/${editTarget.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          tenantName: editForm.tenantName.trim(),
          slug: editForm.slug.trim(),
          ...(editForm.planId ? { planId: Number(editForm.planId) } : {}),
        }),
      });
      setTenants((current) => current.map((t) => (t.id === updated.id ? updated : t)));
      setEditTarget(null);
      setMsg(`${updated.name} updated.`);
    } catch (e) {
      setEditErr(e instanceof ApiError ? e.message : 'Failed to update workspace');
    } finally {
      setEditBusy(false);
    }
  };

  const openDelete = (t: TenantRow) => {
    setMsg(null); setErr(null); setDeleteErr(null);
    setDeleteTarget(t);
  };

  const submitDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true); setDeleteErr(null);
    try {
      await api(`/admin/tenants/${deleteTarget.id}`, { method: 'DELETE' });
      setTenants((current) => current.filter((t) => t.id !== deleteTarget.id));
      setMsg(`${deleteTarget.name} deleted.`);
      setDeleteTarget(null);
    } catch (e) {
      setDeleteErr(e instanceof ApiError ? e.message : 'Failed to delete workspace');
    } finally {
      setDeleteBusy(false);
    }
  };

  /** Activate = open the payment app (Stripe Checkout) for this tenant.
   * After successful payment the billing webhook activates the tenant
   * automatically; returning to this tab refreshes the list. */
  const activateTenant = async (t: TenantRow) => {
    setMsg(null); setErr(null);
    setActivateBusyId(t.id);
    // Open the payment tab synchronously from the click so it inherits this
    // tab's login session — opening after the async call loses the session
    // and the user appears logged out after payment.
    const paymentWindow = window.open('', '_blank');
    const onFocus = () => { window.removeEventListener('focus', onFocus); void load(); };
    try {
      const res = await api<{ url?: string; alreadyActive?: boolean }>(`/admin/tenants/${t.id}/activate-checkout`, { method: 'POST' });
      if (res.alreadyActive) {
        paymentWindow?.close();
        setMsg(`${t.name} is already active.`);
        await load();
        return;
      }
      if (res.url) {
        if (paymentWindow) paymentWindow.location.href = res.url;
        else window.open(res.url, '_blank', 'noopener');
        setMsg(`Payment opened for ${t.name} — it activates automatically after successful payment.`);
        window.addEventListener('focus', onFocus);
      }
    } catch (e) {
      paymentWindow?.close();
      setErr(e instanceof ApiError ? e.message : 'Failed to open payment');
    } finally {
      setActivateBusyId(null);
    }
  };

  if (authLoading || loading) return <div className="container-page py-20 text-center text-muted">Loading…</div>;

  // Only active plans can be sold to a new workspace.
  const activePlans = plans.filter((p) => p.isActive);

  const visible = tenants.filter((t) =>
    `${t.name} ${t.slug} ${t.owner.email}`.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <SuperAdminShell>
      <Link href="/dashboard/superadmin" className="flex items-center gap-1.5 text-sm text-muted hover:text-brand">
        <ArrowLeft className="h-4 w-4" /> Superadmin
      </Link>

      <div className="mt-1 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl font-semibold tracking-tight text-ink">Tenants</h1>
          <p className="mt-1.5 text-[15px] text-muted">Create, edit, and remove the white-label workspaces you sell.</p>
        </div>
        <button type="button" onClick={openCreate} className="btn-primary rounded-full px-5">
          <Plus className="h-4 w-4" /> New tenant
        </button>
      </div>

      {err && <p role="alert" className="mt-4 rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-500">{err}</p>}
      {msg && <p className="mt-4 rounded-xl bg-green-500/10 px-4 py-2.5 text-sm text-green-600">{msg}</p>}

      <div className="mt-6 overflow-hidden rounded-2xl border border-line bg-card shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div className="text-sm font-semibold text-ink">{tenants.length} workspace{tenants.length === 1 ? '' : 's'}</div>
          <label className="relative flex items-center">
            <Search className="absolute left-3.5 h-4 w-4 text-muted" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search tenants..."
              className="w-56 rounded-full border border-line bg-surface py-2 pl-10 pr-4 text-sm text-ink placeholder:text-muted focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
            />
          </label>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="bg-surface text-[11px] uppercase tracking-widest text-muted">
              <tr>
                <th className="px-5 py-3 font-semibold">Workspace</th>
                <th className="px-5 py-3 font-semibold">Owner</th>
                <th className="px-5 py-3 font-semibold">Plan</th>
                <th className="px-5 py-3 font-semibold">Status</th>
                <th className="px-5 py-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {visible.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-12 text-center text-muted">No tenants yet.</td>
                </tr>
              )}
              {visible.map((t) => (
                <tr key={t.id} className="transition hover:bg-surface/60">
                  <td className="px-5 py-4">
                    <Link href={`/dashboard/superadmin/tenants/${t.id}`} className="flex items-center gap-3">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-soft text-sm font-bold text-brand">
                        {t.name[0]}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-ink">{t.name}</span>
                        <span className="block truncate text-xs text-muted">/{t.slug}</span>
                      </span>
                    </Link>
                  </td>
                  <td className="px-5 py-4">
                    <div className="max-w-[220px] truncate text-ink">{t.owner.name}</div>
                    <div className="max-w-[220px] truncate text-xs text-muted">{t.owner.email}</div>
                  </td>
                  <td className="px-5 py-4">
                    {t.subscription ? (
                      <div>
                        <div className="font-medium text-ink">{t.subscription.plan.name}</div>
                        <div className="text-xs text-muted">{planPrice(t.subscription.plan.priceMonthly, t.subscription.plan.currency)}/mo</div>
                      </div>
                    ) : (
                      <span className="text-muted">No plan</span>
                    )}
                  </td>
                  <td className="px-5 py-4"><TenantStatusBadge status={t.status} /></td>
                  <td className="px-5 py-4">
                    <div className="flex items-center justify-end gap-1">
                      {t.status !== 'active' && (
                        <button
                          type="button"
                          onClick={() => void activateTenant(t)}
                          disabled={activateBusyId === t.id}
                          title="Activate tenant — open payment"
                          className="btn-ghost mr-1 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold"
                        >
                          <CreditCard className="h-4 w-4" />
                          {activateBusyId === t.id ? 'Opening…' : 'Activate'}
                        </button>
                      )}
                      <Link
                        href={`/dashboard/superadmin/tenants/${t.id}`}
                        title="Open"
                        className="rounded-lg p-2 text-muted transition hover:bg-surface hover:text-brand"
                      >
                        <ExternalLink className="h-4 w-4" />
                      </Link>
                      <button
                        type="button"
                        onClick={() => openEdit(t)}
                        title="Edit"
                        className="rounded-lg p-2 text-muted transition hover:bg-surface hover:text-brand"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openDelete(t)}
                        title="Delete"
                        className="rounded-lg p-2 text-muted transition hover:bg-red-500/10 hover:text-red-500"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {createOpen && (
        <Modal title="Create tenant" onClose={() => setCreateOpen(false)}>
          <form onSubmit={submitCreate} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Workspace name" htmlFor="new-tenant-name">
                <input id="new-tenant-name" required className="input" placeholder="Acme Academy" value={createForm.tenantName}
                  onChange={(e) => setCreateForm((f) => ({ ...f, tenantName: e.target.value }))} />
              </Field>
              <Field label="Slug (optional)" htmlFor="new-tenant-slug">
                <input id="new-tenant-slug" className="input" placeholder="Made from the name if left empty" value={createForm.slug}
                  onChange={(e) => setCreateForm((f) => ({ ...f, slug: e.target.value }))} />
              </Field>
              <Field label="Owner name" htmlFor="new-owner-name">
                <input id="new-owner-name" required className="input" placeholder="Jane Cooper" value={createForm.adminName}
                  onChange={(e) => setCreateForm((f) => ({ ...f, adminName: e.target.value }))} />
              </Field>
              <Field label="Owner email" htmlFor="new-owner-email">
                <input id="new-owner-email" required type="email" className="input" placeholder="jane@acme.com" value={createForm.adminEmail}
                  onChange={(e) => setCreateForm((f) => ({ ...f, adminEmail: e.target.value }))} />
              </Field>
              <Field label="Owner password" htmlFor="new-owner-password">
                <input id="new-owner-password" required type="password" minLength={8} className="input" placeholder="At least 8 characters" value={createForm.adminPassword}
                  onChange={(e) => setCreateForm((f) => ({ ...f, adminPassword: e.target.value }))} />
              </Field>
              <Field label="Plan" htmlFor="new-tenant-plan">
                <select id="new-tenant-plan" required className="input" value={createForm.planId}
                  onChange={(e) => setCreateForm((f) => ({ ...f, planId: e.target.value }))}>
                  {activePlans.length === 0 && <option value="">No active plans</option>}
                  {activePlans.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} — {planPrice(p.priceMonthly, p.currency)}/mo</option>
                  ))}
                </select>
              </Field>
            </div>
            {createErr && <p className="rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-500">{createErr}</p>}
            <ModalActions
              busy={createBusy}
              busyLabel="Creating…"
              submitLabel="Create tenant"
              onCancel={() => setCreateOpen(false)}
              disabled={activePlans.length === 0}
            />
          </form>
        </Modal>
      )}

      {editTarget && (
        <Modal title={`Edit ${editTarget.name}`} onClose={() => setEditTarget(null)}>
          <form onSubmit={submitEdit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Workspace name" htmlFor="edit-tenant-name">
                <input id="edit-tenant-name" required className="input" value={editForm.tenantName}
                  onChange={(e) => setEditForm((f) => ({ ...f, tenantName: e.target.value }))} />
              </Field>
              <Field label="Slug" htmlFor="edit-tenant-slug">
                <input id="edit-tenant-slug" required className="input" value={editForm.slug}
                  onChange={(e) => setEditForm((f) => ({ ...f, slug: e.target.value }))} />
              </Field>
              <Field label="Plan" htmlFor="edit-tenant-plan" className="sm:col-span-2">
                <select id="edit-tenant-plan" className="input" value={editForm.planId}
                  onChange={(e) => setEditForm((f) => ({ ...f, planId: e.target.value }))}>
                  {editForm.planId === '' && <option value="">No plan</option>}
                  {plans.filter((p) => p.isActive || String(p.id) === editForm.planId).map((p) => (
                    <option key={p.id} value={p.id}>{p.name} — {planPrice(p.priceMonthly, p.currency)}/mo</option>
                  ))}
                </select>
              </Field>
            </div>
            {editErr && <p className="rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-500">{editErr}</p>}
            <ModalActions busy={editBusy} busyLabel="Saving…" submitLabel="Save changes" onCancel={() => setEditTarget(null)} />
          </form>
        </Modal>
      )}

      {deleteTarget && (
        <Modal title="Delete tenant" onClose={() => setDeleteTarget(null)}>
          <p className="text-sm leading-relaxed text-muted">
            Delete <strong className="text-ink">{deleteTarget.name}</strong>? This removes the workspace and its
            subscription permanently. Tenants with users, courses, or orders can&apos;t be deleted — suspend them instead.
          </p>
          {deleteErr && <p className="mt-4 rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-500">{deleteErr}</p>}
          <div className="mt-5 flex flex-wrap justify-end gap-3">
            <button type="button" onClick={() => setDeleteTarget(null)} className="btn-ghost rounded-full px-5">
              Cancel
            </button>
            <button
              type="button"
              onClick={submitDelete}
              disabled={deleteBusy}
              className="inline-flex items-center gap-2 rounded-full bg-red-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700 disabled:opacity-60"
            >
              <Trash2 className="h-4 w-4" /> {deleteBusy ? 'Deleting…' : 'Delete tenant'}
            </button>
          </div>
        </Modal>
      )}
    </SuperAdminShell>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 py-10">
      <div role="dialog" aria-modal="true" aria-label={title} className="relative w-full max-w-xl rounded-2xl border border-line bg-card p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-lg font-bold text-ink"><Building2 className="h-5 w-5 text-brand" /> {title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-muted transition hover:bg-surface hover:text-ink">
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({ label, htmlFor, className, children }: { label: string; htmlFor: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={className}>
      <label className="label" htmlFor={htmlFor}>{label}</label>
      {children}
    </div>
  );
}

function ModalActions({ busy, busyLabel, submitLabel, onCancel, disabled }: {
  busy: boolean;
  busyLabel: string;
  submitLabel: string;
  onCancel: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap justify-end gap-3 pt-1">
      <button type="button" onClick={onCancel} className="btn-ghost rounded-full px-5">
        Cancel
      </button>
      <button disabled={busy || disabled} className="btn-primary rounded-full px-6 disabled:opacity-60">
        {busy ? busyLabel : submitLabel}
      </button>
    </div>
  );
}
