import { Inject, Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import NodeCache from 'node-cache';
import { RAW_PRISMA } from '../prisma/prisma.module';

declare module 'express' {
  interface Request {
    /** Set by this middleware when the request's host resolves to a tenant's custom domain. */
    tenantHost?: { id: number };
  }
}

/**
 * Resolves `req.tenantHost` from the request's domain, for `@Public()`
 * routes hit before any JWT exists (course catalog browsing, `GET
 * /branding`) — read by `ClsModule`'s interceptor setup in `app.module.ts`,
 * which prioritizes it below an authenticated principal's own `tenantId`
 * but above the dev-only `X-Tenant-Id` header.
 *
 * Only `verified` domains are trusted here — a tenant merely *setting*
 * `customDomain` (via `DomainsModule`) must not let it start receiving
 * another tenant's traffic before DNS ownership is proven.
 *
 * Runs as Express middleware (registered in `AppModule.configure()`),
 * before Nest guards, so `req.tenantHost` is available by the time the CLS
 * interceptor and `TenantActiveGuard` run.
 */
@Injectable()
export class TenantResolutionMiddleware implements NestMiddleware {
  // Domain->tenant lookups happen on every public request (catalog pages,
  // branding); a short cache avoids a DB round-trip per request for what's
  // otherwise static data. Mirrors TenantStatusCache's 30s tradeoff.
  private cache = new NodeCache({ stdTTL: 30 });

  constructor(@Inject(RAW_PRISMA) private raw: PrismaClient) {}

  async use(req: Request, _res: Response, next: NextFunction) {
    // The browser sends `X-Tenant-Domain` (see apps/web/src/lib/api.ts); a
    // reverse proxy / Next rewrite sends `X-Forwarded-Host`; `req.hostname` is
    // the last resort. Try each because `Host` is frequently rewritten to the
    // internal upstream, which would otherwise leave every tenant on the
    // platform default. Any candidate must still match a *verified* custom
    // domain, and an authenticated user's own tenant always wins in the CLS
    // setup, so trusting these headers (even in production) cannot expose
    // another tenant's private data.
    const candidates = [
      req.headers['x-tenant-domain'] as string | undefined,
      req.headers['x-forwarded-host'] as string | undefined,
      req.hostname,
    ]
      .map((value) => this.normalizeHost(value))
      .filter((value): value is string => !!value);

    for (const host of Array.from(new Set(candidates))) {
      let tenant = this.cache.get<{ id: number } | null>(host);
      if (tenant === undefined) {
        const row = await this.raw.tenant.findFirst({
          where: { customDomain: host, domainStatus: 'verified' },
          select: { id: true },
        });
        tenant = row ?? null;
        this.cache.set(host, tenant);
      }
      if (tenant) {
        req.tenantHost = tenant;
        break;
      }
    }
    next();
  }

  /** `sub.example.com:3004, proxy` -> `sub.example.com`. */
  private normalizeHost(value?: string | null): string | undefined {
    if (!value) return undefined;
    const first = value.split(',')[0].trim().toLowerCase();
    const host = first.split(':')[0].replace(/\.$/, '');
    return host || undefined;
  }
}
