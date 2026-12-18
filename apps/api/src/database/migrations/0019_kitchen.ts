import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

const id = sql`gen_random_uuid()`;
const now = sql`now()`;
const STATUSES = sql`('new', 'accepted', 'preparing', 'ready', 'served', 'cancelled')`;
const STEPS = ['accepted', 'preparing', 'ready', 'served'];

/**
 * The kitchen: where each item is cooked (stations), how far along each
 * ticket and item is, and the ticket number the kitchen calls out.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // A place in the kitchen that gets its own items: tandoor, bar, main kitchen.
  await db.schema
    .createTable('kitchen_stations')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('outlet_id', 'uuid', (c) =>
      c.notNull().references('outlets.id').onDelete('cascade'),
    )
    .addColumn('name', 'text', (c) => c.notNull())
    // Items with no station of their own go to the default one.
    .addColumn('is_default', 'boolean', (c) => c.notNull().defaultTo(false))
    .addColumn('status', 'text', (c) => c.notNull().defaultTo('active'))
    // Minutes a ticket should take here; null follows the outlet.
    .addColumn('target_minutes', 'integer')
    .addColumn('position', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addCheckConstraint(
      'kitchen_stations_status_check',
      sql`status in ('active', 'inactive')`,
    )
    .addCheckConstraint(
      'kitchen_stations_target_check',
      sql`target_minutes is null or target_minutes between 1 and 240`,
    )
    .addCheckConstraint(
      'kitchen_stations_default_active_check',
      sql`not is_default or status = 'active'`,
    )
    .execute();
  await sql`create unique index kitchen_stations_outlet_name_key on kitchen_stations (outlet_id, lower(name))`.execute(
    db,
  );
  await sql`create unique index kitchen_stations_outlet_default_key on kitchen_stations (outlet_id) where is_default`.execute(
    db,
  );

  // Which station cooks a category, or one item when it differs from its category.
  await db.schema
    .createTable('kitchen_routes')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('outlet_id', 'uuid', (c) =>
      c.notNull().references('outlets.id').onDelete('cascade'),
    )
    .addColumn('station_id', 'uuid', (c) =>
      c.notNull().references('kitchen_stations.id').onDelete('cascade'),
    )
    .addColumn('category_id', 'uuid', (c) =>
      c.references('menu_categories.id').onDelete('cascade'),
    )
    .addColumn('item_id', 'uuid', (c) =>
      c.references('menu_items.id').onDelete('cascade'),
    )
    .addCheckConstraint(
      'kitchen_routes_target_check',
      sql`num_nonnulls(category_id, item_id) = 1`,
    )
    .addUniqueConstraint('kitchen_routes_outlet_category_key', [
      'outlet_id',
      'category_id',
    ])
    .addUniqueConstraint('kitchen_routes_outlet_item_key', [
      'outlet_id',
      'item_id',
    ])
    .execute();

  // The last ticket number given out, per outlet and business day.
  await db.schema
    .createTable('kot_sequences')
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('outlet_id', 'uuid', (c) =>
      c.notNull().references('outlets.id').onDelete('cascade'),
    )
    .addColumn('business_date', 'date', (c) => c.notNull())
    .addColumn('last_seq', 'integer', (c) => c.notNull().defaultTo(0))
    .addPrimaryKeyConstraint('kot_sequences_pkey', [
      'outlet_id',
      'business_date',
    ])
    .execute();

  let kots = db.schema
    .alterTable('kots')
    // The number the kitchen calls out: it starts at 1 every business day.
    .addColumn('business_date', 'date')
    .addColumn('seq', 'integer')
    .addColumn('status', 'text', (c) => c.notNull().defaultTo('new'))
    .addColumn('cancelled_at', 'timestamptz')
    .addColumn('print_count', 'integer', (c) => c.notNull().defaultTo(0));
  let items = db.schema
    .alterTable('kot_items')
    .addColumn('station_id', 'uuid', (c) =>
      c.references('kitchen_stations.id').onDelete('set null'),
    )
    // Kept as text too, so an old ticket still says where it was cooked.
    .addColumn('station_name', 'text')
    .addColumn('status', 'text', (c) => c.notNull().defaultTo('new'))
    // How many of this line were taken back after it was sent.
    .addColumn('cancelled_quantity', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('cancelled_at', 'timestamptz')
    .addColumn('cancel_reason', 'text')
    // On a cancellation ticket: how far the item had got, who saw the
    // cancellation, and whether the food had already been made.
    .addColumn('was_status', 'text')
    .addColumn('seen_at', 'timestamptz')
    .addColumn('seen_by', 'uuid', (c) => c.references('users.id'))
    .addColumn('wasted', 'boolean')
    // The order the items were asked for in.
    .addColumn('position', 'integer', (c) => c.notNull().defaultTo(0));
  for (const step of STEPS) {
    kots = kots
      .addColumn(`${step}_at`, 'timestamptz')
      .addColumn(`${step}_by`, 'uuid', (c) => c.references('users.id'));
    items = items
      .addColumn(`${step}_at`, 'timestamptz')
      .addColumn(`${step}_by`, 'uuid', (c) => c.references('users.id'));
  }
  await kots.execute();
  await items.execute();

  // Tickets made before this change: numbered in the order they were made,
  // and as far along as their order was.
  await sql`
    update kots set business_date = o.business_date, seq = n.seq,
      status = case
        when kots.kind = 'cancel' then 'new'
        when o.status in ('served', 'completed', 'merged') then 'served'
        when o.status = 'cancelled' then 'cancelled'
        when o.status = 'ready' then 'ready'
        when o.status = 'preparing' then 'preparing'
        else 'new' end
    from orders o, (
      select k.id, row_number() over (
        partition by k.outlet_id, o2.business_date order by k.created_at, k.id
      ) as seq
      from kots k join orders o2 on o2.id = k.order_id
    ) n
    where o.id = kots.order_id and n.id = kots.id
  `.execute(db);
  await sql`
    update kot_items set status = k.status,
      seen_at = case when k.kind = 'cancel' then k.created_at end
    from kots k where k.id = kot_items.kot_id
  `.execute(db);
  await sql`
    update kot_items set position = n.position
    from (
      select i.id, row_number() over (
        partition by i.kot_id order by oi.position nulls last, i.name, i.id
      ) as position
      from kot_items i left join order_items oi on oi.id = i.order_item_id
    ) n
    where n.id = kot_items.id
  `.execute(db);
  await sql`
    insert into kot_sequences (tenant_id, outlet_id, business_date, last_seq)
    select tenant_id, outlet_id, business_date, max(seq) from kots
    group by tenant_id, outlet_id, business_date
  `.execute(db);

  await sql`alter table kots alter column business_date set not null, alter column seq set not null`.execute(
    db,
  );
  await sql`alter table kots add constraint kots_outlet_day_seq_key unique (outlet_id, business_date, seq)`.execute(
    db,
  );
  await sql`alter table kots add constraint kots_status_check check (status in ${STATUSES})`.execute(
    db,
  );
  await sql`alter table kot_items add constraint kot_items_status_check check (status in ${STATUSES})`.execute(
    db,
  );
  await sql`alter table kot_items add constraint kot_items_cancelled_quantity_check check (cancelled_quantity between 0 and quantity)`.execute(
    db,
  );
  await db.schema
    .createIndex('kots_outlet_status_idx')
    .on('kots')
    .columns(['outlet_id', 'kind', 'status', 'created_at'])
    .execute();
  await db.schema
    .createIndex('kots_order_idx')
    .on('kots')
    .columns(['order_id'])
    .execute();
  await db.schema
    .createIndex('kot_items_station_idx')
    .on('kot_items')
    .columns(['station_id', 'status'])
    .execute();
  await db.schema
    .createIndex('kot_items_order_item_idx')
    .on('kot_items')
    .columns(['order_item_id'])
    .execute();

  // What a role may do in this restaurant, when the owner has changed it from
  // the built-in set. No row means the built-in set applies.
  await db.schema
    .createTable('role_permissions')
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('role', 'text', (c) => c.notNull())
    .addColumn('permissions', 'jsonb', (c) => c.notNull())
    .addColumn('updated_by', 'uuid', (c) => c.references('users.id'))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addPrimaryKeyConstraint('role_permissions_pkey', ['tenant_id', 'role'])
    .addCheckConstraint(
      'role_permissions_role_check',
      sql`role in ('manager', 'cashier', 'waiter', 'kitchen')`,
    )
    .execute();

  await sql`
    create trigger kitchen_stations_set_updated_at before update on kitchen_stations
    for each row execute function app.set_updated_at()
  `.execute(db);
  for (const table of [
    'kitchen_stations',
    'kitchen_routes',
    'kot_sequences',
    'role_permissions',
  ]) {
    await enableTenantIsolation(db, table);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('role_permissions').execute();
  await db.schema.dropIndex('kot_items_order_item_idx').execute();
  await db.schema.dropIndex('kot_items_station_idx').execute();
  await db.schema.dropIndex('kots_order_idx').execute();
  await db.schema.dropIndex('kots_outlet_status_idx').execute();
  await sql`alter table kots drop constraint kots_outlet_day_seq_key, drop constraint kots_status_check`.execute(
    db,
  );
  let kots = db.schema
    .alterTable('kots')
    .dropColumn('business_date')
    .dropColumn('seq')
    .dropColumn('status')
    .dropColumn('cancelled_at')
    .dropColumn('print_count');
  let items = db.schema
    .alterTable('kot_items')
    .dropColumn('station_id')
    .dropColumn('station_name')
    .dropColumn('status')
    .dropColumn('cancelled_quantity')
    .dropColumn('cancelled_at')
    .dropColumn('cancel_reason')
    .dropColumn('was_status')
    .dropColumn('seen_at')
    .dropColumn('seen_by')
    .dropColumn('wasted')
    .dropColumn('position');
  for (const step of STEPS) {
    kots = kots.dropColumn(`${step}_at`).dropColumn(`${step}_by`);
    items = items.dropColumn(`${step}_at`).dropColumn(`${step}_by`);
  }
  await kots.execute();
  await items.execute();
  for (const table of ['kot_sequences', 'kitchen_routes', 'kitchen_stations']) {
    await db.schema.dropTable(table).execute();
  }
}
