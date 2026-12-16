import { type Kysely, sql } from 'kysely';
import { enableTenantIsolation } from '../rls.js';

// Single-use links sent by email: password reset and email verification.
// Only a hash of each token is stored, so a copy of the database cannot be
// used to reset anyone's password.
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('auth_tokens')
    .addColumn('id', 'uuid', (c) =>
      c.primaryKey().defaultTo(sql`gen_random_uuid()`),
    )
    .addColumn('tenant_id', 'uuid', (c) =>
      c.notNull().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('user_id', 'uuid', (c) =>
      c.notNull().references('users.id').onDelete('cascade'),
    )
    .addColumn('purpose', 'text', (c) => c.notNull())
    .addColumn('token_hash', 'text', (c) => c.notNull().unique())
    .addColumn('created_at', 'timestamptz', (c) =>
      c.notNull().defaultTo(sql`now()`),
    )
    .addColumn('expires_at', 'timestamptz', (c) => c.notNull())
    .addColumn('used_at', 'timestamptz')
    .addCheckConstraint(
      'auth_tokens_purpose_check',
      sql`purpose in ('password_reset', 'email_verification')`,
    )
    .execute();
  await sql`create index auth_tokens_user_purpose_idx on auth_tokens (user_id, purpose, created_at desc)`.execute(
    db,
  );
  await enableTenantIsolation(db, 'auth_tokens');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('auth_tokens').execute();
}
