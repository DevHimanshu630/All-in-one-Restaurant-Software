import { BadRequestException } from '@nestjs/common';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { ApiErrorDetail } from './api-error.js';

export class ValidationException extends BadRequestException {
  readonly details: ApiErrorDetail[];

  constructor(issues: readonly StandardSchemaV1.Issue[]) {
    super('Request validation failed');
    this.details = issues.map((issue) => ({
      field: (issue.path ?? [])
        .map((part) =>
          typeof part === 'object' ? String(part.key) : String(part),
        )
        .join('.'),
      message: issue.message,
    }));
  }
}
