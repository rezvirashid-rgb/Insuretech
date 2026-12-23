import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, CorrelationId, RequireTenant, Roles, type AuthContext } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { CessionService } from './cession.service';
import { StatementService } from './statement.service';

export const quarterKey = z.string().regex(/^20\d{2}-Q[1-4]$/, 'A quarter looks like 2026-Q1');
const prepare = z.object({ reinsurer: z.string().regex(/^[A-Z0-9_]{2,30}$/), quarter: quarterKey });
const note = z.object({ note: z.string().trim().min(3).max(500) });
const letter = z.object({ text: z.string().trim().min(3).max(4000) });

@Controller('v1/tenant/reinsurance')
@RequireTenant()
export class ReinsuranceController {
  constructor(private readonly cessions: CessionService, private readonly statements: StatementService) {}
  @Get() @Roles('FINANCE_MAKER', 'FINANCE_CHECKER', 'EXECUTIVE', 'COMPLIANCE', 'INSURER_ADMIN') overview(@Auth() a: AuthContext) { return this.statements.overview(a.tenantId!); }
  @Post('run') @HttpCode(200) @Roles('FINANCE_MAKER') run(@Auth() a: AuthContext, @CorrelationId() c: string) { return this.cessions.run(a.tenantId!, c); }
  @Post('statements') @HttpCode(200) @Roles('FINANCE_MAKER') prepare(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(prepare)) b: z.infer<typeof prepare>) { return this.statements.prepare(a, c, b.reinsurer, b.quarter); }
  @Post('statements/:id/letter') @HttpCode(200) @Roles('FINANCE_MAKER', 'FINANCE_CHECKER') letter(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(letter)) b: z.infer<typeof letter>) { return this.statements.letter(a, c, id, b.text); }
  @Post('statements/:id/settle') @HttpCode(200) @Roles('FINANCE_CHECKER') settle(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(note)) b: z.infer<typeof note>) { return this.statements.settle(a, c, id, b.note); }
}

/** Quota share, reinsurer statements and settlement (ADR-020). */
@Module({ controllers: [ReinsuranceController], providers: [CessionService, StatementService], exports: [CessionService, StatementService] })
export class ReinsuranceModule {}
