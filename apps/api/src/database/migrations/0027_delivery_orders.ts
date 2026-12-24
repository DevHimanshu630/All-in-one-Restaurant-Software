import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

/** Orders that arrive from a delivery app. */
export async function up(db: Kysely<unknown>): Promise<void> {
  // Where an order came from. Empty: taken by staff. Otherwise the delivery
  // app, with the app's own number of the order.
  await sql`alter table orders add column source text`.execute(db);
  await sql`alter table orders add column external_ref text`.execute(db);
  // One order here for one order there, whatever is sent again.
  await sql`
    create unique index orders_source_ref on orders (tenant_id, source, external_ref)
    where source is not null
  `.execute(db);

  // An order as the app sent it. Its items, prices and totals are kept as
  // received and never worked out again here.
  await sql`
    create table external_orders (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      outlet_id uuid not null references outlets(id) on delete cascade,
      platform text not null,
      platform_order_id text not null,
      order_id uuid references orders(id) on delete set null,
      -- received, or cancelled (by the app).
      status text not null default 'received',
      customer_name text,
      -- As received: [{ platformItemId, name, quantity, unitPricePaise, note, matched }].
      items jsonb not null default '[]'::jsonb,
      subtotal_paise integer not null default 0,
      discount_paise integer not null default 0,
      tax_paise integer not null default 0,
      charges_paise integer not null default 0,
      total_paise integer not null default 0,
      -- Something staff must look at: an item that is not on the menu, a change, a cancellation.
      needs_attention boolean not null default false,
      attention_note text,
      cancel_reason text,
      -- The last message about this order, exactly as it came, for support.
      payload jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint external_orders_status_check check (status in ('received', 'cancelled')),
      constraint external_orders_key unique (tenant_id, platform, platform_order_id)
    )
  `.execute(db);
  await sql`create index external_orders_outlet on external_orders (outlet_id, created_at desc)`.execute(db);
  await sql`create index external_orders_order on external_orders (order_id)`.execute(db);
  await sql`
    create trigger external_orders_set_updated_at before update on external_orders
    for each row execute function app.set_updated_at()
  `.execute(db);
  await enableTenantIsolation(db, 'external_orders');

  // Every message an app sent about an order, exactly as it came. The app's
  // own id of the message can be here once only.
  await sql`
    create table external_order_events (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      platform text not null,
      event_id text not null,
      external_order_id uuid references external_orders(id) on delete cascade,
      type text not null,
      result text not null,
      payload jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now(),
      constraint external_order_events_key unique (tenant_id, platform, event_id)
    )
  `.execute(db);
  await enableTenantIsolation(db, 'external_order_events');

  // Which of our menu items an item of the app is. A row without an item is
  // something the app sent that nobody has matched yet.
  await sql`
    create table external_item_links (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      platform text not null,
      platform_item_id text not null,
      name text not null,
      item_id uuid references menu_items(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint external_item_links_key unique (tenant_id, platform, platform_item_id)
    )
  `.execute(db);
  await sql`
    create trigger external_item_links_set_updated_at before update on external_item_links
    for each row execute function app.set_updated_at()
  `.execute(db);
  await enableTenantIsolation(db, 'external_item_links');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists external_item_links`.execute(db);
  await sql`drop table if exists external_order_events`.execute(db);
  await sql`drop table if exists external_orders`.execute(db);
  await sql`drop index if exists orders_source_ref`.execute(db);
  await sql`alter table orders drop column if exists external_ref`.execute(db);
  await sql`alter table orders drop column if exists source`.execute(db);
}
