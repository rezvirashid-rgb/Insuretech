import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { z } from 'zod';
import { WALLET_COMPANIES } from '../../adapters/wallet/wallet.port';
import { Auth, AuthContext, CorrelationId, RequireTenant, Roles } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { PayoutService } from './payout.service';
import { WalletService } from './wallet.service';

const uuid = new ParseUUIDPipe();
const wallet = z.object({ provider: z.enum(WALLET_COMPANIES), mobile: z.string().min(10).max(20) });
const code = z.object({ code: z.string().regex(/^\d{6}$/) });
const reason = z.object({ reason: z.string().trim().min(5).max(300) });

@Controller('v1/me/wallet')
export class WalletController {
  constructor(private readonly svc: WalletService) {}
  @Get() @Roles('CUSTOMER') mine(@Auth() a: AuthContext) { return this.svc.mine(a); }
  @Post() @HttpCode(201) @Roles('CUSTOMER')
  request(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(wallet)) b: z.infer<typeof wallet>) { return this.svc.request(a, b.provider, b.mobile, c); }
  @Post(':id/confirm') @HttpCode(200) @Roles('CUSTOMER')
  confirm(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(code)) b: z.infer<typeof code>) { return this.svc.confirm(a, c, id, b.code); }
}

@Controller('v1/tenant/payouts')
@RequireTenant()
export class PayoutsController {
  constructor(private readonly svc: PayoutService) {}
  @Get() @Roles('FINANCE_MAKER', 'FINANCE_CHECKER', 'COMPLIANCE', 'EXECUTIVE') list(@Auth() a: AuthContext) { return this.svc.list(a.tenantId!); }
  @Post(':id/ask') @HttpCode(200) @Roles('FINANCE_MAKER', 'FINANCE_CHECKER')
  async ask(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string) { return { id, status: await this.svc.ask(a.tenantId!, id, c) }; }
  @Post(':id/retry') @HttpCode(200) @Roles('FINANCE_MAKER', 'FINANCE_CHECKER')
  retry(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string) { return this.svc.retry(a, c, id); }
  @Post(':id/allow') @HttpCode(200) @Roles('FINANCE_CHECKER')
  allow(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(reason)) b: z.infer<typeof reason>) { return this.svc.allow(a, c, id, b.reason); }
  @Post(':id/ask-customer') @HttpCode(200) @Roles('FINANCE_MAKER', 'FINANCE_CHECKER')
  askCustomer(@Auth() a: AuthContext, @Param('id', uuid) id: string) { return this.svc.askCustomer(a, id); }
}
