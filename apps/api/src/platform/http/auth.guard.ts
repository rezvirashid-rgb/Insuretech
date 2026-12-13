import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { Role } from '@rokkhok/shared';
import { PrismaService } from '../prisma/prisma.service';
import { IS_PUBLIC, REQUIRE_TENANT, ROLES_KEY } from './auth-context';
import { TokenService } from './token.service';

/** Authenticates the bearer token, loads the live membership (so revocation is immediate), then enforces roles. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly tokens: TokenService, private readonly prisma: PrismaService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<Request>();
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) throw new UnauthorizedException('Missing bearer token');
    const claims = this.tokens.verifyAccess(token);
    if (!claims) throw new UnauthorizedException('Invalid or expired token');

    const m = await this.prisma.withSystem('auth: load membership', (tx) =>
      tx.membership.findUnique({ where: { id: claims.mid }, include: { organization: true, user: true } }),
    );
    if (!m || m.userId !== claims.sub || m.status !== 'ACTIVE' || m.user.status !== 'ACTIVE' || m.organization.status !== 'ACTIVE') {
      throw new UnauthorizedException('Membership is not active');
    }
    req.auth = {
      userId: m.userId, membershipId: m.id, orgId: m.organizationId, orgType: m.organization.type,
      tenantId: m.tenantId, roles: m.roles as Role[], scope: (m.scope ?? {}) as Record<string, unknown>,
    };

    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, targets);
    if (roles?.length && !roles.some((r) => req.auth!.roles.includes(r))) throw new ForbiddenException('Insufficient role');
    if (this.reflector.getAllAndOverride<boolean>(REQUIRE_TENANT, targets) && !req.auth.tenantId) {
      throw new ForbiddenException('An insurer tenant context is required');
    }
    return true;
  }
}
