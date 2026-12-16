import {
  createParamDecorator,
  type ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { AuthContext, AuthedRequest } from './auth.types.js';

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
