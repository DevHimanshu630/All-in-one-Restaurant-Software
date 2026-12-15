import { Inject, Injectable } from '@nestjs/common';
import { type Kysely, sql, type Transaction } from 'kysely';
import { APP_DB } from './database.constants.js';
import { TenantContext } from './tenant-context.js';
import type { Database } from './types.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class MissingTenantContextError extends Error {
  constructor() {
    super('No tenant is set for this request.');
  }
}

/**
 * The only way tenant code should reach the database.
 *
 * Each call runs in one transaction with `app.tenant_id` set for that
 * transaction only, so PostgreSQL row-level security limits every query to
 * the tenant's own rows, even if a query forgets its WHERE clause.
 */
@Injectable()
export class TenantDbService {
  constructor(@Inject(APP_DB) private readonly db: Kysely<Database>) {}

  /** Runs `fn` as the tenant of the current request. */
  run<T>(fn: (trx: Transaction<Database>) => Promise<T>): Promise<T> {
    const tenantId = TenantContext.get();
    if (!tenantId) throw new MissingTenantContextError();
    return this.withTenant(tenantId, fn);
  }

  /** Runs `fn` as the given tenant. */
  withTenant<T>(
    tenantId: string,
    fn: (trx: Transaction<Database>) => Promise<T>,
  ): Promise<T> {
    if (!UUID.test(tenantId)) {
      throw new Error('Tenant id must be a UUID.');
    }
    return this.db.transaction().execute(async (trx) => {
      // `true` = local to this transaction: the setting cannot leak to the
      // next request that reuses the pooled connection.
      await sql`select set_config('app.tenant_id', ${tenantId}, true)`.execute(
        trx,
      );
      return fn(trx);
    });
  }
}
