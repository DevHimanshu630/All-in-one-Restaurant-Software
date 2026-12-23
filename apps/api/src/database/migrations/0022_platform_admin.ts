import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

/**
 * The platform administrator ("super admin") area.
 *
 * The people who run the platform are not restaurant users: they have their
 * own accounts, sessions and audit log, in tables no restaurant can reach.
 * The API's restaurant account is refused on these tables by the migration
 * command (see protectPlatformTables in migrate.ts), so even a bug in
 * restaurant code cannot read them.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table platform_users (
      id uuid primary key default gen_random_uuid(),
      name text not null,
      email text not null,
      -- Empty until the person accepts the invitation and chooses one.
      password_hash text,
      role text not null,
      status text not null default 'invited',
      failed_login_count integer not null default 0,
      locked_until timestamptz,
      last_login_at timestamptz,
      invited_by uuid references platform_users(id) on delete set null,
      deactivated_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint platform_users_role_check check (role in ('owner', 'support', 'finance')),
      constraint platform_users_status_check check (status in ('invited', 'active', 'deactivated')),
      constraint platform_users_email_lower_check check (email = lower(email)),
      constraint platform_users_active_has_password_check check (status <> 'active' or password_hash is not null)
    )
  `.execute(db);
  await sql`create unique index platform_users_email_key on platform_users (email)`.execute(
    db,
  );
  await sql`
    create trigger platform_users_set_updated_at before update on platform_users
    for each row execute function app.set_updated_at()
  `.execute(db);

  await sql`
    create table platform_sessions (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references platform_users(id) on delete cascade,
      token_hash text not null unique,
      ip text,
      user_agent text,
      created_at timestamptz not null default now(),
      last_seen_at timestamptz not null default now(),
      expires_at timestamptz not null,
      revoked_at timestamptz
    )
  `.execute(db);
  await sql`create index platform_sessions_user_idx on platform_sessions (user_id)`.execute(
    db,
  );

  // One-time secrets: the invitation or reset link, and the sign-in code.
  // Only a hash is kept.
  await sql`
    create table platform_auth_tokens (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references platform_users(id) on delete cascade,
      purpose text not null,
      token_hash text not null,
      attempts integer not null default 0,
      created_at timestamptz not null default now(),
      expires_at timestamptz not null,
      used_at timestamptz,
      constraint platform_auth_tokens_purpose_check check (purpose in ('set_password', 'login_code'))
    )
  `.execute(db);
  await sql`create index platform_auth_tokens_user_idx on platform_auth_tokens (user_id, purpose)`.execute(
    db,
  );

  // What platform users did. Rows are only ever added: the migration command
  // takes away the API accounts' right to change or remove one (migrate.ts).
  await sql`
    create table platform_audit_logs (
      id uuid primary key default gen_random_uuid(),
      actor_id uuid,
      -- Kept as text too, so the entry still reads right after the person is gone.
      actor_name text not null,
      action text not null,
      -- The restaurant the action was about, if any. No foreign key: the entry
      -- must outlive the restaurant.
      restaurant_id uuid,
      restaurant_name text,
      target text,
      old_values jsonb,
      new_values jsonb,
      note text,
      ip text,
      user_agent text,
      created_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create index platform_audit_logs_created_idx on platform_audit_logs (created_at desc)`.execute(
    db,
  );
  await sql`create index platform_audit_logs_restaurant_idx on platform_audit_logs (restaurant_id, created_at desc)`.execute(
    db,
  );
  await sql`
    create table platform_settings (
      key text primary key,
      value jsonb not null,
      updated_by uuid references platform_users(id) on delete set null,
      updated_at timestamptz not null default now()
    )
  `.execute(db);

  // The wording of the messages the platform sends on its own.
  await sql`
    create table platform_templates (
      key text primary key,
      subject text not null,
      body text not null,
      updated_by uuid references platform_users(id) on delete set null,
      updated_at timestamptz not null default now()
    )
  `.execute(db);

  await sql`
    create table announcements (
      id uuid primary key default gen_random_uuid(),
      title text not null,
      body text not null,
      level text not null default 'info',
      -- 'all': every restaurant. 'selected': the ones in announcement_tenants.
      audience text not null default 'all',
      starts_at timestamptz not null,
      ends_at timestamptz not null,
      cancelled_at timestamptz,
      created_by uuid references platform_users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint announcements_level_check check (level in ('info', 'warning', 'critical')),
      constraint announcements_audience_check check (audience in ('all', 'selected')),
      constraint announcements_period_check check (ends_at > starts_at)
    )
  `.execute(db);
  await sql`create index announcements_period_idx on announcements (starts_at, ends_at)`.execute(
    db,
  );
  await sql`
    create trigger announcements_set_updated_at before update on announcements
    for each row execute function app.set_updated_at()
  `.execute(db);

  // A restaurant sees only its own rows here, so it can never learn that an
  // announcement was sent to another restaurant.
  await sql`
    create table announcement_tenants (
      announcement_id uuid not null references announcements(id) on delete cascade,
      tenant_id uuid not null references tenants(id) on delete cascade,
      primary key (announcement_id, tenant_id)
    )
  `.execute(db);
  await sql`create index announcement_tenants_tenant_idx on announcement_tenants (tenant_id)`.execute(
    db,
  );
  await enableTenantIsolation(db, 'announcement_tenants');

  // One row per restaurant per day (India time). Counts only.
  await sql`
    create table tenant_usage_daily (
      tenant_id uuid not null references tenants(id) on delete cascade,
      day date not null,
      active_users integer not null default 0,
      outlets integer not null default 0,
      bills integer not null default 0,
      orders integer not null default 0,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      primary key (tenant_id, day)
    )
  `.execute(db);
  await sql`create index tenant_usage_daily_day_idx on tenant_usage_daily (day)`.execute(
    db,
  );
  await enableTenantIsolation(db, 'tenant_usage_daily');

  // The result of each call to an outside service, for the health screen.
  await sql`
    create table integration_events (
      id uuid primary key default gen_random_uuid(),
      integration text not null,
      ok boolean not null,
      -- A short description of what went wrong. Never an address or a secret.
      error text,
      duration_ms integer,
      created_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create index integration_events_idx on integration_events (integration, created_at desc)`.execute(
    db,
  );

  // The latest state of each background job.
  await sql`
    create table job_status (
      name text primary key,
      last_started_at timestamptz,
      last_ok_at timestamptz,
      last_failed_at timestamptz,
      last_error text,
      updated_at timestamptz not null default now()
    )
  `.execute(db);

  await sql`
    alter table tenants
      add column suspended_at timestamptz,
      add column suspension_reason text
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table tenants drop column suspension_reason, drop column suspended_at`.execute(
    db,
  );
  for (const table of [
    'job_status',
    'integration_events',
    'tenant_usage_daily',
    'announcement_tenants',
    'announcements',
    'platform_templates',
    'platform_settings',
    'platform_audit_logs',
    'platform_auth_tokens',
    'platform_sessions',
    'platform_users',
  ]) {
    await sql`drop table if exists ${sql.table(table)}`.execute(db);
  }
}
