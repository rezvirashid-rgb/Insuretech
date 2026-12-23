import { Body, Controller, Get, Header, HttpCode, Module, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, CorrelationId, RequireTenant, Roles, type AuthContext } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { toCsv } from '../distribution/dashboard.service';
import { quarterKey } from '../reinsurance/reinsurance.module';
import { ChecksService } from './checks.service';
import { ReturnsService, type ReturnLine } from './returns.service';

const uuid = new ParseUUIDPipe();
const READERS = ['COMPLIANCE', 'EXECUTIVE', 'FINANCE_CHECKER', 'FINANCE_MAKER', 'INSURER_ADMIN'] as const;
const prepare = z.object({ quarter: quarterKey });
const note = z.object({ note: z.string().trim().min(3).max(500) });
const notes = z.object({ notes: z.string().trim().max(4000) });

@Controller('v1/tenant')
@RequireTenant()
export class ReturnsController {
  constructor(private readonly returns: ReturnsService, private readonly checks: ChecksService) {}
  @Get('returns') @Roles(...READERS) list(@Auth() a: AuthContext) { return this.returns.list(a.tenantId!); }
  @Post('returns') @HttpCode(201) @Roles('COMPLIANCE') prepare(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(prepare)) b: z.infer<typeof prepare>) { return this.returns.prepare(a, c, b.quarter); }
  @Get('returns/:id/verify') @Roles(...READERS) verify(@Auth() a: AuthContext, @Param('id', uuid) id: string) { return this.returns.verify(a.tenantId!, id); }
  @Get('returns/:id/lines/:code') @Roles(...READERS) trace(@Auth() a: AuthContext, @Param('id', uuid) id: string, @Param('code') code: string) { return this.returns.trace(a.tenantId!, id, code); }
  @Get('returns/:id/csv') @Header('content-type', 'text/csv; charset=utf-8') @Roles(...READERS)
  async csv(@Auth() a: AuthContext, @Param('id', uuid) id: string) {
    const r = (await this.returns.list(a.tenantId!)).returns.find((x) => x.id === id);
    return toCsv(((r?.lines ?? []) as unknown as ReturnLine[]).map((l) => ({ code: l.code, label: l.label, taka: (l.paisa / 100).toFixed(2), accounts: l.accounts.join(' '), measure: l.measure })), ['code', 'label', 'taka', 'accounts', 'measure']);
  }
  @Post('returns/:id/notes') @HttpCode(200) @Roles('COMPLIANCE') notes(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(notes)) b: z.infer<typeof notes>) { return this.returns.notes(a, c, id, b.notes); }
  @Post('returns/:id/sign') @HttpCode(200) @Roles('COMPLIANCE') sign(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(note)) b: z.infer<typeof note>) { return this.returns.step(a, c, id, 'sign', b.note); }
  @Post('returns/:id/file') @HttpCode(200) @Roles('EXECUTIVE') file(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(note)) b: z.infer<typeof note>) { return this.returns.step(a, c, id, 'file', b.note); }
  @Get('compliance/findings') @Roles(...READERS) findings(@Auth() a: AuthContext) { return this.checks.list(a.tenantId!); }
  @Post('compliance/run') @HttpCode(200) @Roles('COMPLIANCE') run(@Auth() a: AuthContext) { return this.checks.run(a.tenantId!); }
}

@Controller('v1/regulator')
export class RegulatorReturnsController {
  constructor(private readonly returns: ReturnsService) {}
  @Get('returns') @Roles('REGULATOR_VIEWER') filed() { return this.returns.forRegulator(); }
}

/** Fixed compliance checks and the regulator's return (ADR-022). */
@Module({ controllers: [ReturnsController, RegulatorReturnsController], providers: [ReturnsService, ChecksService], exports: [ReturnsService, ChecksService] })
export class ComplianceModule {}
