import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp, initApp } from '../src/configure-app.js';
import { PlatformDbService } from '../src/database/platform-db.service.js';
import { PLATFORM_WIDE_TABLES } from '../src/database/rls-exempt.js';
import { JsonLogger } from '../src/logging/json-logger.js';
import { EntitlementsService } from '../src/subscriptions/entitlements.service.js';

const RUN = randomUUID().slice(0, 8);

/**
 * The widest isolation test: every tenant table, looked at the way the
 * application looks at it. Two restaurants are created and used; then each
 * table is read as the application's database account with no restaurant
 * set, and as one restaurant looking for the other's rows. A new table is
 * covered the day its migration lands, with no change here. Jira: RMS-321.
 */
describe('Tenant isolation, every table (e2e)', () => {
  let app: INestApplication<App>;
  let platform: PlatformDbService;
  let asApp: Kysely<unknown>;
  let tables: { name: string; column: string }[];
  let a: { cookie: string; tenantId: string; outletId: string };
  let b: { cookie: string; tenantId: string; outletId: string };

  const http = () => request(app.getHttpServer());
  const signup = async (name: string) => {
    const res = await http()
      .post('/api/v1/auth/signup')
      .send({
        restaurantName: `Sweep ${name}`,
        name: `Owner ${name}`,
        email: `${name}-${RUN}@sweep-test.example`,
        password: 'blue kettle forty',
      });
    expect(res.status).toBe(201);
    // This test touches every part of the product, so the restaurant gets the
    // plan with everything, whatever plan new restaurants are given here.
    await sql`
      update subscriptions set plan_id = (select id from subscription_plans where code = 'pro')
      where tenant_id = ${res.body.tenant.id as string}
    `.execute(platform.db);
    await app.get(EntitlementsService).forget(res.body.tenant.id as string);
    return {
      cookie: (res.headers['set-cookie'] as unknown as string[])[0].split(
        ';',
      )[0],
      tenantId: res.body.tenant.id as string,
      outletId: res.body.outlets[0].id as string,
    };
  };
  const post = async (who: { cookie: string }, path: string, body: object) => {
    const res = await http()
      .post(`/api/v1${path}`)
      .set('Cookie', who.cookie)
      .send(body);
    expect([200, 201]).toContain(res.status);
    return res.body;
  };
  /** Makes a restaurant do a bit of everything, so its tables hold rows. */
  const use = async (who: typeof a) => {
    const stores = await post(who, '/inventory/categories', { name: 'Stores' });
    const rice = await post(who, '/inventory/items', {
      name: 'Rice',
      categoryId: stores.id,
      baseUnit: 'g',
    });
    await post(who, `/outlets/${who.outletId}/inventory/purchases`, {
      billDate: '2026-01-05',
      lines: [{ itemId: rice.id, quantity: 5, unit: 'kg', pricePaise: 9000 }],
    });
    const menu = await post(who, '/menu/categories', { name: 'Mains' });
    const dish = await post(who, '/menu/items', {
      name: 'Plain rice',
      categoryId: menu.id,
      foodType: 'veg',
      pricePaise: 12000,
    });
    await post(who, '/recipes', {
      kind: 'dish',
      menuItemId: dish.id,
      activate: true,
      lines: [{ itemId: rice.id, quantity: 150, unit: 'g' }],
    });
    const supplier = await post(who, '/purchasing/suppliers', {
      name: 'Gupta Traders',
    });
    await post(who, `/outlets/${who.outletId}/purchasing/orders`, {
      supplierId: supplier.id,
      lines: [{ itemId: rice.id, quantity: 10, unit: 'kg', pricePaise: 9000 }],
    });
    const bill = await post(who, `/outlets/${who.outletId}/bills`, {
      orderType: 'takeaway',
    });
    await post(who, `/bills/${bill.id}/lines`, {
      itemId: dish.id,
      quantity: 1,
    });
    await post(who, `/bills/${bill.id}/finalise`, {});
    return { dish, rice, supplier, bill };
  };
  let bRecords: Awaited<ReturnType<typeof use>>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({
      logger: new JsonLogger({ write: () => undefined }),
    });
    configureApp(app);
    await initApp(app);
    platform = app.get(PlatformDbService);
    // The account the application itself uses for restaurant data.
    asApp = new Kysely<unknown>({
      dialect: new PostgresDialect({
        pool: new pg.Pool({
          connectionString: process.env.DATABASE_URL,
          max: 2,
        }),
      }),
    });
    a = await signup('asha');
    b = await signup('ravi');
    await use(a);
    bRecords = await use(b);
    const found = await sql<{ name: string }>`
      select c.relname as name
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p')
        and c.relname not in ('kysely_migration', 'kysely_migration_lock')
      order by c.relname
    `.execute(platform.db);
    tables = found.rows
      .filter((t) => !PLATFORM_WIDE_TABLES.includes(t.name))
      .map((t) => ({
        name: t.name,
        column: t.name === 'tenants' ? 'id' : 'tenant_id',
      }));
  });

  afterAll(async () => {
    await asApp.destroy();
    await app.close();
  });

  const countAs = (
    tenantId: string | null,
    table: { name: string; column: string },
    of?: string,
  ) =>
    asApp.transaction().execute(async (trx) => {
      if (tenantId) {
        await sql`select set_config('app.tenant_id', ${tenantId}, true)`.execute(
          trx,
        );
      }
      const where = of ? sql`where ${sql.ref(table.column)} = ${of}` : sql``;
      const row = await sql<{ n: string }>`
        select count(*) as n from ${sql.table(table.name)} ${where}
      `.execute(trx);
      return Number(row.rows[0].n);
    });

  it('the application account cannot switch row-level security off', async () => {
    const role = await sql<{
      rolsuper: boolean;
      rolbypassrls: boolean;
      owns: number;
    }>`
      select r.rolsuper, r.rolbypassrls,
        (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relowner = r.oid) as owns
      from pg_roles r where r.rolname = current_user
    `.execute(asApp);
    expect(role.rows[0]).toEqual({
      rolsuper: false,
      rolbypassrls: false,
      // It owns no table, so it cannot drop a policy or disable the rule.
      owns: 0,
    });
  });

  it('the test really put rows of both restaurants in many tables', async () => {
    let withRows = 0;
    for (const table of tables) {
      const row = await sql<{ n: string }>`
        select count(*) as n from ${sql.table(table.name)}
        where ${sql.ref(table.column)} = ${b.tenantId}
      `.execute(platform.db);
      if (Number(row.rows[0].n) > 0) withRows++;
    }
    // Not every table is touched by this short visit, but most of the
    // product is; the number only ever goes up as modules are added.
    expect(withRows).toBeGreaterThanOrEqual(25);
  });

  it('with no restaurant set, every table looks empty', async () => {
    const leaking: string[] = [];
    for (const table of tables) {
      if ((await countAs(null, table)) !== 0) leaking.push(table.name);
    }
    expect(leaking).toEqual([]);
  });

  it('one restaurant finds no row of another in any table', async () => {
    const leaking: string[] = [];
    for (const table of tables) {
      if ((await countAs(a.tenantId, table, b.tenantId)) !== 0) {
        leaking.push(table.name);
      }
    }
    expect(leaking).toEqual([]);
  });

  it('one restaurant cannot write into, change or delete rows of another', async () => {
    const attempt = (work: (trx: Kysely<unknown>) => Promise<unknown>) =>
      asApp.transaction().execute(async (trx) => {
        await sql`select set_config('app.tenant_id', ${a.tenantId}, true)`.execute(
          trx,
        );
        return work(trx);
      });
    // Changing and deleting touch nothing: the rows are not there to see.
    const changed = await attempt((trx) =>
      sql`update menu_items set name = 'Taken' where id = ${bRecords.dish.id}`.execute(
        trx,
      ),
    );
    expect(
      Number((changed as { numAffectedRows?: bigint }).numAffectedRows ?? 0),
    ).toBe(0);
    const removed = await attempt((trx) =>
      sql`delete from suppliers where id = ${bRecords.supplier.id}`.execute(
        trx,
      ),
    );
    expect(
      Number((removed as { numAffectedRows?: bigint }).numAffectedRows ?? 0),
    ).toBe(0);
    // Writing a row that claims to be the other restaurant's is refused.
    await expect(
      attempt((trx) =>
        sql`
          insert into inventory_categories (tenant_id, name)
          values (${b.tenantId}, 'Planted')
        `.execute(trx),
      ),
    ).rejects.toThrow(/row-level security/);
    const still = await platform.db
      .selectFrom('menu_items')
      .select('name')
      .where('id', '=', bRecords.dish.id)
      .executeTakeFirstOrThrow();
    expect(still.name).toBe('Plain rice');
  });

  it('the API answers 404 for another restaurant’s records and changes nothing', async () => {
    const get = (path: string) =>
      http().get(`/api/v1${path}`).set('Cookie', a.cookie);
    const paths = [
      `/menu/items/${bRecords.dish.id}`,
      `/inventory/items/${bRecords.rice.id}`,
      `/purchasing/suppliers/${bRecords.supplier.id}`,
      `/bills/${bRecords.bill.id}`,
      `/outlets/${b.outletId}`,
      `/outlets/${b.outletId}/inventory/stock`,
      `/outlets/${b.outletId}/purchasing/orders`,
      `/outlets/${b.outletId}/recipes/productions`,
    ];
    for (const path of paths) {
      const res = await get(path);
      expect([path, res.status]).toEqual([path, 404]);
    }
    const cancel = await http()
      .post(`/api/v1/bills/${bRecords.bill.id}/cancel`)
      .set('Cookie', a.cookie)
      .send({ reason: 'Not mine to cancel' });
    expect(cancel.status).toBe(404);
    const bill = await platform.db
      .selectFrom('bills')
      .select('status')
      .where('id', '=', bRecords.bill.id)
      .executeTakeFirstOrThrow();
    expect(bill.status).not.toBe('cancelled');
  });
});
