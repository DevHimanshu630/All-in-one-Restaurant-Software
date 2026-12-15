import { randomUUID } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import { type Kysely, sql } from 'kysely';
import { ConfigModule } from '../src/config/config.module.js';
import { APP_DB } from '../src/database/database.constants.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { PlatformDbService } from '../src/database/platform-db.service.js';
import { TenantContext } from '../src/database/tenant-context.js';
import {
  MissingTenantContextError,
  TenantDbService,
} from '../src/database/tenant-db.service.js';
import type { Database } from '../src/database/types.js';

describe('Tenant data isolation', () => {
  let moduleRef: TestingModule;
  let tenantDb: TenantDbService;
  let platform: PlatformDbService;
  let appDb: Kysely<Database>;
  let tenantA: string;
  let tenantB: string;

  beforeAll(async () => {
    // One connection only, so a leaked setting would be seen by the next query.
    process.env.DATABASE_POOL_MAX = '1';
    moduleRef = await Test.createTestingModule({
      imports: [ConfigModule, DatabaseModule],
    }).compile();
    await moduleRef.init();
    tenantDb = moduleRef.get(TenantDbService);
    platform = moduleRef.get(PlatformDbService);
    appDb = moduleRef.get(APP_DB);

    const suffix = randomUUID().slice(0, 8);
    const rows = await platform.db
      .insertInto('tenants')
      .values([
        { name: 'Test Tenant A', slug: `test-a-${suffix}` },
        { name: 'Test Tenant B', slug: `test-b-${suffix}` },
      ])
      .returning('id')
      .execute();
    [tenantA, tenantB] = rows.map((r) => r.id);
  });

  afterAll(async () => {
    await platform.db
      .deleteFrom('tenants')
      .where('id', 'in', [tenantA, tenantB])
      .execute();
    await moduleRef.close();
  });

  it('tenant A reads only its own row, even with no WHERE clause', async () => {
    const rows = await tenantDb.withTenant(tenantA, (trx) =>
      trx.selectFrom('tenants').select('id').execute(),
    );
    expect(rows.map((r) => r.id)).toEqual([tenantA]);
  });

  it('tenant A cannot read tenant B by id', async () => {
    const row = await tenantDb.withTenant(tenantA, (trx) =>
      trx
        .selectFrom('tenants')
        .selectAll()
        .where('id', '=', tenantB)
        .executeTakeFirst(),
    );
    expect(row).toBeUndefined();
  });

  it('tenant A cannot update tenant B', async () => {
    const result = await tenantDb.withTenant(tenantA, (trx) =>
      trx
        .updateTable('tenants')
        .set({ name: 'Hacked' })
        .where('id', '=', tenantB)
        .executeTakeFirst(),
    );
    expect(result.numUpdatedRows).toBe(0n);
    const b = await platform.db
      .selectFrom('tenants')
      .select('name')
      .where('id', '=', tenantB)
      .executeTakeFirstOrThrow();
    expect(b.name).toBe('Test Tenant B');
  });

  it('tenant A cannot delete tenant B', async () => {
    const result = await tenantDb.withTenant(tenantA, (trx) =>
      trx.deleteFrom('tenants').where('id', '=', tenantB).executeTakeFirst(),
    );
    expect(result.numDeletedRows).toBe(0n);
  });

  it('tenant A cannot insert a row that belongs to another tenant', async () => {
    await expect(
      tenantDb.withTenant(tenantA, (trx) =>
        trx
          .insertInto('tenants')
          .values({
            id: randomUUID(),
            name: 'Sneaky',
            slug: `sneaky-${randomUUID().slice(0, 8)}`,
          })
          .execute(),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('a query without tenant context returns no rows', async () => {
    const rows = await appDb.selectFrom('tenants').select('id').execute();
    expect(rows).toEqual([]);
  });

  it('the tenant setting does not leak to the next query on the same connection', async () => {
    await tenantDb.withTenant(tenantA, (trx) =>
      trx.selectFrom('tenants').select('id').execute(),
    );
    const rows = await appDb.selectFrom('tenants').select('id').execute();
    expect(rows).toEqual([]);
  });

  it('the app database user is not a superuser and cannot bypass RLS', async () => {
    const role = await sql<{ rolsuper: boolean; rolbypassrls: boolean }>`
      select rolsuper, rolbypassrls from pg_roles where rolname = current_user
    `.execute(appDb);
    expect(role.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });

    // Turning row security off makes PostgreSQL raise an error for this role
    // instead of silently returning every tenant's rows.
    await expect(
      appDb.transaction().execute(async (trx) => {
        await sql`set local row_security = off`.execute(trx);
        return trx.selectFrom('tenants').select('id').execute();
      }),
    ).rejects.toThrow(/row-level security/);
  });

  it('run() uses the tenant of the current request context', async () => {
    const rows = await TenantContext.run(tenantB, () =>
      tenantDb.run((trx) => trx.selectFrom('tenants').select('id').execute()),
    );
    expect(rows.map((r) => r.id)).toEqual([tenantB]);
  });

  it('run() refuses to work without a tenant context', () => {
    expect(() => tenantDb.run(() => Promise.resolve())).toThrow(
      MissingTenantContextError,
    );
  });

  it('rejects a tenant id that is not a UUID', () => {
    expect(() =>
      tenantDb.withTenant("x'; drop table tenants; --", () =>
        Promise.resolve(),
      ),
    ).toThrow(/UUID/);
  });

  it('the platform connection can see both tenants', async () => {
    const rows = await platform.db
      .selectFrom('tenants')
      .select('id')
      .where('id', 'in', [tenantA, tenantB])
      .execute();
    expect(rows).toHaveLength(2);
  });
});
