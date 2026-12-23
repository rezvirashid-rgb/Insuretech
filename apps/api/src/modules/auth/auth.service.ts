import { BadRequestException, HttpException, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { normalizeBdMobile, ROLE_PORTAL, type Role } from '@rokkhok/shared';
import { SmsPort } from '../../adapters/sms/sms.port';
import { AuditService } from '../../platform/audit/audit.service';
import { env } from '../../platform/env';
import { TokenService } from '../../platform/http/token.service';
import { PrismaService, Tx } from '../../platform/prisma/prisma.service';

const OTP_TTL_MS = 5 * 60_000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_MAX_REQUESTS = 3; // per mobile per 10 minutes
const REFRESH_TTL_MS = 30 * 24 * 3600_000;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export interface MembershipView {
  id: string; organizationId: string; organizationName: string; organizationType: string;
  tenantId: string | null; roles: string[]; portal: string; isDefault: boolean;
}
export interface SessionResult {
  accessToken: string; refreshToken: string; expiresInSeconds: number;
  user: { id: string; name: string; mobile: string; locale: string };
  activeMembershipId: string | null; memberships: MembershipView[];
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService, private readonly tokens: TokenService,
    private readonly sms: SmsPort, private readonly audit: AuditService,
  ) {}

  private hashCode(mobile: string, code: string) {
    return createHmac('sha256', env().JWT_SECRET).update(`${mobile}:${code}`).digest('hex');
  }

  async requestOtp(rawMobile: string, correlationId?: string) {
    const mobile = normalizeBdMobile(rawMobile);
    if (!mobile) throw new BadRequestException('Invalid Bangladeshi mobile number');

    const since = new Date(Date.now() - 10 * 60_000);
    const recent = await this.prisma.withSystem('otp rate check', (tx) =>
      tx.otpChallenge.count({ where: { mobile, createdAt: { gte: since } } }));
    if (recent >= OTP_MAX_REQUESTS) throw new HttpException('Too many OTP requests. Try again later.', 429);

    const code = env().DEMO_FIXED_OTP ?? String(randomInt(100000, 1000000));
    await this.prisma.withSystem('otp create', (tx) =>
      tx.otpChallenge.create({ data: { mobile, codeHash: this.hashCode(mobile, code), expiresAt: new Date(Date.now() + OTP_TTL_MS) } }));
    await this.sms.send({ to: mobile, kind: 'OTP', body: `Your Rokkhok code is ${code}. It expires in 5 minutes. Do not share it.` });
    return { sent: true, expiresInSeconds: OTP_TTL_MS / 1000, correlationId };
  }

  async verifyOtp(rawMobile: string, code: string): Promise<SessionResult> {
    const mobile = normalizeBdMobile(rawMobile);
    if (!mobile) throw new BadRequestException('Invalid Bangladeshi mobile number');

    if (!(await this.checkCode(mobile, code))) throw new UnauthorizedException('Invalid or expired code');
    return this.startSession(await this.prisma.withSystem('customer', async (tx) => (await this.findOrCreateCustomer(tx, mobile)).id), null);
  }

  /** Uses up the code sent to a number. Also proves that a wallet number belongs to the person typing. */
  async checkCode(mobile: string, code: string): Promise<boolean> {
    // Failures are returned (not thrown) from the transaction so the attempt counter commits.
    return this.prisma.withSystem('otp verify', async (tx) => {
      const ch = await tx.otpChallenge.findFirst({
        where: { mobile, consumedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' },
      });
      if (!ch || ch.attempts >= OTP_MAX_ATTEMPTS) return false;
      const expected = Buffer.from(ch.codeHash);
      const given = Buffer.from(this.hashCode(mobile, code));
      if (expected.length !== given.length || !timingSafeEqual(given, expected)) {
        await tx.otpChallenge.update({ where: { id: ch.id }, data: { attempts: { increment: 1 } } });
        return false;
      }
      await tx.otpChallenge.update({ where: { id: ch.id }, data: { consumedAt: new Date() } });
      return true;
    });
  }

  /** First login by an unknown mobile creates a CUSTOMER user, its own customer org, and a Party with a UCID. */
  private async findOrCreateCustomer(tx: Tx, mobile: string) {
    const existing = await tx.user.findUnique({ where: { mobile } });
    if (existing) {
      if (existing.status !== 'ACTIVE') throw new UnauthorizedException('Account is disabled');
      return existing;
    }
    const user = await tx.user.create({ data: { mobile, name: mobile } });
    const org = await tx.organization.create({ data: { type: 'CUSTOMER', name: `Customer ${mobile}` } });
    await tx.membership.create({ data: { userId: user.id, organizationId: org.id, roles: ['CUSTOMER'], isDefault: true } });
    await tx.party.create({ data: { ucid: newUcid(), fullName: mobile, mobile, userId: user.id } });
    await this.audit.record(tx, { tenantId: null, actorUserId: user.id, action: 'customer.self_registered', entityType: 'user', entityId: user.id });
    return user;
  }

  async startSession(userId: string, membershipId: string | null): Promise<SessionResult> {
    const { user, memberships } = await this.prisma.withSystem('session start', async (tx) => ({
      user: await tx.user.findUniqueOrThrow({ where: { id: userId } }),
      memberships: await tx.membership.findMany({ where: { userId, status: 'ACTIVE' }, include: { organization: true }, orderBy: { createdAt: 'asc' } }),
    }));
    if (!memberships.length) throw new UnauthorizedException('No active membership');
    const active = membershipId ? memberships.find((m) => m.id === membershipId) : memberships.find((m) => m.isDefault) ?? memberships[0];
    if (!active) throw new UnauthorizedException('Unknown membership');

    const refreshToken = randomBytes(32).toString('base64url');
    await this.prisma.withSystem('refresh create', (tx) => tx.refreshToken.create({
      data: { userId, membershipId: active.id, tokenHash: sha256(refreshToken), expiresAt: new Date(Date.now() + REFRESH_TTL_MS) },
    }));
    return {
      accessToken: this.tokens.signAccess(userId, active.id), refreshToken, expiresInSeconds: 900,
      user: { id: user.id, name: user.name, mobile: user.mobile, locale: user.locale },
      activeMembershipId: active.id,
      memberships: memberships.map((m) => ({
        id: m.id, organizationId: m.organizationId, organizationName: m.organization.name,
        organizationType: m.organization.type, tenantId: m.tenantId, roles: m.roles,
        portal: ROLE_PORTAL[m.roles[0] as Role] ?? 'customer', isDefault: m.isDefault,
      })),
    };
  }

  /** Rotates the refresh token. Presenting an already-used token revokes every session of that user. */
  async refresh(token: string): Promise<SessionResult> {
    const row = await this.prisma.withSystem('refresh lookup', (tx) => tx.refreshToken.findUnique({ where: { tokenHash: sha256(token) } }));
    if (!row) throw new UnauthorizedException('Invalid refresh token');
    if (row.revokedAt) {
      await this.prisma.withSystem('refresh reuse detected', (tx) =>
        tx.refreshToken.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: new Date() } }));
      throw new UnauthorizedException('Refresh token reuse detected; all sessions revoked');
    }
    if (row.expiresAt < new Date()) throw new UnauthorizedException('Refresh token expired');
    const session = await this.startSession(row.userId, row.membershipId);
    await this.prisma.withSystem('refresh rotate', async (tx) => {
      const next = await tx.refreshToken.findUniqueOrThrow({ where: { tokenHash: sha256(session.refreshToken) } });
      await tx.refreshToken.update({ where: { id: row.id }, data: { revokedAt: new Date(), replacedById: next.id } });
    });
    return session;
  }

  async switchMembership(userId: string, membershipId: string): Promise<SessionResult> {
    return this.startSession(userId, membershipId);
  }

  async logout(userId: string) {
    await this.prisma.withSystem('logout', (tx) =>
      tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }));
  }
}

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function newUcid(): string {
  const bytes = randomBytes(10);
  const body = Array.from(bytes, (b) => ALPHABET[b % 32]).join('');
  return `RKK-${body.slice(0, 5)}-${body.slice(5)}`;
}
