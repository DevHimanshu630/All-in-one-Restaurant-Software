import { type Kysely, sql } from 'kysely';

// Base objects every later migration relies on.
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`create schema if not exists app`.execute(db);
  await sql`grant usage on schema app to public`.execute(db);

  // The tenant of the current transaction, or NULL when none is set.
  // Row-level security policies compare against this, so with no tenant
  // set every tenant table looks empty.
  await sql`
    create function app.current_tenant_id() returns uuid
    language sql stable
    as $$ select nullif(current_setting('app.tenant_id', true), '')::uuid $$
  `.execute(db);

  await sql`
    create function app.set_updated_at() returns trigger
    language plpgsql
    as $$
    begin
      new.updated_at = now();
      return new;
    end
    $$
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop function if exists app.set_updated_at()`.execute(db);
  await sql`drop function if exists app.current_tenant_id()`.execute(db);
  await sql`drop schema if exists app`.execute(db);
}
