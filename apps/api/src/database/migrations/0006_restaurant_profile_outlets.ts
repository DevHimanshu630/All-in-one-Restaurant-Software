import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  // The restaurant's business identity, used on bills and reports.
  await db.schema
    .alterTable('tenants')
    .addColumn('legal_name', 'text')
    .addColumn('phone', 'text')
    .addColumn('email', 'text')
    .addColumn('address_line1', 'text')
    .addColumn('address_line2', 'text')
    .addColumn('area', 'text')
    .addColumn('city', 'text')
    .addColumn('state_code', 'text')
    .addColumn('pin_code', 'text')
    .addColumn('prices_include_tax', 'boolean', (c) =>
      c.notNull().defaultTo(false),
    )
    .addColumn('profile_completed_at', 'timestamptz')
    .execute();

  // A branch of the restaurant. Orders, bills and stock will belong to one.
  await db.schema
    .createTable('outlets')
    .addColumn('id', 'uuid', (c) =>
      c.primaryKey().defaultTo(sql`gen_random_uuid()`),
    )
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('name', 'text', (c) => c.notNull())
    .addColumn('code', 'text', (c) => c.notNull())
    .addColumn('phone', 'text')
    .addColumn('address_line1', 'text')
    .addColumn('address_line2', 'text')
    .addColumn('area', 'text')
    .addColumn('city', 'text')
    .addColumn('state_code', 'text')
    .addColumn('pin_code', 'text')
    .addColumn('gst_type', 'text', (c) => c.notNull().defaultTo('unregistered'))
    .addColumn('gstin', 'text')
    .addColumn('fssai_number', 'text')
    .addColumn('fssai_expiry', 'date')
    .addColumn('status', 'text', (c) => c.notNull().defaultTo('active'))
    .addColumn('deactivated_at', 'timestamptz')
    .addColumn('deactivation_reason', 'text')
    .addColumn('created_at', 'timestamptz', (c) =>
      c.notNull().defaultTo(sql`now()`),
    )
    .addColumn('updated_at', 'timestamptz', (c) =>
      c.notNull().defaultTo(sql`now()`),
    )
    .addCheckConstraint(
      'outlets_status_check',
      sql`status in ('active', 'inactive')`,
    )
    .addCheckConstraint(
      'outlets_gst_type_check',
      sql`gst_type in ('regular', 'composition', 'unregistered')`,
    )
    .addCheckConstraint(
      'outlets_gstin_check',
      sql`(gst_type = 'unregistered' and gstin is null) or (gst_type <> 'unregistered' and gstin is not null)`,
    )
    .addCheckConstraint('outlets_code_check', sql`code ~ '^[A-Z0-9]{2,10}$'`)
    .execute();

  // Names and codes are unique inside one restaurant, not across the platform.
  await sql`create unique index outlets_tenant_name_key on outlets (tenant_id, lower(name))`.execute(
    db,
  );
  await sql`create unique index outlets_tenant_code_key on outlets (tenant_id, code)`.execute(
    db,
  );
  await sql`
    create trigger outlets_set_updated_at before update on outlets
    for each row execute function app.set_updated_at()
  `.execute(db);
  await enableTenantIsolation(db, 'outlets');

  // Restaurants that signed up before outlets existed get their first one.
  await sql`
    insert into outlets (tenant_id, name, code)
    select id, name, 'MAIN' from tenants
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('outlets').execute();
  await db.schema
    .alterTable('tenants')
    .dropColumn('legal_name')
    .dropColumn('phone')
    .dropColumn('email')
    .dropColumn('address_line1')
    .dropColumn('address_line2')
    .dropColumn('area')
    .dropColumn('city')
    .dropColumn('state_code')
    .dropColumn('pin_code')
    .dropColumn('prices_include_tax')
    .dropColumn('profile_completed_at')
    .execute();
}
