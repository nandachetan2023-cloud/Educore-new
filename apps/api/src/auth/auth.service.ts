import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RAW_PRISMA } from '../prisma/prisma.module';
import { MailService } from '../mail/mail.module';
import { Principal } from '../common/enums';
import { AuthPrincipal } from '../common/decorators';
import { TenantSuspendedException } from '../common/tenant-suspended.exception';
import { TenantStatusCache } from '../common/tenant-status-cache.service';
import { AuditService } from '../audit/audit.service';
import { RegisterDto, LoginDto } from './dto';
import { ClsService } from 'nestjs-cls';
import { TENANT_CLS_KEY } from '../common/tenant-context';

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
    private config: ConfigService,
    @Inject(RAW_PRISMA) private raw: PrismaClient,
    private tenantStatusCache: TenantStatusCache,
    private audit: AuditService,
    private mail: MailService,
    private cls: ClsService,
  ) {}

  /**
   * Tenant for a brand-new account: the request's resolved tenant when one is
   * present, otherwise the first active workspace (mirrors the OTP path so a
   * missing header never produces a tenant-0 account).
   */
  async resolveTenantId(): Promise<number> {
    const fromContext = this.cls.get<number | undefined>(TENANT_CLS_KEY);
    if (typeof fromContext === 'number' && fromContext > 0) return fromContext;
    const first = await this.raw.tenant.findFirst({
      where: { status: 'active' },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    if (!first) throw new BadRequestException('No workspace available for sign-up');
    return first.id;
  }

  // ── Registration (students & instructors only; admins are seeded/created
  // by a Superadmin). Requires a resolvable tenant — see tenant-context.ts;
  // until Host-based resolution (Phase 4) lands, callers must send the dev
  // `X-Tenant-Id` header. ──
  async register(dto: RegisterDto) {
    if (dto.password !== dto.confirmPassword) {
      throw new BadRequestException('Passwords do not match');
    }
    if (!dto.termsAccepted) {
      throw new BadRequestException('Please accept the terms to create an account');
    }
    const existing = await this.prisma.user.findFirst({
      where: { email: dto.email },
    });
    if (existing) throw new ConflictException('Email already registered');

    const user = await this.prisma.user.create({
      data: {
        tenantId: await this.resolveTenantId(),
        name: dto.name,
        email: dto.email,
        phone: dto.phone,
        password: await argon2.hash(dto.password),
        role: dto.role,
        // Instructors require admin approval before they can publish.
        approveStatus: dto.role === 'instructor' ? 'pending' : 'approved',
      },
    });

    return this.issueTokens({
      sub: user.id,
      principal: dto.role as Principal,
      email: user.email,
      tenantId: user.tenantId,
    });
  }

  // ── Front-office login: principal is resolved from the user's own role ──
  async loginFrontend(dto: LoginDto) {
    const user = await this.prisma.user.findFirst({
      where: { email: dto.email },
    });
    if (!user || !(await argon2.verify(user.password, dto.password))) {
      await this.audit.log({ action: 'auth.login_failed', entity: 'user', meta: { email: dto.email } });
      throw new UnauthorizedException('Invalid credentials');
    }
    if (user.tenantId != null) await this.assertTenantActive(user.tenantId);
    const rememberMe = dto.rememberMe === true;
    await this.audit.log({ action: 'auth.login', entity: 'user', entityId: user.id, actorId: user.id, actorName: user.email, actorRole: user.role });
    return this.issueTokens({
      sub: user.id,
      principal: user.role as Principal,
      email: user.email,
      tenantId: user.tenantId,
    }, rememberMe);
  }

  /**
   * Upgrades a signed-in student to instructor. Like a new instructor sign-up,
   * the account starts as pending admin approval. Courses and enrollments are
   * kept. Returns fresh tokens because the role is part of the token.
   */
  async becomeInstructor(principal: AuthPrincipal) {
    const user = await this.prisma.user.findFirst({ where: { id: principal.sub } });
    if (!user) throw new UnauthorizedException('Account no longer exists');
    if (user.role !== 'student') throw new BadRequestException('Only student accounts can be upgraded');
    await this.prisma.user.update({
      where: { id: user.id },
      data: { role: 'instructor', approveStatus: 'pending' },
    });
    await this.audit.log({ action: 'auth.become_instructor', entity: 'user', entityId: user.id, actorId: user.id, actorName: user.email, actorRole: 'student' });
    return this.issueTokens({
      sub: user.id,
      principal: Principal.INSTRUCTOR,
      email: user.email,
      tenantId: user.tenantId,
    });
  }

  // ── Admin login (Admin table; Admin.email stays globally unique) ──
  async login(dto: LoginDto, principal: Principal.ADMIN) {
    // Exact match first; then case-insensitive, so an owner created as
    // Jane@Acme.com can sign in typing jane@acme.com (and vice versa).
    const email = dto.email.trim();
    const account =
      (await this.prisma.admin.findUnique({ where: { email } })) ??
      (await this.prisma.admin.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } }));

    if (!account || !(await argon2.verify(account.password, dto.password))) {
      await this.audit.log({ action: 'auth.login_failed', entity: 'admin', meta: { email: dto.email } });
      throw new UnauthorizedException('Invalid credentials');
    }

    if (account.tenantId != null) {
      await this.assertTenantActive(account.tenantId);
    }

    const rememberMe = dto.rememberMe === true;
    await this.audit.log({ action: 'auth.login', entity: 'admin', entityId: account.id, actorId: account.id, actorName: account.email, actorRole: `${principal}:${account.role}` });
    return this.issueTokens({
      sub: account.id,
      principal,
      email: account.email,
      adminRole: account.role,
      tenantId: account.tenantId,
    }, rememberMe);
  }

  async refresh(refreshToken: string) {
    try {
      const payload = await this.jwt.verifyAsync<AuthPrincipal & { purpose?: string; rememberMe?: boolean }>(refreshToken, {
        secret: this.config.get<string>('jwt.refreshSecret'),
      });

      let current: AuthPrincipal;
      if (payload.principal === Principal.ADMIN) {
        const account = await this.raw.admin.findUnique({
          where: { id: payload.sub },
          select: { id: true, email: true, role: true, tenantId: true, tokenVersion: true },
        });
        if (!account || (payload.tokenVersion ?? 0) !== account.tokenVersion) {
          throw new UnauthorizedException('Invalid or revoked refresh token');
        }
        if (account.tenantId != null) await this.assertTenantActive(account.tenantId);
        current = {
          sub: account.id,
          principal: Principal.ADMIN,
          email: account.email,
          adminRole: account.role,
          tenantId: account.tenantId,
          tokenVersion: account.tokenVersion,
        };
      } else if (payload.principal === Principal.STUDENT || payload.principal === Principal.INSTRUCTOR) {
        const account = await this.raw.user.findUnique({
          where: { id: payload.sub },
          select: { id: true, email: true, role: true, tenantId: true, tokenVersion: true },
        });
        if (!account || (payload.tokenVersion ?? 0) !== account.tokenVersion) {
          throw new UnauthorizedException('Invalid or revoked refresh token');
        }
        await this.assertTenantActive(account.tenantId);
        current = {
          sub: account.id,
          principal: account.role as Principal,
          email: account.email,
          tenantId: account.tenantId,
          tokenVersion: account.tokenVersion,
        };
      } else {
        throw new UnauthorizedException('Invalid refresh token');
      }
      return this.issueTokens(current, payload.rememberMe === true);
    } catch (err) {
      if (err instanceof TenantSuspendedException) throw err;
      if (err instanceof UnauthorizedException) throw err;
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
  }

  /**
   * Throws if the tenant behind this login/request isn't usable. Shares
   * `TenantStatusCache` with `TenantActiveGuard` so login and per-request
   * enforcement agree on the same ~30s-fresh status, and so suspending a
   * tenant from the Superadmin console (which invalidates the cache) takes
   * effect immediately rather than waiting out the TTL.
   */
  async assertTenantActive(tenantId: number) {
    // Platform accounts store tenantId 0 (see schema default) — there is no
    // tenant above them to suspend, so they are always active.
    if (!tenantId || tenantId <= 0) return;
    const status = await this.tenantStatusCache.getStatus(tenantId, async () => {
      const tenant = await this.raw.tenant.findUnique({
        where: { id: tenantId },
        select: { status: true },
      });
      return tenant?.status ?? 'suspended';
    });
    if (status === 'suspended') {
      throw new TenantSuspendedException();
    }
  }

  async forgotPassword(email: string, role: 'user' | 'admin' = 'user') {
    const token = randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 1000 * 60 * 60); // 1 hour
    const webUrl = this.config.get<string>('webUrl') ?? 'http://localhost:3000';
    const link = `${webUrl}/reset-password?token=${encodeURIComponent(token)}`;
    const body = (name: string) =>
      `<p>Hi ${name || 'there'},</p><p>Someone requested a password reset for your account. Choose a new password by opening <a href="${link}">this link</a>. It expires in 1 hour.</p><p>If you did not request this, you can ignore this email — your password will not change.</p>`;

    if (role === 'admin') {
      const admin = await this.raw.admin.findFirst({
        where: { email: { equals: email.trim(), mode: 'insensitive' } },
        select: { id: true, email: true, name: true },
      });
      // Always return ok so the endpoint can't be used to enumerate accounts.
      if (!admin) return { ok: true };
      await this.raw.admin.update({
        where: { id: admin.id },
        data: { passwordResetToken: token, passwordResetExpires: expires },
      });
      await this.mail.send(admin.email, 'Reset your password', body(admin.name)).catch(() => {});
    } else {
      // Scope the lookup to the requesting workspace when one is resolved:
      // users are unique per (tenant, email), so an unscoped findFirst could
      // reset the wrong tenant's account.
      const user = await this.prisma.user.findFirst({
        where: { email },
        select: { id: true, email: true, name: true },
      });
      if (!user) return { ok: true };
      await this.raw.user.update({
        where: { id: user.id },
        data: { passwordResetToken: token, passwordResetExpires: expires },
      });
      await this.mail.send(user.email, 'Reset your password', body(user.name)).catch(() => {});
    }
    return { ok: true };
  }

  async resetPassword(token: string, password: string) {
    const user = await this.raw.user.findFirst({ where: { passwordResetToken: token, passwordResetExpires: { gt: new Date() } } });
    if (user) {
      const hash = await argon2.hash(password);
      await this.raw.user.update({
        where: { id: user.id },
        data: {
          password: hash,
          passwordResetToken: null,
          passwordResetExpires: null,
          tokenVersion: { increment: 1 },
        },
      });
      return { ok: true };
    }
    const admin = await this.raw.admin.findFirst({ where: { passwordResetToken: token, passwordResetExpires: { gt: new Date() } } });
    if (admin) {
      const hash = await argon2.hash(password);
      await this.raw.admin.update({
        where: { id: admin.id },
        data: {
          password: hash,
          passwordResetToken: null,
          passwordResetExpires: null,
          tokenVersion: { increment: 1 },
        },
      });
      return { ok: true };
    }
    throw new UnauthorizedException('Invalid or expired reset token');
  }

  /**
   * The email is the login identifier in both tables, so a new address must be
   * free across users *and* admins — otherwise a learner could take over an
   * admin's address (or vice versa).
   */
  private async assertEmailFree(email: string, exceptUserId?: number, exceptAdminId?: number) {
    const [asUser, asAdmin] = await Promise.all([
      this.raw.user.findFirst({
        where: { email, ...(exceptUserId ? { id: { not: exceptUserId } } : {}) },
        select: { id: true },
      }),
      this.raw.admin.findFirst({
        where: { email, ...(exceptAdminId ? { id: { not: exceptAdminId } } : {}) },
        select: { id: true },
      }),
    ]);
    if (asUser) throw new ConflictException('An account already uses this email');
    if (asAdmin) throw new ConflictException('An admin account already uses this email');
  }

  /**
   * Change the email address on your own account. Requires the current
   * password, rejects an address another account already uses, and hands back
   * a fresh token pair so the session keeps working with the new address.
   */
  async changeEmail(principal: AuthPrincipal, currentPassword: string, newEmail: string) {
    const email = newEmail.trim().toLowerCase();
    if (principal.principal === Principal.ADMIN) {
      const account = await this.raw.admin.findUnique({ where: { id: principal.sub } });
      if (!account) throw new NotFoundException('Account not found');
      if (!(await argon2.verify(account.password, currentPassword))) {
        throw new UnauthorizedException('Your current password is incorrect');
      }
      await this.assertEmailFree(email, undefined, principal.sub);
      await this.raw.admin.update({ where: { id: principal.sub }, data: { email } });
      const tokens = await this.issueTokens({
        sub: principal.sub,
        principal: Principal.ADMIN,
        email,
        tenantId: account.tenantId,
        adminRole: account.role,
      });
      return { ok: true, email, ...tokens };
    }

    const account = await this.raw.user.findUnique({ where: { id: principal.sub } });
    if (!account) throw new NotFoundException('Account not found');
    if (!(await argon2.verify(account.password, currentPassword))) {
      throw new UnauthorizedException('Your current password is incorrect');
    }
    await this.assertEmailFree(email, principal.sub);
    await this.raw.user.update({ where: { id: principal.sub }, data: { email } });
    const tokens = await this.issueTokens({
      sub: principal.sub,
      principal: principal.principal,
      email,
      tenantId: account.tenantId,
    });
    return { ok: true, email, ...tokens };
  }

  /**
   * Change your own password. Works for every principal (student, instructor,
   * admin) and requires the current password so a hijacked session can't lock
   * the real owner out.
   */
  async changePassword(principal: AuthPrincipal, currentPassword: string, newPassword: string) {
    if (currentPassword === newPassword) {
      throw new BadRequestException('The new password must be different from the current one');
    }
    if (principal.principal === Principal.ADMIN) {
      const account = await this.raw.admin.findUnique({ where: { id: principal.sub } });
      if (!account) throw new NotFoundException('Account not found');
      if (!(await argon2.verify(account.password, currentPassword))) {
        throw new UnauthorizedException('Your current password is incorrect');
      }
      await this.raw.admin.update({
        where: { id: principal.sub },
        data: { password: await argon2.hash(newPassword), tokenVersion: { increment: 1 } },
      });
      return { ok: true };
    }
    const account = await this.raw.user.findUnique({ where: { id: principal.sub } });
    if (!account) throw new NotFoundException('Account not found');
    if (!(await argon2.verify(account.password, currentPassword))) {
      throw new UnauthorizedException('Your current password is incorrect');
    }
    await this.raw.user.update({
      where: { id: principal.sub },
      data: { password: await argon2.hash(newPassword), tokenVersion: { increment: 1 } },
    });
    return { ok: true };
  }

  async me(user: AuthPrincipal) {    if (user.principal === Principal.ADMIN) {
      const admin = await this.raw.admin.findUnique({
        where: { id: user.sub },
        select: { id: true, name: true, email: true, image: true, bio: true, role: true, tenantId: true, twoFactorEnabled: true },
      });
      return { ...admin, principal: Principal.ADMIN, adminRole: admin?.role ?? 'admin' };
    }
    const account = await this.raw.user.findUnique({
      where: { id: user.sub },
      select: {
        id: true,
        name: true,
        email: true,
        image: true,
        headline: true,
        bio: true,
        role: true,
        approveStatus: true,
        wallet: true,
        tenantId: true,
        twoFactorEnabled: true,
      },
    });
    return { ...account, principal: user.principal };
  }

  async issueTokens(payload: AuthPrincipal, rememberMe = true) {
    const tokenVersion = payload.tokenVersion ?? await this.getTokenVersion(payload);
    const tokenPayload = { ...payload, tokenVersion };
    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(tokenPayload, {
        secret: this.config.get<string>('jwt.accessSecret'),
        expiresIn: this.config.get<string>('jwt.accessTtl'),
      }),
      this.jwt.signAsync({ ...tokenPayload, rememberMe }, {
        secret: this.config.get<string>('jwt.refreshSecret'),
        expiresIn: rememberMe
          ? this.config.get<string>('jwt.refreshTtl')
          : this.config.get<string>('jwt.sessionRefreshTtl'),
      }),
    ]);
    return { accessToken, refreshToken, principal: payload.principal };
  }

  private async getTokenVersion(payload: AuthPrincipal): Promise<number> {
    const account = payload.principal === Principal.ADMIN
      ? await this.raw.admin.findUnique({ where: { id: payload.sub }, select: { tokenVersion: true } })
      : await this.raw.user.findUnique({ where: { id: payload.sub }, select: { tokenVersion: true } });
    if (!account) throw new UnauthorizedException('Account no longer exists');
    return account.tokenVersion;
  }
}
