import { ConflictException, HttpException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { Claim, Prisma } from '@prisma/client';
import { createHash, createPublicKey, randomBytes, verify, type JsonWebKey } from 'node:crypto';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { RecordsService } from '../ledger/records.service';
import { FraudService } from './fraud.service';

const MINUTES = 10, PER_DAY = 40, MAX_BYTES = 1_500_000, SKEW = 60_000;
export interface PhoneKey { kty: 'EC'; crv: 'P-256'; x: string; y: string }
export interface SealIn { image: string; capturedAt: Date; lat?: number; lng?: number; signature: string }

/** What the phone signs. Every fact we later rely on is inside, so none of them can be swapped afterwards. */
export const signedText = (p: { id: string; nonce: string; sha256: string; capturedAt: Date; lat?: number; lng?: number }) => ['rokkhok-photo-v1', p.id, p.nonce, p.sha256, p.capturedAt.toISOString(), p.lat ?? '', p.lng ?? ''].join('|');
const mimeOf = (b: Buffer) => (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? 'image/jpeg' : b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'image/png' : null);

/**
 * Proof at capture (ADR-018). We ask for a photo, the phone signs it with time and place, and we hash the picture
 * ourselves. This proves the file did not change after signing and that it answers our request. It does not prove
 * that the scene is real, nor that a camera was used, and staff screens say so.
 */
@Injectable()
export class CaptureService {
  constructor(private readonly prisma: PrismaService, private readonly clock: ClockService, private readonly audit: AuditService, private readonly records: RecordsService, private readonly fraud: FraudService) {}

  async request(a: AuthContext, b: { policyId: string; publicKey: PhoneKey }) {
    const now = await this.clock.now(), { kty, crv, x, y } = b.publicKey;
    try { createPublicKey({ key: { kty, crv, x, y } as JsonWebKey, format: 'jwk' }); } catch { throw new UnprocessableEntityException('This is not a valid phone key'); }
    return this.prisma.withSystem('photo request', async (tx) => {
      const party = await tx.party.findUnique({ where: { userId: a.userId } });
      const pol = party && (await tx.policy.findFirst({ where: { id: b.policyId, partyId: party.id } }));
      if (!pol) throw new NotFoundException('Policy not found');
      if (await tx.capture.count({ where: { userId: a.userId, issuedAt: { gte: new Date(now.getTime() - 86400000) } } }) >= PER_DAY) throw new HttpException('Too many photos today. Please try again tomorrow.', 429);
      const c = await tx.capture.create({ data: {
        tenantId: pol.tenantId, userId: a.userId, policyId: pol.id, nonce: randomBytes(24).toString('base64url'), publicKey: { kty, crv, x, y },
        deviceId: createHash('sha256').update(`${x}.${y}`).digest('hex').slice(0, 16), issuedAt: now, expiresAt: new Date(now.getTime() + MINUTES * 60_000),
      } });
      return { id: c.id, nonce: c.nonce, issuedAt: c.issuedAt, expiresAt: c.expiresAt };
    });
  }

  async seal(a: AuthContext, cid: string, id: string, b: SealIn) {
    const now = await this.clock.now();
    return this.prisma.withSystem('photo seal', async (tx) => {
      const c = await tx.capture.findFirst({ where: { id, userId: a.userId } });
      if (!c) throw new NotFoundException('Photo request not found');
      if (c.sealedAt) throw new ConflictException('This photo request was already used');
      if (now > c.expiresAt) throw new ConflictException('This photo request has expired. Please take the photo again.');
      const image = Buffer.from(b.image, 'base64');
      if (!image.length || image.length > MAX_BYTES) throw new UnprocessableEntityException('The photo is empty or too large');
      if (!mimeOf(image)) throw new UnprocessableEntityException('Please send a JPEG or PNG photo');
      if (b.capturedAt.getTime() < c.issuedAt.getTime() - 1000 || b.capturedAt.getTime() > now.getTime() + SKEW) throw new UnprocessableEntityException('The photo was not taken after our request');
      const sha256 = createHash('sha256').update(image).digest('hex');
      const key = createPublicKey({ key: c.publicKey as unknown as JsonWebKey, format: 'jwk' });
      const ok = verify('sha256', Buffer.from(signedText({ id, nonce: c.nonce, sha256, capturedAt: b.capturedAt, lat: b.lat, lng: b.lng })), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(b.signature, 'base64'));
      if (!ok) throw new UnprocessableEntityException('The signature does not match this photo');
      // Two requests at once: only the first may use it.
      const { count } = await tx.capture.updateMany({ where: { id, sealedAt: null }, data: { sealedAt: now, capturedAt: b.capturedAt, sha256, lat: b.lat, lng: b.lng, image } });
      if (!count) throw new ConflictException('This photo request was already used');
      await this.audit.record(tx, { tenantId: c.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'photo.sealed', entityType: 'capture', entityId: id, after: { sha256, capturedAt: b.capturedAt.toISOString(), located: b.lat !== undefined }, correlationId: cid });
      return { id, sha256, capturedAt: b.capturedAt, located: b.lat !== undefined };
    });
  }

  /** Puts signed photos on one of the customer's own claims, as evidence, and looks for the same picture elsewhere. */
  async attachToMine(a: AuthContext, cid: string, claimId: string, ids: string[]) {
    return this.prisma.withSystem('photo attach', async (tx) => {
      const party = await tx.party.findUnique({ where: { userId: a.userId } });
      const c = await tx.claim.findUnique({ where: { id: claimId } });
      if (!c || !party || !(await tx.policy.findFirst({ where: { id: c.policyId, partyId: party.id }, select: { id: true } }))) throw new NotFoundException('Claim not found');
      if (['APPROVED', 'PAYMENT_INSTRUCTED', 'PAID', 'REJECTED', 'WITHDRAWN'].includes(c.status)) throw new ConflictException(`This claim is ${c.status}`);
      return { attached: await this.attach(tx, a, cid, c, ids) };
    });
  }
  async attach(tx: Tx, a: AuthContext, cid: string, claim: Claim, ids: string[]) {
    const wanted = [...new Set(ids)]; if (!wanted.length) return 0;
    const caps = await tx.capture.findMany({ where: { id: { in: wanted }, userId: a.userId, policyId: claim.policyId, sealedAt: { not: null }, claimId: null }, omit: { image: true } });
    if (caps.length !== wanted.length) throw new ConflictException('A photo is not signed, is for another policy, or was already used');
    const { count } = await tx.capture.updateMany({ where: { id: { in: wanted }, claimId: null }, data: { claimId: claim.id } });
    if (count !== wanted.length) throw new ConflictException('A photo was already used');
    await this.records.addEvidence(tx, caps.map((p) => ({ tenantId: claim.tenantId, subjectType: 'claim', subjectId: claim.id, kind: 'PHOTO' as const, source: 'signed_capture', sha256: p.sha256!, capturedAt: p.capturedAt!, lat: p.lat ?? undefined, lng: p.lng ?? undefined, detail: { captureId: p.id, deviceId: p.deviceId, signed: true }, userId: a.userId })));
    const fresh = await tx.claim.findUniqueOrThrow({ where: { id: claim.id } }), d = (fresh.details ?? {}) as Record<string, unknown>;
    const photoHashes = [...new Set([...((d.photoHashes as string[] | undefined) ?? []), ...caps.map((p) => p.sha256!)])];
    await tx.claim.update({ where: { id: claim.id }, data: { details: { ...d, photoHashes } as Prisma.InputJsonValue } });
    const pol = await tx.policy.findUniqueOrThrow({ where: { id: claim.policyId } });
    await this.fraud.evaluate(tx, { claimId: claim.id, tenantId: claim.tenantId, policyId: pol.id, partyId: pol.partyId, lossDate: claim.lossDate, policyStartsAt: pol.startsAt, photoHashes });
    await this.audit.record(tx, { tenantId: claim.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'claim.photos_added', entityType: 'claim', entityId: claim.id, after: { captures: wanted }, correlationId: cid });
    return count;
  }

  /** For claims staff. The stored picture is hashed again every time somebody looks at it. */
  async image(tenantId: string, claimId: string, id: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const c = await tx.capture.findFirst({ where: { id, claimId } });
      if (!c?.image) throw new NotFoundException('Photo not found');
      const b = Buffer.from(c.image);
      return { mime: mimeOf(b), base64: b.toString('base64'), unchanged: createHash('sha256').update(b).digest('hex') === c.sha256 };
    });
  }
}
