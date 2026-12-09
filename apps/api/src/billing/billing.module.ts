import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Inject,
  Injectable,
  Module,
  Post,
  Req,
} from '@nestjs/common';
import { RawBodyRequest } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { PrismaClient, SubscriptionStatus, TenantStatus } from '@prisma/client';
import Stripe from 'stripe';
import { RAW_PRISMA } from '../prisma/prisma.module';
import { StripeBillingService } from './stripe-billing.service';
import { TenantStatusCache } from '../common/tenant-status-cache.service';
import { CurrentUser, Public, Roles } from '../common/decorators';
import { Principal } from '../common/enums';
import { RazorpayService } from '../payments/razorpay.service';
import { PaymentsModule } from '../payments/payments.module';
import { IsString } from 'class-validator';
import { signTestPayment, verifyTestPayment } from './test-payment';

class TestConfirmDto {
  @IsString() token!: string;
}

function maskSecret(secret: string): string {
  if (!secret) return '';
  return `${secret.slice(0, 3)}••••${secret.slice(-3)}`;
}

/** Maps a Stripe subscription status to our own enum + the tenant-level status it implies. */
function mapStripeStatus(stripeStatus: Stripe.Subscription.Status): { sub: SubscriptionStatus; tenant: TenantStatus } {
  switch (stripeStatus) {
    case 'trialing':
      return { sub: 'trialing', tenant: 'active' };
    case 'active':
      return { sub: 'active', tenant: 'active' };
    case 'past_due':
      return { sub: 'past_due', tenant: 'past_due' };
    case 'unpaid':
      return { sub: 'unpaid', tenant: 'past_due' };
    case 'canceled':
    case 'incomplete_expired':
      return { sub: 'canceled', tenant: 'suspended' };
    case 'incomplete':
    case 'paused':
    default:
      return { sub: 'incomplete', tenant: 'past_due' };
  }
}

@Injectable()
export class BillingService {
  constructor(
    @Inject(RAW_PRISMA) private raw: PrismaClient,
    private stripeBilling: StripeBillingService,
    private tenantStatusCache: TenantStatusCache,
    private config: ConfigService,
    private razorpay: RazorpayService,
  ) {}

  /** Simulated test-payment app (dev/test only, ENABLE_MOCK_PAYMENTS=true). */
  private get mockEnabled() {
    return this.config.get<boolean>('mockPaymentsEnabled') === true;
  }

  private testPaymentSecret() {
    return this.config.get<string>('jwt.accessSecret') ?? 'dev-access-secret';
  }

  private async getOwnTenant(tenantId: number | null | undefined) {
    if (tenantId == null) {
      // Superadmin also has principal === 'admin' but no tenant of their own.
      throw new ForbiddenException('The platform superadmin has no tenant billing of its own');
    }
    const tenant = await this.raw.tenant.findUnique({
      where: { id: tenantId },
      include: { owner: { select: { email: true } }, subscription: { include: { plan: true } } },
    });
    if (!tenant) throw new ForbiddenException('No tenant on this account');
    return tenant;
  }

  async me(tenantId: number | null | undefined) {
    return this.getOwnTenant(tenantId);
  }

  /** All payment methods for the tenant setup wizard. Subscription payment
   * (tenant → platform) currently runs over Stripe; Razorpay/PayPal are the
   * storefront checkout gateways configured by the operator in one place
   * (Settings → Payment). Secrets are masked — status only. */
  async paymentMethods(tenantId: number | null | undefined) {
    const tenant = await this.getOwnTenant(tenantId);
    const plan = tenant.subscription?.plan ?? null;
    const stripeKey = this.config.get<string>('stripe.secretKey') ?? '';
    const stripeMode = stripeKey.includes('live') ? 'live' : stripeKey.includes('test') ? 'test' : '';
    const paypalClient = this.config.get<string>('paypal.clientId') ?? '';
    const razorpayCfg = await this.razorpay.getConfig();
    return {
      testMode: this.mockEnabled,
      tenantStatus: tenant.status,
      subscriptionStatus: tenant.subscription?.status ?? null,
      plan: plan
        ? { id: plan.id, name: plan.name, priceMonthly: plan.priceMonthly, currency: plan.currency, stripeReady: !!plan.stripePriceId, testMode: this.mockEnabled, onlineBillingReady: !!plan.stripePriceId || this.mockEnabled }
        : null,
      methods: [
        {
          id: 'stripe',
          name: 'Stripe',
          configured: !!stripeKey,
          availableForSubscription: !!plan?.stripePriceId || this.mockEnabled,
          detail: stripeKey ? `${stripeMode ? `${stripeMode} · ` : ''}${maskSecret(stripeKey)}` : this.mockEnabled ? 'Test mode (mock) — no real charge' : 'Not configured',
        },
        {
          id: 'razorpay',
          name: 'Razorpay / UPI',
          configured: razorpayCfg.enabled,
          availableForSubscription: false,
          detail: razorpayCfg.enabled ? razorpayCfg.keyId : 'Not configured',
        },
        {
          id: 'paypal',
          name: 'PayPal',
          configured: !!paypalClient,
          availableForSubscription: false,
          detail: paypalClient ? maskSecret(paypalClient) : 'Not configured',
        },
      ],
    };
  }

