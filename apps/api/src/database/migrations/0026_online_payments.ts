import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

/**
 * Customers paying a bill online through a payment gateway, and money sent
 * back the same way.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // Money that came through the gateway is its own way of paying, beside
  // cash, card and UPI taken at the counter.
  await sql`alter table payments drop constraint payments_method_check`.execute(
    db,
  );
  await sql`
    alter table payments add constraint payments_method_check
    check (method in ('cash', 'card', 'upi', 'online'))
  `.execute(db);
  await sql`alter table refunds drop constraint refunds_method_check`.execute(
    db,
  );
  await sql`
    alter table refunds add constraint refunds_method_check
    check (method in ('cash', 'card', 'upi', 'online'))
  `.execute(db);

  // One try at paying a bill online. A bill can have several tries; only a
  // successful one becomes a row in "payments".
  await sql`
    create table online_payments (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      outlet_id uuid not null references outlets(id) on delete cascade,
      bill_id uuid not null references bills(id) on delete cascade,
      -- What was still to pay on the bill when this try began. Never from the browser.
      amount_paise integer not null,
      status text not null default 'pending',
      gateway text not null,
      gateway_order_id text not null,
      gateway_payment_id text,
      -- For example "upi" or "card". Never a card number or a UPI id.
      method text,
      failure_reason text,
      idempotency_key uuid not null,
      -- The secret part of the link the customer opens.
      token text not null,
      -- Something a person must look at: a wrong amount, or money for a bill already paid.
      needs_review boolean not null default false,
      review_note text,
      expires_at timestamptz not null,
      last_checked_at timestamptz,
      payment_id uuid references payments(id) on delete set null,
      created_by uuid not null references users(id),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      finished_at timestamptz,
      constraint online_payments_amount_check check (amount_paise > 0),
      constraint online_payments_status_check
        check (status in ('pending', 'succeeded', 'failed', 'cancelled', 'expired')),
      constraint online_payments_idempotency_key unique (tenant_id, idempotency_key),
      constraint online_payments_gateway_order_key unique (gateway, gateway_order_id),
      constraint online_payments_gateway_payment_key unique (gateway, gateway_payment_id),
      constraint online_payments_token_key unique (token),
      constraint online_payments_payment_key unique (payment_id)
    )
  `.execute(db);
  // One open try per bill: two links can never both be paid.
  await sql`
    create unique index online_payments_one_pending
    on online_payments (bill_id) where status = 'pending'
  `.execute(db);
  await sql`create index online_payments_bill on online_payments (bill_id, created_at)`.execute(
    db,
  );
  await sql`
    create index online_payments_waiting on online_payments (created_at) where status = 'pending'
  `.execute(db);
  await sql`
    create trigger online_payments_set_updated_at before update on online_payments
    for each row execute function app.set_updated_at()
  `.execute(db);
  await enableTenantIsolation(db, 'online_payments');

  // Every message the gateway sent about a payment or a refund. The gateway's
  // own id of the message can be here once only: the same message again is
  // recognised and does nothing.
  await sql`
    create table online_payment_events (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      gateway text not null,
      event_id text not null,
      online_payment_id uuid references online_payments(id) on delete cascade,
      type text not null,
      -- What we did with it: applied, ignored (and why), or flagged.
      result text not null,
      payload jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now(),
      constraint online_payment_events_key unique (gateway, event_id)
    )
  `.execute(db);
  await sql`
    create index online_payment_events_payment on online_payment_events (online_payment_id, created_at)
  `.execute(db);
  await enableTenantIsolation(db, 'online_payment_events');

  // Money going back through the gateway. It counts as refunded only when
  // the gateway says so; then it also becomes a row in "refunds".
  await sql`
    create table online_refunds (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      outlet_id uuid not null references outlets(id) on delete cascade,
      bill_id uuid not null references bills(id) on delete cascade,
      online_payment_id uuid not null references online_payments(id) on delete cascade,
      amount_paise integer not null,
      reason text not null,
      status text not null default 'pending',
      gateway_refund_id text,
      failure_reason text,
      idempotency_key uuid not null,
      last_checked_at timestamptz,
      refund_id uuid references refunds(id) on delete set null,
      created_by uuid not null references users(id),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      finished_at timestamptz,
      constraint online_refunds_amount_check check (amount_paise > 0),
      constraint online_refunds_status_check check (status in ('pending', 'succeeded', 'failed')),
      constraint online_refunds_idempotency_key unique (tenant_id, idempotency_key),
      constraint online_refunds_gateway_key unique (gateway_refund_id),
      constraint online_refunds_refund_key unique (refund_id)
    )
  `.execute(db);
  await sql`create index online_refunds_payment on online_refunds (online_payment_id)`.execute(
    db,
  );
  await sql`
    create index online_refunds_waiting on online_refunds (created_at) where status = 'pending'
  `.execute(db);
  await sql`
    create trigger online_refunds_set_updated_at before update on online_refunds
    for each row execute function app.set_updated_at()
  `.execute(db);
  await enableTenantIsolation(db, 'online_refunds');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists online_refunds`.execute(db);
  await sql`drop table if exists online_payment_events`.execute(db);
  await sql`drop table if exists online_payments`.execute(db);
}
