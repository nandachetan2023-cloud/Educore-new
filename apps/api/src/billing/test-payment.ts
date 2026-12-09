import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Signed token for the simulated test-payment checkout page. The test page
 * is public, so the token doubles as proof the checkout was issued by the
 * API for this tenant/plan/amount and has not expired. Mock payments are
 * only enabled in development/test (see `mockPaymentsEnabled` config).
 */
export interface TestPaymentPayload {
  tenantId: number;
  planId: number;
  planName: string;
  amountMinor: number;
  currency: string;
  returnTo: string;
  exp: number;
}

export function signTestPayment(secret: string, payload: Omit<TestPaymentPayload, 'exp'>): string {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + 30 * 60 * 1000 })).toString('base64url');
  const sig = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyTestPayment(secret: string, token: string): TestPaymentPayload | null {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TestPaymentPayload;
    if (!payload || typeof payload.tenantId !== 'number' || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}
