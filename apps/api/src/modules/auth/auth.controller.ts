import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, AuthContext, CorrelationId, Public } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { AuthService } from './auth.service';

const otpRequest = z.object({ mobile: z.string().min(10).max(20) });
const otpVerify = z.object({ mobile: z.string().min(10).max(20), code: z.string().regex(/^\d{6}$/) });
const refreshBody = z.object({ refreshToken: z.string().min(20) });
const switchBody = z.object({ membershipId: z.string().uuid() });

@Controller('v1/auth')
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly prisma: PrismaService) {}

  @Public() @Post('otp/request') @HttpCode(200)
  requestOtp(@Body(new ZodPipe(otpRequest)) b: z.infer<typeof otpRequest>, @CorrelationId() cid: string) {
    return this.auth.requestOtp(b.mobile, cid);
  }

  @Public() @Post('otp/verify') @HttpCode(200)
  verify(@Body(new ZodPipe(otpVerify)) b: z.infer<typeof otpVerify>) {
    return this.auth.verifyOtp(b.mobile, b.code);
  }

  @Public() @Post('refresh') @HttpCode(200)
  refresh(@Body(new ZodPipe(refreshBody)) b: z.infer<typeof refreshBody>) {
    return this.auth.refresh(b.refreshToken);
  }

  @Post('switch') @HttpCode(200)
  switch(@Auth() a: AuthContext, @Body(new ZodPipe(switchBody)) b: z.infer<typeof switchBody>) {
    return this.auth.switchMembership(a.userId, b.membershipId);
  }

  @Post('logout') @HttpCode(200)
  async logout(@Auth() a: AuthContext) { await this.auth.logout(a.userId); return { ok: true }; }

  @Get('me')
  async me(@Auth() a: AuthContext) {
    const [user, org] = await this.prisma.withSystem('me', async (tx) => [
      await tx.user.findUniqueOrThrow({ where: { id: a.userId } }),
      await tx.organization.findUniqueOrThrow({ where: { id: a.orgId } }),
    ] as const);
    return { user: { id: user.id, name: user.name, nameBn: user.nameBn, mobile: user.mobile, locale: user.locale }, context: a, organization: org };
  }
}
