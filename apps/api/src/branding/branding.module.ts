import { BadRequestException, Body, Controller, Get, Inject, Injectable, Module, Param, ParseIntPipe, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { DEV_TENANT_HEADER } from '../common/tenant-context';
import { ConfigService } from '@nestjs/config';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsHexColor, IsInt, IsNumber, IsOptional, IsString, ValidateNested,
} from 'class-validator';
import { ApiTags } from '@nestjs/swagger';
import { PrismaClient } from '@prisma/client';
import { RAW_PRISMA } from '../prisma/prisma.module';
import { CurrentUser, Public, Roles, SuperAdmin } from '../common/decorators';
import { Principal } from '../common/enums';

export interface Branding {
  name: string;
  logo: string;
  favicon: string;
  primaryColor: string;
  secondaryColor: string;
  currency: string;
  commissionRate: number;
}

/** One tier of the storefront's pricing table. When `planId` links it to a
 * DB Plan, name/price/currency always sync from that plan (see syncPlans). */
export interface LandingPlan {
  planId?: number | null;
  name: string;
  tagline: string;
  price: number;
  currency: string;
  period: string;
  features: string[];
  ctaLabel: string;
  ctaHref: string;
  highlight: boolean;
}

export const DEFAULT_LANDING_PLANS: LandingPlan[] = [
  {
    name: 'Starter',
    tagline: 'Dip your toes in the catalogue',
    price: 0,
    currency: 'INR',
    period: 'forever',
    features: ['Free preview lessons', 'Course catalogue browsing', 'Community discussions'],
    ctaLabel: 'Start learning',
    ctaHref: '/login?next=/courses',
    highlight: false,
  },
  {
    name: 'Pro',
    tagline: 'The full library, at your pace',
    price: 2999,
    currency: 'INR',
    period: 'per year',
    features: ['Every course, unlocked', 'Downloadable resources & projects', 'Certificates on completion', 'Priority Q&A with instructors'],
    ctaLabel: 'Go Pro',
    ctaHref: '/login?next=/courses',
    highlight: true,
  },
  {
    name: 'Team',
    tagline: 'Upskill a whole team',
    price: 9999,
    currency: 'INR',
    period: 'per year',
    features: ['Everything in Pro', 'Seats for your whole team', 'Team progress dashboard', 'Dedicated onboarding'],
    ctaLabel: 'Talk to us',
    ctaHref: '/login?next=/contact',
    highlight: false,
  },
];

const PLANS_SETTING_KEY = 'landing.plans';
/** JSON array holding the one plan id the Superadmin chose to show on the homepage. Absent = every active plan. */
const PLAN_SELECTION_KEY = 'landing.planIds';

class PlanSelectionDto {
  // Exactly one plan is featured on the homepage.
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(1) @IsInt({ each: true }) planIds!: number[];
}

class LandingPlanDto {
  @IsOptional() @IsInt() planId?: number | null;
  @IsString() name!: string;
  @IsOptional() @IsString() tagline?: string;
  @IsOptional() @IsNumber() price?: number;
  @IsOptional() @IsString() currency?: string;
  @IsOptional() @IsString() period?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) features?: string[];
  @IsOptional() @IsString() ctaLabel?: string;
  @IsOptional() @IsString() ctaHref?: string;
  @IsOptional() @IsBoolean() highlight?: boolean;
}

class LandingPlansDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => LandingPlanDto) plans!: LandingPlanDto[];
}

class BrandingDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() logo?: string;
  @IsOptional() @IsString() favicon?: string;
  @IsOptional() @IsHexColor() primaryColor?: string;
  @IsOptional() @IsHexColor() secondaryColor?: string;
  @IsOptional() @IsString() currency?: string;
  @IsOptional() @IsString() commissionRate?: string;
}

const SETTING_PREFIX = 'brand.';

/**
 * Legacy branding rows stored absolute upload URLs (e.g.
 * http://localhost:4000/uploads/...), which break on any deployed host —
 * the visitor's browser resolves localhost as their own machine. Uploads are
 * always served by this install, so any absolute URL under /uploads/ is
 * rewritten to the relative form the storefront proxies (next.config.mjs).
 * External image URLs (CDN etc.) are left untouched.
 */
export function normalizeAssetUrl(url: string): string {
  if (!url) return url;
  try {
    const u = new URL(url);
    if (u.pathname.startsWith('/uploads/')) return `${u.pathname}${u.search}${u.hash}`;
  } catch {
    // Not absolute — already relative (or a non-http scheme), keep as-is.
  }
  return url;
}

