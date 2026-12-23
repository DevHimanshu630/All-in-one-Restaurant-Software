import {
  type INestApplication,
  Logger,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { REDIS } from './cache/cache.constants.js';
import { AuthService } from './auth/auth.service.js';
import { sessionMiddleware } from './auth/session.middleware.js';
import { PlatformAuthService } from './platform/platform-auth.service.js';
import { platformSessionMiddleware } from './platform/platform-session.middleware.js';
import { AllExceptionsFilter } from './common/all-exceptions.filter.js';
import type { ApiErrorBody } from './common/api-error.js';
import {
  REQUEST_ID_HEADER,
  requestIdMiddleware,
} from './common/request-id.middleware.js';
import { ValidationException } from './common/validation.exception.js';
import { rateLimitMiddleware, redisCounters } from './common/rate-limit.js';
import { ENV, type Env } from './config/env.js';
import { requestLoggerMiddleware } from './logging/request-logger.middleware.js';

export const API_PREFIX = 'api/v1';

/**
 * Applies the settings every request relies on. Used by main.ts and by the
 * e2e tests, so tests run against the same behaviour as production.
 */
export function configureApp(app: INestApplication): void {
  const env = app.get<Env>(ENV);
  const server = app.getHttpAdapter().getInstance() as {
    disable?: (name: string) => void;
    set?: (name: string, value: unknown) => void;
  };
  // Do not tell visitors which server software this is.
  server.disable?.('x-powered-by');
  // Behind a load balancer the visitor's address is in a header it adds.
  if (env.TRUST_PROXY > 0) server.set?.('trust proxy', env.TRUST_PROXY);
  app.setGlobalPrefix(API_PREFIX);
  app.use(requestIdMiddleware);
  app.use(securityHeaders(env));
  app.use(requestLoggerMiddleware);
  const limited = env.RATE_LIMIT
    ? env.RATE_LIMIT === 'on'
    : env.NODE_ENV !== 'test';
  if (limited) {
    try {
      const redis = app.get(REDIS, { strict: false });
      const logger = new Logger('RateLimit');
      app.use(
        rateLimitMiddleware(
          redisCounters(redis),
          `/${API_PREFIX}`,
          undefined,
          (error) =>
            logger.warn(
              `Limits not applied, the counters could not be reached: ${error instanceof Error ? error.message : String(error)}`,
            ),
        ),
      );
    } catch {
      // An app put together without the cache module (some tests) has no limits.
    }
  }
  // Present only when the app includes the auth module (some tests leave it out).
  let auth: AuthService | undefined;
  try {
    auth = app.get(AuthService, { strict: false });
  } catch {
    auth = undefined;
  }
  if (auth) app.use(sessionMiddleware(auth));
  // The platform administrator area has its own cookie and its own sessions.
  try {
    app.use(
      platformSessionMiddleware(
        app.get(PlatformAuthService, { strict: false }),
        `/${API_PREFIX}/platform/`,
      ),
    );
  } catch {
    // An app put together without the platform area (some tests).
  }
  // Browsers may call the API only from the web addresses listed in
  // CORS_ORIGINS. Other sites get no CORS headers, so their scripts are blocked.
  app.enableCors({
    origin: env.CORS_ORIGINS,
    credentials: true,
    exposedHeaders: [REQUEST_ID_HEADER],
  });
  app.useGlobalPipes(
    new StandardSchemaValidationPipe({
      exceptionFactory: (issues) => new ValidationException(issues),
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();
}

/**
 * Headers that tell the browser to be strict with what the API sends: never
 * guess a file type, never show a reply inside another site's frame, never
 * pass the address on, and in production use HTTPS only.
 */
export function securityHeaders(env: Pick<Env, 'NODE_ENV'>) {
  const https = env.NODE_ENV === 'production' || env.NODE_ENV === 'staging';
  return (_req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    res.setHeader('Referrer-Policy', 'no-referrer');
    // Menu photos are shown by the web app, which is the same site.
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    if (https) {
      res.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains',
      );
    }
    next();
  };
}

/**
 * Finishes start-up. Call it instead of `app.init()`.
 *
 * Nest answers unknown routes under /api/v1 through the exception filter, but
 * a path outside the prefix (for example /nope) would get Express's default
 * HTML page. This last handler keeps every 404 in the standard error format.
 * It must be registered after the routes, which is why it runs after init.
 */
export async function initApp(app: INestApplication): Promise<void> {
  await app.init();
  app.use((req: Request, res: Response) => {
    const body: ApiErrorBody = {
      error: {
        code: 'NOT_FOUND',
        message: `Cannot ${req.method} ${req.path}`,
        requestId: String(req.headers[REQUEST_ID_HEADER] ?? ''),
      },
    };
    res.status(404).json(body);
  });
}
