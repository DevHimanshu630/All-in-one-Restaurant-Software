import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

/**
 * Connections to outside services: where a restaurant's keys are kept, and
 * the record of every message to or from an outside service.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // The keys and secrets of one outside service, for one restaurant (or one
  // of its outlets). The secret part is encrypted before it gets here with a
  // key that is never stored in the database: a copy of this table alone
  // gives nothing away.
  await sql`
    create table integration_credentials (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      -- Empty: for the whole restaurant. Set: for that outlet only.
      outlet_id uuid references outlets(id) on delete cascade,
      provider text not null,
      -- The secret fields, encrypted together. "v1:<iv>:<tag>:<data>", base64.
      secret text not null,
      -- For each secret field, only its last four characters, to recognise it by.
      hints jsonb not null default '{}'::jsonb,
      -- Fields that are not secret, such as a sender name or a public key id.
      settings jsonb not null default '{}'::jsonb,
      status text not null default 'active',
      created_by uuid,
      updated_by uuid,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint integration_credentials_status_check check (status in ('active', 'disabled')),
      constraint integration_credentials_provider_check check (provider ~ '^[a-z][a-z0-9_]{1,29}$')
    )
  `.execute(db);
  // One set of keys per service for the restaurant, and one per outlet.
  await sql`
    create unique index integration_credentials_key
    on integration_credentials (tenant_id, provider, coalesce(outlet_id, '00000000-0000-0000-0000-000000000000'::uuid))
  `.execute(db);
  await sql`
    create trigger integration_credentials_set_updated_at before update on integration_credentials
    for each row execute function app.set_updated_at()
  `.execute(db);
  await enableTenantIsolation(db, 'integration_credentials');

  // Every call to an outside service and every message from one. For calls
  // going out it is also the queue: a row waits here until it has been sent,
  // and is tried again when sending fails.
  await sql`
    create table integration_messages (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      outlet_id uuid references outlets(id) on delete set null,
      provider text not null,
      -- out: we call them. in: they call us.
      direction text not null,
      -- What it is, for example "email.send" or "delivery.order_received".
      kind text not null,
      -- queued: waiting to be sent. succeeded. failed: will be tried again.
      -- gave_up: tried as often as allowed. blocked: not sent on purpose
      -- (switched off, no template). ignored: a repeat of something already handled.
      status text not null,
      -- A short description for people. Never a secret or a customer's payment details.
      summary text,
      error text,
      attempts integer not null default 0,
      next_attempt_at timestamptz,
      -- The same for every attempt, and sent to the other side so that a
      -- repeat is recognised there too.
      idempotency_key text,
      -- What is needed to send it again. Never secrets.
      payload jsonb not null default '{}'::jsonb,
      -- What it was about, for example the order or the bill.
      subject_type text,
      subject_id uuid,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      finished_at timestamptz,
      constraint integration_messages_direction_check check (direction in ('in', 'out')),
      constraint integration_messages_status_check check (status in ('queued', 'succeeded', 'failed', 'gave_up', 'blocked', 'ignored'))
    )
  `.execute(db);
  await sql`create index integration_messages_tenant_idx on integration_messages (tenant_id, created_at desc)`.execute(
    db,
  );
  await sql`
    create index integration_messages_due_idx on integration_messages (next_attempt_at)
    where status in ('queued', 'failed') and direction = 'out'
  `.execute(db);
  // Asking twice to send the same thing queues it once.
  await sql`
    create unique index integration_messages_idempotency_key
    on integration_messages (tenant_id, provider, kind, idempotency_key)
    where idempotency_key is not null
  `.execute(db);
  await sql`
    create trigger integration_messages_set_updated_at before update on integration_messages
    for each row execute function app.set_updated_at()
  `.execute(db);
  await enableTenantIsolation(db, 'integration_messages');

  // Raised when one service keeps failing for a restaurant. One open alert
  // per restaurant and service at a time.
  await sql`
    create table integration_alerts (
      id uuid primary key default gen_random_uuid(),
      tenant_id uuid not null references tenants(id) on delete cascade,
      provider text not null,
      failures integer not null,
      last_error text,
      opened_at timestamptz not null default now(),
      closed_at timestamptz
    )
  `.execute(db);
  await sql`
    create unique index integration_alerts_open_key on integration_alerts (tenant_id, provider) where closed_at is null
  `.execute(db);
  await enableTenantIsolation(db, 'integration_alerts');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of [
    'integration_alerts',
    'integration_messages',
    'integration_credentials',
  ])
    await sql`drop table if exists ${sql.table(table)}`.execute(db);
}