/**
 * Runtime white-label branding, per tenant. Each tenant Admin overrides
 * their own branding from their dashboard, stored in the `settings` table
 * keyed by `tenantId` (`null` = platform-level fallback, editable by the
 * Superadmin). `GET /branding` returns the merged result — the frontend
 * themes the entire app (name, logo, favicon, colors, currency) from this
 * one response.
 *
 * This service deliberately queries `Setting` through RAW_PRISMA with an
 * always-explicit `tenantId`, rather than the CLS-scoped PrismaService: the
 * scoped client runs UNSCOPED (every tenant's rows) whenever no tenant is
 * resolved for the current request, which is exactly the situation `GET
 * /branding` hits from an unauthenticated visitor on the bare platform
 * domain — that must resolve to the platform defaults (`tenantId: null`),
 * never an arbitrary tenant's branding.
 */
@Injectable()
export class BrandingService {
  constructor(
    private config: ConfigService,
    @Inject(RAW_PRISMA) private raw: PrismaClient,
  ) {}

  /**
   * `devTenantId` (local testing without real DNS) wins if present; else a
   * verified custom domain's host; else the platform (`null`). Note this
   * intentionally does NOT fall back to the ambient CLS tenant — callers
   * that already know their tenant (an authenticated admin editing their own
   * branding) pass it in directly instead.
   */
  private async resolveTenantId(host?: string, devTenantId?: number): Promise<number | null> {
    if (devTenantId != null) return devTenantId;
    if (host) {
      const normalized = host.trim().toLowerCase().split(',')[0].split(':')[0].replace(/\.$/, '');
      // Accept either the apex or the `www.` form so a tenant who registered
      // one but is visited on the other still gets their own branding.
      const variants = normalized.startsWith('www.')
        ? [normalized, normalized.slice(4)]
        : [normalized, `www.${normalized}`];
      const tenant = await this.raw.tenant.findFirst({
        where: { customDomain: { in: variants }, domainStatus: 'verified' },
        select: { id: true },
      });
      if (tenant) return tenant.id;
    }
    return null;
  }

  /** Public wrapper so the controller can resolve a tenant without exposing internals. */
  async resolveTenantIdPublic(host?: string, devTenantId?: number): Promise<number | null> {
    return this.resolveTenantId(host, devTenantId);
  }

  /** Public so an authenticated caller (the admin/branding edit page) can fetch its own current tenant's branding directly, without going through host/dev-tenant guesswork. */
  async getForTenant(tenantId: number | null): Promise<Branding> {
    const defaults = this.config.get<Branding>('brand')!;
    // A tenant must never inherit the platform's brand name as its own default
    // — fall back to the tenant's own name (then a neutral default) instead.
    let tenantName: string | null = null;
    if (tenantId != null) {
      const t = await this.raw.tenant.findUnique({ where: { id: tenantId }, select: { name: true } });
      tenantName = t?.name ?? null;
    }
    const rows = await this.raw.setting.findMany({
      where: { tenantId, key: { startsWith: SETTING_PREFIX } },
    });

    const overrides: Record<string, string> = {};
    for (const r of rows) {
      if (r.key && r.value != null && r.value !== '') {
        overrides[r.key.slice(SETTING_PREFIX.length)] = r.value;
      }
    }

    const primaryColor = overrides.primaryColor || defaults.primaryColor || '#4f46e5';
    const secondaryColor = overrides.secondaryColor || defaults.secondaryColor || '#0ea5e9';

    return {
      name: overrides.name || tenantName || defaults.name || 'EduCore',
      logo: normalizeAssetUrl(overrides.logo || defaults.logo || '/brand/logo.svg'),
      favicon: normalizeAssetUrl(overrides.favicon || defaults.favicon || '/brand/favicon.ico'),
      primaryColor,
      secondaryColor,
      currency: overrides.currency || defaults.currency || 'INR',
      commissionRate:
        overrides.commissionRate != null && overrides.commissionRate !== ''
          ? parseFloat(overrides.commissionRate)
          : defaults.commissionRate || 20,
    };
  }

  get(host?: string, devTenantId?: number): Promise<Branding> {
    return this.resolveTenantId(host, devTenantId).then((tenantId) => this.getForTenant(tenantId));
  }

