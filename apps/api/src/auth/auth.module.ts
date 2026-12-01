import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { OAuthController } from './oauth.controller';
// SAML SSO removed — login uses Google OAuth + phone OTP.
import { JwtStrategy } from './jwt.strategy';
import { CommonModule } from '../common/common.module';
import { OtpService } from './otp.service';
import { OtpController } from './otp.controller';

@Module({
  imports: [CommonModule, PassportModule, JwtModule.register({})],
  providers: [AuthService, JwtStrategy, OtpService],
  controllers: [AuthController, OAuthController, OtpController],
  exports: [AuthService],
})
export class AuthModule {}
