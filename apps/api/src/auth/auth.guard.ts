import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiException } from '../common/api-error.js';
import { IS_PUBLIC } from './auth.decorators.js';
import type { AuthedRequest } from './auth.types.js';

/**
 * Applied to every endpoint. An endpoint is private unless it is marked
 * @Public(), so a new endpoint can never be left open by forgetting a line.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<AuthedRequest>();
    if (req.authError) throw req.authError;
    if (!req.auth) {
      throw new ApiException(401, 'UNAUTHENTICATED', 'Sign in to continue.');
    }
    return true;
  }
}
