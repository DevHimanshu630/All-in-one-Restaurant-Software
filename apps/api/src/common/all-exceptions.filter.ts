import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { type ApiErrorBody, ERROR_CODES } from './api-error.js';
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

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const body: ApiErrorBody = {
      error: {
        code: ERROR_CODES[status] ?? `HTTP_${status}`,
        // Never leak internal error text for unexpected failures.
        message:
          exception instanceof HttpException && status < 500
            ? exception.message
            : 'Something went wrong. Please try again.',
        requestId,
      },
    };

    if (exception instanceof ValidationException) {
      body.error.code = 'VALIDATION_FAILED';
      body.error.details = exception.details;
    }

    if (status >= 500) {
      this.logger.error(
        `${req.method} ${req.originalUrl} failed [${requestId}]`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    res.status(status).json(body);
  }
}
