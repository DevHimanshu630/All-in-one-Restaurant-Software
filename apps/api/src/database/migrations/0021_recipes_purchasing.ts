import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

const TABLES = [
  'recipes',
  'recipe_lines',
  'item_substitutes',
  'outlet_substitutions',
  'recipe_cost_history',
  'recipe_cost_queue',
  'productions',
  'suppliers',
  'supplier_contacts',
  'purchase_requisitions',
  'purchase_requisition_lines',
  'purchase_orders',
  'purchase_order_lines',
  'purchase_order_sequences',
  'purchase_order_events',
];

/**
 * Recipes and purchasing.
 *
 * A recipe says what one dish, one add-on or one kitchen preparation is made
 * of. It belongs to the restaurant, not to an outlet; what it costs is worked
 * out for each outlet from that outlet's stock. A recipe that is in use is
 * never changed: saving it makes the next version and keeps the old one.
 *
 * Purchasing is the paperwork before goods arrive: suppliers, requests from
 * the kitchen and purchase orders. None of it changes stock.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table recipes (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      -- The same for every version of one recipe.
      lineage_id uuid not null default gen_random_uuid(),
      version integer not null default 1,
      kind text not null check (kind in ('dish', 'addon', 'preparation')),
      menu_item_id uuid references menu_items(id) on delete cascade,
      variant_id uuid references menu_item_variants(id) on delete cascade,
      modifier_option_id uuid references modifier_options(id) on delete cascade,
      -- The stock item a preparation makes.
      item_id uuid references inventory_items(id),
      name text not null,
      status text not null default 'draft'
        check (status in ('draft', 'active', 'archived', 'superseded')),
      -- A size made as so many times the recipe of the item itself. It has no lines.
      multiplier numeric(8,3) check (multiplier > 0),
      -- Portions for a dish or an add-on; base units of the item for a preparation.
      yield_quantity numeric(18,3) not null default 1 check (yield_quantity > 0),
      yield_entered numeric(18,3),
      yield_unit text,
      loss_pct numeric(5,2) not null default 0 check (loss_pct >= 0 and loss_pct <= 90),
      -- A preparation that is made to order: selling a dish takes its raw
      -- ingredients, and no stock of the preparation is kept.
      made_to_order boolean not null default false,
      note text,
      created_by uuid references users(id),
      created_at timestamptz not null default now(),
      updated_by uuid references users(id),
      updated_at timestamptz not null default now(),
      constraint recipes_target_check check (
        (kind = 'dish' and menu_item_id is not null and modifier_option_id is null and item_id is null)
        or (kind = 'addon' and modifier_option_id is not null and menu_item_id is null and variant_id is null and item_id is null)
        or (kind = 'preparation' and item_id is not null and menu_item_id is null and variant_id is null and modifier_option_id is null)
      ),
      constraint recipes_multiple_of_size_check check (multiplier is null or (kind = 'dish' and variant_id is not null)),
      unique (lineage_id, version)
    )
  `.execute(db);
  // One recipe for each thing: older versions are kept as 'superseded'.
  await sql`
    create unique index recipes_target_key on recipes (
      tenant_id,
      coalesce(menu_item_id, '00000000-0000-0000-0000-000000000000'::uuid),
      coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid),
      coalesce(modifier_option_id, '00000000-0000-0000-0000-000000000000'::uuid),
      coalesce(item_id, '00000000-0000-0000-0000-000000000000'::uuid)
    ) where status <> 'superseded'
  `.execute(db);
  await sql`create index recipes_lineage_idx on recipes (lineage_id, version)`.execute(
    db,
  );

  await sql`
    create table recipe_lines (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      recipe_id uuid not null references recipes(id) on delete cascade,
      position integer not null default 0,
      item_id uuid not null references inventory_items(id),
      -- What goes into the dish, in the item's base unit.
      quantity numeric(18,3) not null check (quantity > 0),
      entered_quantity numeric(18,3) not null,
      entered_unit text not null,
      -- Lost in peeling and trimming, as a share of what is taken from stock.
      wastage_pct numeric(5,2) not null default 0 check (wastage_pct >= 0 and wastage_pct <= 90),
      -- Written on the recipe for the kitchen, but not costed or deducted.
      optional boolean not null default false,
      unique (recipe_id, item_id)
    )
  `.execute(db);
  await sql`create index recipe_lines_item_idx on recipe_lines (item_id)`.execute(
    db,
  );

  // What may be used in place of an ingredient, and how much of it.
  await sql`
    create table item_substitutes (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      item_id uuid not null references inventory_items(id),
      substitute_item_id uuid not null references inventory_items(id),
      -- Base units of the substitute used for one base unit of the item.
      ratio numeric(12,4) not null check (ratio > 0),
      priority integer not null default 1,
      created_by uuid references users(id),
      created_at timestamptz not null default now(),
      check (item_id <> substitute_item_id),
      unique (item_id, substitute_item_id)
    )
  `.execute(db);
  // When an outlet used a substitute. A row with no end is in use now.
  await sql`
    create table outlet_substitutions (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      outlet_id uuid not null references outlets(id) on delete cascade,
      item_id uuid not null references inventory_items(id),
      substitute_item_id uuid not null references inventory_items(id),
      ratio numeric(12,4) not null check (ratio > 0),
      started_at timestamptz not null default now(),
      started_by uuid references users(id),
      -- Switches itself off at this time when set.
      ends_at timestamptz,
      ended_at timestamptz,
      ended_by uuid references users(id),
      note text
    )
  `.execute(db);
  await sql`create unique index outlet_substitutions_open_key on outlet_substitutions (outlet_id, item_id) where ended_at is null`.execute(
    db,
  );

  // Every time the cost of a recipe changed at an outlet. Rows are only added.
  await sql`
    create table recipe_cost_history (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      outlet_id uuid not null references outlets(id) on delete cascade,
      lineage_id uuid not null,
      recipe_id uuid not null references recipes(id) on delete cascade,
      -- Paise for one portion, or for one base unit of a preparation.
      old_cost numeric(18,6),
      new_cost numeric(18,6),
      complete boolean not null default true,
      cause text not null check (cause in ('purchase', 'recipe', 'first')),
      cause_item_id uuid references inventory_items(id),
      price_paise integer,
      food_cost_pct numeric(8,2),
      above_target boolean not null default false,
      created_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create index recipe_cost_history_idx on recipe_cost_history (outlet_id, created_at desc)`.execute(
    db,
  );
  await sql`create index recipe_cost_history_lineage_idx on recipe_cost_history (outlet_id, lineage_id, created_at desc)`.execute(
    db,
  );
  // Costs waiting to be worked out again after a price or a recipe changed.
  await sql`
    create table recipe_cost_queue (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      -- Empty for every outlet.
      outlet_id uuid references outlets(id) on delete cascade,
      item_id uuid references inventory_items(id) on delete cascade,
      lineage_id uuid,
      cause text not null,
      attempts integer not null default 0,
      created_at timestamptz not null default now()
    )
  `.execute(db);

  // A batch of a preparation made in the kitchen: raw stock out, preparation in.
  await sql`
    create table productions (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      outlet_id uuid not null references outlets(id) on delete cascade,
      number integer not null,
      recipe_id uuid not null references recipes(id),
      item_id uuid not null references inventory_items(id),
      -- How many times the recipe was made.
      batches numeric(10,3) not null check (batches > 0),
      expected_quantity numeric(18,3) not null,
      quantity numeric(18,3) not null check (quantity > 0),
      cost_paise bigint not null default 0,
      status text not null default 'posted' check (status in ('posted', 'reversed')),
      note text,
      created_by uuid references users(id),
      created_at timestamptz not null default now(),
      reversed_by uuid references users(id),
      reversed_at timestamptz,
      reverse_reason text,
      unique (outlet_id, number)
    )
  `.execute(db);

  await sql`alter table stock_movements drop constraint stock_movements_type_check`.execute(
    db,
  );
  await sql`
    alter table stock_movements add constraint stock_movements_type_check check (type in (
      'opening', 'purchase', 'sale', 'wastage', 'adjustment',
      'transfer_out', 'transfer_in', 'count', 'production_in', 'production_out'
    ))
  `.execute(db);

  // Sales are deducted bill line by bill line: every sale ends as a bill,
  // whether it started as an order or at the counter.
  await sql`delete from stock_deductions`.execute(db);
  await sql`alter table stock_deductions drop constraint stock_deductions_order_id_fkey`.execute(
    db,
  );
  await sql`alter table stock_deductions rename column order_id to bill_id`.execute(
    db,
  );
  await sql`alter table stock_deductions rename column order_item_id to bill_line_id`.execute(
    db,
  );
  await sql`
    alter table stock_deductions
      add constraint stock_deductions_bill_id_fkey foreign key (bill_id) references bills(id) on delete cascade,
      add column menu_item_id uuid,
      add column variant_id uuid,
      add column name text,
      add column quantity integer,
      -- The recipes and versions the ingredients were worked out from.
      add column recipes jsonb not null default '[]',
      -- What the ingredients cost when they left the stock.
      add column cost_paise bigint,
      add column business_date date
  `.execute(db);
  await sql`alter table stock_deductions drop constraint stock_deductions_status_check`.execute(
    db,
  );
  await sql`
    alter table stock_deductions add constraint stock_deductions_status_check
    check (status in ('pending', 'done', 'failed', 'reversed', 'no_recipe'))
  `.execute(db);
  await sql`create index stock_deductions_outlet_idx on stock_deductions (outlet_id, status, created_at desc)`.execute(
    db,
  );

  // --- Purchasing -----------------------------------------------------------

  await sql`
    create table suppliers (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      name text not null,
      code text not null,
      gstin text,
      pan text,
      address_line1 text,
      address_line2 text,
      city text,
      state_code text,
      pin_code text,
      -- Days allowed to pay a bill. 0 is payment on delivery.
      payment_terms_days integer check (payment_terms_days between 0 and 365),
      note text,
      status text not null default 'active' check (status in ('active', 'inactive')),
      created_by uuid references users(id),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create unique index suppliers_code_key on suppliers (tenant_id, lower(code))`.execute(
    db,
  );
  await sql`create unique index suppliers_gstin_key on suppliers (tenant_id, gstin) where gstin is not null`.execute(
    db,
  );
  await sql`
    create trigger suppliers_set_updated_at before update on suppliers
    for each row execute function app.set_updated_at()
  `.execute(db);

  await sql`
    create table supplier_contacts (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      supplier_id uuid not null references suppliers(id) on delete cascade,
      name text not null,
      role text,
      phone text,
      whatsapp text,
      email text,
      is_primary boolean not null default false,
      receives_orders boolean not null default false,
      created_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create unique index supplier_contacts_primary_key on supplier_contacts (supplier_id) where is_primary`.execute(
    db,
  );
  await sql`create unique index supplier_contacts_orders_key on supplier_contacts (supplier_id) where receives_orders`.execute(
    db,
  );

  await sql`alter table purchases add column supplier_id uuid references suppliers(id)`.execute(
    db,
  );

  await sql`
    create table purchase_order_sequences (
      tenant_id uuid not null references tenants(id) on delete cascade,
      fy text not null,
      last_seq integer not null,
      primary key (tenant_id, fy)
    )
  `.execute(db);
  await sql`
    create table purchase_orders (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      outlet_id uuid not null references outlets(id) on delete cascade,
      number text not null,
      fy text not null,
      seq integer not null,
      supplier_id uuid not null references suppliers(id),
      -- The supplier as it was when the order was last saved.
      supplier jsonb not null,
      status text not null default 'draft' check (status in (
        'draft', 'pending', 'approved', 'rejected', 'sent', 'cancelled'
      )),
      expected_on date,
      note text,
      subtotal_paise bigint not null default 0,
      tax_paise bigint not null default 0,
      total_paise bigint not null default 0,
      created_by uuid references users(id),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      submitted_by uuid references users(id),
      submitted_at timestamptz,
      decided_by uuid references users(id),
      decided_at timestamptz,
      decision_note text,
      sent_at timestamptz,
      sent_by uuid references users(id),
      sent_to text,
      cancelled_by uuid references users(id),
      cancelled_at timestamptz,
      cancel_reason text,
      unique (tenant_id, number)
    )
  `.execute(db);
  await sql`create index purchase_orders_outlet_idx on purchase_orders (outlet_id, created_at desc)`.execute(
    db,
  );
  await sql`
    create trigger purchase_orders_set_updated_at before update on purchase_orders
    for each row execute function app.set_updated_at()
  `.execute(db);
  await sql`
    create table purchase_order_lines (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      purchase_order_id uuid not null references purchase_orders(id) on delete cascade,
      position integer not null default 0,
      item_id uuid not null references inventory_items(id),
      quantity numeric(18,3) not null check (quantity > 0),
      entered_quantity numeric(18,3) not null,
      entered_unit text not null,
      pack_unit_id uuid references inventory_pack_units(id),
      -- Price of one entered unit, before GST.
      price_paise bigint not null check (price_paise >= 0),
      amount_paise bigint not null,
      gst_rate numeric(5,2) not null default 0 check (gst_rate between 0 and 100),
      tax_paise bigint not null default 0
    )
  `.execute(db);
  await sql`create index purchase_order_lines_order_idx on purchase_order_lines (purchase_order_id)`.execute(
    db,
  );
  // What happened to an order and who did it: the approval and sending history.
  await sql`
    create table purchase_order_events (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      purchase_order_id uuid not null references purchase_orders(id) on delete cascade,
      type text not null,
      detail jsonb not null default '{}',
      created_by uuid references users(id),
      created_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create index purchase_order_events_order_idx on purchase_order_events (purchase_order_id, created_at)`.execute(
    db,
  );

  await sql`
    create table purchase_requisitions (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      outlet_id uuid not null references outlets(id) on delete cascade,
      number integer not null,
      status text not null default 'draft' check (status in (
        'draft', 'submitted', 'approved', 'rejected', 'converted'
      )),
      needed_on date,
      note text,
      created_by uuid references users(id),
      created_at timestamptz not null default now(),
      submitted_at timestamptz,
      decided_by uuid references users(id),
      decided_at timestamptz,
      decision_note text,
      purchase_order_id uuid references purchase_orders(id),
      converted_by uuid references users(id),
      converted_at timestamptz,
      unique (outlet_id, number)
    )
  `.execute(db);
  await sql`
    create table purchase_requisition_lines (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      requisition_id uuid not null references purchase_requisitions(id) on delete cascade,
      position integer not null default 0,
      item_id uuid not null references inventory_items(id),
      quantity numeric(18,3) not null check (quantity > 0),
      entered_quantity numeric(18,3) not null,
      entered_unit text not null,
      pack_unit_id uuid references inventory_pack_units(id),
      note text
    )
  `.execute(db);
  await sql`create index purchase_requisition_lines_idx on purchase_requisition_lines (requisition_id)`.execute(
    db,
  );

  for (const table of TABLES) await enableTenantIsolation(db, table);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of [
    'purchase_requisition_lines',
    'purchase_requisitions',
    'purchase_order_events',
    'purchase_order_lines',
    'purchase_orders',
    'purchase_order_sequences',
  ]) {
    await sql`drop table ${sql.table(table)}`.execute(db);
  }
  await sql`alter table purchases drop column supplier_id`.execute(db);
  await sql`drop table supplier_contacts`.execute(db);
  await sql`drop table suppliers`.execute(db);

  await sql`delete from stock_deductions`.execute(db);
  await sql`drop index stock_deductions_outlet_idx`.execute(db);
  await sql`alter table stock_deductions drop constraint stock_deductions_status_check`.execute(
    db,
  );
  await sql`
    alter table stock_deductions add constraint stock_deductions_status_check
    check (status in ('pending', 'done', 'failed', 'reversed'))
  `.execute(db);
  await sql`
    alter table stock_deductions
      drop constraint stock_deductions_bill_id_fkey,
      drop column menu_item_id,
      drop column variant_id,
      drop column name,
      drop column quantity,
      drop column recipes,
      drop column cost_paise,
      drop column business_date
  `.execute(db);
  await sql`alter table stock_deductions rename column bill_id to order_id`.execute(
    db,
  );
  await sql`alter table stock_deductions rename column bill_line_id to order_item_id`.execute(
    db,
  );
  await sql`
    alter table stock_deductions add constraint stock_deductions_order_id_fkey
    foreign key (order_id) references orders(id) on delete cascade
  `.execute(db);

  // Production movements cannot be removed from the ledger, so the older
  // list of types cannot be put back while any exist.
  await sql`drop table productions`.execute(db);
  await sql`drop table recipe_cost_queue`.execute(db);
  await sql`drop table recipe_cost_history`.execute(db);
  await sql`drop table outlet_substitutions`.execute(db);
  await sql`drop table item_substitutes`.execute(db);
  await sql`drop table recipe_lines`.execute(db);
  await sql`drop table recipes`.execute(db);
}
