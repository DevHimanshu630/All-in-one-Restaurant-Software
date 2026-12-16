import type { NextFunction, Response } from 'express';
import { TenantContext } from '../database/tenant-context.js';
import { RequestContext } from '../logging/request-context.js';
import type { AuthService } from './auth.service.js';
import { type AuthedRequest, SESSION_COOKIE } from './auth.types.js';

export function readCookie(
  header: string | undefined,
  name: string,
): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) {
      return decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return undefined;
}

/**
 * Looks up the session cookie on every request. When it is valid, the rest
 * of the request runs "as" that user's tenant, so the database only shows
 * that restaurant's rows, and log lines carry the tenant and user ids.
 * It never rejects a request itself: the auth guard decides that per route.
 */
export function sessionMiddleware(auth: AuthService) {
  return (req: AuthedRequest, _res: Response, next: NextFunction): void => {
    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    if (!token) return next();
    auth
      .resolveSession(token)
      .then((context) => {
        if (!context) return next();
        req.auth = context;
        RequestContext.setUserId(context.userId);
        TenantContext.run(context.tenantId, next);
      })
      .catch((error: unknown) => {
        // Reported by the auth guard, so it goes through the standard error format.
        req.authError = error;
        next();
      });
  };
}
