import { Body, Controller, Get, HttpCode, NotFoundException, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { normalizeBdMobile, ROLE_PORTAL, type Role } from '@rokkhok/shared';
import { env } from '../../platform/env';
import { ClockService } from '../../platform/clock/clock.service';
import { Public } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { resetWorld } from '../../seed/reset';
import { PartnerService } from '../partner/partner.service';
import { AuthService } from '../auth/auth.service';

const loginAs = z.object({ userId: z.string().uuid(), membershipId: z.string().uuid().optional() });
/** One clock for everyone: two insurers on different days would give one policyholder two different todays. */
const advance = z.object({ days: z.number().int().min(-3650).max(3650) });

/** Demo Director endpoints. Disabled (404) unless DEMO_MODE=true. Never enable in production. */
@Controller('v1/demo')
export class DemoController {
  constructor(private readonly prisma: PrismaService, private readonly auth: AuthService, private readonly clock: ClockService, private readonly partner: PartnerService) {}

  private guard() { if (!env().DEMO_MODE) throw new NotFoundException(); }

  /** Seeded personas for the login-screen switcher. */
  @Public() @Get('personas')
  async personas() {
    this.guard();
    const rows = await this.prisma.withSystem('demo personas', (tx) =>
      tx.membership.findMany({
        where: { user: { mobile: { startsWith: '+880170000' } }, status: 'ACTIVE' },
        include: { user: true, organization: true }, orderBy: { user: { mobile: 'asc' } },
      }));
    return rows.map((m) => ({
      userId: m.userId, membershipId: m.id, name: m.user.name, nameBn: m.user.nameBn, mobile: m.user.mobile,
      roles: m.roles, organization: m.organization.name, organizationType: m.organization.type,
      portal: ROLE_PORTAL[m.roles[0] as Role] ?? 'customer',
    }));
  }

  @Public() @Post('login-as') @HttpCode(200)
  loginAs(@Body(new ZodPipe(loginAs)) b: z.infer<typeof loginAs>) {
    this.guard();
    return this.auth.startSession(b.userId, b.membershipId ?? null);
  }

  /** The fake phone: OTPs and notifications that would have been sent by SMS. */
  @Public() @Get('sms')
  async sms(@Query('mobile') mobile?: string) {
    this.guard();
    // Accept any format the user typed (01..., 8801..., +8801...); messages are stored normalised.
    const to = mobile ? normalizeBdMobile(mobile) : null;
    if (mobile && !to) return [];
    return this.prisma.withSystem('demo sms', (tx) =>
      tx.smsMessage.findMany({ where: to ? { toMobile: to } : {}, orderBy: { createdAt: 'desc' }, take: 20 }));
  }

  @Public() @Get('clock')
  async clockNow(@Query('tenantId') tenantId?: string) {
    this.guard();
    return { now: (await this.clock.now(tenantId ?? null)).toISOString(), offsetSeconds: await this.clock.offsetSeconds(tenantId ?? null) };
  }

  @Public() @Post('clock/advance') @HttpCode(200)
  async advanceClock(@Body(new ZodPipe(advance)) b: z.infer<typeof advance>) {
    this.guard();
    await this.clock.advance(null, b.days * 86400);
    return { now: (await this.clock.now()).toISOString() };
  }

  @Public() @Post('clock/reset') @HttpCode(200)
  async resetClock() { this.guard(); await this.clock.reset(null); return { ok: true }; }

  /** Wipes and re-seeds the synthetic world (audit log is append-only and is kept). */
  @Public() @Post('reset') @HttpCode(200)
  async reset() {
    this.guard();
    const url = env().DATABASE_URL_OWNER;
    if (!url) throw new NotFoundException('DATABASE_URL_OWNER is not configured');
    return resetWorld(url);
  }

  /** Sandbox API key for the demo partner app (creates the client on first use; rotates the key). */
  @Public() @Post('partner-key') @HttpCode(200)
  async partnerKey() {
    this.guard();
    const c = await this.partner.createClient('Demo MFS Wallet (sandbox)');
    return { apiKey: c.apiKey, webhookSecret: c.webhookSecret };
  }
}
