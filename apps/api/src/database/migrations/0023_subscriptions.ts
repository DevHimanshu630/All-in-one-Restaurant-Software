import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

/**
 * Subscriptions: what a restaurant pays the platform, and what it gets.
 *
 * Plans, their prices and what they include are the platform's own data. A
 * restaurant's subscription, its invoices and its payments are that
 * restaurant's data and carry its id, so row-level security applies to them.
 *
 * The restaurant database account may read all of this and write none of it:
 * the migration command takes the write rights away (migrate.ts). Whatever
 * changes a subscription goes through the subscription services on the
 * platform connection, which check who is asking.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table subscription_plans (
      id uuid primary key default gen_random_uuid(),
      -- Used in addresses and in code. Never changes once set.
      code text not null unique,
      name text not null,
      description text not null default '',
      -- draft: being set up. active: can be chosen. archived: hidden from
      -- new choices, kept for the restaurants already on it.
      status text not null default 'draft',
      display_order integer not null default 0,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint subscription_plans_status_check check (status in ('draft', 'active', 'archived')),
      constraint subscription_plans_code_check check (code ~ '^[a-z][a-z0-9_]{1,29}$')
    )
  `.execute(db);
  await sql`
    create trigger subscription_plans_set_updated_at before update on subscription_plans
    for each row execute function app.set_updated_at()
  `.execute(db);

  // A price is never changed: a new price is a new row that takes effect
  // from its date. Invoices copy the amount, so history stays true.
  await sql`
    create table plan_prices (
      id uuid primary key default gen_random_uuid(),
      plan_id uuid not null references subscription_plans(id) on delete restrict,
      cycle text not null,
      amount_paise integer not null,
      effective_from timestamptz not null default now(),
      created_by uuid references platform_users(id) on delete set null,
      created_at timestamptz not null default now(),
      constraint plan_prices_cycle_check check (cycle in ('monthly', 'yearly')),
      constraint plan_prices_amount_check check (amount_paise >= 0)
    )
  `.execute(db);
  await sql`create index plan_prices_plan_idx on plan_prices (plan_id, cycle, effective_from desc)`.execute(
    db,
  );

  // What a plan includes. The keys are fixed in code (entitlements.ts).
  // value: true/false for a feature; a number, or null for "no limit", for a limit.
  await sql`
    create table plan_entitlements (
      plan_id uuid not null references subscription_plans(id) on delete cascade,
      key text not null,
      value jsonb,
      primary key (plan_id, key)
    )
  `.execute(db);

  await sql`
    create table subscriptions (
      id uuid primary key default gen_random_uuid(),
      -- One row per restaurant: it always has exactly one current subscription.
      tenant_id uuid not null unique references tenants(id) on delete cascade,
      plan_id uuid not null references subscription_plans(id) on delete restrict,
      cycle text not null default 'monthly',
      -- The price this restaurant pays each cycle, kept when the plan's price changes.
      price_paise integer not null default 0,
      status text not null,
      trial_started_at timestamptz,
      trial_ends_at timestamptz,
      current_period_start timestamptz,
      current_period_end timestamptz,
      grace_ends_at timestamptz,
      cancel_at_period_end boolean not null default false,
      cancelled_at timestamptz,
      cancel_reason text,
      -- A downgrade waiting for the end of the paid period.
      next_plan_id uuid references subscription_plans(id) on delete restrict,
      next_cycle text,
      -- Who the invoices are made out to.
      billing_legal_name text,
      billing_address_line1 text,
      billing_address_line2 text,
      billing_city text,
      billing_state_code text,
      billing_pin_code text,
      billing_gstin text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint subscriptions_status_check check (status in ('trial', 'pending', 'active', 'grace', 'restricted', 'cancelled')),
      constraint subscriptions_cycle_check check (cycle in ('monthly', 'yearly')),
      constraint subscriptions_next_cycle_check check (next_cycle is null or next_cycle in ('monthly', 'yearly'))
    )
  `.execute(db);
  await sql`create index subscriptions_status_idx on subscriptions (status, current_period_end)`.execute(
    db,
  );
  await sql`
    create trigger subscriptions_set_updated_at before update on subscriptions
    for each row execute function app.set_updated_at()
  `.execute(db);
  await enableTenantIsolation(db, 'subscriptions');

  // Everything that happened to a subscription, in order. Only ever added to.
  await sql`
    create table subscription_events (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      type text not null,
      from_status text,
      to_status text,
      from_plan_id uuid,
      to_plan_id uuid,
      -- 'owner', 'platform' or 'system', and who exactly when it was a person.
      actor_kind text not null,
      actor_id uuid,
      actor_name text,
      detail jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create index subscription_events_tenant_idx on subscription_events (tenant_id, created_at desc)`.execute(
    db,
  );
  await sql`create index subscription_events_type_idx on subscription_events (type, created_at)`.execute(
    db,
  );
  await enableTenantIsolation(db, 'subscription_events');

  // The running number of the platform's own invoices, per financial year.
  await sql`
    create table subscription_invoice_sequences (
      fy text primary key,
      last_seq integer not null default 0
    )
  `.execute(db);

  await sql`
    create table subscription_invoices (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete restrict,
      number text not null unique,
      fy text not null,
      seq integer not null,
      -- first: the first payment. renewal: the next period. upgrade: the difference when moving up.
      kind text not null,
      plan_id uuid not null references subscription_plans(id) on delete restrict,
      plan_name text not null,
      cycle text not null,
      period_start timestamptz not null,
      period_end timestamptz not null,
      description text not null,
      -- The plan's price for one cycle on the day of the invoice. For a first
      -- payment and a renewal this is what the restaurant pays each cycle from now on.
      price_paise integer not null,
      taxable_paise integer not null,
      gst_rate_bps integer not null,
      cgst_paise integer not null default 0,
      sgst_paise integer not null default 0,
      igst_paise integer not null default 0,
      total_paise integer not null,
      sac text not null,
      -- The seller and the buyer as they were on the day, never looked up again.
      seller jsonb not null,
      buyer jsonb not null,
      -- issued: waiting for payment. paid. void: replaced or given up; the number is never reused.
      status text not null default 'issued',
      issued_at timestamptz not null default now(),
      due_at timestamptz not null,
      paid_at timestamptz,
      voided_at timestamptz,
      void_reason text,
      constraint subscription_invoices_kind_check check (kind in ('first', 'renewal', 'upgrade')),
      constraint subscription_invoices_status_check check (status in ('issued', 'paid', 'void')),
      constraint subscription_invoices_total_check check (total_paise = taxable_paise + cgst_paise + sgst_paise + igst_paise),
      constraint subscription_invoices_tax_check check ((igst_paise = 0) or (cgst_paise = 0 and sgst_paise = 0)),
      unique (fy, seq)
    )
  `.execute(db);
  await sql`create index subscription_invoices_tenant_idx on subscription_invoices (tenant_id, issued_at desc)`.execute(
    db,
  );
  await sql`create index subscription_invoices_status_idx on subscription_invoices (status, issued_at)`.execute(
    db,
  );
  // At most one open invoice of each kind for a period, however often the
  // renewal job or the owner asks.
  await sql`
    create unique index subscription_invoices_open_key
    on subscription_invoices (tenant_id, kind, period_start)
    where status <> 'void'
  `.execute(db);
  await enableTenantIsolation(db, 'subscription_invoices');

  await sql`
    create table subscription_payments (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete restrict,
      invoice_id uuid not null references subscription_invoices(id) on delete restrict,
      amount_paise integer not null,
      -- How it was paid, as the gateway or the person recording it says. Never card or UPI details.
      method text,
      provider text not null,
      provider_order_id text,
      provider_payment_id text,
      -- created: checkout opened. succeeded. failed. review: money arrived but the amount is not the invoice's.
      status text not null default 'created',
      failure_reason text,
      -- For a payment a platform user recorded by hand.
      recorded_by uuid references platform_users(id) on delete set null,
      note text,
      created_at timestamptz not null default now(),
      confirmed_at timestamptz,
      constraint subscription_payments_status_check check (status in ('created', 'succeeded', 'failed', 'review', 'refunded')),
      constraint subscription_payments_amount_check check (amount_paise >= 0)
    )
  `.execute(db);
  await sql`create index subscription_payments_tenant_idx on subscription_payments (tenant_id, created_at desc)`.execute(
    db,
  );
  await sql`create index subscription_payments_invoice_idx on subscription_payments (invoice_id)`.execute(
    db,
  );
  // The same gateway payment can never be recorded twice.
  await sql`
    create unique index subscription_payments_provider_payment_key
    on subscription_payments (provider, provider_payment_id) where provider_payment_id is not null
  `.execute(db);
  await sql`
    create unique index subscription_payments_provider_order_key
    on subscription_payments (provider, provider_order_id) where provider_order_id is not null
  `.execute(db);
  await enableTenantIsolation(db, 'subscription_payments');

  // Every message a payment gateway sent us, so one that arrives twice is handled once.
  await sql`
    create table payment_webhook_events (
      id uuid primary key default gen_random_uuid(),
      provider text not null,
      event_id text not null,
      event_type text,
      signature_ok boolean not null,
      outcome text,
      received_at timestamptz not null default now(),
      unique (provider, event_id)
    )
  `.execute(db);

  // Which reminder has been sent, so the daily job never sends one twice.
  await sql`
    create table subscription_reminders (
      tenant_id uuid not null references tenants(id) on delete cascade,
      key text not null,
      sent_at timestamptz not null default now(),
      primary key (tenant_id, key)
    )
  `.execute(db);
  await enableTenantIsolation(db, 'subscription_reminders');

  // ── The three plans the product starts with ──────────────────────────────
  // Names, prices and contents are a starting point. The platform owner
  // changes them from the Plans screen.
  await sql`
    insert into subscription_plans (code, name, description, status, display_order) values
      ('starter', 'Starter', 'Billing, orders and the menu for one outlet.', 'active', 1),
      ('growth', 'Growth', 'Adds the kitchen screen, inventory and recipes, for up to three outlets.', 'active', 2),
      ('pro', 'Pro', 'Everything, with purchasing, for any number of outlets.', 'active', 3)
  `.execute(db);
  await sql`
    insert into plan_prices (plan_id, cycle, amount_paise)
    select p.id, v.cycle, v.amount
    from subscription_plans p
    join (values
      ('starter', 'monthly', 99900), ('starter', 'yearly', 999000),
      ('growth', 'monthly', 199900), ('growth', 'yearly', 1999000),
      ('pro', 'monthly', 349900), ('pro', 'yearly', 3499000)
    ) as v(code, cycle, amount) on v.code = p.code
  `.execute(db);
  await sql`
    insert into plan_entitlements (plan_id, key, value)
    select p.id, v.key, v.value::jsonb
    from subscription_plans p
    join (values
      ('starter', 'kitchen_display', 'false'), ('starter', 'inventory', 'false'),
      ('starter', 'recipes', 'false'), ('starter', 'purchasing', 'false'),
      ('starter', 'outlets', '1'), ('starter', 'staff', '5'), ('starter', 'menu_items', '150'),
      ('growth', 'kitchen_display', 'true'), ('growth', 'inventory', 'true'),
      ('growth', 'recipes', 'true'), ('growth', 'purchasing', 'false'),
      ('growth', 'outlets', '3'), ('growth', 'staff', '25'), ('growth', 'menu_items', '500'),
      ('pro', 'kitchen_display', 'true'), ('pro', 'inventory', 'true'),
      ('pro', 'recipes', 'true'), ('pro', 'purchasing', 'true'),
      ('pro', 'outlets', 'null'), ('pro', 'staff', 'null'), ('pro', 'menu_items', 'null')
    ) as v(code, key, value) on v.code = p.code
  `.execute(db);

  // Restaurants that are already here start a trial today, on the plan with
  // everything, so nothing they use stops working.
  await sql`
    insert into subscriptions (tenant_id, plan_id, cycle, price_paise, status, trial_started_at, trial_ends_at)
    select t.id, p.id, 'monthly', 349900, 'trial', now(), now() + interval '14 days'
    from tenants t cross join subscription_plans p
    where p.code = 'pro'
  `.execute(db);
  await sql`
    insert into subscription_events (tenant_id, type, to_status, to_plan_id, actor_kind, detail)
    select s.tenant_id, 'trial_started', 'trial', s.plan_id, 'system', '{"reason": "Subscriptions were introduced"}'::jsonb
    from subscriptions s
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of [
    'subscription_reminders',
    'payment_webhook_events',
    'subscription_payments',
    'subscription_invoices',
    'subscription_invoice_sequences',
    'subscription_events',
    'subscriptions',
    'plan_entitlements',
    'plan_prices',
    'subscription_plans',
  ]) {
    await sql`drop table if exists ${sql.table(table)}`.execute(db);
  }
}
