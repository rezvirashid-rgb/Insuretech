import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Role } from '@rokkhok/shared';

export interface AuthContext {
  userId: string;
  membershipId: string;
  orgId: string;
  orgType: string;
  tenantId: string | null;
  roles: Role[];
  scope: Record<string, unknown>;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { auth?: AuthContext; correlationId?: string }
  }
}

export const IS_PUBLIC = 'isPublic';
export const ROLES_KEY = 'roles';
export const REQUIRE_TENANT = 'requireTenant';

/** Skips authentication. */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Requires at least one of the given roles. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
/** Requires the active membership to belong to an insurer tenant. */
export const RequireTenant = () => SetMetadata(REQUIRE_TENANT, true);

export const Auth = createParamDecorator((_d: unknown, ctx: ExecutionContext): AuthContext => {
  const req = ctx.switchToHttp().getRequest();
  return req.auth as AuthContext;
});
export const CorrelationId = createParamDecorator((_d: unknown, ctx: ExecutionContext): string => {
  return ctx.switchToHttp().getRequest().correlationId as string;
});
