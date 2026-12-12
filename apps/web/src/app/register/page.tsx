'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowRight, Eye, EyeOff, Lock, Mail, User } from 'lucide-react';
import { api, tokenStore, ApiError } from '@/lib/api';
import { useAuth, useBranding } from '@/lib/providers';
import { AuthShell, SecureBadges } from '@/components/auth-panel';

export default function RegisterPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const branding = useBranding();
  const { user, refresh } = useAuth();
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '', role: 'student' as 'student' | 'instructor' });
  useEffect(() => {
    const r = searchParams.get('role');
    if (r === 'instructor') setForm((f) => ({ ...f, role: 'instructor' }));
  }, [searchParams]);
  const [confirm, setConfirm] = useState('');
  const [terms, setTerms] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (form.password !== confirm) {
      setError('The passwords do not match');
      return;
    }
    if (!terms) {
      setError('Please accept the terms to create an account');
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ accessToken: string; refreshToken: string; principal: string }>('/auth/register', {
        method: 'POST',
        auth: false,
        body: JSON.stringify({ ...form, confirmPassword: confirm, termsAccepted: 'true' }),
      });
      tokenStore.set(res.accessToken, res.refreshToken);
      await refresh();
      router.push(res.principal === 'instructor' ? '/dashboard/instructor' : '/dashboard');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Registration failed');
    } finally {
      setBusy(false);
    }
  };

  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const upgrade = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await api<{ accessToken: string; refreshToken: string }>('/auth/become-instructor', { method: 'POST' });
      tokenStore.set(res.accessToken, res.refreshToken);
      await refresh();
      router.push('/dashboard/instructor');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not upgrade your account');
    } finally {
      setBusy(false);
    }
  };

  // Signed in already: an existing student upgrades instead of signing up again
  // (a new sign-up with the same email would fail as "already registered").
  if (user && form.role === 'instructor') {
    const isStudent = user.principal === 'student';
    return (
      <AuthShell>
        <div className="space-y-1">
          <h1 className="font-display text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
            {isStudent ? 'Become an instructor' : 'You are already signed in'}
          </h1>
          <p className="text-[15px] leading-relaxed text-muted">
            {isStudent
              ? `Signed in as ${user.email}. Upgrade this account to start teaching. Your courses and progress stay as they are; an admin reviews new instructors.`
              : `Signed in as ${user.email}.`}
          </p>
        </div>
        {error && <p role="alert" className="mt-6 rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-500">{error}</p>}
        {isStudent ? (
          <button onClick={upgrade} disabled={busy} className="btn-primary mt-6 w-full rounded-xl py-3.5 text-[15px] disabled:opacity-60">
            {busy ? 'Upgrading…' : (<>Upgrade to instructor <ArrowRight className="h-4 w-4" /></>)}
          </button>
        ) : (
          <Link
            href={user.principal === 'instructor' ? '/dashboard/instructor' : '/dashboard'}
            className="btn-primary mt-6 w-full justify-center rounded-xl py-3.5 text-[15px]"
          >
            Go to your dashboard <ArrowRight className="h-4 w-4" />
          </Link>
        )}
      </AuthShell>
    );
  }

  return (
    <AuthShell wide>
      <div className="space-y-1">
        <h1 className="font-display text-3xl font-semibold tracking-tight text-ink sm:text-4xl">Create your account</h1>
        <p className="text-[15px] leading-relaxed text-muted">
          {form.role === 'instructor'
            ? `Teach on ${branding?.name ?? 'EduCore'}. An admin reviews new instructors before their courses go live.`
            : `Start learning on ${branding?.name ?? 'EduCore'} today.`}
        </p>
      </div>

      <div className="mt-6 grid grid-cols-2 gap-1 rounded-xl border border-line bg-surface p-1" role="radiogroup" aria-label="Account type">
        {(['student', 'instructor'] as const).map((r) => (
          <button
            key={r}
            type="button"
            role="radio"
            aria-checked={form.role === r}
            onClick={() => set('role', r)}
            className={`rounded-lg py-2.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-offset-2 ${
              form.role === r ? 'bg-brand text-white shadow-sm' : 'text-ink/70 hover:bg-card hover:text-ink'
            }`}
          >
            {r === 'student' ? 'Learn' : 'Teach'}
          </button>
        ))}
      </div>

      <form onSubmit={submit} className="mt-5 grid gap-x-5 gap-y-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label htmlFor="name" className="label">Full name</label>
          <div className="relative">
            <User className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
            <input
              id="name"
              required
              autoComplete="name"
              placeholder="John Doe"
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              className="input pl-11"
            />
          </div>
        </div>

        <div>
          <label htmlFor="email" className="label">Email address</label>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              placeholder="name@example.com"
              value={form.email}
              onChange={(e) => set('email', e.target.value)}
              className="input pl-11"
            />
          </div>
        </div>

        <div>
          <label htmlFor="phone" className="label">Phone number</label>
          <div className="relative">
            <input
              id="phone"
              type="tel"
              required
              autoComplete="tel"
              placeholder="+91 98765 43210"
              value={form.phone}
              onChange={(e) => set('phone', e.target.value)}
              className="input"
            />
          </div>
        </div>

        <div>
          <label htmlFor="password" className="label">Password</label>
          <div className="relative">
            <Lock className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
            <input
              id="password"
              type={showPw ? 'text' : 'password'}
              required
              minLength={8}
              autoComplete="new-password"
              placeholder="At least 8 characters"
              value={form.password}
              onChange={(e) => set('password', e.target.value)}
              className="input pl-11 pr-11"
            />
            <button
              type="button"
              onClick={() => setShowPw((s) => !s)}
              aria-label={showPw ? 'Hide password' : 'Show password'}
              className="absolute right-4 top-1/2 -translate-y-1/2 text-muted transition hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 rounded"
            >
              {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <div>
          <label htmlFor="confirm" className="label">Confirm password</label>
          <div className="relative">
            <Lock className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
            <input
              id="confirm"
              type={showPw ? 'text' : 'password'}
              required
              minLength={8}
              autoComplete="new-password"
              placeholder="Repeat your password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className="input pl-11"
            />
          </div>
        </div>

        <label htmlFor="terms" className="flex cursor-pointer items-start gap-2 text-sm text-muted sm:col-span-2">
          <input
            id="terms"
            type="checkbox"
            required
            checked={terms}
            onChange={(e) => setTerms(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-line accent-brand focus-visible:ring-2 focus-visible:ring-brand/40"
          />
          <span>I agree to the Terms of Service and Privacy Policy.</span>
        </label>

        {error && <p role="alert" className="rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-500 sm:col-span-2">{error}</p>}

        <button type="submit" disabled={busy} className="btn-primary w-full rounded-xl py-3.5 text-[15px] disabled:opacity-60 sm:col-span-2">
          {busy ? 'Creating…' : (<>{form.role === 'instructor' ? 'Create instructor account' : 'Create account'} <ArrowRight className="h-4 w-4" /></>)}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-muted">
        Already have an account?{' '}
        <Link href="/login" className="font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 rounded">
          Log in
        </Link>
      </p>

      <SecureBadges />
    </AuthShell>
  );
}
