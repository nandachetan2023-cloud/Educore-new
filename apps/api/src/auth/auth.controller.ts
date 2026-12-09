import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { RegisterDto, LoginDto, RefreshDto, ForgotPasswordDto, ResetPasswordDto, ChangePasswordDto, ChangeEmailDto } from './dto';
import { Public, Roles, CurrentUser, AuthPrincipal } from '../common/decorators';
import { Principal } from '../common/enums';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Public()
  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Public()
  @Post('login')
  login(@Body() dto: LoginDto) {
    // Front-office login: resolves to student or instructor by their role.
    return this.auth.loginFrontend(dto);
  }

  @Public()
  @Post('admin/login')
  adminLogin(@Body() dto: LoginDto) {
    return this.auth.login(dto, Principal.ADMIN);
  }

  @Public()
  @Post('refresh')
  refresh(@Body() dto: RefreshDto) {
    return this.auth.refresh(dto.refreshToken);
  }

  @Public()
  @Post('forgot-password')
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.auth.forgotPassword(dto.email, dto.role);
  }

  @Public()
  @Post('reset-password')
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.auth.resetPassword(dto.token, dto.password);
  }

  @Get('me')
  me(@CurrentUser() user: AuthPrincipal) {
    return this.auth.me(user);
  }

  /** A signed-in student upgrades their own account to instructor (pending approval). */
  @Roles(Principal.STUDENT)
  @Post('become-instructor')
  becomeInstructor(@CurrentUser() user: AuthPrincipal) {
    return this.auth.becomeInstructor(user);
  }

  /** Change your own password (students, instructors and admins). */
  @Post('change-password')
  changePassword(@CurrentUser() user: AuthPrincipal, @Body() dto: ChangePasswordDto) {
    return this.auth.changePassword(user, dto.currentPassword, dto.newPassword);
  }

  /** Change the email address on your own account. */
  @Post('change-email')
  changeEmail(@CurrentUser() user: AuthPrincipal, @Body() dto: ChangeEmailDto) {
    return this.auth.changeEmail(user, dto.currentPassword, dto.newEmail);
  }

}
