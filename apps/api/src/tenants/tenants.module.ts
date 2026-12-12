import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Injectable,
  Inject,
  Module,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { IsEmail, IsInt, IsNotEmpty, IsOptional, IsString, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { randomBytes } from 'crypto';
import * as argon2 from 'argon2';
import { PrismaClient } from '@prisma/client';
import slugify from 'slugify';
import { RAW_PRISMA } from '../prisma/prisma.module';
import { Roles, SuperAdmin } from '../common/decorators';
import { Principal } from '../common/enums';
import { TenantStatusCache } from '../common/tenant-status-cache.service';
import { AuditService } from '../audit/audit.service';
import { StripeBillingService } from '../billing/stripe-billing.service';
import { signTestPayment } from '../billing/test-payment';

const slug = (t: string) => slugify(t, { lower: true, strict: true });

/** Zero-filled array of ISO day strings, oldest first, ending today. */
function lastNDays(n: number): string[] {
  const days: string[] = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

/** % change; 0→positive reads as +100%, 0→0 as 0%. */
function pctChange(curr: number, prev: number): number {
  if (prev === 0) return curr > 0 ? 100 : 0;
  return ((curr - prev) / prev) * 100;
}

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
// Admin login matches emails case-insensitively; store them lowercase.
const normalizeEmail = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);

class CreateTenantDto {
  @Transform(trim) @IsString() @IsNotEmpty({ message: 'Workspace name is required' }) tenantName!: string;
  @Transform(trim) @IsString() @IsNotEmpty({ message: 'Owner name is required' }) adminName!: string;
  @Transform(normalizeEmail) @IsEmail({}, { message: 'Enter a valid owner email' }) adminEmail!: string;
  @IsString() @MinLength(8, { message: 'Owner password must be at least 8 characters' }) adminPassword!: string;
  @IsInt() planId!: number;
  @Transform(trim) @IsOptional() @IsString() slug?: string;
}

class UpdateTenantDto {
  @IsOptional() @IsString() tenantName?: string;
  @IsOptional() @IsString() slug?: string;
  @IsOptional() @IsInt() planId?: number;
}

const TENANT_INCLUDE = {
  owner: { select: { id: true, name: true, email: true } },
  subscription: { include: { plan: true } },
} as const;

/**
 * Superadmin-only: creates/lists/suspends tenants. Uses RAW_PRISMA
 * deliberately throughout — every method here reads or writes across
 * tenants by design, so it must bypass the tenant-scoping extension.
 */
@Injectable()
export class TenantsService {
  constructor(
    @Inject(RAW_PRISMA) private raw: PrismaClient,
    private tenantStatusCache: TenantStatusCache,
    private audit: AuditService,
    private config: ConfigService,
    private stripeBilling: StripeBillingService,
  ) {}

  list() {
    return this.raw.tenant.findMany({ include: TENANT_INCLUDE, orderBy: { createdAt: 'desc' } });
  }

  async get(id: number) {
    const tenant = await this.raw.tenant.findUnique({ where: { id }, include: TENANT_INCLUDE });
    if (!tenant) throw new NotFoundException('Tenant not found');
    return tenant;
  }

  async create(dto: CreateTenantDto) {
    const plan = await this.raw.plan.findUnique({ where: { id: dto.planId } });
    if (!plan) throw new BadRequestException('Unknown plan');
    if (!plan.isActive) throw new BadRequestException(`The ${plan.name} plan is inactive. Choose an active plan.`);

    // Case-insensitive, so Jane@Acme.com can't become a second account next to jane@acme.com.
    const existingAdmin = await this.raw.admin.findFirst({
      where: { email: { equals: dto.adminEmail, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existingAdmin) throw new ConflictException('An admin with this email already exists');

    const tenantSlug = await this.pickSlug(dto.slug, dto.tenantName);

    const passwordHash = await argon2.hash(dto.adminPassword);

    // Everything below must read/write through the SAME transaction client
    // (`tx`), not `this.raw` — the transaction hasn't committed yet, so a
    // query on a different connection wouldn't see these rows.
    return this.raw.$transaction(async (tx) => {
      const admin = await tx.admin.create({
        data: { name: dto.adminName, email: dto.adminEmail, password: passwordHash, role: 'admin' },
      });
      const tenant = await tx.tenant.create({
        // Payment is checked during creation: a new workspace starts unpaid
        // (pending_setup / incomplete). On first sign-in its admin opens the
        // setup wizard, picks a payment method and pays; the billing webhook
        // then activates the tenant. Manual plans are activated by the
        // operator via Reactivate once payment is received.
        data: { name: dto.tenantName, slug: tenantSlug, ownerAdminId: admin.id, status: 'pending_setup' },
      });
      await tx.admin.update({ where: { id: admin.id }, data: { tenantId: tenant.id } });
      await tx.subscription.create({ data: { tenantId: tenant.id, planId: plan.id, status: 'incomplete' } });
      return tx.tenant.findUnique({ where: { id: tenant.id }, include: TENANT_INCLUDE });
    }).catch((e: { code?: string; meta?: { target?: unknown } }) => {
      // Two creates racing past the checks above: report the clash, not a 500.
      if (e?.code === 'P2002') {
        const target = String(e.meta?.target ?? '');
        throw new ConflictException(target.includes('email') ? 'An admin with this email already exists' : 'A tenant with this slug already exists');
      }
      throw e;
    });
  }

  /**
   * An explicit slug must be valid and free (else 400/409). A slug derived
   * from the name gets a numeric suffix when taken, and a generated one when
   * the name has no Latin letters (e.g. a Hindi name slugifies to '').
   */
  private async pickSlug(explicit: string | undefined, name: string): Promise<string> {
    if (explicit) {
      const s = slug(explicit);
      if (!s) throw new BadRequestException('The slug must contain letters or numbers');
      if (await this.raw.tenant.findUnique({ where: { slug: s }, select: { id: true } })) {
        throw new ConflictException('A tenant with this slug already exists');
      }
      return s;
    }
    const base = slug(name) || `workspace-${randomBytes(3).toString('hex')}`;
    for (let n = 1; n < 100; n++) {
      const candidate = n === 1 ? base : `${base}-${n}`;
      if (!(await this.raw.tenant.findUnique({ where: { slug: candidate }, select: { id: true } }))) return candidate;
    }
    return `${base}-${randomBytes(3).toString('hex')}`;
  }

  async update(id: number, dto: UpdateTenantDto) {
    const tenant = await this.get(id);

    const name = dto.tenantName?.trim() || undefined;
    const nextSlug = dto.slug?.trim() ? slug(dto.slug) : undefined;
    if (dto.slug?.trim() && !nextSlug) throw new BadRequestException('The slug must contain letters or numbers');

    if (nextSlug && nextSlug !== tenant.slug) {
      const clash = await this.raw.tenant.findUnique({ where: { slug: nextSlug } });
      if (clash) throw new ConflictException('A tenant with this slug already exists');
    }

    let plan: { id: number } | null = null;
    if (dto.planId !== undefined) {
      plan = await this.raw.plan.findUnique({ where: { id: dto.planId }, select: { id: true } });
      if (!plan) throw new BadRequestException('Unknown plan');
    }

    const updated = await this.raw.$transaction(async (tx) => {
      await tx.tenant.update({
        where: { id },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(nextSlug !== undefined ? { slug: nextSlug } : {}),
        },
      });
      if (plan) {
        const subscription = await tx.subscription.findUnique({ where: { tenantId: id } });
        if (subscription) {
          await tx.subscription.update({ where: { tenantId: id }, data: { planId: plan.id } });
        } else {
          await tx.subscription.create({ data: { tenantId: id, planId: plan.id, status: 'active' } });
        }
      }
      return tx.tenant.findUnique({ where: { id }, include: TENANT_INCLUDE });
    });

    this.tenantStatusCache.invalidate(id);
    await this.audit.log({ action: 'tenant.update', entity: 'tenant', entityId: id, meta: { name: updated?.name } });
    return updated;
  }

  /**
   * Deletes a workspace that has never accumulated user/teaching data. A
   * tenant with real content must be suspended instead so learner,
   * instructor, course and order records are never orphaned.
   */
  async remove(id: number) {
    const tenant = await this.get(id);
    const [users, courses, orders] = await Promise.all([
      this.raw.user.count({ where: { tenantId: id } }),
      this.raw.course.count({ where: { tenantId: id } }),
      this.raw.order.count({ where: { tenantId: id } }),
    ]);
    if (users > 0 || courses > 0 || orders > 0) {
      throw new BadRequestException(
        'This workspace has users, courses or orders. Suspend it instead of deleting.',
      );
    }

    await this.raw.$transaction(async (tx) => {
      await tx.subscription.deleteMany({ where: { tenantId: id } });
      await tx.ssoConfig.deleteMany({ where: { tenantId: id } });
      // Keep the admin accounts, but detach them from the removed workspace.
      await tx.admin.updateMany({ where: { tenantId: id }, data: { tenantId: null } });
      await tx.tenant.delete({ where: { id } });
    });

    this.tenantStatusCache.invalidate(id);
    await this.audit.log({ action: 'tenant.delete', entity: 'tenant', entityId: id, meta: { name: tenant.name } });
    return { ok: true };
  }

  async suspend(id: number) {
    await this.get(id); // 404s if missing
    const tenant = await this.raw.tenant.update({
      where: { id },
      data: { status: 'suspended', manuallySuspended: true },
      include: TENANT_INCLUDE,
    });
    this.tenantStatusCache.invalidate(id);
    await this.audit.log({ action: 'tenant.suspend', entity: 'tenant', entityId: id, meta: { name: tenant.name } });
    return tenant;
  }

  async reactivate(id: number) {
    await this.get(id);
    const tenant = await this.raw.tenant.update({
      where: { id },
      data: { status: 'active', manuallySuspended: false },
      include: TENANT_INCLUDE,
    });
    this.tenantStatusCache.invalidate(id);
    await this.audit.log({ action: 'tenant.reactivate', entity: 'tenant', entityId: id, meta: { name: tenant.name } });
    return tenant;
  }

  /**
   * "Activate tenant" from Superadmin → Tenants: opens the payment app
   * (Stripe Checkout) for this tenant's plan. The tenant becomes active
   * automatically when the billing webhook confirms successful payment
   * (see BillingService.activateFromCheckout) — no manual step needed.
   */
  async activateCheckout(id: number) {
    const tenant = await this.raw.tenant.findUnique({
      where: { id },
      include: { owner: { select: { email: true } }, subscription: { include: { plan: true } } },
    });
    if (!tenant) throw new NotFoundException('Tenant not found');
    if (tenant.status === 'active' && (tenant.subscription?.status === 'active' || tenant.subscription?.status === 'trialing')) {
      return { alreadyActive: true };
    }
    const plan = tenant.subscription?.plan;
    const webUrl = this.config.get<string>('webUrl');
    if (!plan?.stripePriceId || !this.stripeBilling.enabled) {
      // No Stripe price/account: in test mode, open the simulated
      // test-payment app instead so activation can be exercised end-to-end.
      if (this.config.get<boolean>('mockPaymentsEnabled') === true && plan) {
        const token = signTestPayment(this.config.get<string>('jwt.accessSecret') ?? 'dev-access-secret', {
          tenantId: tenant.id,
          planId: plan.id,
          planName: plan.name,
          amountMinor: plan.priceMonthly,
          currency: plan.currency,
          returnTo: '/dashboard/superadmin?payment=success',
        });
        await this.audit.log({ action: 'tenant.activate-checkout', entity: 'tenant', entityId: id, meta: { planId: plan.id, testMode: true } });
        return { url: `${webUrl}/payment/test-checkout?token=${token}`, testMode: true };
      }
      throw new BadRequestException('This plan is not set up for online billing yet — connect Stripe (STRIPE_SECRET_KEY) and save the plan price first, or enable ENABLE_MOCK_PAYMENTS=true for the test payment app.');
    }
    const session = await this.stripeBilling.createCheckoutSession({
      tenantId: tenant.id,
      priceId: plan.stripePriceId,
      customerEmail: tenant.owner.email,
      successUrl: `${webUrl}/dashboard/superadmin?payment=success`,
      cancelUrl: `${webUrl}/dashboard/superadmin/tenants?payment=canceled`,
    });
    await this.audit.log({ action: 'tenant.activate-checkout', entity: 'tenant', entityId: id, meta: { planId: plan.id } });
    return { url: session.url };
  }

  /**
   * Platform-wide aggregates for the Superadmin overview dashboard.
   * Everything here is cross-tenant by design — RAW_PRISMA throughout.
   */
  async platformStats() {
    const [
      tenantsByStatus,
      subscriptions,
      adminCount,
      studentCount,
      instructorCount,
      courseCount,
      enrollmentCount,
      orderCount,
      revenue,
      plans,
    ] = await Promise.all([
      this.raw.tenant.groupBy({ by: ['status'], _count: { id: true } }),
      this.raw.subscription.findMany({
        where: { status: 'active' },
        select: { plan: { select: { name: true, priceMonthly: true } } },
      }),
      this.raw.admin.count(),
      this.raw.user.count({ where: { role: 'student' } }),
      this.raw.user.count({ where: { role: 'instructor' } }),
      this.raw.course.count(),
      this.raw.enrollment.count(),
      this.raw.order.count({ where: { status: 'approved' } }),
      this.raw.order.aggregate({
        where: { status: 'approved' },
        _sum: { paidAmount: true },
      }),
      this.raw.plan.findMany({
        select: { id: true, name: true, priceMonthly: true, _count: { select: { subscriptions: true } } },
        orderBy: { priceMonthly: 'asc' },
      }),
    ]);

    const byStatus: Record<string, number> = {};
    for (const g of tenantsByStatus) byStatus[g.status] = g._count.id;
    const totalTenants = Object.values(byStatus).reduce((n, c) => n + c, 0);

    const mrrMinor = subscriptions.reduce((n, s) => n + (s.plan?.priceMonthly ?? 0), 0);

    return {
      tenants: {
        total: totalTenants,
        active: byStatus['active'] ?? 0,
        pendingSetup: byStatus['pending_setup'] ?? 0,
        pastDue: byStatus['past_due'] ?? 0,
        suspended: byStatus['suspended'] ?? 0,
      },
      mrr: mrrMinor / 100,
      revenueByPlan: plans.map((p) => ({ name: p.name, workspaces: p._count.subscriptions })),
      learners: studentCount,
      instructors: instructorCount,
      staff: adminCount,
      courses: courseCount,
      enrollments: enrollmentCount,
      orders: orderCount,
      gmv: revenue._sum.paidAmount ?? 0,
    };
  }

  /**
   * Platform-wide revenue figures for the Superadmin revenue page.
   * Currency conventions match the domain: plan.priceMonthly is stored in
   * minor units (cents) and reported divided by 100, while order /
   * payout amounts are major units. Everything is an at-request-time
   * aggregate — no cached or mocked totals.
   */
  async revenue(days = 30) {
    const range = lastNDays(Math.min(Math.max(days, 1), 365));
    const since = new Date(range[0]);

    const [gmv, orders, approvedInWindow, approvedBefore, mrrNow, mrrPrev, plans, reseller, withdraws] =
      await Promise.all([
        // GMV + approved-order count — all time.
        this.raw.order.aggregate({ where: { status: 'approved' }, _sum: { paidAmount: true }, _count: { _all: true } }),
        // Total approved orders, for the KPI card.
        this.raw.order.count({ where: { status: 'approved' } }),
        // Approved orders in the visible window, bucketed per day for the chart.
        this.raw.order.findMany({
          where: { status: 'approved', createdAt: { gte: since } },
          select: { createdAt: true, paidAmount: true },
        }),
        // Approved orders before the window — for the trend % change.
        this.raw.order.aggregate({
          where: { status: 'approved', createdAt: { lt: since } },
          _sum: { paidAmount: true },
        }),
        // Active subscriptions now vs. as of the window start — MRR trend.
        this.raw.subscription.findMany({
          where: { status: 'active' },
          select: { createdAt: true, plan: { select: { name: true, priceMonthly: true } } },
        }),
        this.raw.subscription.findMany({
          where: { status: 'active', createdAt: { lt: since } },
          select: { plan: { select: { name: true, priceMonthly: true } } },
        }),
        // Plan catalogue for the mix table (counts come from active subs).
        this.raw.plan.findMany({
          select: { name: true, priceMonthly: true },
          orderBy: { priceMonthly: 'desc' },
        }),
        // Reseller commission payouts, grouped by settlement status.
        this.raw.resellerPayout.groupBy({ by: ['status'], _sum: { amount: true } }),
        // Instructor withdrawals: paid = approved.
        this.raw.withdraw.groupBy({ by: ['status'], _sum: { amount: true } }),
      ]);

    const mrrMinor = mrrNow.reduce((n, s) => n + (s.plan?.priceMonthly ?? 0), 0);
    const mrrPrevMinor = mrrPrev.reduce((n, s) => n + (s.plan?.priceMonthly ?? 0), 0);

    // Daily GMV buckets for the trend chart.
    const buckets = new Map<string, number>(range.map((d) => [d, 0]));
    for (const o of approvedInWindow) {
      const key = o.createdAt.toISOString().slice(0, 10);
      buckets.set(key, (buckets.get(key) ?? 0) + o.paidAmount);
    }

    const activeByPlan = new Map<string, number>();
    for (const s of mrrNow) {
      if (s.plan) activeByPlan.set(s.plan.name, (activeByPlan.get(s.plan.name) ?? 0) + 1);
    }

    const resellerByStatus = new Map(reseller.map((g) => [String(g.status), g._sum.amount ?? 0]));
    const withdrawByStatus = new Map(withdraws.map((g) => [String(g.status), g._sum.amount ?? 0]));

    return {
      mrr: mrrMinor / 100,
      gmv: gmv._sum.paidAmount ?? 0,
      orders,
      trends: {
        mrr: pctChange(mrrMinor / 100, mrrPrevMinor / 100),
        gmv: pctChange(gmv._sum.paidAmount ?? 0, approvedBefore._sum.paidAmount ?? 0),
      },
      revenueByDay: range.map((date) => ({ date, amount: buckets.get(date) ?? 0 })),
      revenueByPlan: plans.map((p) => ({
        name: p.name,
        workspaces: activeByPlan.get(p.name) ?? 0,
        mrr: ((activeByPlan.get(p.name) ?? 0) * p.priceMonthly) / 100,
      })),
      payouts: {
        resellers: {
          pending: resellerByStatus.get('pending') ?? 0,
          paid: resellerByStatus.get('paid') ?? 0,
        },
        instructors: {
          pending: withdrawByStatus.get('pending') ?? 0,
          paid: withdrawByStatus.get('approved') ?? 0,
        },
      },
    };
  }
}

@ApiTags('tenants')
@Controller('admin/tenants')
@Roles(Principal.ADMIN)
@SuperAdmin()
export class TenantsController {
  constructor(private tenants: TenantsService) {}

  @Get()
  list() {
    return this.tenants.list();
  }

  @Get(':id')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.tenants.get(id);
  }

  @Post()
  create(@Body() dto: CreateTenantDto) {
    return this.tenants.create(dto);
  }

  @Put(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateTenantDto) {
    return this.tenants.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.tenants.remove(id);
  }

  @Post(':id/suspend')
  suspend(@Param('id', ParseIntPipe) id: number) {
    return this.tenants.suspend(id);
  }

  @Post(':id/reactivate')
  reactivate(@Param('id', ParseIntPipe) id: number) {
    return this.tenants.reactivate(id);
  }

  @Post(':id/activate-checkout')
  activateCheckout(@Param('id', ParseIntPipe) id: number) {
    return this.tenants.activateCheckout(id);
  }
}

@ApiTags('tenants')
@Controller('admin/platform')
@Roles(Principal.ADMIN)
@SuperAdmin()
export class PlatformController {
  constructor(private tenants: TenantsService) {}

  @Get('stats')
  stats() {
    return this.tenants.platformStats();
  }

  @Get('revenue')
  revenue(@Query('days') days?: string) {
    const parsed = Number(days);
    return this.tenants.revenue(Number.isFinite(parsed) && parsed > 0 ? parsed : 30);
  }
}

@Module({
  providers: [TenantsService, StripeBillingService],
  controllers: [TenantsController, PlatformController],
})
export class TenantsModule {}
