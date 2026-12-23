import type { NextFunction, Response } from 'express';
import { readCookie } from '../auth/session.middleware.js';
import type { PlatformAuthService } from './platform-auth.service.js';
import { PLATFORM_COOKIE, type PlatformRequest } from './platform.types.js';

/**
 * Looks up the platform cookie on requests to the platform area. It never
 * sets a restaurant for the request: platform code reads across restaurants
 * through its own explicit database path, not by pretending to be one.
 */
export function platformSessionMiddleware(
  auth: PlatformAuthService,
  prefix: string,
) {
  return (req: PlatformRequest, _res: Response, next: NextFunction): void => {
    if (!req.originalUrl.startsWith(prefix)) return next();
    const token = readCookie(req.headers.cookie, PLATFORM_COOKIE);
    if (!token) return next();
    auth
      .resolveSession(token)
      .then((context) => {
        if (context) req.platformAuth = context;
        next();
      })
      .catch((error: unknown) => {
        req.platformAuthError = error;
        next();
      });
  };
}
