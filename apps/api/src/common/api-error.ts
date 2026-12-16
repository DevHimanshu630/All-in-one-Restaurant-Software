import { HttpException } from '@nestjs/common';
import { z } from 'zod';

/** One field-level problem inside a validation error. */
export interface ApiErrorDetail {
  field: string;
  message: string;
}

/** The single error format returned by every endpoint. */
export interface ApiErrorBody {
  error: {
    /** Stable machine-readable code, for example `VALIDATION_FAILED`. */
    code: string;
    /** Human-readable message, safe to show to a user. */
    message: string;
    details?: ApiErrorDetail[];
    /** Same value as the `x-request-id` response header. */
    requestId: string;
  };
}

export const ERROR_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'UNPROCESSABLE',
  429: 'RATE_LIMITED',
  500: 'INTERNAL_ERROR',
  503: 'SERVICE_UNAVAILABLE',
};

/** The error format as a schema, for the API documentation. */
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z
      .array(z.object({ field: z.string(), message: z.string() }))
      .optional(),
    requestId: z.string(),
  }),
});

export const API_ERROR_EXAMPLE: ApiErrorBody = {
  error: {
    code: 'VALIDATION_FAILED',
    message: 'Request validation failed',
    details: [
      {
        field: 'name',
        message: 'Too small: expected string to have >=1 characters',
      },
    ],
    requestId: '93e7b91e-7f02-447d-98d9-69d68ac214f1',
  },
};

/**
 * An expected error with its own stable code, for cases the generic HTTP
 * codes do not describe, for example `INVALID_CREDENTIALS` or `EMAIL_TAKEN`.
 */
export class ApiException extends HttpException {
  constructor(
    status: number,
    readonly code: string,
    message: string,
    readonly details?: ApiErrorDetail[],
  ) {
    super(message, status);
  }
}
