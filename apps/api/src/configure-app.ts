import {
  type INestApplication,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from './auth/auth.service.js';
import { sessionMiddleware } from './auth/session.middleware.js';
import { AllExceptionsFilter } from './common/all-exceptions.filter.js';
import type { ApiErrorBody } from './common/api-error.js';
import {
  REQUEST_ID_HEADER,
  requestIdMiddleware,
} from './common/request-id.middleware.js';
import { ValidationException } from './common/validation.exception.js';
import { ENV, type Env } from './config/env.js';
import { requestLoggerMiddleware } from './logging/request-logger.middleware.js';

export const API_PREFIX = 'api/v1';

/**
 * Applies the settings every request relies on. Used by main.ts and by the
 * e2e tests, so tests run against the same behaviour as production.
 */
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix(API_PREFIX);
  app.use(requestIdMiddleware);
  app.use(requestLoggerMiddleware);
  // Present only when the app includes the auth module (some tests leave it out).
  let auth: AuthService | undefined;
  try {
    auth = app.get(AuthService, { strict: false });
  } catch {
    auth = undefined;
  }
  if (auth) app.use(sessionMiddleware(auth));
  // Browsers may call the API only from the web addresses listed in
  // CORS_ORIGINS. Other sites get no CORS headers, so their scripts are blocked.
  app.enableCors({
    origin: app.get<Env>(ENV).CORS_ORIGINS,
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
