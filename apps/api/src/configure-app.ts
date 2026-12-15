import {
  type INestApplication,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import { AllExceptionsFilter } from './common/all-exceptions.filter.js';
import { requestIdMiddleware } from './common/request-id.middleware.js';
import { ValidationException } from './common/validation.exception.js';

export const API_PREFIX = 'api/v1';

/**
 * Applies the settings every request relies on. Used by main.ts and by the
 * e2e tests, so tests run against the same behaviour as production.
 */
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix(API_PREFIX);
  app.use(requestIdMiddleware);
  app.useGlobalPipes(
    new StandardSchemaValidationPipe({
      exceptionFactory: (issues) => new ValidationException(issues),
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();
}