  async createCheckoutSession(tenantId: number | null | undefined) {
    const tenant = await this.getOwnTenant(tenantId);
    const plan = tenant.subscription?.plan;
    const webUrl = this.config.get<string>('webUrl');
    if (!plan?.stripePriceId) {
      // No Stripe price configured: in test mode, fall back to the simulated
      // test-payment app so the activation flow can be exercised end-to-end.
      if (this.mockEnabled && plan) {
        const token = signTestPayment(this.testPaymentSecret(), {
          tenantId: tenant.id,
          planId: plan.id,
          planName: plan.name,
          amountMinor: plan.priceMonthly,
          currency: plan.currency,
          returnTo: '/dashboard/admin?payment=success',
        });
        return { url: `${webUrl}/payment/test-checkout?token=${token}`, testMode: true };
      }
      throw new BadRequestException('This plan is not set up for online billing yet — contact the platform operator.');
    }
    const session = await this.stripeBilling.createCheckoutSession({
      tenantId: tenant.id,
      priceId: plan.stripePriceId,
      customerEmail: tenant.owner.email,
      successUrl: `${webUrl}/dashboard/admin?payment=success`,
      cancelUrl: `${webUrl}/dashboard/admin/billing?canceled=1`,
    });
    return { url: session.url };
  }

  /** Simulated Stripe success for the test-payment app: activates the tenant
   * exactly like the real checkout webhook would. Test mode only. */
  async confirmTestPayment(token: string) {
    if (!this.mockEnabled) throw new ForbiddenException('Mock payments are disabled');
    const payload = verifyTestPayment(this.testPaymentSecret(), token);
    if (!payload) throw new BadRequestException('Invalid or expired test payment token');
    const subscription = await this.raw.subscription.findUnique({ where: { tenantId: payload.tenantId } });
    if (!subscription) throw new BadRequestException('No subscription found for this tenant');
    await this.raw.subscription.update({
      where: { tenantId: payload.tenantId },
      data: {
        stripeCustomerId: subscription.stripeCustomerId ?? `cus_test_${payload.tenantId}`,
        stripeSubscriptionId: subscription.stripeSubscriptionId ?? `sub_test_${payload.tenantId}`,
        status: 'active',
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        cancelAtPeriodEnd: false,
      },
    });
    await this.raw.tenant.update({ where: { id: payload.tenantId }, data: { status: 'active', manuallySuspended: false } });
    this.tenantStatusCache.invalidate(payload.tenantId);
    return { ok: true, tenantId: payload.tenantId, returnTo: payload.returnTo };
  }

  async createPortalSession(tenantId: number | null | undefined) {
    const tenant = await this.getOwnTenant(tenantId);
    const customerId = tenant.subscription?.stripeCustomerId;
    if (!customerId) {
      throw new BadRequestException('No billing account on file yet — subscribe first.');
    }
    const webUrl = this.config.get<string>('webUrl');
    const session = await this.stripeBilling.createPortalSession(customerId, `${webUrl}/dashboard/admin/billing`);
    return { url: session.url };
  }

  /** `checkout.session.completed` for a `mode: 'subscription'` session. */
  async activateFromCheckout(tenantId: number, stripeCustomerId: string, stripeSubscriptionId: string) {
    const stripeSub = await this.stripeBilling.retrieveSubscription(stripeSubscriptionId);
    const { sub, tenant } = mapStripeStatus(stripeSub.status);
    await this.raw.subscription.update({
      where: { tenantId },
      data: {
        stripeCustomerId,
        stripeSubscriptionId,
        status: sub,
        currentPeriodEnd: new Date(stripeSub.current_period_end * 1000),
        cancelAtPeriodEnd: stripeSub.cancel_at_period_end,
      },
    });
    await this.raw.tenant.update({ where: { id: tenantId }, data: { status: tenant } });
    this.tenantStatusCache.invalidate(tenantId);
  }

