import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

// One row per restaurant business. Every other tenant table points here.
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('tenants')
    .addColumn('id', 'uuid', (col) =>
      col.primaryKey().defaultTo(sql`gen_random_uuid()`),
    )
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('slug', 'text', (col) => col.notNull().unique())
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('active'))
    .addColumn('created_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .addColumn('updated_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .addCheckConstraint(
      'tenants_status_check',
      sql`status in ('active', 'suspended', 'cancelled')`,
    )
    .addCheckConstraint(
      'tenants_slug_check',
      sql`slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`,
    )
    .execute();

  await sql`
    create trigger tenants_set_updated_at before update on tenants
    for each row execute function app.set_updated_at()
  `.execute(db);

  // A tenant can see only its own row.
  await enableTenantIsolation(db, 'tenants', 'id');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('tenants').execute();
}
