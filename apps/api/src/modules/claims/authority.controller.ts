import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, AuthContext, CorrelationId, RequireTenant, Roles } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { AuthorityService } from './authority.service';
import { ReserveService } from './reserve.service';

const uuid = new ParseUUIDPipe();
const band = z.object({ uptoPaisa: z.number().int().positive().max(100_000_000_00).nullable(), roles: z.array(z.string().max(40)).min(1).max(3) });
const propose = z.object({ scope: z.enum(['CLAIM', 'PREAUTH']), bands: z.array(band).min(1).max(8), reason: z.string().min(5).max(300) });
const decide = z.object({ decision: z.enum(['APPROVE', 'REFUSE']), note: z.string().min(3).max(300) });
const reserve = z.object({ amountPaisa: z.number().int().min(0).max(100_000_000_00), reason: z.string().min(5).max(300) });

/** Approval limits and case reserves (ADR-016). */
@Controller('v1/tenant')
@RequireTenant()
export class AuthorityController {
  constructor(private readonly authority: AuthorityService, private readonly reserves: ReserveService) {}
  @Get('authority') @Roles('CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'EXECUTIVE', 'INSURER_ADMIN', 'COMPLIANCE')
  list(@Auth() a: AuthContext) { return this.authority.list(a.tenantId!); }
  @Post('authority') @HttpCode(201) @Roles('CLAIMS_MANAGER', 'INSURER_ADMIN')
  propose(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(propose)) b: z.infer<typeof propose>) { return this.authority.propose(a, c, b); }
  @Post('authority/:id/decide') @HttpCode(200) @Roles('EXECUTIVE')
  decide(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(decide)) b: z.infer<typeof decide>) { return this.authority.decide(a, c, id, b.decision === 'APPROVE', b.note); }
  @Post('claims/:id/reserve') @HttpCode(200) @Roles('CLAIMS_MANAGER')
  reserve(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(reserve)) b: z.infer<typeof reserve>) { return this.reserves.change(a, c, id, b.amountPaisa, b.reason); }
}
