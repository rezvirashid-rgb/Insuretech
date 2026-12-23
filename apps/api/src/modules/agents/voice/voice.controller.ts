import { Body, Controller, ForbiddenException, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { z } from 'zod';
import { env } from '../../../platform/env';
import { Auth, CorrelationId, Public, RequireTenant, Roles, type AuthContext } from '../../../platform/http/auth-context';
import { ZodPipe } from '../../../platform/http/zod.pipe';
import { VoiceService } from './voice.service';

const start = z.object({ from: z.string().regex(/^\+8801\d{9}$/, 'A number looks like +8801XXXXXXXXX') });
const turn = z.object({ keys: z.string().regex(/^\d{1,8}$/).optional(), say: z.string().trim().min(1).max(300).optional(), noise: z.number().min(0).max(1).optional() }).refine((b) => (b.keys === undefined) !== (b.say === undefined), 'Either keys or words');
const note = z.object({ note: z.string().trim().min(3).max(300) });

/** Stands in for the telephone company while no real line is connected. Only in the sandbox. */
@Controller('v1/demo/phone')
export class DemoPhoneController {
  constructor(private readonly voice: VoiceService) {}
  private guard() { if (!env().DEMO_MODE) throw new ForbiddenException('The phone stand-in exists only in the sandbox'); }
  @Public() @Post('calls') @HttpCode(200) call(@Body(new ZodPipe(start)) b: z.infer<typeof start>) { this.guard(); return this.voice.call(b.from); }
  @Public() @Post('calls/:id') @HttpCode(200) turn(@Param('id', ParseUUIDPipe) id: string, @CorrelationId() c: string, @Body(new ZodPipe(turn)) b: z.infer<typeof turn>) { this.guard(); return this.voice.turn(id, c, b); }
}

@Controller('v1/tenant/phone')
@RequireTenant()
export class PhoneController {
  constructor(private readonly voice: VoiceService) {}
  @Get() @Roles('CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'INSURER_ADMIN', 'COMPLIANCE') list(@Auth() a: AuthContext) { return this.voice.list(a.tenantId!); }
  @Post(':id/called-back') @HttpCode(200) @Roles('CLAIMS_OFFICER', 'CLAIMS_MANAGER') done(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(note)) b: z.infer<typeof note>) { return this.voice.calledBack(a, c, id, b.note); }
}
