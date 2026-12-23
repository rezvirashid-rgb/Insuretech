import { Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import { Auth, CorrelationId, Public, RequireTenant, Roles, type AuthContext } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { FingerprintService } from './fingerprint.service';
import { LedgerService } from './ledger.service';
import { PolicyVersionService } from './policy-version.service';
import { RecordsService } from './records.service';

const uuid = new ParseUUIDPipe();
const READERS = ['FINANCE_MAKER', 'FINANCE_CHECKER', 'EXECUTIVE', 'COMPLIANCE', 'INSURER_ADMIN'] as const;
const date = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Not a date').transform((s) => new Date(s));
const tbQ = z.object({ asOf: date.optional() });
const monthQ = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/).optional();
const entQ = z.object({ account: z.string().regex(/^\d{4}(,\d{4}){0,19}$/, 'Accounts look like 4000,4010').optional(), from: monthQ, to: monthQ, line: z.string().max(20).optional(), policyId: z.string().uuid().optional(), claimId: z.string().uuid().optional(), beforeSeq: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().min(1).max(200).optional() });
const asOfQ = z.object({ effectiveAt: date.optional(), knownAt: date.optional() });

@Controller('v1/tenant')
@RequireTenant()
export class LedgerController {
  constructor(private readonly prisma: PrismaService, private readonly ledger: LedgerService, private readonly seals: FingerprintService, private readonly versions: PolicyVersionService, private readonly records: RecordsService, private readonly clock: ClockService, private readonly audit: AuditService) {}

  @Get('ledger/trial-balance') @Roles(...READERS) tb(@Auth() a: AuthContext, @Query(new ZodPipe(tbQ)) q: z.output<typeof tbQ>) { return this.ledger.trialBalance(a.tenantId!, q.asOf); }
  @Get('ledger/entries') @Roles(...READERS) entries(@Auth() a: AuthContext, @Query(new ZodPipe(entQ)) q: z.output<typeof entQ>) { return this.ledger.entries(a.tenantId!, q); }
  @Get('ledger/seals') @Roles(...READERS) check(@Auth() a: AuthContext) { return this.seals.verify(a.tenantId!); }
  @Post('ledger/seals') @HttpCode(201) @Roles('FINANCE_CHECKER', 'COMPLIANCE', 'EXECUTIVE')
  async seal(@Auth() a: AuthContext, @CorrelationId() c: string) {
    const r = await this.seals.seal(a.tenantId!);
    if (r.sealed) await this.prisma.withTenant(a.tenantId!, (tx) => this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'ledger.sealed', entityType: 'book_fingerprint', entityId: String(r.sealNo), after: { hash: r.hash, entries: r.entries }, correlationId: c }));
    return r;
  }

  @Get('policies/:id/versions') @Roles(...READERS, 'CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'UNDERWRITER', 'HEAD_OF_UNDERWRITING')
  list(@Auth() a: AuthContext, @Param('id', uuid) id: string) { return this.prisma.withTenant(a.tenantId!, async (tx) => { await this.ledger.policyOf(tx, a.tenantId!, id); return this.versions.list(tx, id); }); }
  @Get('policies/:id/as-of') @Roles(...READERS, 'CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'UNDERWRITER', 'HEAD_OF_UNDERWRITING')
  async asOf(@Auth() a: AuthContext, @Param('id', uuid) id: string, @Query(new ZodPipe(asOfQ)) q: z.output<typeof asOfQ>) {
    const now = await this.clock.now(a.tenantId);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      await this.ledger.policyOf(tx, a.tenantId!, id);
      const v = await this.versions.asOf(tx, id, q.effectiveAt ?? now, q.knownAt ?? now);
      if (!v) throw new NotFoundException('No version of this policy applied on that date, as known then');
      return v;
    });
  }
  @Get('records/:subjectId') @Roles(...READERS, 'CLAIMS_OFFICER', 'CLAIMS_MANAGER')
  subject(@Auth() a: AuthContext, @Param('subjectId', uuid) id: string) { return this.prisma.withTenant(a.tenantId!, (tx) => this.records.forSubject(tx, id)); }
}

/** Glass insurer: anyone may check the seals; an auditor or the regulator may take the entries and recompute them. */
@Controller('v1')
export class BooksController {
  constructor(private readonly seals: FingerprintService) {}
  @Get('public/books/:code') @Public() check(@Param('code') code: string) { return this.seals.verifyByCode(code); }
  @Get('regulator/books/:code') @Roles('REGULATOR_VIEWER') export(@Param('code') code: string) { return this.seals.export(code); }
}
