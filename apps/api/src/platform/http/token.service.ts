import { Injectable } from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { env } from '../env';

export interface AccessClaims { sub: string; mid: string; typ: 'access' }

@Injectable()
export class TokenService {
  signAccess(userId: string, membershipId: string): string {
    return jwt.sign({ sub: userId, mid: membershipId, typ: 'access' } satisfies AccessClaims, env().JWT_SECRET, {
      algorithm: 'HS256', expiresIn: '15m', issuer: 'rokkhok',
    });
  }
  verifyAccess(token: string): AccessClaims | null {
    try {
      const c = jwt.verify(token, env().JWT_SECRET, { algorithms: ['HS256'], issuer: 'rokkhok' }) as AccessClaims;
      return c.typ === 'access' ? c : null;
    } catch { return null; }
  }
}
