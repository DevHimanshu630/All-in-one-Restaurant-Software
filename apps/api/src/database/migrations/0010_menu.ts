import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  // GST rates a restaurant uses. Rates are whole hundredths of a percent
  // (basis points): 5% is 500. Tax on a restaurant bill is CGST + SGST in
  // equal halves, worked out from this one rate.
  await db.schema
    .createTable('tax_rates')
    .addColumn('id', 'uuid', (c) =>
      c.primaryKey().defaultTo(sql`gen_random_uuid()`),
    )
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('name', 'text', (c) => c.notNull())
    .addColumn('rate_bps', 'integer', (c) => c.notNull())
    .addColumn('is_default', 'boolean', (c) => c.notNull().defaultTo(false))
    .addColumn('status', 'text', (c) => c.notNull().defaultTo('active'))
    .addColumn('created_at', 'timestamptz', (c) =>
      c.notNull().defaultTo(sql`now()`),
    )
    .addColumn('updated_at', 'timestamptz', (c) =>
      c.notNull().defaultTo(sql`now()`),
    )
    .addCheckConstraint(
      'tax_rates_rate_check',
      sql`rate_bps between 0 and 10000`,
    )
    .addCheckConstraint(
      'tax_rates_status_check',
      sql`status in ('active', 'inactive')`,
    )
    // The default rate is what items fall back to, so it must be usable.
    .addCheckConstraint(
      'tax_rates_default_active_check',
      sql`not is_default or status = 'active'`,
    )
    .execute();
  await sql`create unique index tax_rates_tenant_name_key on tax_rates (tenant_id, lower(name))`.execute(
    db,
  );
  // At most one default per restaurant.
  await sql`create unique index tax_rates_tenant_default_key on tax_rates (tenant_id) where is_default`.execute(
    db,
  );

  await db.schema
    .createTable('menu_categories')
    .addColumn('id', 'uuid', (c) =>
      c.primaryKey().defaultTo(sql`gen_random_uuid()`),
    )
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('name', 'text', (c) => c.notNull())
    .addColumn('description', 'text')
    // Order on the billing screen and the menu, lowest first.
    .addColumn('position', 'integer', (c) => c.notNull().defaultTo(0))
    // The GST rate of the items in it that have none of their own.
    .addColumn('tax_rate_id', 'uuid', (c) => c.references('tax_rates.id'))
    .addColumn('status', 'text', (c) => c.notNull().defaultTo('active'))
    .addColumn('archived_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (c) =>
      c.notNull().defaultTo(sql`now()`),
    )
    .addColumn('updated_at', 'timestamptz', (c) =>
      c.notNull().defaultTo(sql`now()`),
    )
    .addCheckConstraint(
      'menu_categories_status_check',
      sql`status in ('active', 'inactive')`,
    )
    .execute();
  await sql`create unique index menu_categories_tenant_name_key on menu_categories (tenant_id, lower(name))`.execute(
    db,
  );

  await db.schema
    .createTable('menu_items')
    .addColumn('id', 'uuid', (c) =>
      c.primaryKey().defaultTo(sql`gen_random_uuid()`),
    )
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('category_id', 'uuid', (c) =>
      c.notNull().references('menu_categories.id'),
    )
    .addColumn('name', 'text', (c) => c.notNull())
    // Typed on the billing screen to find the item fast, for example PBM.
    .addColumn('code', 'text')
    .addColumn('description', 'text')
    .addColumn('food_type', 'text', (c) => c.notNull())
    // Whole paise. ₹249.00 is 24900.
    .addColumn('price_paise', 'integer', (c) => c.notNull())
    .addColumn('tax_rate_id', 'uuid', (c) => c.references('tax_rates.id'))
    .addColumn('hsn_code', 'text')
    .addColumn('position', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('status', 'text', (c) => c.notNull().defaultTo('active'))
    .addColumn('archived_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (c) =>
      c.notNull().defaultTo(sql`now()`),
    )
    .addColumn('updated_at', 'timestamptz', (c) =>
      c.notNull().defaultTo(sql`now()`),
    )
    .addCheckConstraint(
      'menu_items_food_type_check',
      sql`food_type in ('veg', 'non_veg', 'egg')`,
    )
    .addCheckConstraint('menu_items_price_check', sql`price_paise >= 0`)
    .addCheckConstraint(
      'menu_items_status_check',
      sql`status in ('active', 'inactive')`,
    )
    .addCheckConstraint('menu_items_code_check', sql`code ~ '^[A-Z0-9]{1,10}$'`)
    .execute();
  await sql`create unique index menu_items_tenant_code_key on menu_items (tenant_id, code) where code is not null`.execute(
    db,
  );
  await sql`create unique index menu_items_category_name_key on menu_items (tenant_id, category_id, lower(name))`.execute(
    db,
  );
  await db.schema
    .createIndex('menu_items_category_idx')
    .on('menu_items')
    .columns(['category_id', 'position'])
    .execute();

  for (const table of ['tax_rates', 'menu_categories', 'menu_items']) {
    await sql`
      create trigger ${sql.raw(table)}_set_updated_at before update on ${sql.table(table)}
      for each row execute function app.set_updated_at()
    `.execute(db);
    await enableTenantIsolation(db, table);
  }

  // Restaurants that exist already get the same starting rates as new ones.
  await sql`
    insert into tax_rates (tenant_id, name, rate_bps, is_default)
    select t.id, r.name, r.rate_bps, r.is_default
    from tenants t
    cross join (values ('GST 5%', 500, true), ('GST 18%', 1800, false), ('No GST', 0, false))
      as r(name, rate_bps, is_default)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('menu_items').execute();
  await db.schema.dropTable('menu_categories').execute();
  await db.schema.dropTable('tax_rates').execute();
}
