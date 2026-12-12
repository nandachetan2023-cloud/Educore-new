/**
 * Base URL for client-side API calls. Defaults to the same origin (`/api`),
 * which `next.config.mjs` rewrites to the backend — so no API host is baked
 * into the browser bundle and no CORS is needed. Set NEXT_PUBLIC_API_URL to
 * call the API directly instead (e.g. dev, or an API on its own domain).
 */
export const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? '/api';

/**
 * Base for server-side (SSR) fetches, which can't use relative URLs.
 * Prefers the server-only API_URL env var (not baked into the browser bundle)
 * so it can point at an internal hostname in Docker/k8s without being exposed
 * to clients. Falls back to NEXT_PUBLIC_API_URL then localhost.
 */
export const API_INTERNAL_BASE = process.env.API_URL
  ? `${process.env.API_URL}/api`
  : (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api');

const BASE = API_BASE;

const TOKEN_KEY = 'educore.accessToken';
const REFRESH_KEY = 'educore.refreshToken';
const DEV_TENANT_COOKIE = 'educore.devTenant';

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

/**
 * Tells the API which tenant this request belongs to. The API's own origin
 * differs from a tenant's custom domain, so it can't infer this from its own
 * Host header — the web app has to say so explicitly. Prefers the
 * `middleware.ts`-set dev cookie (local testing without owning real DNS),
 * falling back to the page's own hostname for real custom domains.
 */
function tenantHeaders(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  const devTenant = readCookie(DEV_TENANT_COOKIE);
  return devTenant ? { 'X-Tenant-Id': devTenant } : { 'X-Tenant-Domain': window.location.hostname };
}

function activeStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  return sessionStorage.getItem(REFRESH_KEY) ? sessionStorage : localStorage;
}

export const tokenStore = {
  get access() {
    return activeStorage()?.getItem(TOKEN_KEY) ?? null;
  },
  get refresh() {
    return activeStorage()?.getItem(REFRESH_KEY) ?? null;
  },
  get persistent() {
    return typeof window !== 'undefined' && localStorage.getItem(REFRESH_KEY) != null;
  },
  /**
   * `persistent` stores the tokens in localStorage (survives browser restarts)
   * instead of sessionStorage. When omitted, keep whatever storage already
   * holds the session; a brand-new session defaults to persistent.
   */
  set(access: string, refresh: string, persistent?: boolean) {
    if (typeof window === 'undefined') return;
    const keep =
      persistent ??
      (localStorage.getItem(REFRESH_KEY) != null || sessionStorage.getItem(REFRESH_KEY) == null);
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(REFRESH_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(REFRESH_KEY);
    const store = keep ? localStorage : sessionStorage;
    store.setItem(TOKEN_KEY, access);
    store.setItem(REFRESH_KEY, refresh);
  },
  clear() {
    if (typeof window === 'undefined') return;
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(REFRESH_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(REFRESH_KEY);
  },
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

// ── Transparent access-token refresh ─────────────────────────────────
// Access tokens live only 15 minutes; without this, every admin console
// page kicks the user back to /login after 15 minutes of use (stored
// refreshToken was never exchanged). On a 401 we swap the refresh token
// for a fresh pair once, then replay the failed request. Auth endpoints
// that must surface their own errors are excluded from the retry.

/** In-flight refresh round-trip shared by all concurrent 401 responses. */
let refreshInFlight: Promise<boolean> | null = null;

async function tryRefresh(): Promise<boolean> {
  const refreshToken = tokenStore.refresh;
  if (!refreshToken) return false;
  // Single flight: N parallel 401s share N-1 no-ops.
  refreshInFlight ??= fetch(`${BASE}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
  })
    .then(async (res) => {
      if (!res.ok) return false;
      const data = (await res.json()) as { accessToken: string; refreshToken?: string };
      if (!data?.accessToken) return false;
      tokenStore.set(data.accessToken, data.refreshToken ?? refreshToken);
      return true;
    })
    .catch(() => false)
    .finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
}

/** Says "this 401 is a real auth problem, do not exchange tokens for it". */
function notRetryable(path: string): boolean {
  return /^\/auth\/(refresh|login|admin\/login|register)\b/.test(path);
}

/** Sends a request; transparently retries once after a successful refresh. */
async function sendWithRetry(path: string, init: RequestInit): Promise<Response> {
  let res = await fetch(`${BASE}${path}`, init);
  if (
    res.status === 401 &&
    typeof window !== 'undefined' &&
    // Refresh tokens can live in sessionStorage (short session) or
    // localStorage (remember me) — honour whichever holds the session.
    tokenStore.refresh &&
    !notRetryable(path) &&
    (await tryRefresh())
  ) {
    const headers = new Headers(init.headers);
    if (tokenStore.access) headers.set('Authorization', `Bearer ${tokenStore.access}`);
    res = await fetch(`${BASE}${path}`, { ...init, headers });
  }
  return res;
}

export async function api<T = unknown>(
  path: string,
  options: RequestInit & { auth?: boolean } = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('Content-Type', 'application/json');
  if (options.auth !== false && tokenStore.access) {
    headers.set('Authorization', `Bearer ${tokenStore.access}`);
  }
  for (const [k, v] of Object.entries(tenantHeaders())) headers.set(k, v);

  const res = await sendWithRetry(path, { ...options, headers, cache: 'no-store' });

  if (!res.ok) {
    let message = res.statusText;
    try {
      const body = await res.json();
      message = Array.isArray(body.message) ? body.message.join(', ') : body.message ?? message;
    } catch {
      /* ignore parse errors */
    }
    throw new ApiError(res.status, message);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

/**
 * Uploads one file to /uploads and returns its public URL. Goes through the
 * same 401 → refresh → replay path as api(), so an upload still works after
 * the 15-minute access token has expired on a page left open.
 */
export async function uploadFile(file: File): Promise<{ url: string }> {
  const headers = new Headers();
  if (tokenStore.access) headers.set('Authorization', `Bearer ${tokenStore.access}`);
  for (const [k, v] of Object.entries(tenantHeaders())) headers.set(k, v);
  // A FormData body is re-sendable, so the retry after a refresh works.
  const body = new FormData();
  body.append('file', file);
  const res = await sendWithRetry('/uploads', { method: 'POST', headers, body, cache: 'no-store' });
  if (!res.ok) {
    let message = res.status === 413 ? 'File is too large' : 'Upload failed';
    try {
      const data = await res.json();
      const m = Array.isArray(data.message) ? data.message.join(', ') : data.message;
      if (m) message = m;
    } catch {
      /* ignore parse errors */
    }
    throw new ApiError(res.status, message);
  }
  return res.json() as Promise<{ url: string }>;
}

/** Fetches a binary endpoint (e.g. a PDF) with auth and triggers a download. */
export async function downloadFile(path: string, filename: string): Promise<void> {
  const headers = new Headers();
  if (tokenStore.access) headers.set('Authorization', `Bearer ${tokenStore.access}`);
  for (const [k, v] of Object.entries(tenantHeaders())) headers.set(k, v);
  const res = await sendWithRetry(path, { headers });
  if (!res.ok) {
    let message = res.statusText;
    try {
      const body = await res.json();
      message = body.message ?? message;
    } catch {
      /* binary or empty body */
    }
    throw new ApiError(res.status, message);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
