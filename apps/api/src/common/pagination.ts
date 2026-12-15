import { z } from 'zod';

export const MAX_PAGE_SIZE = 100;
export const DEFAULT_PAGE_SIZE = 20;

export interface Sort<F extends string = string> {
  field: F;
  direction: 'asc' | 'desc';
}

/**
 * Query schema shared by every list endpoint:
 * `?page=1&pageSize=20&sort=name:asc`.
 *
 * `sortable` is the allow-list of fields a client may sort by. Anything else
 * is rejected, so a client can never sort by (or probe) an arbitrary column.
 */
export function paginationQuery<const F extends string>(
  sortable: readonly [F, ...F[]],
  defaultSort: Sort<F>,
) {
  return z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_PAGE_SIZE)
      .default(DEFAULT_PAGE_SIZE),
    sort: z
      .string()
      .optional()
      .transform((value, ctx): Sort<F> => {
        if (value === undefined) return defaultSort;
        const [field, direction = 'asc', ...rest] = value.split(':');
        const fieldOk = (sortable as readonly string[]).includes(field);
        const directionOk = direction === 'asc' || direction === 'desc';
        if (!fieldOk || !directionOk || rest.length > 0) {
          ctx.addIssue({
            code: 'custom',
            message: `Use "field:asc" or "field:desc". Sortable fields: ${sortable.join(', ')}.`,
          });
          return z.NEVER;
        }
        return { field: field as F, direction };
      }),
  });
}

export interface PageRequest {
  page: number;
  pageSize: number;
}

/** The response shape of every list endpoint. */
export interface Paginated<T> {
  data: T[];
  meta: {
    page: number;
    pageSize: number;
    /** Number of rows that match the filters, across all pages. */
    total: number;
    totalPages: number;
  };
}

export function paginated<T>(
  data: T[],
  total: number,
  { page, pageSize }: PageRequest,
): Paginated<T> {
  return {
    data,
    meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
  };
}

/** LIMIT and OFFSET values for a database query. */
export function toLimitOffset({ page, pageSize }: PageRequest) {
  return { limit: pageSize, offset: (page - 1) * pageSize };
}