  async update(tenantId: number | null, dto: BrandingDto): Promise<Branding> {
    const entries = Object.entries(dto).filter(([, v]) => v !== undefined && v !== '');
    for (const [key, value] of entries) {
      // Store asset URLs in the relative form (see normalizeAssetUrl) so a
      // value pasted/saved from an older install can never go absolute again.
      const stored = key === 'logo' || key === 'favicon' ? normalizeAssetUrl(String(value)) : String(value);
      const settingKey = `${SETTING_PREFIX}${key}`;
      const existing = await this.raw.setting.findFirst({ where: { tenantId, key: settingKey } });
      if (existing) {
        await this.raw.setting.update({ where: { id: existing.id }, data: { value: stored } });
      } else {
        await this.raw.setting.create({ data: { tenantId, key: settingKey, value: stored } });
      }
    }
    return this.getForTenant(tenantId);
  }

  /** Restores a single field (or all) to the env default by removing overrides. */
  async reset(tenantId: number | null, field?: string): Promise<Branding> {
    await this.raw.setting.deleteMany({
      where: field ? { tenantId, key: `${SETTING_PREFIX}${field}` } : { tenantId, key: { startsWith: SETTING_PREFIX } },
    });
    return this.getForTenant(tenantId);
  }

  /**
   * Sync landing entries with DB Plans: when an entry links to a plan
   * (by planId, or by name for legacy saved entries), its name, price and
   * currency always come from that plan — editing a plan in Plans is
   * reflected on the storefront immediately, with no landing re-save.
   * Entries with no matching DB plan are returned unchanged.
   */
  private async syncPlans(plans: LandingPlan[]): Promise<LandingPlan[]> {
    if (!plans.length) return plans;
    const ids = [...new Set(plans.map((p) => p.planId).filter((v): v is number => typeof v === 'number'))];
    const names = [...new Set(plans.filter((p) => p.planId == null).map((p) => p.name?.trim()).filter(Boolean) as string[])];
    const or: Array<Record<string, unknown>> = [];
    if (ids.length) or.push({ id: { in: ids } });
    if (names.length) or.push({ name: { in: names } });
    if (!or.length) return plans;
    const rows = await this.raw.plan.findMany({
      where: { OR: or } as never,
      select: { id: true, name: true, priceMonthly: true, currency: true },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const byName = new Map(rows.map((r) => [r.name, r]));
    return plans.map((p) => {
      const db = (p.planId != null ? byId.get(p.planId) : undefined) ?? byName.get(p.name);
      return db
        ? { ...p, planId: db.id, name: db.name, price: db.priceMonthly / 100, currency: db.currency.toUpperCase() }
        : p;
    });
  }

  /**
   * Storefront pricing table — synced from DB Plans. The rows are the active
   * plans (ordered by price); saved landing entries only contribute their
   * presentation (tagline, period, features, CTA, highlight) matched by
   * planId/name. Legacy entries with no DB plan are dropped. If no plans
   * exist yet, the saved/default table is returned as-is.
   */
  async getPlans(tenantId: number | null): Promise<LandingPlan[]> {
    let saved: LandingPlan[] = [];
    const rows = await this.raw.setting.findMany({
      where: { key: PLANS_SETTING_KEY, OR: [{ tenantId }, { tenantId: null }] },
      orderBy: { tenantId: 'desc' },
    });
    for (const row of rows) {
      if (!row.value) continue;
      try {
        const parsed = JSON.parse(row.value);
        if (Array.isArray(parsed) && parsed.length) {
          const mapped = parsed.map((p: Partial<LandingPlan>) => ({
            planId: typeof p.planId === 'number' ? p.planId : null,
            name: String(p.name ?? 'Plan'),
            tagline: String(p.tagline ?? ''),
            price: Number(p.price ?? 0),
            currency: String(p.currency ?? 'INR'),
            period: String(p.period ?? ''),
            features: Array.isArray(p.features) ? p.features.map(String) : [],
            ctaLabel: String(p.ctaLabel ?? 'Get started'),
            ctaHref: String(p.ctaHref ?? '/courses'),
            highlight: Boolean(p.highlight),
          }));
          saved = await this.syncPlans(mapped);
          break;
        }
      } catch {
        // Malformed override — fall through to the next source.
      }
    }
    if (!saved.length) {
      saved = await this.syncPlans(DEFAULT_LANDING_PLANS.map((p) => ({ ...p })));
    }

    const selected = await this.getPlanSelection(tenantId);
    const dbPlans = await this.raw.plan.findMany({
      where: selected ? { isActive: true, id: { in: selected } } : { isActive: true },
      orderBy: { priceMonthly: 'asc' },
    });
    // An explicit selection is authoritative — choosing no plans hides the table.
    if (selected) {
      if (!dbPlans.length) return [];
    } else if (!dbPlans.length) {
      return saved;
    }

    const byPlanId = new Map(saved.filter((p) => p.planId != null).map((p) => [p.planId as number, p]));
    const byName = new Map(saved.map((p) => [p.name, p]));
    return dbPlans.map((db) => {
      const pres = byPlanId.get(db.id) ?? byName.get(db.name);
      const dbFeatures = Array.isArray(db.features) ? db.features.map(String) : [];
      return {
        planId: db.id,
        name: db.name,
        tagline: pres?.tagline ?? '',
        price: db.priceMonthly / 100,
        currency: db.currency.toUpperCase(),
        // The price is always the plan's monthly price, so the period must match it.
        period: 'per month',
        features: pres?.features?.length ? pres.features : dbFeatures,
        ctaLabel: pres?.ctaLabel || 'Get started',
        ctaHref: pres?.ctaHref || '/courses',
        // A lone featured plan has nothing to be "most popular" against.
        highlight: dbPlans.length > 1 && Boolean(pres?.highlight),
      };
    });
  }

  /** The saved homepage plan selection, or null when none was saved (= show every active plan). */
  async getPlanSelection(tenantId: number | null): Promise<number[] | null> {
    const row = await this.raw.setting.findFirst({ where: { tenantId, key: PLAN_SELECTION_KEY } });
    if (!row?.value) return null;
    try {
      const parsed = JSON.parse(row.value);
      return Array.isArray(parsed) ? parsed.filter((v): v is number => Number.isInteger(v)) : null;
    } catch {
      return null;
    }
  }

  async updatePlanSelection(tenantId: number | null, planIds: number[]): Promise<number[]> {
    const ids = [...new Set(planIds)];
    if (ids.length) {
      // Only an active plan can be featured — an inactive one would leave the homepage table empty.
      const found = await this.raw.plan.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true } });
      const foundIds = new Set(found.map((f) => f.id));
      const missing = ids.filter((id) => !foundIds.has(id));
      if (missing.length) throw new BadRequestException(`Unknown or inactive plan id(s): ${missing.join(', ')}`);
    }
    const value = JSON.stringify(ids);
    const existing = await this.raw.setting.findFirst({ where: { tenantId, key: PLAN_SELECTION_KEY } });
    if (existing) {
      await this.raw.setting.update({ where: { id: existing.id }, data: { value } });
    } else {
      await this.raw.setting.create({ data: { tenantId, key: PLAN_SELECTION_KEY, value } });
    }
    return ids;
  }

  async updatePlans(tenantId: number | null, plans: LandingPlanDto[]): Promise<LandingPlan[]> {
    // A planId that doesn't exist in Plans is a client bug — reject it
    // instead of silently storing a stale copy.
    const requestedIds = [...new Set(plans.map((p) => p.planId).filter((v): v is number => typeof v === 'number'))];
    if (requestedIds.length) {
      const found = await this.raw.plan.findMany({ where: { id: { in: requestedIds } }, select: { id: true } });
      const foundIds = new Set(found.map((f) => f.id));
      const missing = requestedIds.filter((id) => !foundIds.has(id));
      if (missing.length) throw new BadRequestException(`Unknown plan id(s): ${missing.join(', ')}`);
    }
    const cleaned = await this.syncPlans(plans.map((p) => ({
      planId: p.planId ?? null,
      name: p.name.trim(),
      tagline: p.tagline?.trim() ?? '',
      price: Number(p.price ?? 0),
      currency: p.currency ?? 'INR',
      period: p.period?.trim() ?? '',
      features: (p.features ?? []).map((f) => f.trim()).filter(Boolean),
      ctaLabel: p.ctaLabel?.trim() || 'Get started',
      ctaHref: p.ctaHref?.trim() || '/courses',
      highlight: Boolean(p.highlight),
    })));
    const value = JSON.stringify(cleaned);
    const existing = await this.raw.setting.findFirst({ where: { tenantId, key: PLANS_SETTING_KEY } });
    if (existing) {
      await this.raw.setting.update({ where: { id: existing.id }, data: { value } });
    } else {
      await this.raw.setting.create({ data: { tenantId, key: PLANS_SETTING_KEY, value } });
    }
    return this.getPlans(tenantId);
  }
}

