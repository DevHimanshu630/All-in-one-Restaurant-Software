import {
  createParamDecorator,
  type ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { AuthContext, AuthedRequest } from './auth.types.js';
import type { Permission } from './permissions.js';

export const IS_PUBLIC = 'auth:public';

/** Marks an endpoint that needs no sign-in. Everything else requires one. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** The signed-in user of the current request. */
export const CurrentAuth = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthContext => {
    const auth = ctx.switchToHttp().getRequest<AuthedRequest>().auth;
    if (!auth) throw new Error('@CurrentAuth() used on a public endpoint.');
    return auth;
  },
);

export const REQUIRED_PERMISSION = 'auth:permission';

/**
 * Names the permission an endpoint needs. A signed-in user whose role does
 * not include it gets 403. With several, any one of them is enough.
 */
export const RequirePermission = (...permissions: Permission[]) =>
  SetMetadata(REQUIRED_PERMISSION, permissions);

export const ALLOWED_BEFORE_PASSWORD_CHANGE = 'auth:before-password-change';

/**
 * Marks the few endpoints a user may call while they still have a temporary
 * password. Everything else is blocked until they choose their own.
 */
export const AllowedBeforePasswordChange = () =>
  SetMetadata(ALLOWED_BEFORE_PASSWORD_CHANGE, true);
