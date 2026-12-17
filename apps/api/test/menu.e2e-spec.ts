import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AuditModule } from '../src/audit/audit.module.js';
import { AuthModule } from '../src/auth/auth.module.js';
import { CacheModule } from '../src/cache/cache.module.js';
import { ConfigModule } from '../src/config/config.module.js';
import { configureApp, initApp } from '../src/configure-app.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { PlatformDbService } from '../src/database/platform-db.service.js';
import { JsonLogger } from '../src/logging/json-logger.js';
import { MailModule } from '../src/mail/mail.module.js';
import { MenuModule } from '../src/menu/menu.module.js';
import { OutletsModule } from '../src/outlets/outlets.module.js';
import { StaffModule } from '../src/staff/staff.module.js';

const RUN = randomUUID().slice(0, 8);
const email = (name: string) => `${name}-${RUN}@menu-test.example`;
const PASSWORD = 'blue kettle forty';
const NEW_PASSWORD = 'green ladder sixty';

describe('Menu: GST rates, categories and items (e2e)', () => {
  let app: INestApplication<App>;
  let platform: PlatformDbService;
  const http = () => request(app.getHttpServer());
  const cookieOf = (res: request.Response) =>
    (res.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
  const get = (path: string, cookie: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (
    method: 'post' | 'patch' | 'put' | 'delete',
    path: string,
    cookie: string,
    body?: object,
  ) => http()[method](`/api/v1${path}`).set('Cookie', cookie).send(body);

  const signupOwner = async (name: string) => {
    const res = await http()
      .post('/api/v1/auth/signup')
      .send({
        restaurantName: 'Spice Garden',
        name: 'Owner ' + name,
        email: email(name),
        password: PASSWORD,
      });
    expect(res.status).toBe(201);
    return {
      cookie: cookieOf(res),
      tenantId: res.body.tenant.id as string,
      mainId: res.body.outlets[0].id as string,
    };
  };
  const addStaff = async (by: string, role: string, outletIds?: string[]) => {
    const number = `9${String(randomInt(100_000_000, 999_999_999))}`;
    const created = await send('post', '/staff', by, {
      name: 'Staff ' + role,
      role,
      mobile: number,
      outletIds,
    });
    expect(created.status).toBe(201);
    const first = await http()
      .post('/api/v1/auth/login')
      .send({ identifier: number, password: created.body.temporaryPassword });
    const cookie = cookieOf(first);
    await send('post', '/auth/change-password', cookie, {
      currentPassword: created.body.temporaryPassword,
      newPassword: NEW_PASSWORD,
    }).expect(204);
    return cookie;
  };
  const auditOf = async (tenantId: string, action: string) =>
    (
      await platform.db
        .selectFrom('audit_logs')
        .select('metadata')
        .where('tenant_id', '=', tenantId)
        .where('action', '=', action)
        .orderBy('created_at')
        .execute()
    ).map((r) => r.metadata as Record<string, any>);

  let owner: Awaited<ReturnType<typeof signupOwner>>;
  let other: Awaited<ReturnType<typeof signupOwner>>;
  let manager: string;
  let cashier: string;
  const category = async (name: string, extra: object = {}) => {
    const res = await send('post', '/menu/categories', owner.cookie, {
      name,
      ...extra,
    });
    expect(res.status).toBe(201);
    return res.body as { id: string; position: number };
  };
  const item = (categoryId: string, name: string, extra: object = {}) =>
    send('post', '/menu/items', owner.cookie, {
      name,
      categoryId,
      foodType: 'veg',
      pricePaise: 24900,
      ...extra,
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule,
        DatabaseModule,
        CacheModule,
        MailModule,
        AuthModule,
        StaffModule,
        AuditModule,
        OutletsModule,
        MenuModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication({
      logger: new JsonLogger({ write: () => undefined }),
    });
    configureApp(app);
    await initApp(app);
    platform = app.get(PlatformDbService);
    owner = await signupOwner('asha');
    other = await signupOwner('ravi');
    manager = await addStaff(owner.cookie, 'manager');
    cashier = await addStaff(owner.cookie, 'cashier');
  });

  afterAll(async () => {
    const users = await platform.db
      .selectFrom('users')
      .select('tenant_id')
      .where('email', 'like', `%-${RUN}@menu-test.example`)
      .execute();
    const ids = [...new Set(users.map((u) => u.tenant_id))];
    if (ids.length > 0)
      await platform.db.deleteFrom('tenants').where('id', 'in', ids).execute();
    await app.close();
  });

  describe('GST rates', () => {
    let fivePercent: string;
    let extra: string;

    it('gives a new restaurant three rates, with 5% as the default', async () => {
      const res = await get('/menu/tax-rates', owner.cookie);
      expect(res.status).toBe(200);
      expect(
        res.body.map((r: any) => [r.name, r.rateBps, r.isDefault, r.cgstBps]),
      ).toEqual([
        ['No GST', 0, false, 0],
        ['GST 5%', 500, true, 250],
        ['GST 18%', 1800, false, 900],
      ]);
      fivePercent = res.body[1].id;
    });

    it('lets the owner add a rate and make it the default', async () => {
      const res = await send('post', '/menu/tax-rates', owner.cookie, {
        name: ' GST 12% ',
        rateBps: 1200,
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ name: 'GST 12%', sgstBps: 600 });
      extra = res.body.id;
      const made = await send(
        'patch',
        `/menu/tax-rates/${extra}`,
        owner.cookie,
        {
          isDefault: true,
        },
      );
      expect(made.body.isDefault).toBe(true);
      const all = await get('/menu/tax-rates', owner.cookie);
      expect(all.body.filter((r: any) => r.isDefault)).toHaveLength(1);
      const [entry] = await auditOf(owner.tenantId, 'menu.tax_rate_updated');
      expect(entry.changes.isDefault).toEqual({ from: false, to: true });
    });

    it('never switches off the default, and never makes an inactive rate the default', async () => {
      const off = await send(
        'patch',
        `/menu/tax-rates/${extra}`,
        owner.cookie,
        {
          status: 'inactive',
        },
      );
      expect(off.status).toBe(409);
      expect(off.body.error.code).toBe('DEFAULT_TAX_RATE');
      await send('patch', `/menu/tax-rates/${fivePercent}`, owner.cookie, {
        isDefault: true,
      }).expect(200);
      await send('patch', `/menu/tax-rates/${extra}`, owner.cookie, {
        status: 'inactive',
      }).expect(200);
      await send('patch', `/menu/tax-rates/${extra}`, owner.cookie, {
        isDefault: true,
      }).expect(400);
    });

    it.each([
      [{ name: 'GST 5%', rateBps: 500 }, 409, 'name'],
      [{ name: 'Half', rateBps: 2.5 }, 400, 'rateBps'],
      [{ name: 'Too much', rateBps: 10001 }, 400, 'rateBps'],
      [{ name: 'Below', rateBps: -1 }, 400, 'rateBps'],
      [{ name: 'X', rateBps: 500 }, 400, 'name'],
    ])('rejects %j', async (body, status, field) => {
      const res = await send('post', '/menu/tax-rates', owner.cookie, body);
      expect(res.status).toBe(status);
      expect(res.body.error.details[0].field).toBe(field);
    });

    it('is changed by owners only, and read by anyone signed in', async () => {
      await get('/menu/tax-rates', cashier).expect(200);
      await send('post', '/menu/tax-rates', manager, {
        name: 'GST 28%',
        rateBps: 2800,
      }).expect(403);
      await send('patch', `/menu/tax-rates/${fivePercent}`, manager, {
        rateBps: 1800,
      }).expect(403);
      await send('patch', `/menu/tax-rates/${fivePercent}`, other.cookie, {
        rateBps: 1800,
      }).expect(404);
    });
  });

  describe('categories', () => {
    let starters: string;
    let mains: string;
    let drinks: string;

    it('adds categories at the end of the menu', async () => {
      starters = (await category(' Starters ', { description: ' ' })).id;
      mains = (await category('Main Course')).id;
      drinks = (await category('Beverages')).id;
      const res = await get('/menu/categories', owner.cookie);
      expect(
        res.body.map((c: any) => [c.name, c.position, c.itemCount]),
      ).toEqual([
        ['Starters', 1, 0],
        ['Main Course', 2, 0],
        ['Beverages', 3, 0],
      ]);
      expect(res.body[0].description).toBeNull();
      expect(
        await auditOf(owner.tenantId, 'menu.category_created'),
      ).toHaveLength(3);
    });

    it('rejects a name already used, whatever the letter case', async () => {
      const res = await send('post', '/menu/categories', owner.cookie, {
        name: 'main course',
      });
      expect(res.status).toBe(409);
      expect(res.body.error.details[0].field).toBe('name');
      const rename = await send(
        'patch',
        `/menu/categories/${drinks}`,
        owner.cookie,
        { name: 'STARTERS' },
      );
      expect(rename.status).toBe(409);
      await send('post', '/menu/categories', owner.cookie, {
        name: 'A',
      }).expect(400);
    });

    it('edits a category and records old and new values', async () => {
      const res = await send(
        'patch',
        `/menu/categories/${drinks}`,
        owner.cookie,
        { name: 'Drinks', description: 'Hot and cold', status: 'inactive' },
      );
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        name: 'Drinks',
        description: 'Hot and cold',
        status: 'inactive',
      });
      const [entry] = await auditOf(owner.tenantId, 'menu.category_updated');
      expect(entry.changes.name).toEqual({ from: 'Beverages', to: 'Drinks' });
      await send('patch', `/menu/categories/${drinks}`, owner.cookie, {
        status: 'active',
      }).expect(200);
    });

    it('saves a new order, and refuses a list that is not the whole menu', async () => {
      const res = await send('post', '/menu/categories/reorder', owner.cookie, {
        ids: [drinks, starters, mains],
      });
      expect(res.status).toBe(200);
      expect(res.body.map((c: any) => c.name)).toEqual([
        'Drinks',
        'Starters',
        'Main Course',
      ]);
      for (const ids of [
        [drinks, starters],
        [drinks, starters, randomUUID()],
        [drinks, drinks, mains],
      ]) {
        await send('post', '/menu/categories/reorder', owner.cookie, {
          ids,
        }).expect(400);
      }
      // Saving the same order again records nothing.
      await send('post', '/menu/categories/reorder', owner.cookie, {
        ids: [drinks, starters, mains],
      }).expect(200);
      expect(
        await auditOf(owner.tenantId, 'menu.categories_reordered'),
      ).toHaveLength(1);
    });

    it('archives and restores a category with its items', async () => {
      const created = await item(drinks, 'Masala Chai', { pricePaise: 4000 });
      const archived = await send(
        'post',
        `/menu/categories/${drinks}/archive`,
        owner.cookie,
      );
      expect(archived.body).toMatchObject({ archived: true, itemCount: 1 });
      const current = await get('/menu/categories', owner.cookie);
      expect(current.body.map((c: any) => c.name)).toEqual([
        'Starters',
        'Main Course',
      ]);
      const hidden = await get('/menu/categories?archived=true', owner.cookie);
      expect(hidden.body.map((c: any) => c.name)).toEqual(['Drinks']);
      // The item is kept, but cannot be sold while its category is archived.
      const chai = await get(`/menu/items/${created.body.id}`, owner.cookie);
      expect(chai.body).toMatchObject({ archived: false, sellable: false });
      // It leaves the list of current items, and is not among the archived
      // items either: it comes back with its category.
      const listed = await get('/menu/items?q=chai', owner.cookie);
      expect(listed.body.data).toEqual([]);
      expect(listed.body.meta.total).toBe(0);
      const amongArchived = await get(
        '/menu/items?q=chai&archived=true',
        owner.cookie,
      );
      expect(amongArchived.body.data).toEqual([]);
      // Nothing new can be put into an archived category.
      const blocked = await item(drinks, 'Filter Coffee');
      expect(blocked.status).toBe(400);
      expect(blocked.body.error.details[0].field).toBe('categoryId');

      const restored = await send(
        'post',
        `/menu/categories/${drinks}/restore`,
        owner.cookie,
      );
      expect(restored.body.archived).toBe(false);
      // It comes back at the end of the menu.
      const order = await get('/menu/categories', owner.cookie);
      expect(order.body.map((c: any) => c.name)).toEqual([
        'Starters',
        'Main Course',
        'Drinks',
      ]);
      const back = await get(`/menu/items/${created.body.id}`, owner.cookie);
      expect(back.body.sellable).toBe(true);
      const again = await get('/menu/items?q=chai', owner.cookie);
      expect(again.body.data).toHaveLength(1);
      expect(
        await auditOf(owner.tenantId, 'menu.category_archived'),
      ).toHaveLength(1);
      expect(
        await auditOf(owner.tenantId, 'menu.category_restored'),
      ).toHaveLength(1);
    });

    it('deletes only a category that has no items', async () => {
      const withItems = await send(
        'delete',
        `/menu/categories/${drinks}`,
        owner.cookie,
      );
      expect(withItems.status).toBe(409);
      expect(withItems.body.error.code).toBe('CATEGORY_HAS_ITEMS');
      const empty = await category('Desserts');
      await send('delete', `/menu/categories/${empty.id}`, owner.cookie).expect(
        204,
      );
      await send('delete', `/menu/categories/${empty.id}`, owner.cookie).expect(
        404,
      );
      expect(
        await auditOf(owner.tenantId, 'menu.category_deleted'),
      ).toHaveLength(1);
    });
  });

  describe('items', () => {
    let mains: string;
    let starters: string;
    let pbm: string;
    let eighteen: string;

    beforeAll(async () => {
      const categories = (await get('/menu/categories', owner.cookie)).body;
      mains = categories.find((c: any) => c.name === 'Main Course').id;
      starters = categories.find((c: any) => c.name === 'Starters').id;
      const rates = (await get('/menu/tax-rates', owner.cookie)).body;
      eighteen = rates.find((r: any) => r.name === 'GST 18%').id;
    });

    it('adds an item with the default GST and a tidy short code', async () => {
      const res = await item(mains, ' Paneer Butter Masala ', {
        code: 'pbm',
        description: 'Cottage cheese in a tomato gravy',
        hsnCode: '996331',
      });
      expect(res.status).toBe(201);
      pbm = res.body.id;
      expect(res.body).toMatchObject({
        name: 'Paneer Butter Masala',
        categoryName: 'Main Course',
        code: 'PBM',
        foodType: 'veg',
        pricePaise: 24900,
        taxRateId: null,
        tax: { name: 'GST 5%', rateBps: 500, source: 'default' },
        position: 1,
        status: 'active',
        sellable: true,
      });
      const [entry] = await auditOf(owner.tenantId, 'menu.item_created');
      expect(entry.name).toBe('Masala Chai');
    });

    it.each([
      [{ name: undefined }, 'name'],
      [{ categoryId: undefined }, 'categoryId'],
      [{ pricePaise: undefined }, 'pricePaise'],
      [{ foodType: undefined }, 'foodType'],
      [{ foodType: 'vegan' }, 'foodType'],
      [{ pricePaise: -100 }, 'pricePaise'],
      [{ pricePaise: 249.5 }, 'pricePaise'],
      [{ code: 'has space' }, 'code'],
      [{ hsnCode: '12' }, 'hsnCode'],
      [{ categoryId: randomUUID() }, 'categoryId'],
      [{ taxRateId: randomUUID() }, 'taxRateId'],
    ])('rejects an item with %j', async (change, field) => {
      const res = await item(mains, 'Dal Makhani', change);
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].field).toBe(field);
    });

    it('allows a zero price, for something given free', async () => {
      const res = await item(starters, 'Papad', { pricePaise: 0 });
      expect(res.status).toBe(201);
    });

    it('keeps the short code unique in the restaurant and the name unique in the category', async () => {
      const code = await item(starters, 'Paneer Tikka', { code: 'PBM' });
      expect(code.status).toBe(409);
      expect(code.body.error.details[0].field).toBe('code');
      const name = await item(mains, 'paneer butter masala');
      expect(name.status).toBe(409);
      expect(name.body.error.details[0].field).toBe('name');
      // The same name is fine in another category.
      const drinks = (await get('/menu/categories', owner.cookie)).body.find(
        (c: any) => c.name === 'Drinks',
      ).id;
      const elsewhere = await item(drinks, 'Paneer Butter Masala');
      expect(elsewhere.status).toBe(201);
    });

    it('takes the GST of its category, then its own', async () => {
      await send('patch', `/menu/categories/${mains}`, owner.cookie, {
        taxRateId: eighteen,
      }).expect(200);
      const fromCategory = await get(`/menu/items/${pbm}`, owner.cookie);
      expect(fromCategory.body.tax).toMatchObject({
        rateBps: 1800,
        source: 'category',
      });
      const rates = (await get('/menu/tax-rates', owner.cookie)).body;
      const none = rates.find((r: any) => r.name === 'No GST');
      const own = await send('patch', `/menu/items/${pbm}`, owner.cookie, {
        taxRateId: none.id,
      });
      expect(own.body.tax).toMatchObject({ rateBps: 0, source: 'item' });
      // Clearing the item's own rate puts it back on the category's.
      const cleared = await send('patch', `/menu/items/${pbm}`, owner.cookie, {
        taxRateId: null,
      });
      expect(cleared.body.tax.source).toBe('category');
      expect(
        rates.find((r: any) => r.name === 'GST 18%').usedBy,
      ).toBeGreaterThanOrEqual(1);
      await send('patch', `/menu/categories/${mains}`, owner.cookie, {
        taxRateId: null,
      }).expect(200);
    });

    it('updates an item, moves it to another category and records the change', async () => {
      const res = await send('patch', `/menu/items/${pbm}`, owner.cookie, {
        pricePaise: 26900,
        foodType: 'egg',
        categoryId: starters,
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        pricePaise: 26900,
        foodType: 'egg',
        categoryName: 'Starters',
      });
      const entries = await auditOf(owner.tenantId, 'menu.item_updated');
      expect(entries.at(-1)?.changes.pricePaise).toEqual({
        from: 24900,
        to: 26900,
      });
      // Moving into a category that already has that name is refused.
      const clash = await item(mains, 'Papad');
      const move = await send(
        'patch',
        `/menu/items/${clash.body.id}`,
        owner.cookie,
        { categoryId: starters },
      );
      expect(move.status).toBe(409);
      await send('patch', `/menu/items/${pbm}`, owner.cookie, {
        categoryId: mains,
        foodType: 'veg',
      }).expect(200);
    });

    it('finds items by name or short code and filters them', async () => {
      await item(mains, 'Butter Chicken', {
        foodType: 'non_veg',
        code: 'BC',
        pricePaise: 32900,
      });
      const byCode = await get('/menu/items?q=pbm', owner.cookie);
      expect(byCode.body.data.map((i: any) => i.code)).toEqual(['PBM']);
      const byName = await get(
        '/menu/items?q=butter&sort=name:asc',
        owner.cookie,
      );
      expect(byName.body.data.map((i: any) => i.name)).toEqual([
        'Butter Chicken',
        'Paneer Butter Masala',
        'Paneer Butter Masala',
      ]);
      const nonVeg = await get('/menu/items?foodType=non_veg', owner.cookie);
      expect(nonVeg.body.data.map((i: any) => i.name)).toEqual([
        'Butter Chicken',
      ]);
      const inMains = await get(
        `/menu/items?categoryId=${mains}&sort=price:desc`,
        owner.cookie,
      );
      expect(inMains.body.data[0].name).toBe('Butter Chicken');
      expect(inMains.body.meta.total).toBe(inMains.body.data.length);
      await get('/menu/items?sort=tax:asc', owner.cookie).expect(400);
    });

    it('archives an item, which hides it and stops it being sold', async () => {
      const res = await send(
        'post',
        `/menu/items/${pbm}/archive`,
        owner.cookie,
      );
      expect(res.body).toMatchObject({ archived: true, sellable: false });
      const current = await get('/menu/items?q=pbm', owner.cookie);
      expect(current.body.data).toEqual([]);
      const hidden = await get('/menu/items?archived=true', owner.cookie);
      expect(hidden.body.data.map((i: any) => i.code)).toEqual(['PBM']);
      const categories = (await get('/menu/categories', owner.cookie)).body;
      const before = categories.find((c: any) => c.id === mains).itemCount;
      const back = await send(
        'post',
        `/menu/items/${pbm}/restore`,
        owner.cookie,
      );
      expect(back.body).toMatchObject({ archived: false, sellable: true });
      const after = (await get('/menu/categories', owner.cookie)).body.find(
        (c: any) => c.id === mains,
      ).itemCount;
      expect(after).toBe(before + 1);
    });

    it('marks an inactive item as not sellable', async () => {
      const res = await send('patch', `/menu/items/${pbm}`, owner.cookie, {
        status: 'inactive',
      });
      expect(res.body.sellable).toBe(false);
      await send('patch', `/menu/items/${pbm}`, owner.cookie, {
        status: 'active',
      }).expect(200);
    });
  });

  describe('who may change the menu', () => {
    let mains: string;
    let anItem: string;
    beforeAll(async () => {
      mains = (await get('/menu/categories', owner.cookie)).body.find(
        (c: any) => c.name === 'Main Course',
      ).id;
      anItem = (await get('/menu/items?q=pbm', owner.cookie)).body.data[0].id;
    });

    it('lets every signed-in role read the menu, and nobody signed out', async () => {
      await get('/menu/categories', cashier).expect(200);
      await get('/menu/items', cashier).expect(200);
      await get(`/menu/items/${anItem}`, cashier).expect(200);
      await http().get('/api/v1/menu/items').expect(401);
    });

    it('does not let a cashier change it', async () => {
      const attempts = await Promise.all([
        send('post', '/menu/categories', cashier, { name: 'Snacks' }),
        send('patch', `/menu/categories/${mains}`, cashier, { name: 'Mains' }),
        send('post', '/menu/categories/reorder', cashier, { ids: [mains] }),
        send('post', `/menu/categories/${mains}/archive`, cashier),
        send('delete', `/menu/categories/${mains}`, cashier),
        send('post', '/menu/items', cashier, {
          name: 'Samosa',
          categoryId: mains,
          foodType: 'veg',
          pricePaise: 3000,
        }),
        send('patch', `/menu/items/${anItem}`, cashier, { pricePaise: 100 }),
        send('post', `/menu/items/${anItem}/archive`, cashier),
      ]);
      for (const res of attempts) expect(res.status).toBe(403);
    });

    it('lets the manager of a single-outlet restaurant change the menu', async () => {
      expect((await get('/auth/me', manager)).body.sharedMenuEditor).toBe(true);
      const res = await send('post', '/menu/categories', manager, {
        name: 'Breads',
      });
      expect(res.status).toBe(201);
      await send('patch', `/menu/items/${anItem}`, manager, {
        description: 'Rich and creamy',
      }).expect(200);
    });

    it('stops a manager of one branch changing the menu all branches share', async () => {
      const second = await send('post', '/outlets', owner.cookie, {
        name: 'Spice Garden Andheri',
        code: 'AND',
        addressLine1: '5 Veera Desai Road',
        city: 'Mumbai',
        state: '27',
        pinCode: '400053',
        gstType: 'unregistered',
      });
      expect(second.status).toBe(201);
      // The manager works at the first outlet only.
      expect((await get('/auth/me', manager)).body.sharedMenuEditor).toBe(
        false,
      );
      const refused = await send('post', '/menu/categories', manager, {
        name: 'Soups',
      });
      expect(refused.status).toBe(403);
      expect(refused.body.error.message).toMatch(/every outlet/);
      await send('patch', `/menu/items/${anItem}`, manager, {
        pricePaise: 100,
      }).expect(403);
      // Reading still works.
      await get('/menu/items', manager).expect(200);

      // Assigned to every outlet, the manager may edit again.
      const staff = (await get('/staff?pageSize=100', owner.cookie)).body.data;
      const managerId = staff.find((s: any) => s.role === 'manager').id;
      await send('put', `/staff/${managerId}/outlets`, owner.cookie, {
        outletIds: [owner.mainId, second.body.id],
      }).expect(200);
      expect((await get('/auth/me', manager)).body.sharedMenuEditor).toBe(true);
      await send('post', '/menu/categories', manager, { name: 'Soups' }).expect(
        201,
      );
      expect((await get('/auth/me', owner.cookie)).body.sharedMenuEditor).toBe(
        true,
      );
      expect((await get('/auth/me', cashier)).body.sharedMenuEditor).toBe(
        false,
      );
    });

    it("keeps one restaurant's menu out of another's", async () => {
      expect((await get('/menu/categories', other.cookie)).body).toEqual([]);
      expect((await get('/menu/items', other.cookie)).body.data).toEqual([]);
      const attempts = await Promise.all([
        get(`/menu/items/${anItem}`, other.cookie),
        send('patch', `/menu/items/${anItem}`, other.cookie, { pricePaise: 1 }),
        send('post', `/menu/items/${anItem}/archive`, other.cookie),
        send('patch', `/menu/categories/${mains}`, other.cookie, {
          name: 'X1',
        }),
        send('post', `/menu/categories/${mains}/archive`, other.cookie),
        send('delete', `/menu/categories/${mains}`, other.cookie),
      ]);
      for (const res of attempts) expect(res.status).toBe(404);
      // Another restaurant's category or GST rate cannot be used.
      const foreign = await send('post', '/menu/items', other.cookie, {
        name: 'Stolen',
        categoryId: mains,
        foodType: 'veg',
        pricePaise: 100,
      });
      expect(foreign.status).toBe(400);
      expect(foreign.body.error.details[0].field).toBe('categoryId');
      // Both restaurants can use the same names and codes.
      const own = await send('post', '/menu/categories', other.cookie, {
        name: 'Main Course',
      });
      expect(own.status).toBe(201);
      const sameCode = await send('post', '/menu/items', other.cookie, {
        name: 'Paneer Butter Masala',
        categoryId: own.body.id,
        foodType: 'veg',
        pricePaise: 100,
        code: 'PBM',
      });
      expect(sameCode.status).toBe(201);
    });
  });
});