@ApiTags('branding')
@Controller()
export class BrandingController {
  constructor(private branding: BrandingService) {}

  @Public()
  @Get('branding')
  get(@Query('host') host?: string, @Query('devTenant') devTenant?: string) {
    const devTenantId = devTenant ? Number(devTenant) : undefined;
    return this.branding.get(host, Number.isFinite(devTenantId as number) ? devTenantId : undefined);
  }

  // Self-service: any tenant Admin views/edits their own branding
  // (auto-scoped by the tenantId their JWT carries); the platform Superadmin
  // (tenantId null) views/edits the platform-level fallback the same way.
  @Roles(Principal.ADMIN)
  @Get('admin/branding')
  getMine(@CurrentUser('tenantId') tenantId: number | null) {
    return this.branding.getForTenant(tenantId ?? null);
  }

  @Roles(Principal.ADMIN)
  @Put('admin/branding')
  update(@CurrentUser('tenantId') tenantId: number | null, @Body() dto: BrandingDto) {
    return this.branding.update(tenantId ?? null, dto);
  }

  @Roles(Principal.ADMIN)
  @Put('admin/branding/reset')
  reset(@CurrentUser('tenantId') tenantId: number | null) {
    return this.branding.reset(tenantId ?? null);
  }

  // ── Storefront pricing table (landing page) ──────────────

