import './globals.css';
import type { Metadata, Viewport } from 'next';
import { Inter, Source_Serif_4 } from 'next/font/google';
import { cookies, headers } from 'next/headers';
import { Providers } from '@/lib/providers';
import { Chrome, type Announcement } from '@/components/chrome';
import type { Branding } from '@/lib/types';
import { API_INTERNAL_BASE } from '@/lib/api';

const DEV_TENANT_COOKIE = 'educore.devTenant';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

const serifDisplay = Source_Serif_4({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  style: ['normal', 'italic'],
  variable: '--font-display',
  display: 'swap',
});

const DEFAULT_BRANDING: Branding = {
  name: 'EduCore',
  logo: '/logo/logo.svg',
  favicon: '/brand/favicon.ico',
  primaryColor: '#4f46e5',
  secondaryColor: '#0ea5e9',
  currency: 'INR',
  commissionRate: 20,
};

/**
 * The public hostname this request was made against. Prefer the proxy-forwarded
 * host (nginx / Cloudflare / Next's own rewrite) because `Host` is often
 * rewritten to the internal upstream, which would resolve every tenant to the
 * platform brand.
 */
function requestHost(): string | undefined {
  const value = headers().get('x-forwarded-host') ?? headers().get('host');
  return value?.split(',')[0].trim().split(':')[0] || undefined;
}

/**
 * Resolves branding for whichever tenant this request's host belongs to —
 * folded into the fetch URL itself (not just a header) because Next's fetch
 * Data Cache keys on the URL, not headers. A plain `${base}/branding` here
 * would let one tenant's cached response leak to another tenant's visitors
 * for the 60s revalidate window. This intentionally makes the root layout
 * dynamic (per-request), which is required for real per-host branding
 * rather than a build-time-static default.
 */
async function getBranding(): Promise<Branding> {
  try {
    const base = API_INTERNAL_BASE;
    const devTenant = cookies().get(DEV_TENANT_COOKIE)?.value;
    const host = requestHost();
    const params = new URLSearchParams();
    if (devTenant) params.set('devTenant', devTenant);
    else if (host) params.set('host', host);
    const qs = params.toString();
    const res = await fetch(`${base}/branding${qs ? `?${qs}` : ''}`, { next: { revalidate: 60 } });
    if (!res.ok) return DEFAULT_BRANDING;
    const data = await res.json();
    return {
      name: data.name || DEFAULT_BRANDING.name,
      logo: data.logo || DEFAULT_BRANDING.logo,
      favicon: data.favicon || DEFAULT_BRANDING.favicon,
      primaryColor: data.primaryColor || DEFAULT_BRANDING.primaryColor,
      secondaryColor: data.secondaryColor || DEFAULT_BRANDING.secondaryColor,
      currency: data.currency || DEFAULT_BRANDING.currency,
      commissionRate: data.commissionRate ?? DEFAULT_BRANDING.commissionRate,
    };
  } catch {
    return DEFAULT_BRANDING;
  }
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
};

export async function generateMetadata(): Promise<Metadata> {
  const branding = await getBranding();
  return {
    title: { default: `${branding.name} — Learn without limits`, template: `%s · ${branding.name}` },
    description: `${branding.name} is an online learning marketplace. Explore courses taught by expert instructors.`,
    // Favicon is white-label too — pulled from the admin-set branding.
    icons: branding.favicon ? { icon: branding.favicon } : undefined,
  };
}

/**
 * Promotional strip copy, resolved per host the same way as branding (the
 * query string carries the tenant because Next's fetch cache keys on the URL,
 * not headers). Fails soft to "no banner" so a CMS hiccup can never take the
 * storefront down.
 */
async function getAnnouncement(): Promise<Announcement> {
  const fallback: Announcement = {
    enabled: false,
    message: '',
    linkText: '',
    linkUrl: '',
    tone: 'brand',
  };
  try {
    const base = API_INTERNAL_BASE;
    const devTenant = cookies().get(DEV_TENANT_COOKIE)?.value;
    const host = requestHost();
    const params = new URLSearchParams();
    if (devTenant) params.set('devTenant', devTenant);
    else if (host) params.set('host', host);
    const qs = params.toString();
    const res = await fetch(`${base}/announcement${qs ? `?${qs}` : ''}`, {
      next: { revalidate: 60 },
    });
    if (!res.ok) return fallback;
    return { ...fallback, ...(await res.json()) };
  } catch {
    return fallback;
  }
}

function hexToRgb(hex: string): string {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const branding = await getBranding();
  const announcement = await getAnnouncement();
  const primaryRgb = hexToRgb(branding.primaryColor);
  const secondaryRgb = hexToRgb(branding.secondaryColor);
  return (
    <html
      lang="en"
      className={`${inter.variable} ${serifDisplay.variable}`}
      style={{ '--brand-primary': primaryRgb, '--brand-secondary': secondaryRgb } as React.CSSProperties}
    >
      <body className="font-sans">
        <Providers branding={branding}>
          <Chrome announcement={announcement}>{children}</Chrome>
        </Providers>
      </body>
    </html>
  );
}
