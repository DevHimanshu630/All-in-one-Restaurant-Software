import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { TenantContext } from '../database/tenant-context.js';
import { RequestContext } from '../logging/request-context.js';
import { ApiException, type ApiErrorBody, ERROR_CODES } from './api-error.js';
import { reportError } from './error-reporter.js';
import { REQUEST_ID_HEADER } from './request-id.middleware.js';
import { ValidationException } from './validation.exception.js';

/** Turns every thrown error into the standard error format. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const requestId = String(req.headers[REQUEST_ID_HEADER] ?? '');
    const path = req.originalUrl.split('?')[0];

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const body: ApiErrorBody = {
      error: {
        code: ERROR_CODES[status] ?? `HTTP_${status}`,
        // Never leak internal error text for unexpected failures.
        message:
          // An ApiException is written for the user even when it is a 503
          // (maintenance mode says when to come back).
          exception instanceof ApiException ||
          (exception instanceof HttpException && status < 500)
            ? exception.message
            : 'Something went wrong. Please try again.',
        requestId,
      },
    };

    if (exception instanceof ApiException) {
      body.error.code = exception.code;
      if (exception.details) body.error.details = exception.details;
    }
    if (exception instanceof ValidationException) {
      body.error.code = 'VALIDATION_FAILED';
      body.error.details = exception.details;
    }

    // A deliberate 5xx (maintenance) is not a fault to report.
    if (
      status >= 500 &&
      !(exception instanceof ApiException && status === 503)
    ) {
      // The logger adds the request id and tenant id to this line by itself.
      this.logger.error(
        { message: 'Unhandled error', method: req.method, path },
        exception instanceof Error ? exception.stack : String(exception),
      );
      reportError(exception, {
        requestId,
        tenantId: TenantContext.get(),
        userId: RequestContext.get()?.userId,
        method: req.method,
        path,
      });
    }

    res.status(status).json(body);
  }
}
