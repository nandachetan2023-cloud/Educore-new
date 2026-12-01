import { Body, Controller, Post } from '@nestjs/common';
import { Public } from '../common/decorators';
import { OtpService } from './otp.service';

import { IsString, IsNotEmpty } from 'class-validator';
class SendOtpDto {
  @IsString() @IsNotEmpty() phone!: string;
}
class VerifyOtpDto {
  @IsString() @IsNotEmpty() phone!: string;
  @IsString() @IsNotEmpty() code!: string;
}

@Controller('auth/otp')
export class OtpController {
  constructor(private otp: OtpService) {}
  @Public()
  @Post('send')
  send(@Body() dto: SendOtpDto) {
    return this.otp.send(dto.phone);
  }
  @Public()
  @Post('verify')
  verify(@Body() dto: VerifyOtpDto) {
    return this.otp.verify(dto.phone, dto.code);
  }
}
