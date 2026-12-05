'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Check, Image as ImageIcon, Palette, RotateCcw, Save, Sparkles } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/providers';
import { ImageUpload } from '@/components/image-upload';
import type { Branding } from '@/lib/types';

const DEFAULTS: Branding = {
  name: '',
  logo: '',
  favicon: '',
  primaryColor: '#4f46e5',
  secondaryColor: '#0ea5e9',
  currency: 'INR',
  commissionRate: 20,
};

export default function BrandSetupPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();

  const [form, setForm] = useState<Branding>(DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading) return;
    if (!user || user.principal !== 'admin' || user.adminRole !== 'super_admin') {
      router.push('/login?next=/brand-setup');
      return;
    }
    api<Branding>('/admin/branding')
      .then(setForm)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [user, authLoading, router]);

  const set = (k: keyof Branding) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const save = async () => {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      await api('/admin/branding', {
        method: 'PUT',
        body: JSON.stringify({ ...form, commissionRate: String(form.commissionRate) }),
      });
      setMsg('Logo & theme saved. Applying to the platform…');
      setTimeout(() => window.location.assign('/brand-setup'), 800);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Failed to save');
      setBusy(false);
    }
  };

  const reset = async () => {
    if (!confirm('Reset logo & theme to the platform defaults?')) return;
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      await api('/admin/branding/reset', { method: 'PUT' });
      setMsg('Restored platform defaults. Reloading…');
      setTimeout(() => window.location.assign('/brand-setup'), 800);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Failed to reset');
      setBusy(false);
    }
  };

  if (authLoading || loading) {
    return (
      <div className="grid min-h-screen place-items-center bg-surface text-muted">
        <div className="flex items-center gap-3 text-sm">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-brand" />
          Loading logo &amp; theme setup…
        </div>
      </div>
    );
  }

  const brandName = form.name || 'Your Brand';
  const initial = brandName[0]?.toUpperCase() ?? 'Y';

  return (
    <div className="relative min-h-screen overflow-hidden bg-surface">
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-brand/10 via-transparent to-accent/10" aria-hidden />

      <header className="relative border-b border-line bg-card/70 backdrop-blur">
        <div className="container-page flex items-center justify-between gap-4 py-4">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand text-white shadow-sm">
              <Palette className="h-5 w-5" />
            </span>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-widest text-brand">Superadmin</p>
              <h1 className="font-display text-xl font-semibold leading-tight text-ink">Logo &amp; Theme setup</h1>
            </div>
          </div>
          <Link href="/dashboard/superadmin" className="btn-ghost rounded-full text-sm">
            <ArrowLeft className="h-4 w-4" /> Platform console
          </Link>
        </div>
      </header>

      <main className="relative container-page max-w-6xl py-8">
        <p className="max-w-2xl text-[15px] text-muted">
          A focused, standalone configurator for the platform logo and colour theme. Changes apply live across the
          storefront, dashboards, and login screens — no redeploy needed.
        </p>

        {msg && (
          <p className="mt-4 flex items-center gap-2 rounded-xl bg-green-500/10 px-4 py-2.5 text-sm font-medium text-green-600">
            <Check className="h-4 w-4" /> {msg}
          </p>
        )}
        {err && <p className="mt-4 rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-500">{err}</p>}

        <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_380px]">
          <div className="space-y-6">
            <section className="card space-y-6 p-6">
              <div className="flex items-center gap-2">
                <ImageIcon className="h-4.5 w-4.5 text-brand" />
                <h2 className="font-bold text-ink">Logo &amp; favicon</h2>
              </div>

              <div>
                <label className="label">Company / brand name</label>
                <input className="input" value={form.name} onChange={(e) => set('name')(e.target.value)} placeholder="Your Brand" />
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                <ImageUpload label="Logo (PNG/JPG/SVG — header & footer)" value={form.logo} onChange={set('logo')} />
                <ImageUpload label="Favicon (browser tab icon)" value={form.favicon} onChange={set('favicon')} />
              </div>
            </section>

            <section className="card space-y-6 p-6">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4.5 w-4.5 text-brand" />
                <h2 className="font-bold text-ink">Colour theme</h2>
              </div>
              <div className="grid gap-5 sm:grid-cols-2">
                <ColorField label="Primary accent" value={form.primaryColor} onChange={set('primaryColor')} />
                <ColorField label="Secondary accent" value={form.secondaryColor} onChange={set('secondaryColor')} />
              </div>
              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <label className="label">Currency</label>
                  <select className="input" value={form.currency} onChange={(e) => set('currency')(e.target.value)}>
                    {['USD', 'EUR', 'GBP', 'INR', 'AUD', 'CAD', 'AED', 'SGD'].map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label">Platform commission (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    className="input"
                    value={form.commissionRate}
                    onChange={(e) => setForm((f) => ({ ...f, commissionRate: Number(e.target.value) }))}
                  />
                </div>
              </div>
            </section>
          </div>

          <div className="space-y-4 lg:sticky lg:top-6 lg:self-start">
            <h2 className="text-xs font-bold uppercase tracking-wider text-muted">Live preview</h2>
            <div className="card overflow-hidden">
              <div className="flex items-center gap-1.5 border-b border-line bg-card px-3 py-2">
                <span className="h-2 w-2 rounded-full bg-red-400" />
                <span className="h-2 w-2 rounded-full bg-amber-400" />
                <span className="h-2 w-2 rounded-full bg-green-400" />
                <span className="ml-2 flex-1 truncate rounded-md bg-line/60 px-2 py-1 text-[10px] text-muted">yourbrand.example.com</span>
              </div>
              <div className="p-4">
                <div className="flex items-center gap-2 border-b border-line pb-3">
                  {form.logo ? (
                    <img src={form.logo} alt="" className="h-6 w-auto max-w-[90px] object-contain" />
                  ) : (
                    <span className="grid h-6 w-6 place-items-center rounded-md text-xs font-bold text-white" style={{ background: form.primaryColor }}>
                      {initial}
                    </span>
                  )}
                  <span className="truncate text-sm font-extrabold text-ink">{brandName}</span>
                </div>
                <div className="mt-4 rounded-xl p-4" style={{ background: `linear-gradient(135deg, ${form.primaryColor}, ${form.secondaryColor})` }}>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-white/80">Learn without limits</p>
                  <p className="mt-1 text-sm font-bold leading-snug text-white">Build in-demand skills with {brandName}.</p>
                  <span className="mt-3 inline-block rounded-lg bg-white px-3 py-1.5 text-[11px] font-bold" style={{ color: form.primaryColor }}>
                    Get started
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <div className="h-14 rounded-lg" style={{ background: `${form.primaryColor}22` }} />
                  <div className="h-14 rounded-lg" style={{ background: `${form.secondaryColor}22` }} />
                </div>
                <div className="mt-3 h-2.5 w-2/3 rounded bg-line/70" />
                <div className="mt-2 h-2.5 w-1/2 rounded bg-line/50" />
              </div>
            </div>

            <button onClick={save} disabled={busy} className="btn-primary w-full">
              <Save className="h-4 w-4" /> {busy ? 'Saving…' : 'Save logo & theme'}
            </button>
            <button onClick={reset} disabled={busy} className="btn-ghost w-full">
              <RotateCcw className="h-4 w-4" /> Reset to defaults
            </button>
          </div>
        </div>
      </main>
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