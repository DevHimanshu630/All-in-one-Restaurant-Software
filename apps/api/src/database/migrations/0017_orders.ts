import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

const id = sql`gen_random_uuid()`;
const now = sql`now()`;

export async function up(db: Kysely<unknown>): Promise<void> {
  // The tables guests sit at. Kept small here; floor plans and reservations come later.
  await db.schema
    .createTable('dining_tables')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('outlet_id', 'uuid', (c) =>
      c.notNull().references('outlets.id').onDelete('cascade'),
    )
    .addColumn('name', 'text', (c) => c.notNull())
    .addColumn('area', 'text')
    .addColumn('seats', 'integer', (c) => c.notNull().defaultTo(4))
    .addColumn('status', 'text', (c) => c.notNull().defaultTo('active'))
    .addColumn('position', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addCheckConstraint(
      'dining_tables_status_check',
      sql`status in ('active', 'inactive')`,
    )
    .addCheckConstraint(
      'dining_tables_seats_check',
      sql`seats between 1 and 99`,
    )
    .execute();
  await sql`create unique index dining_tables_outlet_name_key on dining_tables (outlet_id, lower(name))`.execute(
    db,
  );

  // People the restaurant serves, shared by all its outlets. Known by their mobile number.
  await db.schema
    .createTable('customers')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('name', 'text', (c) => c.notNull())
    .addColumn('phone', 'text', (c) => c.notNull())
    .addColumn('address', 'text')
    .addColumn('created_by', 'uuid', (c) => c.references('users.id'))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addUniqueConstraint('customers_tenant_phone_key', ['tenant_id', 'phone'])
    .execute();
  await sql`create index customers_tenant_name_idx on customers (tenant_id, lower(name))`.execute(
    db,
  );

  // What guests asked for. The kitchen works from it; the bill is made from it.
  await db.schema
    .createTable('orders')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('outlet_id', 'uuid', (c) => c.notNull().references('outlets.id'))
    // The number staff call out: it starts at 1 every business day.
    .addColumn('business_date', 'date', (c) => c.notNull())
    .addColumn('seq', 'integer', (c) => c.notNull())
    .addColumn('order_type', 'text', (c) => c.notNull())
    .addColumn('status', 'text', (c) => c.notNull().defaultTo('open'))
    .addColumn('priority', 'text', (c) => c.notNull().defaultTo('normal'))
    .addColumn('table_id', 'uuid', (c) =>
      c.references('dining_tables.id').onDelete('set null'),
    )
    // Kept as text too, so the order still reads right if the table is renamed or removed.
    .addColumn('table_name', 'text')
    .addColumn('guests', 'integer')
    .addColumn('waiter_id', 'uuid', (c) => c.references('users.id'))
    .addColumn('customer_id', 'uuid', (c) =>
      c.references('customers.id').onDelete('set null'),
    )
    .addColumn('customer_name', 'text')
    .addColumn('customer_phone', 'text')
    .addColumn('delivery_address', 'text')
    .addColumn('delivery_notes', 'text')
    .addColumn('notes', 'text')
    // The bill made from this order, once there is one.
    .addColumn('bill_id', 'uuid', (c) => c.references('bills.id'))
    .addColumn('merged_into', 'uuid', (c) => c.references('orders.id'))
    .addColumn('split_from', 'uuid', (c) => c.references('orders.id'))
    .addColumn('cancelled_at', 'timestamptz')
    .addColumn('cancelled_by', 'uuid', (c) => c.references('users.id'))
    .addColumn('cancel_reason', 'text')
    .addColumn('completed_at', 'timestamptz')
    .addColumn('created_by', 'uuid', (c) => c.notNull().references('users.id'))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addCheckConstraint(
      'orders_type_check',
      sql`order_type in ('dine_in', 'takeaway', 'delivery')`,
    )
    .addCheckConstraint(
      'orders_status_check',
      sql`status in ('open', 'confirmed', 'preparing', 'ready', 'served', 'completed', 'cancelled', 'merged')`,
    )
    .addCheckConstraint(
      'orders_priority_check',
      sql`priority in ('normal', 'urgent')`,
    )
    .addCheckConstraint(
      'orders_guests_check',
      sql`guests is null or guests between 1 and 999`,
    )
    // Only guests who eat in sit at a table.
    .addCheckConstraint(
      'orders_table_check',
      sql`table_id is null or order_type = 'dine_in'`,
    )
    .addUniqueConstraint('orders_outlet_day_seq_key', [
      'outlet_id',
      'business_date',
      'seq',
    ])
    .execute();
  await db.schema
    .createIndex('orders_outlet_status_idx')
    .on('orders')
    .columns(['outlet_id', 'status', 'created_at'])
    .execute();
  await db.schema
    .createIndex('orders_outlet_created_idx')
    .on('orders')
    .columns(['outlet_id', 'created_at'])
    .execute();
  await db.schema
    .createIndex('orders_table_idx')
    .on('orders')
    .columns(['table_id'])
    .execute();
  await db.schema
    .createIndex('orders_customer_idx')
    .on('orders')
    .columns(['customer_id'])
    .execute();
  await db.schema
    .createIndex('orders_customer_phone_idx')
    .on('orders')
    .columns(['outlet_id', 'customer_phone'])
    .execute();

  // The last order number given out, per outlet and business day.
  await db.schema
    .createTable('order_sequences')
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('outlet_id', 'uuid', (c) =>
      c.notNull().references('outlets.id').onDelete('cascade'),
    )
    .addColumn('business_date', 'date', (c) => c.notNull())
    .addColumn('last_seq', 'integer', (c) => c.notNull().defaultTo(0))
    .addPrimaryKeyConstraint('order_sequences_pkey', [
      'outlet_id',
      'business_date',
    ])
    .execute();

  // A kitchen ticket: what one "send to kitchen" asked for, or what was taken
  // back. Never edited afterwards; a change is a new ticket.
  await db.schema
    .createTable('kots')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('outlet_id', 'uuid', (c) => c.notNull().references('outlets.id'))
    .addColumn('order_id', 'uuid', (c) =>
      c.notNull().references('orders.id').onDelete('cascade'),
    )
    // 1, 2, 3... within the order.
    .addColumn('number', 'integer', (c) => c.notNull())
    .addColumn('kind', 'text', (c) => c.notNull())
    .addColumn('reason', 'text')
    .addColumn('created_by', 'uuid', (c) => c.notNull().references('users.id'))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addCheckConstraint('kots_kind_check', sql`kind in ('new', 'cancel')`)
    .addUniqueConstraint('kots_order_number_key', ['order_id', 'number'])
    .execute();
  await db.schema
    .createIndex('kots_outlet_created_idx')
    .on('kots')
    .columns(['outlet_id', 'created_at'])
    .execute();

  let items = db.schema
    .createTable('order_items')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('order_id', 'uuid', (c) =>
      c.notNull().references('orders.id').onDelete('cascade'),
    )
    .addColumn('item_id', 'uuid', (c) =>
      c.notNull().references('menu_items.id'),
    )
    .addColumn('variant_id', 'uuid', (c) =>
      c.references('menu_item_variants.id').onDelete('set null'),
    )
    // Copies taken when the item is added: the menu can change later, the order must not.
    .addColumn('name', 'text', (c) => c.notNull())
    .addColumn('variant_name', 'text')
    .addColumn('code', 'text')
    .addColumn('food_type', 'text', (c) => c.notNull())
    .addColumn('hsn_code', 'text')
    .addColumn('tax_rate_bps', 'integer', (c) => c.notNull())
    .addColumn('tax_name', 'text', (c) => c.notNull())
    .addColumn('modifiers', 'jsonb', (c) =>
      c.notNull().defaultTo(sql`'[]'::jsonb`),
    )
    .addColumn('merge_key', 'text', (c) => c.notNull())
    .addColumn('unit_price_paise', 'integer', (c) => c.notNull())
    .addColumn('quantity', 'integer', (c) => c.notNull())
    // "Less spicy", "no onion": for the kitchen.
    .addColumn('note', 'text')
    .addColumn('status', 'text', (c) => c.notNull().defaultTo('active'))
    .addColumn('cancel_reason', 'text')
    .addColumn('cancelled_by', 'uuid', (c) => c.references('users.id'))
    .addColumn('cancelled_at', 'timestamptz')
    // The ticket that took this item to the kitchen; null until it is sent.
    .addColumn('kot_id', 'uuid', (c) => c.references('kots.id'))
    .addColumn('sent_at', 'timestamptz')
    .addColumn('position', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('added_by', 'uuid', (c) => c.notNull().references('users.id'))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(now))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(now));
  items = items
    .addCheckConstraint('order_items_quantity_check', sql`quantity >= 1`)
    .addCheckConstraint('order_items_price_check', sql`unit_price_paise >= 0`)
    .addCheckConstraint(
      'order_items_status_check',
      sql`status in ('active', 'cancelled')`,
    );
  await items.execute();
  await db.schema
    .createIndex('order_items_order_idx')
    .on('order_items')
    .columns(['order_id', 'position'])
    .execute();

  // What was on each ticket, as it was sent. Names are copied so a ticket reads the same for ever.
  await db.schema
    .createTable('kot_items')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('kot_id', 'uuid', (c) =>
      c.notNull().references('kots.id').onDelete('cascade'),
    )
    .addColumn('order_item_id', 'uuid', (c) =>
      c.references('order_items.id').onDelete('set null'),
    )
    .addColumn('name', 'text', (c) => c.notNull())
    .addColumn('detail', 'text')
    .addColumn('note', 'text')
    .addColumn('quantity', 'integer', (c) => c.notNull())
    .execute();
  await db.schema
    .createIndex('kot_items_kot_idx')
    .on('kot_items')
    .columns(['kot_id'])
    .execute();

  // Everything that happened to an order, in order: its timeline.
  await db.schema
    .createTable('order_events')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(id))
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('order_id', 'uuid', (c) =>
      c.notNull().references('orders.id').onDelete('cascade'),
    )
    .addColumn('type', 'text', (c) => c.notNull())
    .addColumn('detail', 'jsonb', (c) =>
      c.notNull().defaultTo(sql`'{}'::jsonb`),
    )
    .addColumn('created_by', 'uuid', (c) => c.notNull().references('users.id'))
    .addColumn('created_at', 'timestamptz', (c) =>
      c.notNull().defaultTo(sql`clock_timestamp()`),
    )
    .execute();
  await db.schema
    .createIndex('order_events_order_idx')
    .on('order_events')
    .columns(['order_id', 'created_at'])
    .execute();

  // A bill made from an order points back to it.
  await db.schema
    .alterTable('bills')
    .addColumn('order_id', 'uuid', (c) => c.references('orders.id'))
    .execute();
  await db.schema
    .createIndex('bills_order_idx')
    .on('bills')
    .columns(['order_id'])
    .execute();

  for (const table of ['dining_tables', 'customers', 'orders', 'order_items']) {
    await sql`
      create trigger ${sql.raw(table)}_set_updated_at before update on ${sql.table(table)}
      for each row execute function app.set_updated_at()
    `.execute(db);
  }
  for (const table of [
    'dining_tables',
    'customers',
    'orders',
    'order_sequences',
    'kots',
    'order_items',
    'kot_items',
    'order_events',
  ]) {
    await enableTenantIsolation(db, table);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('bills').dropColumn('order_id').execute();
  for (const table of [
    'order_events',
    'kot_items',
    'order_items',
    'kots',
    'order_sequences',
    'orders',
    'customers',
    'dining_tables',
  ]) {
    await db.schema.dropTable(table).execute();
  }
}
