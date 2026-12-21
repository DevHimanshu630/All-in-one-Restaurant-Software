import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

const TABLES = [
  'inventory_categories',
  'inventory_items',
  'inventory_pack_units',
  'stock_balances',
  'inventory_batches',
  'stock_movements',
  'stock_alerts',
  'inventory_sequences',
  'wastage_reasons',
  'stock_openings',
  'stock_opening_lines',
  'purchases',
  'purchase_lines',
  'inventory_price_history',
  'stock_entries',
  'stock_counts',
  'stock_count_lines',
  'stock_transfers',
  'stock_transfer_lines',
  'stock_deductions',
];

/**
 * Inventory. Stock is never typed in: every change is a row in
 * `stock_movements`, and `stock_balances` holds the running total of those
 * rows so the stock screen does not have to add them up.
 *
 * Quantities are kept in the item's base unit (gram, millilitre or piece) to
 * three decimals. Costs are paise per base unit to six decimals, because a
 * gram of most things costs less than one paisa.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table inventory_categories (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      name text not null,
      parent_id uuid references inventory_categories(id),
      status text not null default 'active' check (status in ('active', 'inactive')),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`
    create unique index inventory_categories_name_key on inventory_categories
    (tenant_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name))
  `.execute(db);

  await sql`
    create table inventory_items (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      name text not null,
      code text not null,
      category_id uuid not null references inventory_categories(id),
      item_type text not null default 'raw'
        check (item_type in ('raw', 'semi_finished', 'finished', 'packaging', 'other')),
      base_unit text not null check (base_unit in ('g', 'ml', 'pc')),
      -- The unit it is usually bought in: a standard unit or one of its packs.
      purchase_unit text,
      purchase_pack_id uuid,
      track_batches boolean not null default false,
      track_expiry boolean not null default false,
      status text not null default 'active' check (status in ('active', 'inactive')),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint inventory_items_expiry_needs_batches check (track_batches or not track_expiry),
      constraint inventory_items_one_purchase_unit check (num_nonnulls(purchase_unit, purchase_pack_id) <= 1)
    )
  `.execute(db);
  await sql`create unique index inventory_items_code_key on inventory_items (tenant_id, lower(code))`.execute(
    db,
  );
  await sql`create unique index inventory_items_name_key on inventory_items (tenant_id, lower(name))`.execute(
    db,
  );
  await sql`create index inventory_items_category_idx on inventory_items (category_id)`.execute(
    db,
  );

  // A pack of one item: 1 bag = 25,000 g, 1 box = 12 pieces.
  await sql`
    create table inventory_pack_units (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      item_id uuid not null references inventory_items(id) on delete cascade,
      name text not null,
      factor numeric(18,3) not null check (factor > 0),
      status text not null default 'active' check (status in ('active', 'inactive')),
      created_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create unique index inventory_pack_units_name_key on inventory_pack_units (item_id, lower(name))`.execute(
    db,
  );
  await sql`
    alter table inventory_items add constraint inventory_items_purchase_pack_fkey
    foreign key (purchase_pack_id) references inventory_pack_units(id) on delete set null
  `.execute(db);

  await sql`
    create table stock_balances (
      tenant_id uuid not null references tenants(id) on delete cascade,
      outlet_id uuid not null references outlets(id) on delete cascade,
      item_id uuid not null references inventory_items(id),
      quantity numeric(18,3) not null default 0,
      avg_cost numeric(18,6) not null default 0 check (avg_cost >= 0),
      min_level numeric(18,3) check (min_level >= 0),
      reorder_quantity numeric(18,3) check (reorder_quantity >= 0),
      updated_at timestamptz not null default now(),
      primary key (outlet_id, item_id)
    )
  `.execute(db);
  await sql`create index stock_balances_item_idx on stock_balances (item_id)`.execute(
    db,
  );

  await sql`
    create table inventory_batches (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      outlet_id uuid not null references outlets(id) on delete cascade,
      item_id uuid not null references inventory_items(id),
      batch_number text not null,
      received_on date not null,
      expiry_on date,
      manufactured_on date,
      quantity numeric(18,3) not null default 0 check (quantity >= 0),
      unit_cost numeric(18,6) not null default 0,
      source_type text not null,
      source_id uuid not null,
      created_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create unique index inventory_batches_number_key on inventory_batches (outlet_id, item_id, lower(batch_number))`.execute(
    db,
  );
  await sql`create index inventory_batches_expiry_idx on inventory_batches (outlet_id, expiry_on) where quantity > 0`.execute(
    db,
  );

  await sql`
    create table stock_movements (
      id uuid primary key default gen_random_uuid(),
      -- The order the movements happened in.
      seq bigint generated always as identity,
      tenant_id uuid not null references tenants(id) on delete cascade,
      outlet_id uuid not null references outlets(id) on delete cascade,
      item_id uuid not null references inventory_items(id),
      batch_id uuid references inventory_batches(id),
      type text not null check (type in (
        'opening', 'purchase', 'sale', 'wastage', 'adjustment',
        'transfer_out', 'transfer_in', 'count'
      )),
      quantity numeric(18,3) not null check (quantity <> 0),
      unit_cost numeric(18,6) not null default 0,
      value_paise bigint not null default 0,
      balance_after numeric(18,3) not null,
      avg_cost_after numeric(18,6) not null,
      source_type text not null,
      source_id uuid not null,
      source_line_id uuid,
      -- The document as people know it: "Purchase 12".
      source_ref text,
      reverses_id uuid references stock_movements(id),
      entered_quantity numeric(18,3),
      entered_unit text,
      pack_unit_id uuid references inventory_pack_units(id),
      reason text,
      note text,
      business_date date not null,
      created_by uuid references users(id),
      created_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create index stock_movements_item_idx on stock_movements (outlet_id, item_id, seq)`.execute(
    db,
  );
  await sql`create index stock_movements_date_idx on stock_movements (outlet_id, business_date, seq)`.execute(
    db,
  );
  await sql`create index stock_movements_source_idx on stock_movements (source_type, source_id)`.execute(
    db,
  );
  // The ledger is never rewritten: a mistake is corrected by a new movement.
  // Rows still go when the whole restaurant is deleted (a cascade runs one
  // trigger level deeper than a direct delete).
  await sql`
    create function app.stock_movements_immutable() returns trigger
    language plpgsql as $$
    begin
      if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
        return old;
      end if;
      raise exception 'Stock movements cannot be changed or deleted.'
        using errcode = 'restrict_violation';
    end
    $$
  `.execute(db);
  await sql`
    create trigger stock_movements_immutable before update or delete on stock_movements
    for each row execute function app.stock_movements_immutable()
  `.execute(db);

  await sql`
    create table stock_alerts (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      outlet_id uuid not null references outlets(id) on delete cascade,
      item_id uuid not null references inventory_items(id),
      status text not null default 'open' check (status in ('open', 'resolved')),
      quantity numeric(18,3) not null,
      min_level numeric(18,3) not null,
      opened_at timestamptz not null default now(),
      resolved_at timestamptz
    )
  `.execute(db);
  await sql`create unique index stock_alerts_open_key on stock_alerts (outlet_id, item_id) where status = 'open'`.execute(
    db,
  );

  // Document numbers, one run per outlet and kind of document.
  await sql`
    create table inventory_sequences (
      tenant_id uuid not null references tenants(id) on delete cascade,
      outlet_id uuid not null references outlets(id) on delete cascade,
      kind text not null,
      last_number integer not null,
      primary key (outlet_id, kind)
    )
  `.execute(db);

  await sql`
    create table wastage_reasons (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      name text not null,
      -- Reasons the software itself uses: 'expired', 'transfer_shortage'.
      system_key text,
      status text not null default 'active' check (status in ('active', 'inactive')),
      created_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create unique index wastage_reasons_name_key on wastage_reasons (tenant_id, lower(name))`.execute(
    db,
  );

  await sql`
    create table stock_openings (
      outlet_id uuid primary key references outlets(id) on delete cascade,
      tenant_id uuid not null references tenants(id) on delete cascade,
      finalised_at timestamptz,
      finalised_by uuid references users(id)
    )
  `.execute(db);
  await sql`
    create table stock_opening_lines (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      outlet_id uuid not null references outlets(id) on delete cascade,
      item_id uuid not null references inventory_items(id),
      quantity numeric(18,3) not null check (quantity > 0),
      entered_quantity numeric(18,3) not null,
      entered_unit text not null,
      unit_cost numeric(18,6) not null default 0,
      batch_id uuid references inventory_batches(id),
      status text not null default 'active' check (status in ('active', 'removed')),
      created_by uuid references users(id),
      created_at timestamptz not null default now(),
      removed_by uuid references users(id),
      removed_at timestamptz
    )
  `.execute(db);
  await sql`create unique index stock_opening_lines_item_key on stock_opening_lines (outlet_id, item_id) where status = 'active'`.execute(
    db,
  );

  await sql`
    create table purchases (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      outlet_id uuid not null references outlets(id) on delete cascade,
      number integer not null,
      supplier_name text,
      supplier_gstin text,
      bill_number text,
      bill_date date not null,
      subtotal_paise bigint not null default 0,
      tax_paise bigint not null default 0,
      total_paise bigint not null default 0,
      status text not null default 'posted' check (status in ('posted', 'cancelled')),
      note text,
      created_by uuid references users(id),
      created_at timestamptz not null default now(),
      cancelled_by uuid references users(id),
      cancelled_at timestamptz,
      cancel_reason text,
      unique (outlet_id, number)
    )
  `.execute(db);
  await sql`
    create table purchase_lines (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      purchase_id uuid not null references purchases(id) on delete cascade,
      item_id uuid not null references inventory_items(id),
      position integer not null default 0,
      quantity numeric(18,3) not null check (quantity > 0),
      entered_quantity numeric(18,3) not null,
      entered_unit text not null,
      pack_unit_id uuid references inventory_pack_units(id),
      -- Price of one entered unit, before GST.
      price_paise bigint not null check (price_paise >= 0),
      amount_paise bigint not null,
      gst_rate numeric(5,2) not null default 0 check (gst_rate between 0 and 100),
      tax_paise bigint not null default 0,
      batch_id uuid references inventory_batches(id)
    )
  `.execute(db);
  await sql`create index purchase_lines_purchase_idx on purchase_lines (purchase_id)`.execute(
    db,
  );
  await sql`
    create table inventory_price_history (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      outlet_id uuid not null references outlets(id) on delete cascade,
      item_id uuid not null references inventory_items(id),
      purchase_id uuid references purchases(id) on delete cascade,
      unit_cost numeric(18,6) not null,
      price_paise bigint not null,
      unit text not null,
      supplier_name text,
      created_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create index inventory_price_history_item_idx on inventory_price_history (item_id, created_at desc)`.execute(
    db,
  );

  // Wastage and adjustments: one item, one quantity, one reason.
  await sql`
    create table stock_entries (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      outlet_id uuid not null references outlets(id) on delete cascade,
      number integer not null,
      kind text not null check (kind in ('wastage', 'adjustment')),
      item_id uuid not null references inventory_items(id),
      batch_id uuid references inventory_batches(id),
      quantity numeric(18,3) not null check (quantity <> 0),
      entered_quantity numeric(18,3) not null,
      entered_unit text not null,
      reason_id uuid references wastage_reasons(id),
      reason text not null,
      note text,
      quantity_before numeric(18,3) not null,
      quantity_after numeric(18,3) not null,
      value_paise bigint not null default 0,
      status text not null default 'posted' check (status in ('posted', 'reversed')),
      -- Set when another document made this entry (a transfer that arrived short).
      origin_type text,
      origin_id uuid,
      created_by uuid references users(id),
      created_at timestamptz not null default now(),
      reversed_by uuid references users(id),
      reversed_at timestamptz,
      reverse_reason text,
      unique (outlet_id, kind, number)
    )
  `.execute(db);
  await sql`create index stock_entries_list_idx on stock_entries (outlet_id, kind, created_at desc)`.execute(
    db,
  );

  await sql`
    create table stock_counts (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      outlet_id uuid not null references outlets(id) on delete cascade,
      number integer not null,
      status text not null default 'draft' check (status in (
        'draft', 'in_progress', 'submitted', 'approved', 'rejected', 'discarded'
      )),
      category_id uuid references inventory_categories(id),
      note text,
      started_by uuid references users(id),
      created_at timestamptz not null default now(),
      submitted_by uuid references users(id),
      submitted_at timestamptz,
      decided_by uuid references users(id),
      decided_at timestamptz,
      decision_comment text,
      unique (outlet_id, number)
    )
  `.execute(db);
  await sql`
    create unique index stock_counts_one_open_key on stock_counts (outlet_id)
    where status in ('draft', 'in_progress', 'submitted')
  `.execute(db);
  await sql`
    create table stock_count_lines (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      count_id uuid not null references stock_counts(id) on delete cascade,
      item_id uuid not null references inventory_items(id),
      counted_quantity numeric(18,3) check (counted_quantity >= 0),
      entered_quantity numeric(18,3),
      entered_unit text,
      -- Filled in when the count is submitted.
      system_quantity numeric(18,3),
      unit_cost numeric(18,6),
      updated_by uuid references users(id),
      updated_at timestamptz,
      unique (count_id, item_id)
    )
  `.execute(db);

  await sql`
    create table stock_transfers (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      number integer not null,
      from_outlet_id uuid not null references outlets(id) on delete cascade,
      to_outlet_id uuid not null references outlets(id) on delete cascade,
      status text not null default 'draft' check (status in (
        'draft', 'dispatched', 'received', 'cancelled'
      )),
      note text,
      created_by uuid references users(id),
      created_at timestamptz not null default now(),
      dispatched_by uuid references users(id),
      dispatched_at timestamptz,
      received_by uuid references users(id),
      received_at timestamptz,
      cancelled_by uuid references users(id),
      cancelled_at timestamptz,
      cancel_reason text,
      unique (from_outlet_id, number),
      constraint stock_transfers_two_outlets check (from_outlet_id <> to_outlet_id)
    )
  `.execute(db);
  await sql`create index stock_transfers_to_idx on stock_transfers (to_outlet_id, status)`.execute(
    db,
  );
  await sql`
    create table stock_transfer_lines (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      transfer_id uuid not null references stock_transfers(id) on delete cascade,
      item_id uuid not null references inventory_items(id),
      position integer not null default 0,
      quantity numeric(18,3) not null check (quantity > 0),
      entered_quantity numeric(18,3) not null,
      entered_unit text not null,
      pack_unit_id uuid references inventory_pack_units(id),
      received_quantity numeric(18,3) check (received_quantity >= 0),
      unit_cost numeric(18,6) not null default 0,
      unique (transfer_id, item_id)
    )
  `.execute(db);

  // Ingredients to take out of stock for something that was sold. Billing
  // only adds a row here; the stock itself is changed afterwards, so a
  // problem in inventory never stops a bill.
  await sql`
    create table stock_deductions (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      outlet_id uuid not null references outlets(id) on delete cascade,
      order_id uuid not null references orders(id) on delete cascade,
      order_item_id uuid not null unique,
      ingredients jsonb not null,
      status text not null default 'pending' check (status in (
        'pending', 'done', 'failed', 'reversed'
      )),
      reverse_requested boolean not null default false,
      attempts integer not null default 0,
      last_error text,
      created_by uuid references users(id),
      created_at timestamptz not null default now(),
      processed_at timestamptz,
      reversed_at timestamptz
    )
  `.execute(db);
  await sql`create index stock_deductions_pending_idx on stock_deductions (created_at) where status = 'pending' or reverse_requested`.execute(
    db,
  );

  for (const table of ['inventory_categories', 'inventory_items']) {
    await sql`
      create trigger ${sql.raw(table)}_set_updated_at before update on ${sql.table(table)}
      for each row execute function app.set_updated_at()
    `.execute(db);
  }
  for (const table of TABLES) await enableTenantIsolation(db, table);

  // A storekeeper looks after the stock and nothing else.
  await sql`alter table users drop constraint users_role_check`.execute(db);
  await sql`
    alter table users add constraint users_role_check
    check (role in ('owner', 'manager', 'cashier', 'waiter', 'kitchen', 'storekeeper'))
  `.execute(db);
  await sql`alter table role_permissions drop constraint role_permissions_role_check`.execute(
    db,
  );
  await sql`
    alter table role_permissions add constraint role_permissions_role_check
    check (role in ('manager', 'cashier', 'waiter', 'kitchen', 'storekeeper'))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`delete from role_permissions where role = 'storekeeper'`.execute(
    db,
  );
  await sql`alter table role_permissions drop constraint role_permissions_role_check`.execute(
    db,
  );
  await sql`
    alter table role_permissions add constraint role_permissions_role_check
    check (role in ('manager', 'cashier', 'waiter', 'kitchen'))
  `.execute(db);
  // The role goes away, so its people can no longer sign in until an owner
  // gives them another role. They must not end up with more rights than before.
  await sql`update users set role = 'waiter', status = 'deactivated' where role = 'storekeeper'`.execute(
    db,
  );
  await sql`alter table users drop constraint users_role_check`.execute(db);
  await sql`
    alter table users add constraint users_role_check
    check (role in ('owner', 'manager', 'cashier', 'waiter', 'kitchen'))
  `.execute(db);
  await sql`alter table inventory_items drop constraint inventory_items_purchase_pack_fkey`.execute(
    db,
  );
  for (const table of [...TABLES].reverse()) {
    await sql`drop table ${sql.table(table)}`.execute(db);
  }
  await sql`drop function app.stock_movements_immutable()`.execute(db);
}
