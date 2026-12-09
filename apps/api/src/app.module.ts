import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ClsModule } from 'nestjs-cls';
import configuration from './config/configuration';
import { PrismaModule } from './prisma/prisma.module';
import { JwtAuthGuard, RolesGuard, SuperAdminGuard } from './common/guards';
import { TenantActiveGuard } from './common/tenant-active.guard';
import { TenantResolutionMiddleware } from './common/tenant-resolution.middleware';
import { Reflector } from '@nestjs/core';
import { AuthPrincipal } from './common/decorators';
import { DEV_TENANT_HEADER, PRINCIPAL_CLS_KEY, TENANT_CLS_KEY } from './common/tenant-context';
import { CommonModule } from './common/common.module';
import { TenantsModule } from './tenants/tenants.module';
import { PlansModule } from './plans/plans.module';
import { AuthModule } from './auth/auth.module';
import { CoursesModule } from './courses/courses.module';
import { AiModule } from './ai/ai.module';
import { CategoriesModule } from './categories/categories.module';
import { TaxonomyModule } from './taxonomy/taxonomy.module';
import { CartModule } from './cart/cart.module';
import { OrdersModule } from './orders/orders.module';
import { CouponsModule } from './coupons/coupons.module';
import { ContentModule } from './content/content.module';
import { LearnModule } from './learn/learn.module';
import { ReviewsModule } from './reviews/reviews.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { AdminModule } from './admin/admin.module';
import { PayoutsModule } from './payouts/payouts.module';
import { CertificatesModule } from './certificates/certificates.module';
import { AdminCertificatesModule } from './certificates/admin-certificates.module';
import { CmsModule } from './cms/cms.module';
import { BlogModule } from './blog/blog.module';
import { UploadsModule } from './uploads/uploads.module';
import { MailModule } from './mail/mail.module';
import { PaymentsModule } from './payments/payments.module';
import { BrandingModule } from './branding/branding.module';
import { AnnouncementModule } from './announcement/announcement.module';
import { AdminsModule } from './admins/admins.module';
import { HealthModule } from './health/health.module';
import { PagesModule } from './pages/pages.module';
import { BillingModule } from './billing/billing.module';
import { DomainsModule } from './domains/domains.module';
import { AuditModule } from './audit/audit.module';
import { ResellersModule } from './resellers/resellers.module';
import { LeadsModule } from './leads/leads.module';
import { PlatformSettingsModule } from './platform-settings/platform-settings.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      envFilePath: ['../../.env', '.env'],
    }),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 120 }]),
    ClsModule.forRoot({
      global: true,
      interceptor: {
        mount: true,
        setup: (cls, context) => {
          const req = context.switchToHttp().getRequest();
          const user = req.user as AuthPrincipal | undefined;
          // Priority for workspace admins: authenticated principal's own tenant
          // > host-resolved tenant from the tenant-resolution middleware (Phase 4) >
          // a dev-only header used to simulate a tenant before custom domains exist.
          // The platform superadmin (user.adminRole === 'super_admin') has no
          // workspace, so its queries must run unscoped regardless of header/host —
          // otherwise a browsing dev tenant would silently collapse "see all" into "see one".
          const devHeaderRaw = req.headers?.[DEV_TENANT_HEADER];
          const devHeaderId = Number(devHeaderRaw);
          const devTenantId = devHeaderRaw && Number.isFinite(devHeaderId) ? devHeaderId : null;
          // Last resort, for signed-out storefront reads on the main domain only:
          // the default workspace (see TenantResolutionMiddleware.storefrontTenant).
          const tenantId =
            user?.tenantId ??
            (user?.adminRole === 'super_admin'
              ? null
              : req.tenantHost?.id ?? devTenantId ?? (user ? null : req.storefrontTenant?.id)) ??
            null;
          cls.set(TENANT_CLS_KEY, tenantId);
          cls.set(PRINCIPAL_CLS_KEY, user ?? null);
        },
      },
    }),
    PrismaModule,
    CommonModule,
    AuthModule,
    TenantsModule,
    PlansModule,
    CoursesModule,
    AiModule,
    CategoriesModule,
    TaxonomyModule,
    CartModule,
    CouponsModule,
    OrdersModule,
    ContentModule,
    LearnModule,
    ReviewsModule,
    DashboardModule,
    AdminModule,
    PayoutsModule,
    CertificatesModule,
    AdminCertificatesModule,
    CmsModule,
    BlogModule,
    UploadsModule,
    MailModule,
    PaymentsModule,
    BrandingModule,
    AnnouncementModule,
    AdminsModule,
    HealthModule,
    PagesModule,
    BillingModule,
    DomainsModule,
    AuditModule,
    ResellersModule,
    LeadsModule,
    PlatformSettingsModule,
  ],
  providers: [
    // Order matters: authenticate, then rate-limit, then authorize by role.
    { provide: APP_GUARD, useFactory: (r: Reflector) => new JwtAuthGuard(r), inject: [Reflector] },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: SuperAdminGuard },
    { provide: APP_GUARD, useClass: TenantActiveGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // Must run before guards so req.tenantHost is set by the time the CLS
    // interceptor and TenantActiveGuard read it.
    consumer.apply(TenantResolutionMiddleware).forRoutes('*');
  }
}
