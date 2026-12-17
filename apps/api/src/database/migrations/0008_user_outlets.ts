import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  // Which outlets a staff member works at. Owners are not listed: an owner
  // has every outlet of the restaurant.
  await db.schema
    .createTable('user_outlets')
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('user_id', 'uuid', (c) =>
      c.notNull().references('users.id').onDelete('cascade'),
    )
    .addColumn('outlet_id', 'uuid', (c) =>
      c.notNull().references('outlets.id').onDelete('cascade'),
    )
    .addColumn('created_at', 'timestamptz', (c) =>
      c.notNull().defaultTo(sql`now()`),
    )
    .addPrimaryKeyConstraint('user_outlets_pkey', ['user_id', 'outlet_id'])
    .execute();
  await db.schema
    .createIndex('user_outlets_outlet_id_idx')
    .on('user_outlets')
    .column('outlet_id')
    .execute();
  await enableTenantIsolation(db, 'user_outlets');

  // Staff who existed before this table keep working everywhere they could.
  await sql`
    insert into user_outlets (tenant_id, user_id, outlet_id)
    select u.tenant_id, u.id, o.id
    from users u join outlets o on o.tenant_id = u.tenant_id
    where u.role <> 'owner'
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('user_outlets').execute();
}
