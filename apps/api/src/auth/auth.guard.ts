import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiException } from '../common/api-error.js';
import {
  ALLOWED_BEFORE_PASSWORD_CHANGE,
  IS_PUBLIC,
  REQUIRED_PERMISSION,
} from './auth.decorators.js';
import type { AuthedRequest } from './auth.types.js';
import type { Permission } from './permissions.js';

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

    const targets = [context.getHandler(), context.getClass()];
    if (
      req.auth.mustChangePassword &&
      !this.reflector.getAllAndOverride<boolean>(
        ALLOWED_BEFORE_PASSWORD_CHANGE,
        targets,
      )
    ) {
      throw new ApiException(
        403,
        'PASSWORD_CHANGE_REQUIRED',
        'Choose your own password before continuing.',
      );
    }

    const needed = this.reflector.getAllAndOverride<Permission[] | undefined>(
      REQUIRED_PERMISSION,
      targets,
    );
    const held = req.auth.permissions;
    if (needed?.length && !needed.some((p) => held.includes(p))) {
      throw new ApiException(
        403,
        'FORBIDDEN',
        'You do not have permission to do this.',
      );
    }
    return true;
  }
}