  @Public()
  @Get('landing/plans')
  async plans(
    @Req() req: Request,
    @Query('host') host?: string,
    @Query('devTenant') devTenant?: string,
  ) {
    // The browser sends its site as X-Tenant-Domain / X-Tenant-Id (resolved
    // into req.tenantHost by TenantResolutionMiddleware); ?host= / ?devTenant=
    // are for server-side callers.
    const devRaw = devTenant ?? (req.headers[DEV_TENANT_HEADER] as string | undefined);
    const devTenantId = devRaw ? Number(devRaw) : undefined;
    const tenantId =
      req.tenantHost?.id ??
      (await this.branding.resolveTenantIdPublic(
        host,
        Number.isFinite(devTenantId as number) ? devTenantId : undefined,
      ));
    // These are the platform's workspace plans (what a tenant pays the
    // platform). They are marketed on the platform's own homepage only — a
    // tenant's storefront serves learners, who buy courses, not these plans.
    if (tenantId != null) return [];
    return this.branding.getPlans(null);
  }

  @Roles(Principal.ADMIN)
  @Get('admin/landing/plans')
  myPlans(@CurrentUser('tenantId') tenantId: number | null) {
    return this.branding.getPlans(tenantId ?? null);
  }

  // Which plans the platform homepage pricing table shows (Superadmin).
  @Roles(Principal.ADMIN)
  @SuperAdmin()
  @Get('admin/landing/plan-selection')
  async planSelection() {
    return { planIds: await this.branding.getPlanSelection(null) };
  }

  @Roles(Principal.ADMIN)
  @SuperAdmin()
  @Put('admin/landing/plan-selection')
  async savePlanSelection(@Body() dto: PlanSelectionDto) {
    return { planIds: await this.branding.updatePlanSelection(null, dto.planIds) };
  }

  @Roles(Principal.ADMIN)
  @Put('admin/landing/plans')
  savePlans(@CurrentUser('tenantId') tenantId: number | null, @Body() dto: LandingPlansDto) {
    return this.branding.updatePlans(tenantId ?? null, dto.plans);
  }
}

/**
 * Lets the platform Superadmin view/edit any tenant admin's white-label
 * branding on their behalf (from tenant detail / admin-user pages),
 * mirroring SuperAdminDomainsController in domains.module.ts.
 */
@ApiTags('branding')
@Controller('admin/tenants/:tenantId/branding')
@Roles(Principal.ADMIN)
@SuperAdmin()
export class SuperAdminBrandingController {
  constructor(private branding: BrandingService) {}

  @Get()
  get(@Param('tenantId', ParseIntPipe) tenantId: number) {
    return this.branding.getForTenant(tenantId);
  }

  @Put()
  update(@Param('tenantId', ParseIntPipe) tenantId: number, @Body() dto: BrandingDto) {
    return this.branding.update(tenantId, dto);
  }

  @Put('reset')
  reset(@Param('tenantId', ParseIntPipe) tenantId: number) {
    return this.branding.reset(tenantId);
  }
}

@Module({
  providers: [BrandingService],
  controllers: [BrandingController, SuperAdminBrandingController],
})
export class BrandingModule {}
