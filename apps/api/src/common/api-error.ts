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
