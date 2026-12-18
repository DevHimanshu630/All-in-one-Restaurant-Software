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
import { OutletMenuService } from '../src/menu/outlet-menu.service.js';
import { StaffModule } from '../src/staff/staff.module.js';
import { TenantContext } from '../src/database/tenant-context.js';

const RUN = randomUUID().slice(0, 8);
const email = (name: string) => `${name}-${RUN}@outletmenu-test.example`;
const PASSWORD = 'blue kettle forty';
const NEW_PASSWORD = 'green ladder sixty';

describe('Menu: what each outlet sells (e2e)', () => {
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
      .where('email', 'like', `%-${RUN}@outletmenu-test.example`)
      .execute();
    const ids = [...new Set(users.map((u) => u.tenant_id))];
    if (ids.length > 0)
      await platform.db.deleteFrom('tenants').where('id', 'in', ids).execute();
    await app.close();
  });

  let starters: string;
  let mains: string;
  let pbm: string;
  let dal: string;
  let poha: string;
  let papad: string;
  let half: string;
  let full: string;
  let bread: string;
  let andheri: string;
  let branchManager: string;
  let kitchen: string;
  let ownerUserId: string;

  const names = (menu: any) =>
    menu.categories.map((c: any) => [c.name, c.items.map((i: any) => i.name)]);
  const posMenu = async (
    outletId: string,
    cookie = owner.cookie,
    channel = '',
  ) =>
    (
      await get(
        `/outlets/${outletId}/menu${channel ? `?channel=${channel}` : ''}`,
        cookie,
      )
    ).body;
  const setup = async (outletId: string, channel = '', cookie = owner.cookie) =>
    (
      await get(
        `/outlets/${outletId}/menu-setup${channel ? `?channel=${channel}` : ''}`,
        cookie,
      )
    ).body;
  const find = (menu: any, name: string) =>
    menu.categories
      .flatMap((c: any) => c.items)
      .find((i: any) => i.name === name);

  beforeAll(async () => {
    starters = (await category('Starters')).id;
    mains = (await category('Main Course')).id;
    papad = (await item(starters, 'Papad', { pricePaise: 3000 })).body.id;
    poha = (
      await item(starters, 'Poha', {
        pricePaise: 6000,
        availableFrom: '07:00',
        availableTo: '11:00',
      })
    ).body.id;
    pbm = (await item(mains, 'Paneer Butter Masala', { code: 'PBM' })).body.id;
    dal = (await item(mains, 'Dal Makhani', { pricePaise: 19900 })).body.id;
    const sized = await send(
      'put',
      `/menu/items/${pbm}/variants`,
      owner.cookie,
      {
        variants: [
          { name: 'Half', pricePaise: 14900 },
          { name: 'Full', pricePaise: 24900, isDefault: true },
        ],
      },
    );
    [half, full] = sized.body.variants.map((v: any) => v.id);
    const group = await send('post', '/menu/modifier-groups', owner.cookie, {
      name: 'Choice of bread',
      minSelect: 1,
      maxSelect: 1,
      options: [
        { name: 'Roti', pricePaise: 0 },
        { name: 'Naan', pricePaise: 1500 },
        { name: 'Kulcha', pricePaise: 2000, status: 'inactive' },
      ],
    });
    bread = group.body.id;
    await send('put', `/menu/items/${pbm}/modifier-groups`, owner.cookie, {
      groupIds: [bread],
    }).expect(200);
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
    kitchen = await addStaff(owner.cookie, 'kitchen', [andheri]);
    ownerUserId = (await get('/auth/me', owner.cookie)).body.user.id;
  });

  describe('the menu to bill from', () => {
    it('gives every outlet the whole menu to start with, in menu order', async () => {
      const menu = await posMenu(andheri);
      expect(names(menu)).toEqual([
        ['Starters', ['Papad', 'Poha']],
        ['Main Course', ['Paneer Butter Masala', 'Dal Makhani']],
      ]);
    });

    it('carries price, GST, sizes and add-on groups for each item', async () => {
      const menu = await posMenu(andheri);
      expect(find(menu, 'Paneer Butter Masala')).toMatchObject({
        code: 'PBM',
        foodType: 'veg',
        pricePaise: 24900,
        tax: { name: 'GST 5%', rateBps: 500 },
        variants: [
          { name: 'Half', pricePaise: 14900, isDefault: false },
          { name: 'Full', pricePaise: 24900, isDefault: true },
        ],
        modifierGroups: [
          {
            name: 'Choice of bread',
            minSelect: 1,
            maxSelect: 1,
            // The option that is off sale is left out.
            options: [
              { name: 'Roti', pricePaise: 0 },
              { name: 'Naan', pricePaise: 1500 },
            ],
          },
        ],
        available: true,
        unavailableReason: null,
      });
      expect(find(menu, 'Dal Makhani').variants).toEqual([]);
      expect(
        find(menu, 'Paneer Butter Masala').variants.map((v: any) => v.id),
      ).toEqual([half, full]);
    });

    it('leaves out what cannot be sold: switched off, archived or in a paused category', async () => {
      await send('patch', `/menu/items/${papad}`, owner.cookie, {
        status: 'inactive',
      }).expect(200);
      expect(find(await posMenu(andheri), 'Papad')).toBeUndefined();
      await send('patch', `/menu/items/${papad}`, owner.cookie, {
        status: 'active',
      }).expect(200);
      await send('patch', `/menu/categories/${starters}`, owner.cookie, {
        status: 'inactive',
      }).expect(200);
      expect(names(await posMenu(andheri)).map((c: any) => c[0])).toEqual([
        'Main Course',
      ]);
      await send('patch', `/menu/categories/${starters}`, owner.cookie, {
        status: 'active',
      }).expect(200);
      // A group that is switched off is not offered.
      await send('put', `/menu/modifier-groups/${bread}`, owner.cookie, {
        name: 'Choice of bread',
        minSelect: 1,
        maxSelect: 1,
        status: 'inactive',
        options: [{ name: 'Roti', pricePaise: 0 }],
      }).expect(200);
      expect(
        find(await posMenu(andheri), 'Paneer Butter Masala').modifierGroups,
      ).toEqual([]);
    });

    it('marks an item that is not served at this hour', async () => {
      const service = app.get(OutletMenuService);
      const at = (utc: string) =>
        TenantContext.run(owner.tenantId, () =>
          service.outletMenu(
            {
              userId: ownerUserId,
              tenantId: owner.tenantId,
              role: 'owner',
              permissions: [],
              sessionId: 's',
              mustChangePassword: false,
            },
            andheri,
            null,
            new Date(utc),
          ),
        );
      // 08:30 in India: breakfast is served.
      expect(find(await at('2026-12-17T03:00:00Z'), 'Poha')).toMatchObject({
        available: true,
      });
      // 14:00 in India: it is not.
      expect(find(await at('2026-12-17T08:30:00Z'), 'Poha')).toMatchObject({
        available: false,
        unavailableReason: 'not_served_now',
      });
    });

    it('needs both serving times or neither', async () => {
      const one = await send('patch', `/menu/items/${papad}`, owner.cookie, {
        availableFrom: '07:00',
      });
      expect(one.status).toBe(400);
      expect(one.body.error.details[0].field).toBe('availableTo');
      const same = await send('patch', `/menu/items/${papad}`, owner.cookie, {
        availableFrom: '07:00',
        availableTo: '07:00',
      });
      expect(same.status).toBe(400);
      const bad = await send('patch', `/menu/items/${papad}`, owner.cookie, {
        availableFrom: '7am',
        availableTo: '11:00',
      });
      expect(bad.body.error.details[0].field).toBe('availableFrom');
      const cleared = await send('patch', `/menu/items/${poha}`, owner.cookie, {
        availableFrom: null,
        availableTo: null,
      });
      expect(cleared.body).toMatchObject({
        availableFrom: null,
        availableTo: null,
      });
    });
  });

  describe('switching items and categories off at one outlet', () => {
    const put = (outletId: string, body: object, cookie = owner.cookie) =>
      send('put', `/outlets/${outletId}/menu-setup`, cookie, body);

    it('hides an item at that outlet only', async () => {
      const res = await put(andheri, { items: [{ id: dal, on: false }] });
      expect(res.status).toBe(200);
      expect(res.body.items.find((i: any) => i.id === dal).on).toBe(false);
      expect(find(await posMenu(andheri), 'Dal Makhani')).toBeUndefined();
      expect(find(await posMenu(owner.mainId), 'Dal Makhani')).toBeDefined();
      const [entry] = await auditOf(owner.tenantId, 'menu.outlet_menu_changed');
      expect(entry).toMatchObject({
        outletName: 'Spice Garden Andheri',
        channel: null,
        switchedOff: 1,
        switchedOn: 0,
        off: ['Dal Makhani'],
      });
    });

    it('hides a whole category, and brings it back with its items', async () => {
      await put(andheri, { categories: [{ id: starters, on: false }] }).expect(
        200,
      );
      expect(names(await posMenu(andheri))).toEqual([
        ['Main Course', ['Paneer Butter Masala']],
      ]);
      expect(names(await posMenu(owner.mainId))[0][0]).toBe('Starters');
      await put(andheri, {
        categories: [{ id: starters, on: true }],
        items: [{ id: dal, on: true }],
      }).expect(200);
      expect(names(await posMenu(andheri))).toEqual([
        ['Starters', ['Papad', 'Poha']],
        ['Main Course', ['Paneer Butter Masala', 'Dal Makhani']],
      ]);
    });

    it('records nothing when a save changes nothing', async () => {
      const before = (await auditOf(owner.tenantId, 'menu.outlet_menu_changed'))
        .length;
      await put(andheri, { items: [{ id: dal, on: true }] }).expect(200);
      expect(
        await auditOf(owner.tenantId, 'menu.outlet_menu_changed'),
      ).toHaveLength(before);
    });

    it('rejects something that is not on the menu', async () => {
      const res = await put(andheri, {
        items: [{ id: randomUUID(), on: false }],
      });
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].field).toBe('items');
    });

    it('puts a new item at chosen outlets only when asked', async () => {
      const res = await item(mains, 'Andheri Special', {
        outletIds: [andheri],
      });
      expect(res.status).toBe(201);
      expect(find(await posMenu(andheri), 'Andheri Special')).toBeDefined();
      expect(
        find(await posMenu(owner.mainId), 'Andheri Special'),
      ).toBeUndefined();
      const main = await setup(owner.mainId);
      expect(main.items.find((i: any) => i.name === 'Andheri Special').on).toBe(
        false,
      );
      const unknown = await item(mains, 'Nowhere', {
        outletIds: [randomUUID()],
      });
      expect(unknown.status).toBe(400);
      expect(unknown.body.error.details[0].field).toBe('outletIds');
    });

    it("copies another outlet's menu", async () => {
      await put(owner.mainId, {
        items: [{ id: papad, on: false }],
        categories: [],
      }).expect(200);
      const res = await send(
        'post',
        `/outlets/${andheri}/menu-setup/copy`,
        owner.cookie,
        {
          fromOutletId: owner.mainId,
        },
      );
      expect(res.status).toBe(200);
      const [a, m] = [await posMenu(andheri), await posMenu(owner.mainId)];
      expect(names(a)).toEqual(names(m));
      expect(find(a, 'Papad')).toBeUndefined();
      expect(find(a, 'Andheri Special')).toBeUndefined();
      const same = await send(
        'post',
        `/outlets/${andheri}/menu-setup/copy`,
        owner.cookie,
        {
          fromOutletId: andheri,
        },
      );
      expect(same.status).toBe(400);
      // Tidy up for the tests below.
      for (const outletId of [andheri, owner.mainId]) {
        const now = await setup(outletId);
        await put(outletId, {
          items: now.items
            .filter((i: any) => !i.on)
            .map((i: any) => ({ id: i.id, on: true })),
        }).expect(200);
      }
    });
  });

  describe('a menu per order type', () => {
    it('lists the order types the outlet offers', async () => {
      expect((await setup(andheri)).orderTypes).toEqual([
        'dine_in',
        'takeaway',
      ]);
      await send('patch', `/outlets/${andheri}/settings`, owner.cookie, {
        orderTypes: ['dine_in', 'takeaway', 'delivery'],
      }).expect(200);
      expect((await setup(andheri)).orderTypes).toEqual([
        'dine_in',
        'takeaway',
        'delivery',
      ]);
    });

    it('leaves an item out of one channel and keeps it in the others', async () => {
      const res = await send(
        'put',
        `/outlets/${andheri}/menu-setup`,
        owner.cookie,
        {
          channel: 'delivery',
          items: [{ id: papad, on: false }],
        },
      );
      expect(res.body.channel).toBe('delivery');
      expect(res.body.items.find((i: any) => i.id === papad)).toMatchObject({
        on: false,
        offForOutlet: false,
      });
      expect(
        find(await posMenu(andheri, owner.cookie, 'delivery'), 'Papad'),
      ).toBeUndefined();
      expect(
        find(await posMenu(andheri, owner.cookie, 'dine_in'), 'Papad'),
      ).toBeDefined();
      expect(find(await posMenu(andheri), 'Papad')).toBeDefined();
      // The outlet-level view is unchanged.
      expect(
        (await setup(andheri)).items.find((i: any) => i.id === papad).on,
      ).toBe(true);
    });

    it('shows an item that the whole outlet does not sell as off for every channel', async () => {
      await send('put', `/outlets/${andheri}/menu-setup`, owner.cookie, {
        items: [{ id: dal, on: false }],
      }).expect(200);
      const delivery = await setup(andheri, 'delivery');
      expect(delivery.items.find((i: any) => i.id === dal)).toMatchObject({
        on: true,
        offForOutlet: true,
      });
      expect(
        find(await posMenu(andheri, owner.cookie, 'delivery'), 'Dal Makhani'),
      ).toBeUndefined();
      await send('put', `/outlets/${andheri}/menu-setup`, owner.cookie, {
        items: [{ id: dal, on: true }],
      }).expect(200);
    });

    it('charges the channel price, then the outlet price, then the menu price', async () => {
      await send('put', `/menu/items/${dal}/prices/${andheri}`, owner.cookie, {
        prices: [
          { pricePaise: 21900 },
          { channel: 'delivery', pricePaise: 23900 },
        ],
      }).expect(200);
      await send('put', `/menu/items/${pbm}/prices/${andheri}`, owner.cookie, {
        prices: [{ variantId: full, channel: 'delivery', pricePaise: 27900 }],
      }).expect(200);
      const price = async (outletId: string, channel: string, name: string) =>
        find(await posMenu(outletId, owner.cookie, channel), name);
      expect((await price(andheri, 'delivery', 'Dal Makhani')).pricePaise).toBe(
        23900,
      );
      expect((await price(andheri, 'dine_in', 'Dal Makhani')).pricePaise).toBe(
        21900,
      );
      expect(
        (await price(owner.mainId, 'dine_in', 'Dal Makhani')).pricePaise,
      ).toBe(19900);
      const sized = await price(andheri, 'delivery', 'Paneer Butter Masala');
      expect(sized.variants.map((v: any) => [v.name, v.pricePaise])).toEqual([
        ['Half', 14900],
        ['Full', 27900],
      ]);
      const view = await setup(andheri, 'delivery');
      expect(view.items.find((i: any) => i.id === dal)).toMatchObject({
        pricePaise: 23900,
        ownPricePaise: 23900,
      });
      expect(
        (await setup(andheri, 'takeaway')).items.find((i: any) => i.id === dal),
      ).toMatchObject({
        pricePaise: 21900,
        ownPricePaise: null,
      });
    });

    it('copies one channel to another, and clears a channel', async () => {
      const res = await send(
        'post',
        `/outlets/${andheri}/menu-setup/copy-channel`,
        owner.cookie,
        {
          from: 'delivery',
          to: 'takeaway',
        },
      );
      expect(res.status).toBe(200);
      const takeaway = await posMenu(andheri, owner.cookie, 'takeaway');
      expect(find(takeaway, 'Papad')).toBeUndefined();
      expect(find(takeaway, 'Dal Makhani').pricePaise).toBe(23900);
      const cleared = await send(
        'post',
        `/outlets/${andheri}/menu-setup/copy-channel`,
        owner.cookie,
        {
          from: null,
          to: 'takeaway',
        },
      );
      expect(cleared.status).toBe(200);
      const again = await posMenu(andheri, owner.cookie, 'takeaway');
      expect(find(again, 'Papad')).toBeDefined();
      expect(find(again, 'Dal Makhani').pricePaise).toBe(21900);
      const same = await send(
        'post',
        `/outlets/${andheri}/menu-setup/copy-channel`,
        owner.cookie,
        {
          from: 'delivery',
          to: 'delivery',
        },
      );
      expect(same.status).toBe(400);
      await get(
        `/outlets/${andheri}/menu?channel=drive_through`,
        owner.cookie,
      ).expect(400);
    });
  });

  describe('run out today', () => {
    const put = (
      itemId: string,
      body: object,
      cookie = owner.cookie,
      outletId = andheri,
    ) =>
      send('put', `/outlets/${outletId}/availability/${itemId}`, cookie, body);

    it('marks an item as run out at one outlet only', async () => {
      const res = await put(dal, { available: false });
      expect(res.body).toEqual({ itemId: dal, available: false, until: null });
      expect(find(await posMenu(andheri), 'Dal Makhani')).toMatchObject({
        available: false,
        unavailableReason: 'sold_out',
        availableAgainAt: null,
      });
      expect(find(await posMenu(owner.mainId), 'Dal Makhani').available).toBe(
        true,
      );
      expect(
        (await setup(andheri)).items.find((i: any) => i.id === dal).unavailable,
      ).toEqual({ until: null });
      const [entry] = await auditOf(owner.tenantId, 'menu.item_unavailable');
      expect(entry).toMatchObject({
        name: 'Dal Makhani',
        outletName: 'Spice Garden Andheri',
        until: null,
      });
    });

    it('brings it back, and records both once', async () => {
      await put(dal, { available: false }).expect(200);
      const res = await put(dal, { available: true });
      expect(res.body.available).toBe(true);
      await put(dal, { available: true }).expect(200);
      expect(find(await posMenu(andheri), 'Dal Makhani').available).toBe(true);
      expect(
        await auditOf(owner.tenantId, 'menu.item_unavailable'),
      ).toHaveLength(1);
      expect(await auditOf(owner.tenantId, 'menu.item_available')).toHaveLength(
        1,
      );
    });

    it('"until end of day" comes back by itself when the business day ends', async () => {
      await send('patch', `/outlets/${andheri}`, owner.cookie, {
        businessDayStart: '04:00',
      }).expect(200);
      const service = app.get(OutletMenuService);
      const actor = {
        userId: ownerUserId,
        tenantId: owner.tenantId,
        role: 'owner' as const,
        permissions: [],
        sessionId: 's',
        mustChangePassword: false,
      };
      const inTenant = <T>(fn: () => Promise<T>) =>
        TenantContext.run(owner.tenantId, fn);
      // 22:00 in India on 17 December.
      const evening = new Date('2026-12-17T16:30:00Z');
      const set = await inTenant(() =>
        service.setAvailability(actor, andheri, papad, false, true, evening),
      );
      // The day ends at 04:00 on the 18th in India.
      expect(set.until).toBe('2026-12-17T22:30:00.000Z');
      const at = (utc: string) =>
        inTenant(() => service.outletMenu(actor, andheri, null, new Date(utc)));
      // 01:00 on the 18th: still the same business day.
      expect(find(await at('2026-12-17T19:30:00Z'), 'Papad')).toMatchObject({
        available: false,
        availableAgainAt: '2026-12-17T22:30:00.000Z',
      });
      // 04:30 on the 18th: a new day, so it is back.
      expect(find(await at('2026-12-17T23:00:00Z'), 'Papad').available).toBe(
        true,
      );
      await put(papad, { available: true }).expect(200);
    });

    it('lets kitchen staff and a branch manager do it at their outlet, not at another', async () => {
      await put(
        papad,
        { available: false, until: 'end_of_day' },
        kitchen,
      ).expect(200);
      await put(papad, { available: true }, branchManager).expect(200);
      const elsewhere = await put(
        papad,
        { available: false },
        kitchen,
        owner.mainId,
      );
      expect(elsewhere.status).toBe(403);
      expect(elsewhere.body.error.code).toBe('OUTLET_FORBIDDEN');
      await put(randomUUID(), { available: false }).expect(404);
      await put(papad, { available: 'no' }).expect(400);
    });
  });

  describe('who may do what', () => {
    it('lets any staff member of the outlet read its menu, and nobody else', async () => {
      expect(names(await posMenu(andheri, kitchen)).length).toBeGreaterThan(0);
      await get(`/outlets/${owner.mainId}/menu`, kitchen).expect(403);
      await http().get(`/api/v1/outlets/${andheri}/menu`).expect(401);
    });

    it('lets a branch manager set up their own outlet only', async () => {
      await send('put', `/outlets/${andheri}/menu-setup`, branchManager, {
        items: [{ id: papad, on: false }],
      }).expect(200);
      await send('put', `/outlets/${andheri}/menu-setup`, branchManager, {
        items: [{ id: papad, on: true }],
      }).expect(200);
      const attempts = await Promise.all([
        get(`/outlets/${owner.mainId}/menu-setup`, branchManager),
        send('put', `/outlets/${owner.mainId}/menu-setup`, branchManager, {
          items: [{ id: papad, on: false }],
        }),
        // Copying needs both outlets.
        send('post', `/outlets/${andheri}/menu-setup/copy`, branchManager, {
          fromOutletId: owner.mainId,
        }),
        send(
          'post',
          `/outlets/${owner.mainId}/menu-setup/copy-channel`,
          branchManager,
          { from: null, to: 'delivery' },
        ),
      ]);
      for (const res of attempts) expect(res.status).toBe(403);
    });

    it('does not let kitchen or cashier staff change what the outlet sells', async () => {
      const attempts = await Promise.all([
        get(`/outlets/${andheri}/menu-setup`, kitchen),
        // The cashier and the first manager work at the first outlet only.
        get(`/outlets/${andheri}/menu`, cashier),
        get(`/outlets/${andheri}/menu-setup`, manager),
        send('put', `/outlets/${andheri}/menu-setup`, kitchen, {
          items: [{ id: papad, on: false }],
        }),
        send('post', `/outlets/${andheri}/menu-setup/copy-channel`, kitchen, {
          from: null,
          to: 'delivery',
        }),
      ]);
      for (const res of attempts) expect(res.status).toBe(403);
    });

    it("keeps another restaurant out of this one's outlets and items", async () => {
      const attempts = await Promise.all([
        get(`/outlets/${andheri}/menu`, other.cookie),
        get(`/outlets/${andheri}/menu-setup`, other.cookie),
        send('put', `/outlets/${andheri}/menu-setup`, other.cookie, {
          items: [{ id: papad, on: false }],
        }),
        send('put', `/outlets/${andheri}/availability/${papad}`, other.cookie, {
          available: false,
        }),
        send('post', `/outlets/${other.mainId}/menu-setup/copy`, other.cookie, {
          fromOutletId: andheri,
        }),
      ]);
      for (const res of attempts) expect(res.status).toBe(404);
      // Its own outlet cannot switch or mark this restaurant's items.
      const foreign = await send(
        'put',
        `/outlets/${other.mainId}/menu-setup`,
        other.cookie,
        {
          items: [{ id: papad, on: false }],
        },
      );
      expect(foreign.status).toBe(400);
      await send(
        'put',
        `/outlets/${other.mainId}/availability/${papad}`,
        other.cookie,
        {
          available: false,
        },
      ).expect(404);
      expect((await posMenu(other.mainId, other.cookie)).categories).toEqual(
        [],
      );
    });
  });
});
