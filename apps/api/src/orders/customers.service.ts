import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { TenantDbService } from '../database/tenant-db.service.js';

export const customerSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  phone: z.string(),
  address: z.string().nullable(),
  /** For receipts by email. Empty when the customer has not given one. */
  email: z.string().nullable(),
});
export type Customer = z.infer<typeof customerSchema>;

export const createCustomerSchema = z.object({
  name: z
    .string({ error: 'Enter a name.' })
    .trim()
    .min(2, { error: 'Enter at least 2 characters.' })
    .max(80, { error: 'Use at most 80 characters.' }),
  phone: z
    .string({ error: 'Enter a mobile number.' })
    .trim()
    .regex(/^(\+91)?[6-9]\d{9}$/, { error: 'Enter a 10-digit mobile number.' })
    .transform((value) => value.replace(/^\+91/, '')),
  address: z.preprocess(
    (value) =>
      typeof value === 'string' && value.trim() === '' ? null : value,
    z.string().trim().max(300).nullable().optional(),
  ),
  email: z.preprocess(
    (value) =>
      typeof value === 'string' && value.trim() === '' ? null : value,
    z
      .string()
      .trim()
      .toLowerCase()
      .pipe(z.email({ error: 'Enter a valid email address.' }).max(254))
      .nullable()
      .optional(),
  ),
});
export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;

export const customerSearchQuery = z.object({
  /** Part of a mobile number or a name. */
  q: z.string().trim().max(60).default(''),
});

/**
 * The people a restaurant serves. One list for all its outlets, so a regular
 * is known at every branch. A customer is known by their mobile number.
 */
@Injectable()
export class CustomersService {
  constructor(private readonly tenantDb: TenantDbService) {}

  async search(q: string): Promise<Customer[]> {
    if (q.length < 2) return [];
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    return this.tenantDb.run((trx) =>
      trx
        .selectFrom('customers')
        .select(['id', 'name', 'phone', 'address', 'email'])
        .where((eb) =>
          eb.or([eb('phone', 'like', like), eb('name', 'ilike', like)]),
        )
        .orderBy('name')
        .limit(10)
        .execute(),
    );
  }

  /** Saves a customer. A mobile number that is already known updates that customer. */
  async save(
    actor: AuthContext,
    input: CreateCustomerInput,
  ): Promise<Customer> {
    return this.tenantDb.run(async (trx) => {
      const row = await trx
        .insertInto('customers')
        .values({
          tenant_id: actor.tenantId,
          name: input.name,
          phone: input.phone,
          address: input.address ?? null,
          email: input.email ?? null,
          created_by: actor.userId,
        })
        .onConflict((oc) =>
          oc.columns(['tenant_id', 'phone']).doUpdateSet((eb) => ({
            name: eb.ref('excluded.name'),
            address: eb.fn.coalesce(
              eb.ref('excluded.address'),
              eb.ref('customers.address'),
            ),
            // An email given now replaces the old one; none given keeps it.
            email: eb.fn.coalesce(
              eb.ref('excluded.email'),
              eb.ref('customers.email'),
            ),
          })),
        )
        .returning(['id', 'name', 'phone', 'address', 'email'])
        .executeTakeFirst();
      if (!row)
        throw new ApiException(500, 'INTERNAL', 'Could not save the customer.');
      return row;
    });
  }
}
