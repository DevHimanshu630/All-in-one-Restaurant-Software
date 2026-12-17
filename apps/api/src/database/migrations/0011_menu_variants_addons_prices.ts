import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

const id = sql`gen_random_uuid()`;
const now = sql`now()`;

export async function up(db: Kysely<unknown>): Promise<void> {
  // Sizes of one item, such as Half and Full, each with its own price.
  await db.schema
    .createTable('menu_item_variants')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('item_id', 'uuid', (c) =>
      c.notNull().references('menu_items.id').onDelete('cascade'),
    )
    .addColumn('name', 'text', (c) => c.notNull())
    .addColumn('price_paise', 'integer', (c) => c.notNull())
    .addColumn('position', 'integer', (c) => c.notNull().defaultTo(0))
    // The one chosen first when the item is added to an order.
    .addColumn('is_default', 'boolean', (c) => c.notNull().defaultTo(false))
    .addColumn('status', 'text', (c) => c.notNull().defaultTo('active'))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addCheckConstraint('menu_item_variants_price_check', sql`price_paise >= 0`)
    .addCheckConstraint(
      'menu_item_variants_status_check',
      sql`status in ('active', 'inactive')`,
    )
    .execute();
  await sql`create unique index menu_item_variants_item_name_key on menu_item_variants (item_id, lower(name))`.execute(
    db,
  );
  await sql`create unique index menu_item_variants_item_default_key on menu_item_variants (item_id) where is_default`.execute(
    db,
  );

  // A set of choices added to an item: "Extra toppings", "Choice of bread".
  // One group can be used on many items.
  await db.schema
    .createTable('modifier_groups')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('name', 'text', (c) => c.notNull())
    // How many options a guest must and may choose. A minimum of 1 or more
    // makes the group required.
    .addColumn('min_select', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('max_select', 'integer', (c) => c.notNull().defaultTo(1))
    .addColumn('status', 'text', (c) => c.notNull().defaultTo('active'))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addCheckConstraint(
      'modifier_groups_select_check',
      sql`min_select >= 0 and max_select >= 1 and min_select <= max_select`,
    )
    .addCheckConstraint(
      'modifier_groups_status_check',
      sql`status in ('active', 'inactive')`,
    )
    .execute();
  await sql`create unique index modifier_groups_tenant_name_key on modifier_groups (tenant_id, lower(name))`.execute(
    db,
  );

  await db.schema
    .createTable('modifier_options')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('group_id', 'uuid', (c) =>
      c.notNull().references('modifier_groups.id').onDelete('cascade'),
    )
    .addColumn('name', 'text', (c) => c.notNull())
    // Added to the item's price; 0 for a free choice such as spice level.
    .addColumn('price_paise', 'integer', (c) => c.notNull().defaultTo(0))
    // Set when the option changes what the dish is, such as "Add chicken".
    .addColumn('food_type', 'text')
    .addColumn('position', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('status', 'text', (c) => c.notNull().defaultTo('active'))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addCheckConstraint('modifier_options_price_check', sql`price_paise >= 0`)
    .addCheckConstraint(
      'modifier_options_food_type_check',
      sql`food_type is null or food_type in ('veg', 'non_veg', 'egg')`,
    )
    .addCheckConstraint(
      'modifier_options_status_check',
      sql`status in ('active', 'inactive')`,
    )
    .execute();
  await sql`create unique index modifier_options_group_name_key on modifier_options (group_id, lower(name))`.execute(
    db,
  );

  await db.schema
    .createTable('menu_item_modifier_groups')
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('item_id', 'uuid', (c) =>
      c.notNull().references('menu_items.id').onDelete('cascade'),
    )
    .addColumn('group_id', 'uuid', (c) =>
      c.notNull().references('modifier_groups.id').onDelete('cascade'),
    )
    .addColumn('position', 'integer', (c) => c.notNull().defaultTo(0))
    .addPrimaryKeyConstraint('menu_item_modifier_groups_pkey', [
      'item_id',
      'group_id',
    ])
    .execute();

  // A price that replaces the menu price at one outlet, and optionally for
  // one order channel there. The most specific price wins:
  // outlet + channel, then outlet, then the menu price.
  await db.schema
    .createTable('menu_prices')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('outlet_id', 'uuid', (c) =>
      c.notNull().references('outlets.id').onDelete('cascade'),
    )
    .addColumn('item_id', 'uuid', (c) =>
      c.notNull().references('menu_items.id').onDelete('cascade'),
    )
    .addColumn('variant_id', 'uuid', (c) =>
      c.references('menu_item_variants.id').onDelete('cascade'),
    )
    .addColumn('channel', 'text')
    .addColumn('price_paise', 'integer', (c) => c.notNull())
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addCheckConstraint('menu_prices_price_check', sql`price_paise >= 0`)
    .addCheckConstraint(
      'menu_prices_channel_check',
      sql`channel is null or channel in ('dine_in', 'takeaway', 'delivery')`,
    )
    .execute();
  await sql`
    create unique index menu_prices_key on menu_prices (
      outlet_id, item_id,
      coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid),
      coalesce(channel, '')
    )
  `.execute(db);

  for (const table of [
    'menu_item_variants',
    'modifier_groups',
    'modifier_options',
    'menu_prices',
  ]) {
    await sql`
      create trigger ${sql.raw(table)}_set_updated_at before update on ${sql.table(table)}
      for each row execute function app.set_updated_at()
    `.execute(db);
  }
  for (const table of [
    'menu_item_variants',
    'modifier_groups',
    'modifier_options',
    'menu_item_modifier_groups',
    'menu_prices',
  ]) {
    await enableTenantIsolation(db, table);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of [
    'menu_prices',
    'menu_item_modifier_groups',
    'modifier_options',
    'modifier_groups',
    'menu_item_variants',
  ]) {
    await db.schema.dropTable(table).execute();
  }
}
