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
const email = (name: string) => `${name}-${RUN}@extras-test.example`;
const PASSWORD = 'blue kettle forty';
const NEW_PASSWORD = 'green ladder sixty';

describe('Menu: variants, add-ons and outlet prices (e2e)', () => {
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
      .where('email', 'like', `%-${RUN}@extras-test.example`)
      .execute();
    const ids = [...new Set(users.map((u) => u.tenant_id))];
    if (ids.length > 0)
      await platform.db.deleteFrom('tenants').where('id', 'in', ids).execute();
    await app.close();
  });

  let mains: string;
  let pbm: string;
  let dal: string;
  let andheri: string;
  let branchManager: string;

  describe('setup', () => {
    it('has a menu, a second outlet and a manager of that outlet only', async () => {
      mains = (await category('Main Course')).id;
      pbm = (await item(mains, 'Paneer Butter Masala', { code: 'PBM' })).body
        .id;
      dal = (await item(mains, 'Dal Makhani', { pricePaise: 19900 })).body.id;
      const second = await send('post', '/outlets', owner.cookie, {
        name: 'Spice Garden Andheri',
        code: 'AND',
        addressLine1: '5 Veera Desai Road',
        city: 'Mumbai',
        state: '27',
        pinCode: '400053',
        gstType: 'unregistered',
      });
      andheri = second.body.id;
      branchManager = await addStaff(owner.cookie, 'manager', [andheri]);
      // The first manager now works at every outlet, so may edit the shared menu.
      const staff = (await get('/staff?pageSize=100', owner.cookie)).body.data;
      const first = staff.find(
        (s: any) => s.role === 'manager' && s.outletIds.includes(owner.mainId),
      );
      await send('put', `/staff/${first.id}/outlets`, owner.cookie, {
        outletIds: [owner.mainId, andheri],
      }).expect(200);
    });
  });

  describe('variants', () => {
    const put = (cookie: string, variants: object[]) =>
      send('put', `/menu/items/${pbm}/variants`, cookie, { variants });
    let half: string;
    let full: string;

    it('adds variants in order, makes the first the default and moves the item price to it', async () => {
      const res = await put(owner.cookie, [
        { name: ' Half ', pricePaise: 14900 },
        { name: 'Full', pricePaise: 24900 },
      ]);
      expect(res.status).toBe(200);
      expect(
        res.body.variants.map((v: any) => [v.name, v.pricePaise, v.isDefault]),
      ).toEqual([
        ['Half', 14900, true],
        ['Full', 24900, false],
      ]);
      expect(res.body.pricePaise).toBe(14900);
      [half, full] = res.body.variants.map((v: any) => v.id);
      const [entry] = await auditOf(
        owner.tenantId,
        'menu.item_variants_changed',
      );
      expect(entry.changes.variants.from).toEqual([]);
    });

    it('changes, reorders, renames and swaps names in one save', async () => {
      const res = await put(owner.cookie, [
        { id: full, name: 'Half', pricePaise: 26900, isDefault: true },
        { id: half, name: 'Full', pricePaise: 15900 },
        { name: 'Family', pricePaise: 44900 },
      ]);
      expect(res.status).toBe(200);
      expect(
        res.body.variants.map((v: any) => [v.id === full, v.name, v.isDefault]),
      ).toEqual([
        [true, 'Half', true],
        [false, 'Full', false],
        [false, 'Family', false],
      ]);
      expect(res.body.pricePaise).toBe(26900);
      // Back to something sensible for the tests below.
      const tidy = await put(owner.cookie, [
        { id: half, name: 'Half', pricePaise: 14900 },
        { id: full, name: 'Full', pricePaise: 24900, isDefault: true },
      ]);
      expect(tidy.body.variants).toHaveLength(2);
      expect(tidy.body.pricePaise).toBe(24900);
    });

    it('keeps one active default when the default is switched off', async () => {
      const res = await put(owner.cookie, [
        { id: half, name: 'Half', pricePaise: 14900 },
        {
          id: full,
          name: 'Full',
          pricePaise: 24900,
          isDefault: true,
          status: 'inactive',
        },
      ]);
      expect(
        res.body.variants.map((v: any) => [v.name, v.isDefault, v.status]),
      ).toEqual([
        ['Half', true, 'active'],
        ['Full', false, 'inactive'],
      ]);
      await put(owner.cookie, [
        { id: half, name: 'Half', pricePaise: 14900 },
        { id: full, name: 'Full', pricePaise: 24900, isDefault: true },
      ]).expect(200);
    });

    it.each([
      [
        [
          { name: 'Half', pricePaise: 1 },
          { name: 'half', pricePaise: 2 },
        ],
        'variants.1.name',
      ],
      [[{ name: '', pricePaise: 1 }], 'variants.0.name'],
      [[{ name: 'Half', pricePaise: -1 }], 'variants.0.pricePaise'],
      [[{ name: 'Half', pricePaise: 1.5 }], 'variants.0.pricePaise'],
      [
        [
          { name: 'A', pricePaise: 1, isDefault: true },
          { name: 'B', pricePaise: 2, isDefault: true },
        ],
        'variants',
      ],
      [[{ id: randomUUID(), name: 'Half', pricePaise: 1 }], 'variants.0.id'],
    ])('rejects %j', async (variants, field) => {
      const res = await put(owner.cookie, variants);
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].field).toBe(field);
      // Nothing was saved.
      const after = await get(`/menu/items/${pbm}`, owner.cookie);
      expect(after.body.variants.map((v: any) => v.name)).toEqual([
        'Half',
        'Full',
      ]);
    });

    it("does not accept another item's variant", async () => {
      const other = await send(
        'put',
        `/menu/items/${dal}/variants`,
        owner.cookie,
        {
          variants: [{ id: half, name: 'Half', pricePaise: 1 }],
        },
      );
      expect(other.status).toBe(400);
    });

    it('shows variants in the items list too', async () => {
      const list = await get('/menu/items?q=pbm', owner.cookie);
      expect(list.body.data[0].variants).toHaveLength(2);
      const plain = await get(`/menu/items/${dal}`, owner.cookie);
      expect(plain.body.variants).toEqual([]);
    });
  });

  describe('add-on groups', () => {
    const TOPPINGS = {
      name: 'Extra toppings',
      minSelect: 0,
      maxSelect: 2,
      options: [
        { name: 'Extra cheese', pricePaise: 4000, foodType: 'veg' },
        { name: 'Extra butter', pricePaise: 2000 },
        { name: 'Add chicken', pricePaise: 8000, foodType: 'non_veg' },
      ],
    };
    let toppings: any;
    let bread: any;

    it('creates a group with options in order', async () => {
      const res = await send(
        'post',
        '/menu/modifier-groups',
        owner.cookie,
        TOPPINGS,
      );
      expect(res.status).toBe(201);
      toppings = res.body;
      expect(toppings).toMatchObject({
        minSelect: 0,
        maxSelect: 2,
        status: 'active',
        usedBy: 0,
      });
      expect(
        toppings.options.map((o: any) => [o.name, o.pricePaise, o.foodType]),
      ).toEqual([
        ['Extra cheese', 4000, 'veg'],
        ['Extra butter', 2000, null],
        ['Add chicken', 8000, 'non_veg'],
      ]);
      const required = await send(
        'post',
        '/menu/modifier-groups',
        owner.cookie,
        {
          name: 'Choice of bread',
          minSelect: 1,
          maxSelect: 1,
          options: [
            { name: 'Roti', pricePaise: 0 },
            { name: 'Naan', pricePaise: 1500 },
          ],
        },
      );
      bread = required.body;
      expect(bread.minSelect).toBe(1);
      expect(
        await auditOf(owner.tenantId, 'menu.addon_group_created'),
      ).toHaveLength(2);
    });

    it('replaces a group: changes, adds, removes and reorders options', async () => {
      const [cheese, butter, chicken] = toppings.options;
      const res = await send(
        'put',
        `/menu/modifier-groups/${toppings.id}`,
        owner.cookie,
        {
          name: 'Toppings',
          minSelect: 0,
          maxSelect: 3,
          options: [
            {
              id: chicken.id,
              name: 'Add chicken',
              pricePaise: 9000,
              foodType: 'non_veg',
            },
            {
              id: cheese.id,
              name: 'Extra cheese',
              pricePaise: 4000,
              foodType: 'veg',
              status: 'inactive',
            },
            { name: 'Fried onion', pricePaise: 1000 },
          ],
        },
      );
      expect(res.status).toBe(200);
      expect(res.body.name).toBe('Toppings');
      expect(
        res.body.options.map((o: any) => [o.name, o.pricePaise, o.status]),
      ).toEqual([
        ['Add chicken', 9000, 'active'],
        ['Extra cheese', 4000, 'inactive'],
        ['Fried onion', 1000, 'active'],
      ]);
      expect(res.body.options.map((o: any) => o.id)).not.toContain(butter.id);
      toppings = res.body;
      const [entry] = await auditOf(owner.tenantId, 'menu.addon_group_updated');
      expect(entry.changes.group.from.name).toBe('Extra toppings');
    });

    it.each([
      [{ ...TOPPINGS, name: 'Toppings' }, 409, 'name'],
      [{ ...TOPPINGS, name: 'G1', options: [] }, 400, 'options'],
      [
        { ...TOPPINGS, name: 'G2', minSelect: 3, maxSelect: 2 },
        400,
        'maxSelect',
      ],
      [
        { ...TOPPINGS, name: 'G3', minSelect: 4, maxSelect: 5 },
        400,
        'minSelect',
      ],
      [{ ...TOPPINGS, name: 'G4', maxSelect: 0 }, 400, 'maxSelect'],
      [
        {
          ...TOPPINGS,
          name: 'G5',
          options: [
            { name: 'A', pricePaise: 1 },
            { name: 'a', pricePaise: 2 },
          ],
        },
        400,
        'options.1.name',
      ],
      [
        { ...TOPPINGS, name: 'G6', options: [{ name: 'A', pricePaise: -5 }] },
        400,
        'options.0.pricePaise',
      ],
      [
        {
          ...TOPPINGS,
          name: 'G7',
          options: [{ name: 'A', pricePaise: 1, foodType: 'vegan' }],
        },
        400,
        'options.0.foodType',
      ],
    ])('rejects %j', async (body, status, field) => {
      const res = await send(
        'post',
        '/menu/modifier-groups',
        owner.cookie,
        body,
      );
      expect(res.status).toBe(status);
      expect(res.body.error.details[0].field).toBe(field);
    });

    it('offers groups with an item, in order, and counts where a group is used', async () => {
      const res = await send(
        'put',
        `/menu/items/${pbm}/modifier-groups`,
        owner.cookie,
        {
          groupIds: [bread.id, toppings.id],
        },
      );
      expect(res.status).toBe(200);
      expect(res.body.modifierGroupIds).toEqual([bread.id, toppings.id]);
      await send('put', `/menu/items/${dal}/modifier-groups`, owner.cookie, {
        groupIds: [toppings.id],
      }).expect(200);
      const groups = (await get('/menu/modifier-groups', owner.cookie)).body;
      expect(groups.map((g: any) => [g.name, g.usedBy])).toEqual([
        ['Choice of bread', 1],
        ['Toppings', 2],
      ]);
      // Reordering is a change; saving the same list again is not.
      await send('put', `/menu/items/${pbm}/modifier-groups`, owner.cookie, {
        groupIds: [toppings.id, bread.id],
      }).expect(200);
      await send('put', `/menu/items/${pbm}/modifier-groups`, owner.cookie, {
        groupIds: [toppings.id, bread.id],
      }).expect(200);
      expect(
        await auditOf(owner.tenantId, 'menu.item_addons_changed'),
      ).toHaveLength(3);
      for (const groupIds of [[randomUUID()], [bread.id, bread.id]]) {
        await send('put', `/menu/items/${pbm}/modifier-groups`, owner.cookie, {
          groupIds,
        }).expect(400);
      }
    });

    it('deletes only a group no item uses', async () => {
      const inUse = await send(
        'delete',
        `/menu/modifier-groups/${bread.id}`,
        owner.cookie,
      );
      expect(inUse.status).toBe(409);
      expect(inUse.body.error.code).toBe('ADDON_GROUP_IN_USE');
      await send('put', `/menu/items/${pbm}/modifier-groups`, owner.cookie, {
        groupIds: [toppings.id],
      }).expect(200);
      await send(
        'delete',
        `/menu/modifier-groups/${bread.id}`,
        owner.cookie,
      ).expect(204);
      await get(`/menu/modifier-groups/${bread.id}`, owner.cookie).expect(404);
    });
  });

  describe('prices by outlet', () => {
    const put = (
      cookie: string,
      itemId: string,
      outletId: string,
      prices: object[],
    ) =>
      send('put', `/menu/items/${itemId}/prices/${outletId}`, cookie, {
        prices,
      });
    let half: string;
    let full: string;

    beforeAll(async () => {
      const variants = (await get(`/menu/items/${pbm}`, owner.cookie)).body
        .variants;
      half = variants.find((v: any) => v.name === 'Half').id;
      full = variants.find((v: any) => v.name === 'Full').id;
    });

    it('starts with the menu price everywhere', async () => {
      const res = await get(`/menu/items/${dal}/prices`, owner.cookie);
      expect(res.body.pricePaise).toBe(19900);
      expect(
        res.body.outlets.map((o: any) => [o.outletName, o.prices]),
      ).toEqual([
        ['Spice Garden', []],
        ['Spice Garden Andheri', []],
      ]);
    });

    it('sets a price for one outlet without changing another', async () => {
      const res = await put(owner.cookie, dal, andheri, [
        { pricePaise: 21900 },
      ]);
      expect(res.status).toBe(200);
      const byOutlet = Object.fromEntries(
        res.body.outlets.map((o: any) => [o.outletName, o.prices]),
      );
      expect(byOutlet['Spice Garden Andheri']).toEqual([
        { variantId: null, channel: null, pricePaise: 21900 },
      ]);
      expect(byOutlet['Spice Garden']).toEqual([]);
      const [entry] = await auditOf(
        owner.tenantId,
        'menu.outlet_price_changed',
      );
      expect(entry).toMatchObject({
        name: 'Dal Makhani',
        outletName: 'Spice Garden Andheri',
        menuPricePaise: 19900,
        prices: [{ variant: null, channel: null, from: null, to: 21900 }],
      });
    });

    it('changes it, records old and new, and ignores a save that changes nothing', async () => {
      await put(owner.cookie, dal, andheri, [{ pricePaise: 22900 }]).expect(
        200,
      );
      await put(owner.cookie, dal, andheri, [{ pricePaise: 22900 }]).expect(
        200,
      );
      const entries = await auditOf(
        owner.tenantId,
        'menu.outlet_price_changed',
      );
      expect(entries).toHaveLength(2);
      expect(entries[1].prices[0]).toMatchObject({ from: 21900, to: 22900 });
    });

    it('prices each variant on its own, and a channel on top', async () => {
      const res = await put(owner.cookie, pbm, andheri, [
        { variantId: full, pricePaise: 26900 },
        { variantId: full, channel: 'delivery', pricePaise: 28900 },
      ]);
      expect(res.status).toBe(200);
      const prices = res.body.outlets.find(
        (o: any) => o.outletId === andheri,
      ).prices;
      expect(prices).toHaveLength(2);
      expect(prices).toContainEqual({
        variantId: full,
        channel: 'delivery',
        pricePaise: 28900,
      });
      expect(prices.some((p: any) => p.variantId === half)).toBe(false);
    });

    it('removes an outlet price with null, so the menu price applies again', async () => {
      const res = await put(owner.cookie, dal, andheri, [{ pricePaise: null }]);
      expect(
        res.body.outlets.find((o: any) => o.outletId === andheri).prices,
      ).toEqual([]);
      // Removing a price that is not there is not an error.
      await put(owner.cookie, dal, andheri, [{ pricePaise: null }]).expect(200);
    });

    it.each([
      [[{ pricePaise: -1 }], 'prices.0.pricePaise'],
      [[{ pricePaise: 10.5 }], 'prices.0.pricePaise'],
      [[{ pricePaise: 100, channel: 'drive_through' }], 'prices.0.channel'],
      [[{ pricePaise: 100, variantId: randomUUID() }], 'prices.0.variantId'],
    ])('rejects %j', async (prices, field) => {
      const res = await put(owner.cookie, dal, andheri, prices);
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].field).toBe(field);
    });

    it('needs the variant named for an item that is priced by variant', async () => {
      const res = await put(owner.cookie, pbm, andheri, [{ pricePaise: 100 }]);
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].field).toBe('prices.0.variantId');
    });

    it('drops the outlet prices of a variant that is removed', async () => {
      await send('put', `/menu/items/${pbm}/variants`, owner.cookie, {
        variants: [{ id: half, name: 'Half', pricePaise: 14900 }],
      }).expect(200);
      const res = await get(`/menu/items/${pbm}/prices`, owner.cookie);
      expect(
        res.body.outlets.find((o: any) => o.outletId === andheri).prices,
      ).toEqual([]);
    });

    it('lets a branch manager price their own outlet only', async () => {
      const mine = await put(branchManager, dal, andheri, [
        { pricePaise: 20900 },
      ]);
      expect(mine.status).toBe(200);
      // They see only their own outlet.
      expect(mine.body.outlets.map((o: any) => o.outletName)).toEqual([
        'Spice Garden Andheri',
      ]);
      const notMine = await put(branchManager, dal, owner.mainId, [
        { pricePaise: 1 },
      ]);
      expect(notMine.status).toBe(403);
      expect(notMine.body.error.code).toBe('OUTLET_FORBIDDEN');
    });
  });

  describe('who may change what', () => {
    it('keeps variants and add-ons, which all outlets share, for shared-menu editors', async () => {
      const attempts = await Promise.all([
        send('put', `/menu/items/${dal}/variants`, branchManager, {
          variants: [{ name: 'Half', pricePaise: 100 }],
        }),
        send('put', `/menu/items/${dal}/modifier-groups`, branchManager, {
          groupIds: [],
        }),
        send('post', '/menu/modifier-groups', branchManager, {
          name: 'Sauces',
          minSelect: 0,
          maxSelect: 1,
          options: [{ name: 'Mint', pricePaise: 0 }],
        }),
        send('put', `/menu/items/${dal}/variants`, cashier, { variants: [] }),
        send('put', `/menu/items/${dal}/prices/${owner.mainId}`, cashier, {
          prices: [{ pricePaise: 1 }],
        }),
        get(`/menu/items/${dal}/prices`, cashier),
      ]);
      for (const res of attempts) expect(res.status).toBe(403);
      // The manager of every outlet may.
      const ok = await send('put', `/menu/items/${dal}/variants`, manager, {
        variants: [],
      });
      expect(ok.status).toBe(200);
      // Everyone signed in can read the groups.
      await get('/menu/modifier-groups', cashier).expect(200);
    });

    it("keeps one restaurant's variants, add-ons and prices out of another's", async () => {
      expect((await get('/menu/modifier-groups', other.cookie)).body).toEqual(
        [],
      );
      const groups = (await get('/menu/modifier-groups', owner.cookie)).body;
      const attempts = await Promise.all([
        send('put', `/menu/items/${dal}/variants`, other.cookie, {
          variants: [],
        }),
        send('put', `/menu/items/${dal}/modifier-groups`, other.cookie, {
          groupIds: [],
        }),
        get(`/menu/items/${dal}/prices`, other.cookie),
        send('put', `/menu/items/${dal}/prices/${other.mainId}`, other.cookie, {
          prices: [{ pricePaise: 1 }],
        }),
        get(`/menu/modifier-groups/${groups[0].id}`, other.cookie),
        send('delete', `/menu/modifier-groups/${groups[0].id}`, other.cookie),
      ]);
      for (const res of attempts) expect(res.status).toBe(404);
      // An outlet of another restaurant cannot be priced.
      const foreign = await send(
        'put',
        `/menu/items/${dal}/prices/${other.mainId}`,
        owner.cookie,
        { prices: [{ pricePaise: 1 }] },
      );
      expect(foreign.status).toBe(404);
    });
  });
});
