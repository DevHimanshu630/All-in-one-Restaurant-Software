import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

/**
 * Messages to customers: which ones a restaurant sends, and by which channel.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // One row per restaurant. `rules` holds, for each channel and each kind of
  // message, whether it is on and the template it uses:
  //   { "sms": { "order_ready": { "on": true, "templateId": "1107…", "text": "…{#var#}…" } } }
  await sql`
    create table notification_settings (
      tenant_id uuid primary key references tenants(id) on delete cascade,
      -- The name customers see as the sender of an email.
      sender_name text,
      -- Where a customer's reply to an email goes.
      reply_to text,
      rules jsonb not null default '{}'::jsonb,
      updated_by uuid,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`
    create trigger notification_settings_set_updated_at before update on notification_settings
    for each row execute function app.set_updated_at()
  `.execute(db);
  await enableTenantIsolation(db, 'notification_settings');

  // A customer's email address, for receipts. Optional.
  await sql`alter table customers add column email text`.execute(db);
  await sql`alter table customers add constraint customers_email_lower_check check (email = lower(email))`.execute(
    db,
  );

  // For messages a service reports back on (WhatsApp says "delivered", "read"):
  // the id the service gave the message, and the latest report.
  await sql`
    alter table integration_messages
      add column external_id text,
      add column delivery text
  `.execute(db);
  await sql`
    create index integration_messages_external_idx on integration_messages (provider, external_id)
    where external_id is not null
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists integration_messages_external_idx`.execute(db);
  await sql`alter table integration_messages drop column delivery, drop column external_id`.execute(
    db,
  );
  await sql`alter table customers drop constraint customers_email_lower_check`.execute(
    db,
  );
  await sql`alter table customers drop column email`.execute(db);
  await sql`drop table if exists notification_settings`.execute(db);
}