  private async findTenantIdForSubscription(stripeSub: Stripe.Subscription): Promise<number | null> {
    const bySubId = await this.raw.subscription.findUnique({ where: { stripeSubscriptionId: stripeSub.id } });
    if (bySubId) return bySubId.tenantId;
    const metaTenantId = Number(stripeSub.metadata?.tenantId);
    return Number.isFinite(metaTenantId) ? metaTenantId : null;
  }

  async syncSubscription(stripeSub: Stripe.Subscription) {
    const tenantId = await this.findTenantIdForSubscription(stripeSub);
    if (!tenantId) return; // not one of ours, or arrived before checkout.session.completed — ignore
    const { sub, tenant } = mapStripeStatus(stripeSub.status);
    await this.raw.subscription.update({
      where: { tenantId },
      data: {
        stripeSubscriptionId: stripeSub.id,
        stripeCustomerId: typeof stripeSub.customer === 'string' ? stripeSub.customer : stripeSub.customer.id,
        status: sub,
        currentPeriodEnd: new Date(stripeSub.current_period_end * 1000),
        cancelAtPeriodEnd: stripeSub.cancel_at_period_end,
      },
    });
    await this.raw.tenant.update({ where: { id: tenantId }, data: { status: tenant } });
    this.tenantStatusCache.invalidate(tenantId);
  }

  async cancelSubscription(stripeSub: Stripe.Subscription) {
    const tenantId = await this.findTenantIdForSubscription(stripeSub);
    if (!tenantId) return;
    await this.raw.subscription.update({ where: { tenantId }, data: { status: 'canceled' } });
    await this.raw.tenant.update({ where: { id: tenantId }, data: { status: 'suspended' } });
    this.tenantStatusCache.invalidate(tenantId);
  }

  async markPastDue(stripeCustomerId: string) {
    const subscription = await this.raw.subscription.findFirst({ where: { stripeCustomerId } });
    if (!subscription) return;
    await this.raw.subscription.update({ where: { tenantId: subscription.tenantId }, data: { status: 'past_due' } });
    await this.raw.tenant.update({ where: { id: subscription.tenantId }, data: { status: 'past_due' } });
    this.tenantStatusCache.invalidate(subscription.tenantId);
  }
}

@ApiTags('billing')
@Controller('billing')
export class BillingController {
  constructor(
    private billing: BillingService,
    private stripeBilling: StripeBillingService,
  ) {}

  @Roles(Principal.ADMIN)
  @Get('me')
  me(@CurrentUser('tenantId') tenantId: number) {
    return this.billing.me(tenantId);
  }

  @Roles(Principal.ADMIN)
  @Get('payment-methods')
  paymentMethods(@CurrentUser('tenantId') tenantId: number) {
    return this.billing.paymentMethods(tenantId);
  }

  @Roles(Principal.ADMIN)
  @Post('checkout')
  checkout(@CurrentUser('tenantId') tenantId: number) {
    return this.billing.createCheckoutSession(tenantId);
  }

  /** Test-payment app confirmation (signed token is the credential). */
  @Public()
  @Post('test-confirm')
  testConfirm(@Body() dto: TestConfirmDto) {
    return this.billing.confirmTestPayment(dto.token);
  }

  @Roles(Principal.ADMIN)
  @Post('portal')
  portal(@CurrentUser('tenantId') tenantId: number) {
    return this.billing.createPortalSession(tenantId);
  }

  /** Stripe calls this for platform-subscription events. Separate route and
   * signing secret from `orders`' `/checkout/webhook` (course purchases). */
  @Public()
  @Post('webhook')
  async webhook(@Req() req: RawBodyRequest<Request>, @Headers('stripe-signature') signature: string) {
    if (!req.rawBody) throw new BadRequestException('Missing body');
    const event = this.stripeBilling.constructWebhookEvent(req.rawBody, signature);

    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        const tenantId = Number(session.metadata?.tenantId);
        if (tenantId && session.customer && session.subscription) {
          await this.billing.activateFromCheckout(
            tenantId,
            session.customer as string,
            session.subscription as string,
          );
        }
        break;
      }
      case 'customer.subscription.updated':
        await this.billing.syncSubscription(event.data.object as Stripe.Subscription);
        break;
      case 'customer.subscription.deleted':
        await this.billing.cancelSubscription(event.data.object as Stripe.Subscription);
        break;
      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice;
        if (typeof invoice.customer === 'string') await this.billing.markPastDue(invoice.customer);
        break;
      }
    }
    return { received: true };
  }
}

@Module({
  imports: [PaymentsModule],
  providers: [BillingService, StripeBillingService],
  controllers: [BillingController],
})
export class BillingModule {}
