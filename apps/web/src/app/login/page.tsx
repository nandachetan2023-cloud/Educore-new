'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowRight, ChevronDown, Eye, EyeOff, KeyRound, Lock, Mail, Smartphone } from 'lucide-react';

import { api, tokenStore, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/providers';
import { AuthShell, SecureBadges, SocialButtons } from '@/components/auth-panel';

function LoginInner() {
  const router = useRouter();
  const params = useSearchParams();
  const { refresh } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [remember, setRemember] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [showPhone, setShowPhone] = useState(false);
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpDevCode, setOtpDevCode] = useState<string | null>(null);

  const oauthError = params.get('error');
  const oauthErrorMessage =
    oauthError === 'oauth_denied'
      ? 'Social sign-in was cancelled — please try again or use email.'
      : oauthError === 'saml_unavailable'
        ? 'Single sign-on is not configured for this workspace.'
        : oauthError === 'saml_failed'
          ? 'Single sign-on failed — please try again or use email.'
          : oauthError
            ? 'Social sign-in failed — please try again or use email.'
            : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (challengeToken) {
        const res = await api<{ accessToken: string; refreshToken: string; principal: string }>('/auth/2fa/verify', {
          method: 'POST',
          auth: false,
          body: JSON.stringify({ challengeToken, code: twoFactorCode }),
        });
        tokenStore.set(res.accessToken, res.refreshToken, remember);
        await refresh();
        const next = params.get('next');
        router.push(next ?? (res.principal === 'admin' ? '/dashboard/admin' : res.principal === 'instructor' ? '/dashboard/instructor' : '/dashboard'));
        return;
      }
      const path = isAdmin ? '/auth/admin/login' : '/auth/login';
      const res = await api<{ accessToken?: string; refreshToken?: string; principal?: string; requiresTwoFactor?: boolean; challengeToken?: string }>(path, {
        method: 'POST',
        auth: false,
        body: JSON.stringify({ email, password, rememberMe: remember }),
      });
      if (res.requiresTwoFactor && res.challengeToken) {
        setChallengeToken(res.challengeToken);
        setTwoFactorCode('');
        setError(null);
        return;
      }
      if (!res.accessToken || !res.refreshToken) throw new Error('Login failed');
      tokenStore.set(res.accessToken, res.refreshToken, remember);
      await refresh();
      const next = params.get('next');
      router.push(next ?? (res.principal === 'admin' ? '/dashboard/admin' : res.principal === 'instructor' ? '/dashboard/instructor' : '/dashboard'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Login failed');
    } finally {
      setBusy(false);
    }
  };

  const sendOtp = async () => {
    setOtpBusy(true);
    setError(null);
    try {
      const res = await api<{ ok: boolean; devCode?: string }>('/auth/otp/send', { method: 'POST', auth: false, body: JSON.stringify({ phone }) });
      setOtpSent(true);
      setOtpDevCode(res.devCode ?? null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to send OTP');
    } finally {
      setOtpBusy(false);
    }
  };
  const verifyOtp = async () => {
    setOtpBusy(true);
    setError(null);
    try {
      const res = await api<{ accessToken: string; refreshToken: string; principal: string }>('/auth/otp/verify', { method: 'POST', auth: false, body: JSON.stringify({ phone, code: otp }) });
      tokenStore.set(res.accessToken, res.refreshToken, remember);
      await refresh();
      const next = params.get('next');
      router.push(next ?? (res.principal === 'admin' ? '/dashboard/admin' : res.principal === 'instructor' ? '/dashboard/instructor' : '/dashboard'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Invalid OTP');
    } finally {
      setOtpBusy(false);
    }
  };

  return (
    <AuthShell>
      <div className="space-y-2">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand text-white shadow-sm">
            <KeyRound className="h-5 w-5" aria-hidden />
          </span>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-ink sm:text-4xl">Welcome back</h1>
        </div>
        <p className="text-[15px] leading-relaxed text-muted">Sign in to continue your learning journey.</p>
      </div>

      <div className="mt-6">
        <SocialButtons />
      </div>

      <form onSubmit={submit} className="mt-6 space-y-5">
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
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="input pl-11"
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="password" className="label !mb-0">Password</label>
            <Link href="/forgot-password" className="text-[13px] font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 rounded">
              Forgot password?
            </Link>
          </div>
          <div className="relative mt-1.5">
            <Lock className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
            <input
              id="password"
              type={showPw ? 'text' : 'password'}
              required
              autoComplete="current-password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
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

        {challengeToken && (
          <div className="space-y-2 rounded-xl border border-line bg-surface p-4">
            <label htmlFor="twoFactor" className="label">Authenticator code</label>
            <div className="relative">
              <KeyRound className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
              <input
                id="twoFactor"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                required
                placeholder="123456"
                value={twoFactorCode}
                onChange={(e) => setTwoFactorCode(e.target.value)}
                className="input pl-11"
                autoComplete="one-time-code"
              />
            </div>
            <button
              type="button"
              onClick={() => { setChallengeToken(null); setTwoFactorCode(''); }}
              className="text-xs font-medium text-muted underline-offset-2 transition hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 rounded"
            >
              Use a different account
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <label htmlFor="remember" className="flex cursor-pointer items-center gap-2 text-muted">
            <input
              id="remember"
              type="checkbox"
              checked={remember}
              disabled={Boolean(challengeToken)}
              onChange={(e) => setRemember(e.target.checked)}
              className="h-4 w-4 rounded border-line accent-brand focus-visible:ring-2 focus-visible:ring-brand/40"
            />
            Remember me
          </label>
          <label htmlFor="admin" className="flex cursor-pointer items-center gap-2 text-muted">
            <input
              id="admin"
              type="checkbox"
              checked={isAdmin}
              onChange={(e) => setIsAdmin(e.target.checked)}
              className="h-4 w-4 rounded border-line accent-brand focus-visible:ring-2 focus-visible:ring-brand/40"
            />
            Log in as administrator
          </label>
        </div>

        {oauthErrorMessage && <p role="alert" className="rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-500">{oauthErrorMessage}</p>}
        {error && <p role="alert" className="rounded-xl bg-red-500/10 px-4 py-2.5 text-sm text-red-500">{error}</p>}

        <button type="submit" disabled={busy} className="btn-primary w-full rounded-xl py-3.5 text-[15px] disabled:opacity-60">
          {busy ? 'Signing in…' : (<>Sign in <ArrowRight className="h-4 w-4" /></>)}
        </button>
      </form>

      <div className="mt-5 overflow-hidden rounded-2xl border border-line bg-surface/60">
        <button
          type="button"
          onClick={() => setShowPhone((s) => !s)}
          aria-expanded={showPhone}
          className="flex w-full items-center justify-between gap-2 px-5 py-3.5 text-left transition hover:text-ink"
        >
          <span className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Smartphone className="h-4 w-4 text-brand" aria-hidden />
            Sign in with phone (OTP)
          </span>
          <ChevronDown className={`h-4 w-4 text-muted transition-transform ${showPhone ? 'rotate-180' : ''}`} aria-hidden />
        </button>
        {showPhone && (
          <div className="border-t border-line px-5 py-4">
            <p className="text-xs leading-relaxed text-muted">We&apos;ll send a one-time code to your number.</p>
            {!otpSent ? (
              <div className="mt-3 space-y-2">
                <label htmlFor="phone" className="label">Phone number</label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id="phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="+91 98765 43210"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="input"
                  />
                  <button
                    type="button"
                    onClick={sendOtp}
                    disabled={otpBusy || !phone.trim()}
                    className="btn-primary w-full shrink-0 rounded-xl px-5 py-2.5 text-sm disabled:opacity-60 sm:w-auto"
                  >
                    {otpBusy ? 'Sending…' : 'Send code'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-3 space-y-3">
                <div>
                  <label htmlFor="otp" className="label">Verification code</label>
                  <input
                    id="otp"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="123456"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value)}
                    className="input tracking-[0.3em]"
                  />
                  {otpDevCode && (
                    <p className="mt-1.5 text-xs text-muted">
                      Dev code: <span className="font-mono font-semibold text-ink">{otpDevCode}</span>
                    </p>
                  )}
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <button
                    type="button"
                    onClick={verifyOtp}
                    disabled={otpBusy || !otp.trim()}
                    className="btn-primary flex-1 rounded-xl py-2.5 text-sm disabled:opacity-60"
                  >
                    {otpBusy ? 'Verifying…' : 'Verify code'}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setOtpSent(false); setOtp(''); }}
                    className="btn-ghost rounded-xl px-4 py-2.5 text-sm"
                  >
                    Change number
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <p className="mt-6 text-center text-sm text-muted">
        Don&apos;t have an account?{' '}
        <Link href="/register" className="font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 rounded">
          Sign up
        </Link>
      </p>

      <SecureBadges />
    </AuthShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="container-page py-20 text-center text-muted">Loading…</div>}>
      <LoginInner />
    </Suspense>
  );
}