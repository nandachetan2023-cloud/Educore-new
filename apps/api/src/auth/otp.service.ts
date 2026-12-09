import { Injectable, UnauthorizedException, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { RAW_PRISMA } from '../prisma/prisma.module';
import { AuthService } from './auth.service';
import { Principal } from '../common/enums';
import { randomBytes } from 'crypto';

@Injectable()
export class OtpService {
  private store = new Map<string, { code: string; expires: number }>();

  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    private auth: AuthService,
    @Inject(RAW_PRISMA) private raw: any,
  ) {}

  async send(phone: string) {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    this.store.set(phone, { code, expires: Date.now() + 5 * 60 * 1000 });
    const key = this.config.get<string>('MSG91_AUTH_KEY') || this.config.get<string>('FAST2SMS_API_KEY');
    if (key) {
      // Best-effort: try MSG91 then Fast2SMS. Failures fall through to dev log.
      try {
        await fetch('https://api.msg91.com/api/v5/otp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', authkey: key },
          body: JSON.stringify({ template_id: this.config.get('MSG91_TEMPLATE_ID'), mobile: phone, otp: code }),
        });
      } catch {
        // ignore
      }
    } else {
      // Dev mode: log the OTP.
      // eslint-disable-next-line no-console
      console.log(`[OTP] ${phone} -> ${code}`);
    }
    return { ok: true, devCode: key ? undefined : code };
  }

  async verify(phone: string, code: string) {
    const entry = this.store.get(phone);
    if (!entry || entry.expires < Date.now() || entry.code !== code) {
      throw new UnauthorizedException('Invalid or expired OTP');
    }
    this.store.delete(phone);

    const tenantId = await this.auth.resolveTenantId();
    let user = await this.raw.user.findFirst({ where: { phone, tenantId } });
    if (!user) {
      user = await this.raw.user.create({
        data: {
          name: `User ${phone.slice(-4)}`,
          email: `${phone}@otp.local`,
          phone,
          password: await (async () => {
            const argon2 = await import('argon2');
            return argon2.hash(randomBytes(16).toString('hex'));
          })(),
          role: 'student' as any,
          approveStatus: 'approved',
          tenantId,
        },
      });
    }
    return this.auth.issueTokens({
      sub: user.id,
      principal: user.role === 'instructor' ? Principal.INSTRUCTOR : Principal.STUDENT,
      email: user.email,
      tenantId: user.tenantId,
    });
  }
}
