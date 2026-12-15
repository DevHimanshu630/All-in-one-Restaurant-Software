import { type Kysely, sql } from 'kysely';

/**
 * Turns on tenant isolation for a table. Call it in the same migration that
 * creates the table. `column` is the column holding the tenant id: `tenant_id`
 * for every table except `tenants` itself, where it is `id`.
 *
 * FORCE makes the rule apply to the table owner too, and the policy has no
 * role list, so it applies to every role that cannot bypass row-level security.
 */
export async function enableTenantIsolation(
  db: Kysely<unknown>,
  table: string,
  column = 'tenant_id',
): Promise<void> {
  await sql`alter table ${sql.table(table)} enable row level security`.execute(
    db,
  );
  await sql`alter table ${sql.table(table)} force row level security`.execute(
    db,
  );
  await sql`
    create policy tenant_isolation on ${sql.table(table)}
    using (${sql.ref(column)} = app.current_tenant_id())
    with check (${sql.ref(column)} = app.current_tenant_id())
  `.execute(db);
}
