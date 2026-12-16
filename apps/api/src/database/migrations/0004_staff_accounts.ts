import { type Kysely, sql } from 'kysely';

// Staff accounts are created by an owner or manager with a temporary
// password, and can be switched off without deleting their history.
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('users')
    .addColumn('must_change_password', 'boolean', (c) =>
      c.notNull().defaultTo(false),
    )
    .addColumn('deactivated_at', 'timestamptz')
    .addColumn('deactivation_reason', 'text')
    .execute();
  await sql`create index users_tenant_role_idx on users (tenant_id, role) where status = 'active'`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists users_tenant_role_idx`.execute(db);
  await db.schema
    .alterTable('users')
    .dropColumn('must_change_password')
    .dropColumn('deactivated_at')
    .dropColumn('deactivation_reason')
    .execute();
}
