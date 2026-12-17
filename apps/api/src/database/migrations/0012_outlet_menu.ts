import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  // Hours in which an item is served, in outlet time: breakfast items only
  // in the morning. Both empty means all day. `to` not after `from` runs
  // past midnight.
  await db.schema
    .alterTable('menu_items')
    .addColumn('available_from', 'text')
    .addColumn('available_to', 'text')
    .execute();
  await sql`
    alter table menu_items add constraint menu_items_available_hours_check check (
      (available_from is null and available_to is null) or (
        available_from ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        and available_to ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        and available_from <> available_to
      )
    )
  `.execute(db);

  // What an outlet does NOT sell. Everything on the shared menu is sold at
  // every outlet unless a row here says otherwise, so a new item needs no
  // rows. A row names a category or an item; with a channel it applies to
  // that order channel only.
  await db.schema
    .createTable('outlet_menu_off')
    .addColumn('id', 'uuid', (c) =>
      c.primaryKey().defaultTo(sql`gen_random_uuid()`),
    )
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('outlet_id', 'uuid', (c) =>
      c.notNull().references('outlets.id').onDelete('cascade'),
    )
    .addColumn('category_id', 'uuid', (c) =>
      c.references('menu_categories.id').onDelete('cascade'),
    )
    .addColumn('item_id', 'uuid', (c) =>
      c.references('menu_items.id').onDelete('cascade'),
    )
    .addColumn('channel', 'text')
    .addColumn('created_at', 'timestamptz', (c) =>
      c.notNull().defaultTo(sql`now()`),
    )
    .addCheckConstraint(
      'outlet_menu_off_target_check',
      sql`(category_id is null) <> (item_id is null)`,
    )
    .addCheckConstraint(
      'outlet_menu_off_channel_check',
      sql`channel is null or channel in ('dine_in', 'takeaway', 'delivery')`,
    )
    .execute();
  await sql`
    create unique index outlet_menu_off_key on outlet_menu_off (
      outlet_id,
      coalesce(category_id, '00000000-0000-0000-0000-000000000000'::uuid),
      coalesce(item_id, '00000000-0000-0000-0000-000000000000'::uuid),
      coalesce(channel, '')
    )
  `.execute(db);

  // An item an outlet has run out of. A row means "not available"; `until`
  // is when it comes back by itself, empty meaning until someone says so.
  await db.schema
    .createTable('outlet_item_unavailable')
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('outlet_id', 'uuid', (c) =>
      c.notNull().references('outlets.id').onDelete('cascade'),
    )
    .addColumn('item_id', 'uuid', (c) =>
      c.notNull().references('menu_items.id').onDelete('cascade'),
    )
    .addColumn('until', 'timestamptz')
    .addColumn('set_by', 'uuid', (c) =>
      c.references('users.id').onDelete('set null'),
    )
    .addColumn('created_at', 'timestamptz', (c) =>
      c.notNull().defaultTo(sql`now()`),
    )
    .addPrimaryKeyConstraint('outlet_item_unavailable_pkey', [
      'outlet_id',
      'item_id',
    ])
    .execute();

  await enableTenantIsolation(db, 'outlet_menu_off');
  await enableTenantIsolation(db, 'outlet_item_unavailable');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('outlet_item_unavailable').execute();
  await db.schema.dropTable('outlet_menu_off').execute();
  await sql`alter table menu_items drop constraint menu_items_available_hours_check`.execute(
    db,
  );
  await db.schema
    .alterTable('menu_items')
    .dropColumn('available_from')
    .dropColumn('available_to')
    .execute();
}
