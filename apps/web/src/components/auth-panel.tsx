'use client';

import { Lock, ShieldCheck } from 'lucide-react';
import { useBranding } from '@/lib/providers';

const SIDE_IMG = 'https://images.unsplash.com/photo-1501504905252-473c47e087f8?w=1000&q=80&auto=format&fit=crop';

/** Dark side panel from the reference login/register screens. */
export function AuthSidePanel() {
  const branding = useBranding();
  const name = branding?.name ?? 'EduCore';
  return (
    <div className="relative hidden overflow-hidden bg-[#0a1929] lg:flex lg:flex-col lg:justify-between lg:p-12">
      <div className="absolute inset-0 bg-gradient-to-br from-brand/25 via-transparent to-sky-500/10" aria-hidden />
      <div className="relative z-10 mx-auto w-full max-w-md">
        <div className="overflow-hidden rounded-2xl shadow-2xl">
          <img src={SIDE_IMG} alt="Learners collaborating on a course" className="aspect-[4/3] w-full object-cover" />
        </div>
        <h2 className="mt-10 font-display text-3xl font-semibold leading-tight text-white sm:text-4xl">
          Master new skills with {name}.
        </h2>
        <p className="mt-4 text-base leading-relaxed text-white/70">
          Learn from industry experts and grow your career at your own pace.
        </p>
      </div>
      <div className="relative z-10 mx-auto w-full max-w-md">
        <div className="flex items-center gap-3 text-xs text-white/60">
          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden />
          <span>Secure, verified, and trusted by learners worldwide.</span>
        </div>
      </div>
    </div>
  );
}

export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-screen items-start justify-center bg-surface px-4 py-8 lg:items-center">
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-brand/5 via-transparent to-accent/5" aria-hidden />
      <div className="relative mx-auto w-full max-w-5xl">
        <div className="grid rounded-3xl border border-line bg-card shadow-lift lg:max-h-[90vh] lg:grid-cols-2 lg:overflow-hidden">
          <AuthSidePanel />
          <div className="flex items-start justify-center overflow-y-auto px-6 py-8 sm:px-10 lg:items-center lg:px-12">
            <div className="w-full max-w-sm">{children}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function SecureBadges() {
  return (
    <div className="mt-8 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-[11px] font-semibold uppercase tracking-widest text-muted/70">
      <span className="flex items-center gap-1.5"><Lock className="h-3.5 w-3.5" aria-hidden /> Secure SSL</span>
      <span className="h-1 w-1 rounded-full bg-line" aria-hidden />
      <span className="flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Verified Provider</span>
    </div>
  );
}
