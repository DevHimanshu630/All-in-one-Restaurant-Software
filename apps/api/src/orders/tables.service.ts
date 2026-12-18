import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import { LIVE_STATUSES } from './orders.service.js';

const name = z
  .string({ error: 'Enter a name or number.' })
  .trim()
  .min(1, { error: 'Enter a name or number.' })
  .max(20, { error: 'Use at most 20 characters.' });
const seats = z
  .number({ error: 'Enter the number of seats.' })
  .int({ error: 'Enter a whole number.' })
  .min(1, { error: 'Enter 1 or more.' })
  .max(99, { error: 'Enter 99 or less.' });
const area = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  z.string().trim().max(30).nullable(),
);

export const tableIdSchema = z.uuid({ error: 'Invalid table id.' });
export const createTableSchema = z.object({
  name,
  seats: seats.optional(),
  /** A part of the outlet: "Garden", "First floor". */
  area: area.optional(),
});
export type CreateTableInput = z.infer<typeof createTableSchema>;
export const updateTableSchema = z
  .object({ name, seats, area, status: z.enum(['active', 'inactive']) })
  .partial();
export type UpdateTableInput = z.infer<typeof updateTableSchema>;

export const tableSchema = z.object({
  id: z.uuid(),
  outletId: z.uuid(),
  name: z.string(),
  area: z.string().nullable(),
  seats: z.number().int(),
  status: z.enum(['active', 'inactive']),
  /** The orders being served at the table now. Empty when it is free. */
  orders: z.array(
    z.object({
      id: z.uuid(),
      number: z.number().int(),
      status: z.string(),
      guests: z.number().int().nullable(),
      createdAt: z.iso.datetime(),
    }),
  ),
});
export type DiningTable = z.infer<typeof tableSchema>;

/** The tables of an outlet, and which of them have guests. */
@Injectable()
export class TablesService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly outletAccess: OutletAccessService,
  ) {}

  async list(actor: AuthContext, outletId: string): Promise<DiningTable[]> {
    await this.outletAccess.assert(actor, outletId);
    return this.tenantDb.run(async (trx) => {
      const tables = await trx
        .selectFrom('dining_tables')
        .selectAll()
        .where('outlet_id', '=', outletId)
        .orderBy('position')
        .orderBy('created_at')
        .execute();
      const open = await trx
        .selectFrom('orders')
        .select(['id', 'seq', 'status', 'guests', 'table_id', 'created_at'])
        .where('outlet_id', '=', outletId)
        .where('table_id', 'is not', null)
        .where('status', 'in', LIVE_STATUSES)
        .orderBy('created_at')
        .execute();
      return tables.map((table) => ({
        id: table.id,
        outletId: table.outlet_id,
        name: table.name,
        area: table.area,
        seats: table.seats,
        status: table.status,
        orders: open
          .filter((order) => order.table_id === table.id)
          .map((order) => ({
            id: order.id,
            number: order.seq,
            status: order.status,
            guests: order.guests,
            createdAt: order.created_at.toISOString(),
          })),
      }));
    });
  }

  async create(
    actor: AuthContext,
    outletId: string,
    input: CreateTableInput,
  ): Promise<DiningTable> {
    await this.outletAccess.assert(actor, outletId);
    const id = await this.named(() =>
      this.tenantDb.run(async (trx) => {
        const last = await trx
          .selectFrom('dining_tables')
          .select((eb) => eb.fn.max('position').as('max'))
          .where('outlet_id', '=', outletId)
          .executeTakeFirst();
        const row = await trx
          .insertInto('dining_tables')
          .values({
            tenant_id: actor.tenantId,
            outlet_id: outletId,
            name: input.name,
            seats: input.seats ?? 4,
            area: input.area ?? null,
            position: (last?.max ?? 0) + 1,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        return row.id;
      }),
    );
    return this.one(actor, outletId, id);
  }

  async update(
    actor: AuthContext,
    tableId: string,
    input: UpdateTableInput,
  ): Promise<DiningTable> {
    const outletId = await this.named(() =>
      this.tenantDb.run(async (trx) => {
        const table = await trx
          .selectFrom('dining_tables')
          .selectAll()
          .where('id', '=', tableId)
          .forUpdate()
          .executeTakeFirst();
        if (!table) {
          throw new ApiException(404, 'NOT_FOUND', 'Table not found.');
        }
        await this.outletAccess.assertIn(trx, actor, table.outlet_id);
        if (input.status === 'inactive' && table.status === 'active') {
          const busy = await trx
            .selectFrom('orders')
            .select('id')
            .where('table_id', '=', tableId)
            .where('status', 'in', LIVE_STATUSES)
            .limit(1)
            .executeTakeFirst();
          if (busy) {
            throw new ApiException(
              409,
              'TABLE_OCCUPIED',
              `${table.name} has an order being served. Finish or move it first.`,
            );
          }
        }
        await trx
          .updateTable('dining_tables')
          .set({
            name: input.name,
            seats: input.seats,
            area: input.area,
            status: input.status,
          })
          .where('id', '=', tableId)
          .execute();
        if (input.name && input.name !== table.name) {
          // Orders being served follow the new name; finished ones keep the old.
          await trx
            .updateTable('orders')
            .set({ table_name: input.name })
            .where('table_id', '=', tableId)
            .where('status', 'in', LIVE_STATUSES)
            .execute();
        }
        return table.outlet_id;
      }),
    );
    return this.one(actor, outletId, tableId);
  }

  private async one(
    actor: AuthContext,
    outletId: string,
    tableId: string,
  ): Promise<DiningTable> {
    const table = (await this.list(actor, outletId)).find(
      (t) => t.id === tableId,
    );
    if (!table) throw new ApiException(404, 'NOT_FOUND', 'Table not found.');
    return table;
  }

  private async named<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      const pg = (error ?? {}) as { code?: string; constraint?: string };
      if (
        pg.code === '23505' &&
        pg.constraint === 'dining_tables_outlet_name_key'
      ) {
        throw new ApiException(
          400,
          'VALIDATION_FAILED',
          'Request validation failed',
          [
            {
              field: 'name',
              message: 'This outlet already has a table with this name.',
            },
          ],
        );
      }
      throw error;
    }
  }
}
