import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import { PLATFORM_WIDE_TABLES } from '../src/database/rls-exempt.js';

interface TableInfo {
  name: string;
  rls_enabled: boolean;
  rls_forced: boolean;
  has_tenant_id: boolean;
  policies: number;
}

// Fails the build when someone adds a table without tenant isolation.
describe('Every table is tenant-isolated', () => {
  let db: Kysely<unknown>;
  let tables: TableInfo[];

  beforeAll(async () => {
    db = new Kysely<unknown>({
      dialect: new PostgresDialect({
        pool: new pg.Pool({
          connectionString: process.env.DATABASE_URL,
          max: 1,
        }),
      }),
    });
    const result = await sql<TableInfo>`
      select
        c.relname as name,
        c.relrowsecurity as rls_enabled,
        c.relforcerowsecurity as rls_forced,
        exists (
          select 1 from pg_attribute a
          where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
        ) as has_tenant_id,
        (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind in ('r', 'p')
        and c.relname not in ('kysely_migration', 'kysely_migration_lock')
      order by c.relname
    `.execute(db);
    tables = result.rows.filter((t) => !PLATFORM_WIDE_TABLES.includes(t.name));
  });

  afterAll(async () => {
    await db.destroy();
  });

  it('finds the tenants table (the check is really looking at the schema)', () => {
    expect(tables.map((t) => t.name)).toContain('tenants');
  });

  it('every table has row-level security enabled, forced, and a policy', () => {
    const unprotected = tables
      .filter((t) => !t.rls_enabled || !t.rls_forced || t.policies < 1)
      .map((t) => t.name);
    expect(unprotected).toEqual([]);
  });

  it('every table except tenants has a tenant_id column', () => {
    const missing = tables
      .filter((t) => t.name !== 'tenants' && !t.has_tenant_id)
      .map((t) => t.name);
    expect(missing).toEqual([]);
  });
});
