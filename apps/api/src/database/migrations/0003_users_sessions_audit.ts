import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  // People who sign in. Every user belongs to exactly one tenant.
  await db.schema
    .createTable('users')
    .addColumn('id', 'uuid', (c) =>
      c.primaryKey().defaultTo(sql`gen_random_uuid()`),
    )
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('name', 'text', (c) => c.notNull())
    .addColumn('email', 'text')
    .addColumn('mobile', 'text')
    .addColumn('password_hash', 'text', (c) => c.notNull())
    .addColumn('role', 'text', (c) => c.notNull())
    .addColumn('status', 'text', (c) => c.notNull().defaultTo('active'))
    .addColumn('email_verified_at', 'timestamptz')
    .addColumn('mobile_verified_at', 'timestamptz')
    .addColumn('failed_login_count', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('locked_until', 'timestamptz')
    .addColumn('last_login_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (c) =>
      c.notNull().defaultTo(sql`now()`),
    )
    .addColumn('updated_at', 'timestamptz', (c) =>
      c.notNull().defaultTo(sql`now()`),
    )
    .addCheckConstraint(
      'users_role_check',
      sql`role in ('owner', 'manager', 'cashier', 'waiter', 'kitchen')`,
    )
    .addCheckConstraint(
      'users_status_check',
      sql`status in ('active', 'deactivated')`,
    )
    .addCheckConstraint(
      'users_contact_check',
      sql`email is not null or mobile is not null`,
    )
    .addCheckConstraint('users_email_lower_check', sql`email = lower(email)`)
    .execute();

  // One account per email and per mobile number across the whole platform,
  // so sign-in can find the user before it knows the tenant.
  await sql`create unique index users_email_key on users (email) where email is not null`.execute(
    db,
  );
  await sql`create unique index users_mobile_key on users (mobile) where mobile is not null`.execute(
    db,
  );
  await sql`create index users_tenant_id_idx on users (tenant_id)`.execute(db);
  await sql`
    create trigger users_set_updated_at before update on users
    for each row execute function app.set_updated_at()
  `.execute(db);
  await enableTenantIsolation(db, 'users');

  // One row per signed-in device. Only a hash of the session token is stored.
  await db.schema
    .createTable('sessions')
    .addColumn('id', 'uuid', (c) =>
      c.primaryKey().defaultTo(sql`gen_random_uuid()`),
    )
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('user_id', 'uuid', (c) =>
      c.notNull().references('users.id').onDelete('cascade'),
    )
    .addColumn('token_hash', 'text', (c) => c.notNull().unique())
    .addColumn('ip', 'text')
    .addColumn('user_agent', 'text')
    .addColumn('created_at', 'timestamptz', (c) =>
      c.notNull().defaultTo(sql`now()`),
    )
    .addColumn('last_seen_at', 'timestamptz', (c) =>
      c.notNull().defaultTo(sql`now()`),
    )
    .addColumn('expires_at', 'timestamptz', (c) => c.notNull())
    .addColumn('revoked_at', 'timestamptz')
    .execute();
  await sql`create index sessions_tenant_user_idx on sessions (tenant_id, user_id)`.execute(
    db,
  );
  await enableTenantIsolation(db, 'sessions');

  // Who did what and when. Rows are only ever added.
  // tenant_id is empty for events that have no tenant, such as a failed
  // sign-in with an unknown email; tenants can never see those rows.
  await db.schema
    .createTable('audit_logs')
    .addColumn('id', 'uuid', (c) =>
      c.primaryKey().defaultTo(sql`gen_random_uuid()`),
    )
    .addColumn('tenant_id', 'uuid', (c) =>
      c.references('tenants.id').onDelete('cascade'),
    )
    .addColumn('user_id', 'uuid')
    .addColumn('action', 'text', (c) => c.notNull())
    .addColumn('ip', 'text')
    .addColumn('user_agent', 'text')
    .addColumn('metadata', 'jsonb', (c) =>
      c.notNull().defaultTo(sql`'{}'::jsonb`),
    )
    .addColumn('created_at', 'timestamptz', (c) =>
      c.notNull().defaultTo(sql`now()`),
    )
    .execute();
  await sql`create index audit_logs_tenant_created_idx on audit_logs (tenant_id, created_at desc)`.execute(
    db,
  );
  await enableTenantIsolation(db, 'audit_logs');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('audit_logs').execute();
  await db.schema.dropTable('sessions').execute();
  await db.schema.dropTable('users').execute();
}
