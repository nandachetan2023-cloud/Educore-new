import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Put,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Min } from 'class-validator';
import { PrismaClient } from '@prisma/client';
import slugify from 'slugify';
import { RAW_PRISMA } from '../prisma/prisma.module';
import { Roles, SuperAdmin } from '../common/decorators';
import { Principal } from '../common/enums';
import { StripeBillingService } from '../billing/stripe-billing.service';

const slug = (t: string) => slugify(t, { lower: true, strict: true });

class CreatePlanDto {
  @IsString() name!: string;
  @IsOptional() @IsString() slug?: string;
  @IsInt() @Min(0) priceMonthly!: number; // minor units (cents)
  @IsOptional() @IsIn(['usd', 'inr']) currency?: string;
}

class UpdatePlanDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsInt() @Min(0) priceMonthly?: number;
  @IsOptional() @IsIn(['usd', 'inr']) currency?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

/**
 * Plan CRUD. Superadmin manages plans; any tenant Admin can list them (for a
 * billing/upgrade UI — see BillingModule). Syncs Stripe Product/Price on
 * create/update when Stripe is configured; plans keep working for manual
 * tenant assignment with null stripeProductId/stripePriceId when it's not.
 */
@Injectable()
export class PlansService {
  constructor(
    @Inject(RAW_PRISMA) private raw: PrismaClient,
    private stripeBilling: StripeBillingService,
  ) {}

  list() {
    return this.raw.plan.findMany({ orderBy: { priceMonthly: 'asc' } });
  }

  async get(id: number) {
    const plan = await this.raw.plan.findUnique({ where: { id } });
    if (!plan) throw new NotFoundException('Plan not found');
    return plan;
  }

  async create(dto: CreatePlanDto) {
    const currency = (dto.currency ?? 'usd').toLowerCase();
    let stripeProductId: string | undefined;
    let stripePriceId: string | undefined;
    if (this.stripeBilling.enabled) {
      const product = await this.stripeBilling.createProduct(dto.name);
      const price = await this.stripeBilling.createPrice(product.id, dto.priceMonthly, currency);
      stripeProductId = product.id;
      stripePriceId = price.id;
    }
    try {
      return await this.raw.plan.create({
        data: {
          name: dto.name,
          slug: slug(dto.slug ?? dto.name),
          priceMonthly: dto.priceMonthly,
          currency,
          stripeProductId,
          stripePriceId,
        },
      });
    } catch (err) {
      if ((err as { code?: string })?.code === 'P2002') {
        throw new ConflictException('A plan with this name already exists');
      }
      throw err;
    }
  }

  async update(id: number, dto: UpdatePlanDto) {
    const plan = await this.get(id);
    const currency = dto.currency ? dto.currency.toLowerCase() : undefined;
    const priceChanged =
      (dto.priceMonthly !== undefined && dto.priceMonthly !== plan.priceMonthly) ||
      (currency !== undefined && currency !== plan.currency);

    // Only copy fields the caller actually sent so omitted values stay put.
    const data = {
      ...(dto.name !== undefined ? { name: dto.name } : {}),
      ...(dto.priceMonthly !== undefined ? { priceMonthly: dto.priceMonthly } : {}),
      ...(currency !== undefined ? { currency } : {}),
      ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
    };

    let stripePriceId = plan.stripePriceId;
    if (priceChanged && this.stripeBilling.enabled) {
      // Stripe prices are immutable, so a price/currency change mints a new
      // Price under the same Product and retires the old one.
      const productId = plan.stripeProductId ?? (await this.stripeBilling.createProduct(dto.name ?? plan.name)).id;
      const price = await this.stripeBilling.createPrice(
        productId,
        dto.priceMonthly ?? plan.priceMonthly,
        currency ?? plan.currency,
      );
      if (plan.stripePriceId) await this.stripeBilling.deactivatePrice(plan.stripePriceId);
      stripePriceId = price.id;
      return this.raw.plan.update({
        where: { id },
        data: { ...data, stripeProductId: productId, stripePriceId },
      });
    }

    return this.raw.plan.update({ where: { id }, data });
  }

  async remove(id: number) {
    await this.get(id);
    const inUse = await this.raw.subscription.count({ where: { planId: id } });
    if (inUse > 0) {
      throw new BadRequestException(
        `This plan is assigned to ${inUse} workspace(s). Deactivate it instead of deleting.`,
      );
    }
    await this.raw.plan.delete({ where: { id } });
    await this.dropFromHomepage(id);
    return { ok: true };
  }

  /** Removes a deleted plan from the homepage "Show on website" list (setting `landing.planIds`). */
  private async dropFromHomepage(id: number) {
    const row = await this.raw.setting.findFirst({ where: { tenantId: null, key: 'landing.planIds' } });
    if (!row?.value) return;
    let ids: unknown;
    try {
      ids = JSON.parse(row.value);
    } catch {
      return;
    }
    if (!Array.isArray(ids) || !ids.includes(id)) return;
    await this.raw.setting.update({ where: { id: row.id }, data: { value: JSON.stringify(ids.filter((v) => v !== id)) } });
  }
}

@ApiTags('plans')
@Controller('admin/plans')
@Roles(Principal.ADMIN)
export class PlansController {
  constructor(private plans: PlansService) {}

  @Get()
  list() {
    return this.plans.list();
  }

  @Post()
  @SuperAdmin()
  create(@Body() dto: CreatePlanDto) {
    return this.plans.create(dto);
  }

  @Put(':id')
  @SuperAdmin()
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdatePlanDto) {
    return this.plans.update(id, dto);
  }

  @Delete(':id')
  @SuperAdmin()
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.plans.remove(id);
  }
}

@Module({
  providers: [PlansService, StripeBillingService],
  controllers: [PlansController],
})
export class PlansModule {}
