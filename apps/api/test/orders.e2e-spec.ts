import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AuditModule } from '../src/audit/audit.module.js';
import { AuthModule } from '../src/auth/auth.module.js';
import { CacheModule } from '../src/cache/cache.module.js';
import { RealtimeModule } from '../src/realtime/realtime.module.js';
import { ConfigModule } from '../src/config/config.module.js';
import { configureApp, initApp } from '../src/configure-app.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { PlatformDbService } from '../src/database/platform-db.service.js';
import { JsonLogger } from '../src/logging/json-logger.js';
import { MailModule } from '../src/mail/mail.module.js';
import { BillingModule } from '../src/billing/billing.module.js';
import { OrdersModule } from '../src/orders/orders.module.js';
import { MenuModule } from '../src/menu/menu.module.js';
import { OutletsModule } from '../src/outlets/outlets.module.js';
import { StaffModule } from '../src/staff/staff.module.js';

const RUN = randomUUID().slice(0, 8);
const email = (name: string) => `${name}-${RUN}@orders-test.example`;
const PASSWORD = 'blue kettle forty';
const NEW_PASSWORD = 'green ladder sixty';

describe('Orders (e2e)', () => {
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
  let waiter: string;
  let elsewhere: string;
  let andheri: string;
  let tea: string;
  let pbm: string;
  let cake: string;
  let half: string;
  let full: string;
  let bread: { id: string; options: { id: string; name: string }[] };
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
        RealtimeModule,
        MailModule,
        AuthModule,
        StaffModule,
        AuditModule,
        OutletsModule,
        MenuModule,
        BillingModule,
        OrdersModule,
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
    waiter = await addStaff(owner.cookie, 'waiter');
    await seed();
  });

  afterAll(async () => {
    const users = await platform.db
      .selectFrom('users')
      .select('tenant_id')
      .where('email', 'like', `%-${RUN}@orders-test.example`)
      .execute();
    const ids = [...new Set(users.map((u) => u.tenant_id))];
    if (ids.length > 0)
      await platform.db.deleteFrom('tenants').where('id', 'in', ids).execute();
    await app.close();
  });

  /** A regular GST outlet with three items: plain, with sizes and a required add-on, and at 18%. */
  async function seed() {
    await platform.db
      .updateTable('outlets')
      .set({ gst_type: 'regular', gstin: '27AAPFU0939F1ZV' })
      .where('id', '=', owner.mainId)
      .execute();
    const drinks = await category('Drinks');
    tea = (await item(drinks.id, 'Masala tea', { pricePaise: 2000 })).body.id;
    pbm = (await item(drinks.id, 'Paneer butter masala')).body.id;
    const rates = (await get('/menu/tax-rates', owner.cookie)).body;
    const eighteen = rates.find((r: any) => r.rateBps === 1800).id;
    cake = (
      await item(drinks.id, 'Chocolate cake', {
        pricePaise: 10000,
        taxRateId: eighteen,
      })
    ).body.id;
    const sizes = await send(
      'put',
      `/menu/items/${pbm}/variants`,
      owner.cookie,
      {
        variants: [
          { name: 'Half', pricePaise: 14900 },
          { name: 'Full', pricePaise: 24900 },
        ],
      },
    );
    [half, full] = sizes.body.variants.map((v: any) => v.id);
    bread = (
      await send('post', '/menu/modifier-groups', owner.cookie, {
        name: 'Bread',
        minSelect: 1,
        maxSelect: 1,
        options: [
          { name: 'Roti', pricePaise: 0 },
          { name: 'Naan', pricePaise: 3000 },
        ],
      })
    ).body;
    await send('put', `/menu/items/${pbm}/modifier-groups`, owner.cookie, {
      groupIds: [bread.id],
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
    elsewhere = await addStaff(owner.cookie, 'cashier', [andheri]);
  }

  const newBill = async (
    cookie = cashier,
    orderType = 'dine_in',
    outletId = owner.mainId,
  ) => {
    const res = await send('post', `/outlets/${outletId}/bills`, cookie, {
      orderType,
    });
    expect(res.status).toBe(201);
    return res.body;
  };
  const add = (billId: string, body: object, cookie = cashier) =>
    send('post', `/bills/${billId}/lines`, cookie, body);
  const naan = () => bread.options.find((o) => o.name === 'Naan')!.id;
  const fieldsOf = (res: request.Response) =>
    res.body.error.details.map((d: any) => d.field);

  const orders = (outletId = owner.mainId) => `/outlets/${outletId}/orders`;
  const take = (body: object, cookie = waiter, outletId = owner.mainId) =>
    send('post', orders(outletId), cookie, body);
  const order = async (body: object = {}, cookie = waiter) => {
    const res = await take({ orderType: 'dine_in', ...body }, cookie);
    expect(res.status).toBe(201);
    return res.body;
  };
  const sendToKitchen = (id: string, cookie = waiter) =>
    send('post', `/orders/${id}/send`, cookie);
  const status = (id: string, to: string, cookie = waiter) =>
    send('post', `/orders/${id}/status`, cookie, { status: to });
  const eventsOf = (o: any) => o.events.map((e: any) => e.type);
  let kitchenUser: string;
  let table4: any;

  beforeAll(async () => {
    kitchenUser = await addStaff(owner.cookie, 'kitchen', [owner.mainId]);
    table4 = (
      await send('post', `/outlets/${owner.mainId}/tables`, manager, {
        name: '4',
        seats: 4,
      })
    ).body;
  });

  describe('taking an order', () => {
    it('takes a dine-in order with items, a table, guests and a waiter', async () => {
      const me = (await get('/auth/me', waiter)).body.user;
      const res = await take({
        orderType: 'dine_in',
        tableId: table4.id,
        guests: 3,
        waiterId: me.id,
        items: [
          { itemId: tea, quantity: 2, note: ' Less sugar ' },
          {
            itemId: pbm,
            variantId: full,
            modifiers: [{ groupId: bread.id, optionIds: [naan()] }],
          },
        ],
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        number: 1,
        orderType: 'dine_in',
        status: 'open',
        priority: 'normal',
        table: { id: table4.id, name: '4' },
        guests: 3,
        waiter: { id: me.id, name: 'Staff waiter' },
        itemCount: 3,
        unsentCount: 3,
        bill: null,
        createdByName: 'Staff waiter',
        kots: [],
      });
      expect(res.body.businessDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(
        res.body.items.map((i: any) => [
          i.name,
          i.variantName,
          i.quantity,
          i.note,
          i.unitPricePaise,
          i.sent,
          i.amountPaise,
        ]),
      ).toEqual([
        ['Masala tea', null, 2, 'Less sugar', 2000, false, 4000],
        ['Paneer butter masala', 'Full', 1, null, 27900, false, 27900],
      ]);
      // 319.00 plus 5% GST, rounded to the rupee.
      expect(res.body.amounts).toEqual({
        grossPaise: 31900,
        serviceChargePaise: 0,
        chargePaise: 0,
        taxPaise: 1596,
        roundOffPaise: 4,
        totalPaise: 33500,
      });
      expect(eventsOf(res.body)).toEqual(['created', 'items_added']);
    });

    it('numbers the orders of the day one after another, also at the same moment', async () => {
      const made = await Promise.all(
        Array.from({ length: 5 }, () => take({ orderType: 'takeaway' })),
      );
      expect(made.every((r) => r.status === 201)).toBe(true);
      expect(made.map((r) => r.body.number).sort((a, b) => a - b)).toEqual([
        2, 3, 4, 5, 6,
      ]);
      // Another outlet has its own numbers.
      const there = await take({ orderType: 'dine_in' }, owner.cookie, andheri);
      expect(there.body.number).toBe(1);
    });

    it('takes a takeaway order without a table, with an optional customer', async () => {
      const res = await take({
        orderType: 'takeaway',
        customerName: ' Meera ',
        customerPhone: '+919820012345',
        items: [{ itemId: tea }],
      });
      expect(res.body).toMatchObject({
        orderType: 'takeaway',
        table: null,
        customerName: 'Meera',
        customerPhone: '9820012345',
      });
      const withTable = await take({
        orderType: 'takeaway',
        tableId: table4.id,
      });
      expect(withTable.status).toBe(400);
      expect(fieldsOf(withTable)).toEqual(['tableId']);
      const badPhone = await take({
        orderType: 'takeaway',
        customerPhone: '12345',
      });
      expect(fieldsOf(badPhone)).toEqual(['customerPhone']);
    });

    it('needs a name, a mobile number and an address for delivery', async () => {
      await send('patch', `/outlets/${owner.mainId}/settings`, owner.cookie, {
        orderTypes: ['dine_in', 'takeaway', 'delivery'],
      }).expect(200);
      const bare = await take({ orderType: 'delivery' });
      expect(bare.status).toBe(400);
      expect(fieldsOf(bare).sort()).toEqual([
        'customerName',
        'customerPhone',
        'deliveryAddress',
      ]);
      const res = await take({
        orderType: 'delivery',
        customerName: 'Ravi',
        customerPhone: '9820054321',
        deliveryAddress: '12 Hill Road, Bandra',
        deliveryNotes: 'Opposite the bakery',
        items: [{ itemId: cake }],
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        orderType: 'delivery',
        deliveryAddress: '12 Hill Road, Bandra',
        deliveryNotes: 'Opposite the bakery',
      });
      // The address cannot be taken away afterwards.
      const cleared = await send('patch', `/orders/${res.body.id}`, waiter, {
        deliveryAddress: '',
      });
      expect(cleared.status).toBe(400);
      expect(fieldsOf(cleared)).toEqual(['deliveryAddress']);
    });

    it('checks the order type, the items, the table and the waiter', async () => {
      await send('patch', `/outlets/${owner.mainId}/settings`, owner.cookie, {
        orderTypes: null,
      }).expect(200);
      const notOffered = await take({
        orderType: 'delivery',
        customerName: 'Ravi',
        customerPhone: '9820054321',
        deliveryAddress: 'Somewhere',
      });
      expect(fieldsOf(notOffered)).toEqual(['orderType']);
      const unknownItem = await take({
        orderType: 'dine_in',
        items: [{ itemId: randomUUID() }],
      });
      expect(fieldsOf(unknownItem)).toEqual(['itemId']);
      const noSize = await take({
        orderType: 'dine_in',
        items: [{ itemId: pbm }],
      });
      expect(fieldsOf(noSize)).toEqual(['variantId']);
      const otherTable = (
        await send('post', `/outlets/${andheri}/tables`, owner.cookie, {
          name: 'A1',
        })
      ).body;
      const wrongTable = await take({
        orderType: 'dine_in',
        tableId: otherTable.id,
      });
      expect(wrongTable.body.error.details[0]).toEqual({
        field: 'tableId',
        message: 'This table is not at this outlet.',
      });
      const stranger = (await get('/auth/me', elsewhere)).body.user.id;
      const wrongWaiter = await take({
        orderType: 'dine_in',
        waiterId: stranger,
      });
      expect(fieldsOf(wrongWaiter)).toEqual(['waiterId']);
      const guests = await take({ orderType: 'dine_in', guests: 0 });
      expect(fieldsOf(guests)).toEqual(['guests']);
    });

    it('is for people who take orders, at their own outlet, in their own restaurant', async () => {
      const body = { orderType: 'dine_in' };
      expect((await take(body, kitchenUser)).status).toBe(403);
      const wrongOutlet = await take(body, elsewhere);
      expect(wrongOutlet.status).toBe(403);
      expect((await take(body, other.cookie)).status).toBe(404);
      await http().post(`/api/v1${orders()}`).send(body).expect(401);
      const mine = await order({}, cashier);
      await get(`/orders/${mine.id}`, other.cookie).expect(404);
      await get(`/orders/${mine.id}`, elsewhere).expect(403);
      await get(`/orders/${mine.id}`, kitchenUser).expect(403);
    });
  });

  describe('changing an order before it goes to the kitchen', () => {
    let o: any;

    it('adds items, and the same thing again adds to the quantity', async () => {
      o = await order();
      const res = await send('post', `/orders/${o.id}/items`, waiter, {
        items: [
          { itemId: tea },
          { itemId: tea, quantity: 2 },
          { itemId: cake },
        ],
      });
      expect(res.status).toBe(200);
      expect(res.body.items.map((i: any) => [i.name, i.quantity])).toEqual([
        ['Masala tea', 3],
        ['Chocolate cake', 1],
      ]);
      // A different note is a different line for the kitchen.
      const noted = await send('post', `/orders/${o.id}/items`, waiter, {
        items: [{ itemId: tea, note: 'No sugar' }],
      });
      expect(noted.body.items).toHaveLength(3);
      const none = await send('post', `/orders/${o.id}/items`, waiter, {
        items: [],
      });
      expect(fieldsOf(none)).toEqual(['items']);
      o = noted.body;
    });

    it('changes a quantity and a note freely', async () => {
      const line = o.items[0].id;
      const res = await send('patch', `/orders/${o.id}/items/${line}`, waiter, {
        quantity: 5,
        note: 'Extra hot',
      });
      expect(res.body.items[0]).toMatchObject({
        quantity: 5,
        note: 'Extra hot',
      });
      for (const quantity of [0, -1, 1.5, 1000]) {
        const bad = await send(
          'patch',
          `/orders/${o.id}/items/${line}`,
          waiter,
          {
            quantity,
          },
        );
        expect([bad.status, fieldsOf(bad)]).toEqual([400, ['quantity']]);
      }
      const quantityEvent = res.body.events.find(
        (e: any) => e.type === 'quantity_changed',
      );
      expect(quantityEvent).toMatchObject({
        byName: 'Staff waiter',
        detail: { item: 'Masala tea', from: 3, to: 5 },
      });
    });

    it('removes an item without a reason', async () => {
      const cakeLine = o.items[1].id;
      const res = await send(
        'delete',
        `/orders/${o.id}/items/${cakeLine}`,
        waiter,
        {},
      );
      expect(res.status).toBe(200);
      expect(res.body.items.map((i: any) => i.name)).toEqual([
        'Masala tea',
        'Masala tea',
      ]);
      expect(res.body.events.at(-1)).toMatchObject({
        type: 'item_removed',
        detail: { item: 'Chocolate cake', quantity: 1 },
      });
      await send(
        'delete',
        `/orders/${o.id}/items/${cakeLine}`,
        waiter,
        {},
      ).expect(404);
    });

    it('can be cancelled by whoever took it, with a reason', async () => {
      const noReason = await send('post', `/orders/${o.id}/cancel`, waiter, {});
      expect(noReason.status).toBe(400);
      const res = await send('post', `/orders/${o.id}/cancel`, waiter, {
        reason: 'Guests left',
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'cancelled',
        cancelReason: 'Guests left',
        cancelledByName: 'Staff waiter',
        kots: [],
      });
      expect(res.body.items).toHaveLength(2);
      // Cancelled is the end.
      for (const tryIt of [
        send('post', `/orders/${o.id}/items`, waiter, {
          items: [{ itemId: tea }],
        }),
        send('post', `/orders/${o.id}/send`, waiter),
        send('post', `/orders/${o.id}/cancel`, manager, { reason: 'Again' }),
        send('patch', `/orders/${o.id}`, waiter, { guests: 2 }),
        send('post', `/orders/${o.id}/priority`, waiter, {
          priority: 'urgent',
        }),
      ]) {
        const closed = await tryIt;
        expect([closed.status, closed.body.error.code]).toEqual([
          409,
          'ORDER_CLOSED',
        ]);
      }
    });
  });

  describe('sending to the kitchen', () => {
    let o: any;
    let teaLine: string;

    it('does not send an order with nothing on it', async () => {
      o = await order();
      const res = await sendToKitchen(o.id);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('NOTHING_TO_SEND');
    });

    it('makes a ticket with the new items and marks the order confirmed', async () => {
      await send('post', `/orders/${o.id}/items`, waiter, {
        items: [
          { itemId: tea, quantity: 2, note: 'Less sugar' },
          {
            itemId: pbm,
            variantId: half,
            modifiers: [{ groupId: bread.id, optionIds: [naan()] }],
          },
        ],
      });
      const res = await sendToKitchen(o.id);
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('confirmed');
      expect(res.body.unsentCount).toBe(0);
      expect(res.body.kots).toMatchObject([
        {
          id: expect.any(String),
          number: 1,
          dayNumber: 1,
          kind: 'new',
          status: 'new',
          printCount: 0,
          reason: null,
          createdAt: expect.any(String),
          createdByName: 'Staff waiter',
          items: [
            {
              name: 'Masala tea',
              detail: null,
              note: 'Less sugar',
              quantity: 2,
              status: 'new',
              cancelledQuantity: 0,
              station: 'Main kitchen',
            },
            {
              name: 'Paneer butter masala',
              detail: 'Half · Naan',
              note: null,
              quantity: 1,
            },
          ],
        },
      ]);
      expect(
        res.body.items.every((i: any) => i.sent && i.kotNumber === 1),
      ).toBe(true);
      teaLine = res.body.items[0].id;
      const again = await sendToKitchen(o.id);
      expect(again.body.error.code).toBe('NOTHING_TO_SEND');
    });

    it('sends only what was added later, on a new ticket', async () => {
      const added = await send('post', `/orders/${o.id}/items`, waiter, {
        items: [
          { itemId: cake },
          { itemId: tea, quantity: 1, note: 'Less sugar' },
        ],
      });
      // The tea already sent is not touched: the new one is its own line.
      expect(
        added.body.items.map((i: any) => [i.name, i.quantity, i.sent]),
      ).toEqual([
        ['Masala tea', 2, true],
        ['Paneer butter masala', 1, true],
        ['Chocolate cake', 1, false],
        ['Masala tea', 1, false],
      ]);
      expect(added.body.unsentCount).toBe(2);
      const res = await sendToKitchen(o.id);
      expect(res.body.kots).toHaveLength(2);
      expect(res.body.kots[1]).toMatchObject({ number: 2, kind: 'new' });
      expect(
        res.body.kots[1].items.map((i: any) => [i.name, i.quantity]),
      ).toEqual([
        ['Chocolate cake', 1],
        ['Masala tea', 1],
      ]);
      // The first ticket is exactly as it was.
      expect(res.body.kots[0].items).toHaveLength(2);
    });

    it('turns more of a sent item into a new line for the next ticket', async () => {
      const res = await send(
        'patch',
        `/orders/${o.id}/items/${teaLine}`,
        waiter,
        {
          quantity: 5,
        },
      );
      expect(res.status).toBe(200);
      const teas = res.body.items.filter((i: any) => i.name === 'Masala tea');
      expect(teas.map((i: any) => [i.quantity, i.sent])).toEqual([
        [2, true],
        [1, true],
        [3, false],
      ]);
      const sent = await sendToKitchen(o.id);
      expect(sent.body.kots[2].items).toMatchObject([
        { name: 'Masala tea', detail: null, note: 'Less sugar', quantity: 3 },
      ]);
    });

    it('lets only a manager or owner take back what was sent, with a reason and a ticket for the kitchen', async () => {
      const path = `/orders/${o.id}/items/${teaLine}`;
      const byWaiter = await send('patch', path, waiter, {
        quantity: 1,
        reason: 'Guest changed',
      });
      expect(byWaiter.status).toBe(403);
      expect(byWaiter.body.error.message).toBe(
        'Only a manager or owner can reduce an item that was sent to the kitchen.',
      );
      await send('delete', path, cashier, { reason: 'Guest changed' }).expect(
        403,
      );
      const noReason = await send('patch', path, manager, { quantity: 1 });
      expect(fieldsOf(noReason)).toEqual(['reason']);

      const fewer = await send('patch', path, manager, {
        quantity: 1,
        reason: 'Guest changed mind',
      });
      expect(fewer.status).toBe(200);
      expect(fewer.body.items[0]).toMatchObject({
        quantity: 1,
        status: 'active',
      });
      expect(fewer.body.kots.at(-1)).toMatchObject({
        number: 4,
        kind: 'cancel',
        reason: 'Guest changed mind',
        createdByName: 'Staff manager',
        items: [
          { name: 'Masala tea', detail: null, note: 'Less sugar', quantity: 1 },
        ],
      });

      const gone = await send('delete', path, manager, { reason: 'Spilt' });
      expect(gone.body.items[0]).toMatchObject({
        status: 'cancelled',
        cancelReason: 'Spilt',
        amountPaise: 0,
        quantity: 1,
      });
      expect(gone.body.kots.at(-1)).toMatchObject({
        number: 5,
        kind: 'cancel',
        reason: 'Spilt',
      });
      // Still on the order, but not counted.
      expect(gone.body.items).toHaveLength(5);
      expect(gone.body.itemCount).toBe(6);
      // The first ticket was never edited.
      expect(gone.body.kots[0].items[0]).toMatchObject({
        name: 'Masala tea',
        detail: null,
        note: 'Less sugar',
        quantity: 2,
      });
      const note = await send(
        'patch',
        `/orders/${o.id}/items/${gone.body.items[1].id}`,
        waiter,
        {
          note: 'Spicy',
        },
      );
      expect(note.status).toBe(409);
      expect(note.body.error.code).toBe('ITEM_SENT');
      expect(
        (await auditOf(owner.tenantId, 'order.item_reduced'))[0],
      ).toMatchObject({
        orderId: o.id,
        item: 'Masala tea',
        from: 2,
        to: 1,
        reason: 'Guest changed mind',
      });
      expect(
        (await auditOf(owner.tenantId, 'order.item_cancelled'))[0],
      ).toMatchObject({
        item: 'Masala tea',
        quantity: 1,
        reason: 'Spilt',
      });
    });

    it('needs a manager or owner to cancel once the kitchen has it, and tells the kitchen', async () => {
      const byWaiter = await send('post', `/orders/${o.id}/cancel`, waiter, {
        reason: 'Guests left',
      });
      expect(byWaiter.status).toBe(403);
      const res = await send('post', `/orders/${o.id}/cancel`, manager, {
        reason: 'Guests left',
      });
      expect(res.body.status).toBe('cancelled');
      const last = res.body.kots.at(-1);
      expect(last).toMatchObject({ kind: 'cancel', reason: 'Guests left' });
      expect(last.items.map((i: any) => [i.name, i.quantity])).toEqual([
        ['Paneer butter masala', 1],
        ['Chocolate cake', 1],
        ['Masala tea', 1],
        ['Masala tea', 3],
      ]);
      expect(
        (await auditOf(owner.tenantId, 'order.cancelled')).at(-1),
      ).toMatchObject({
        orderId: o.id,
        afterKitchen: true,
        reason: 'Guests left',
      });
    });
  });

  describe('following an order', () => {
    it('moves a dine-in order on step by step, and refuses steps that make no sense', async () => {
      const o = await order({ items: [{ itemId: tea }] });
      const early = await status(o.id, 'preparing');
      expect(early.status).toBe(409);
      expect(early.body.error).toMatchObject({
        code: 'STATUS_NOT_ALLOWED',
        message: 'An order that is open cannot be marked being prepared.',
      });
      await sendToKitchen(o.id).expect(200);
      expect((await status(o.id, 'served')).status).toBe(409);
      expect((await status(o.id, 'preparing')).body.status).toBe('preparing');
      expect((await status(o.id, 'ready')).body.status).toBe('ready');
      // Eaten here: it is served before it is done.
      expect((await status(o.id, 'completed')).status).toBe(409);
      const served = await status(o.id, 'served');
      expect(served.body.status).toBe('served');
      expect((await status(o.id, 'preparing')).status).toBe(409);
      const unpaid = await status(o.id, 'completed');
      expect(unpaid.status).toBe(409);
      expect(unpaid.body.error).toMatchObject({
        code: 'ORDER_NOT_PAID',
        message: 'Take the payment before completing this order.',
      });
      expect((await status(o.id, 'flying')).status).toBe(400);
      expect(
        served.body.events
          .filter((e: any) => e.type === 'status_changed')
          .map((e: any) => [e.detail.from, e.detail.to, e.byName]),
      ).toEqual([
        ['open', 'confirmed', 'Staff waiter'],
        ['confirmed', 'preparing', 'Staff waiter'],
        ['preparing', 'ready', 'Staff waiter'],
        ['ready', 'served', 'Staff waiter'],
      ]);
    });

    it('puts an order back in progress when more is sent after it was ready', async () => {
      const o = await order({ items: [{ itemId: tea }] });
      await sendToKitchen(o.id);
      await status(o.id, 'ready');
      await send('post', `/orders/${o.id}/items`, waiter, {
        items: [{ itemId: cake }],
      });
      const res = await sendToKitchen(o.id);
      // The tea is ready and waiting, the cake has only just been asked for.
      expect(res.body.status).toBe('preparing');
      expect(res.body.kots.map((k: any) => k.status)).toEqual(['ready', 'new']);
    });

    it('lets a takeaway order be marked handed over, or completed straight from ready', async () => {
      const o = (
        await take({ orderType: 'takeaway', items: [{ itemId: tea }] })
      ).body;
      await sendToKitchen(o.id);
      await status(o.id, 'ready');
      const res = await status(o.id, 'served');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('served');
      expect(res.body.kots[0].status).toBe('served');
    });

    it('marks an order urgent and puts it first', async () => {
      const o = await order({ items: [{ itemId: tea }] });
      const res = await send('post', `/orders/${o.id}/priority`, waiter, {
        priority: 'urgent',
      });
      expect(res.body.priority).toBe('urgent');
      expect(res.body.events.at(-1)).toMatchObject({
        type: 'priority_changed',
        detail: { from: 'normal', to: 'urgent' },
      });
      const live = await get(orders(), waiter);
      expect(live.status).toBe(200);
      expect(live.body[0].id).toBe(o.id);
      expect(
        live.body.every(
          (x: any) => !['cancelled', 'completed', 'merged'].includes(x.status),
        ),
      ).toBe(true);
      const rest = live.body.slice(1).map((x: any) => x.createdAt);
      expect(rest).toEqual(
        [...rest].sort((a: string, b: string) => a.localeCompare(b)),
      );
      const bad = await send('post', `/orders/${o.id}/priority`, waiter, {
        priority: 'asap',
      });
      expect(bad.status).toBe(400);
      await get(orders(), elsewhere).expect(403);
      await get(orders(), kitchenUser).expect(403);
    });
  });

  describe('tables and customers', () => {
    it('shows a table as occupied while it has an order, and free after', async () => {
      const free = (await get(`/outlets/${owner.mainId}/tables`, waiter)).body;
      const before = free.find((t: any) => t.id === table4.id).orders.length;
      const t7 = (
        await send('post', `/outlets/${owner.mainId}/tables`, manager, {
          name: 'Garden 7',
          seats: 6,
          area: 'Garden',
        })
      ).body;
      expect(t7).toMatchObject({
        name: 'Garden 7',
        seats: 6,
        area: 'Garden',
        orders: [],
      });
      const o = await order({ tableId: t7.id, guests: 2 });
      const busy = (
        await get(`/outlets/${owner.mainId}/tables`, waiter)
      ).body.find((t: any) => t.id === t7.id);
      expect(busy.orders).toEqual([
        {
          id: o.id,
          number: o.number,
          status: 'open',
          guests: 2,
          createdAt: o.createdAt,
        },
      ]);
      const off = await send('patch', `/tables/${t7.id}`, manager, {
        status: 'inactive',
      });
      expect(off.status).toBe(409);
      expect(off.body.error.code).toBe('TABLE_OCCUPIED');
      await send('post', `/orders/${o.id}/cancel`, waiter, {
        reason: 'Left',
      }).expect(200);
      const after = (await get(`/outlets/${owner.mainId}/tables`, waiter)).body;
      expect(after.find((t: any) => t.id === t7.id).orders).toEqual([]);
      expect(after.find((t: any) => t.id === table4.id).orders.length).toBe(
        before,
      );
      // A cancelled order still says where it was.
      expect((await get(`/orders/${o.id}`, waiter)).body.table.name).toBe(
        'Garden 7',
      );
    });

    it('moves an order to another table and records it', async () => {
      const t8 = (
        await send('post', `/outlets/${owner.mainId}/tables`, manager, {
          name: '8',
        })
      ).body;
      const t9 = (
        await send('post', `/outlets/${owner.mainId}/tables`, manager, {
          name: '9',
        })
      ).body;
      const o = await order({ tableId: t8.id });
      const res = await send('patch', `/orders/${o.id}`, waiter, {
        tableId: t9.id,
      });
      expect(res.body.table).toEqual({ id: t9.id, name: '9' });
      expect(res.body.events.at(-1)).toMatchObject({
        type: 'table_assigned',
        detail: { from: '8', to: '9' },
      });
      const tables = (await get(`/outlets/${owner.mainId}/tables`, waiter))
        .body;
      expect(tables.find((t: any) => t.id === t8.id).orders).toEqual([]);
      expect(tables.find((t: any) => t.id === t9.id).orders).toHaveLength(1);
    });

    it('transfers an order only to a free table, and lists who can wait on it', async () => {
      const a1 = (
        await send('post', `/outlets/${owner.mainId}/tables`, manager, {
          name: 'T-A',
        })
      ).body;
      const b1 = (
        await send('post', `/outlets/${owner.mainId}/tables`, manager, {
          name: 'T-B',
        })
      ).body;
      const c1 = (
        await send('post', `/outlets/${owner.mainId}/tables`, manager, {
          name: 'T-C',
        })
      ).body;
      const first = await order({ tableId: a1.id, items: [{ itemId: tea }] });
      const second = await order({ tableId: b1.id });
      await sendToKitchen(first.id);
      const busy = await send('post', `/orders/${first.id}/transfer`, waiter, {
        tableId: b1.id,
      });
      expect(busy.status).toBe(409);
      expect(busy.body.error).toMatchObject({
        code: 'TABLE_OCCUPIED',
        message: `T-B has order #${second.number}. Choose a free table, or merge the two orders.`,
      });
      const res = await send('post', `/orders/${first.id}/transfer`, waiter, {
        tableId: c1.id,
      });
      expect(res.status).toBe(200);
      expect(res.body.table).toEqual({ id: c1.id, name: 'T-C' });
      // Only the table changed.
      expect(res.body.status).toBe('confirmed');
      expect(res.body.kots).toHaveLength(1);
      expect(res.body.events.at(-1)).toMatchObject({
        type: 'table_transferred',
        byName: 'Staff waiter',
        detail: { from: 'T-A', to: 'T-C' },
      });
      const tables = (await get(`/outlets/${owner.mainId}/tables`, waiter))
        .body;
      expect(tables.find((t: any) => t.id === a1.id).orders).toEqual([]);
      const otherOutlet = (
        await get(`/outlets/${andheri}/tables`, owner.cookie)
      ).body[0];
      const wrong = await send('post', `/orders/${first.id}/transfer`, waiter, {
        tableId: otherOutlet.id,
      });
      expect(fieldsOf(wrong)).toEqual(['tableId']);
      const takeaway = (await take({ orderType: 'takeaway' })).body;
      const notDineIn = await send(
        'post',
        `/orders/${takeaway.id}/transfer`,
        waiter,
        { tableId: a1.id },
      );
      expect(fieldsOf(notDineIn)).toEqual(['tableId']);

      const setup = (await get(`${orders()}/setup`, waiter)).body;
      expect(setup.orderTypes).toEqual(['dine_in', 'takeaway']);
      expect(setup.waiters.map((p: any) => p.name)).toEqual([
        'Owner asha',
        'Staff cashier',
        'Staff manager',
        'Staff waiter',
      ]);
    });

    it('manages tables as an owner or manager only, with one name per outlet', async () => {
      const dup = await send(
        'post',
        `/outlets/${owner.mainId}/tables`,
        manager,
        { name: '4' },
      );
      expect(dup.body.error.details[0]).toEqual({
        field: 'name',
        message: 'This outlet already has a table with this name.',
      });
      await send('post', `/outlets/${owner.mainId}/tables`, waiter, {
        name: 'X',
      }).expect(403);
      await send('patch', `/tables/${table4.id}`, cashier, { seats: 2 }).expect(
        403,
      );
      await send('patch', `/tables/${table4.id}`, other.cookie, {
        seats: 2,
      }).expect(404);
      const bad = await send(
        'post',
        `/outlets/${owner.mainId}/tables`,
        manager,
        {
          name: '',
          seats: 0,
        },
      );
      expect(fieldsOf(bad).sort()).toEqual(['name', 'seats']);
      await get(`/outlets/${owner.mainId}/tables`, elsewhere).expect(403);
    });

    it('finds or saves a customer by mobile number and links them to an order', async () => {
      const saved = await send('post', '/customers', waiter, {
        name: 'Meera Shah',
        phone: '9820011111',
        address: '5 Sea View, Juhu',
      });
      expect(saved.status).toBe(200);
      expect(saved.body).toEqual({
        id: expect.any(String),
        name: 'Meera Shah',
        phone: '9820011111',
        address: '5 Sea View, Juhu',
        email: null,
      });
      // The same number is the same customer.
      const again = await send('post', '/customers', cashier, {
        name: 'Meera S.',
        phone: '+919820011111',
      });
      expect(again.body).toMatchObject({
        id: saved.body.id,
        name: 'Meera S.',
        address: '5 Sea View, Juhu',
      });
      expect(
        (await get('/customers?q=98200111', waiter)).body.map((c: any) => c.id),
      ).toEqual([saved.body.id]);
      expect((await get('/customers?q=meera', waiter)).body).toHaveLength(1);
      expect((await get('/customers?q=m', waiter)).body).toEqual([]);
      expect((await get('/customers?q=meera', other.cookie)).body).toEqual([]);
      const bad = await send('post', '/customers', waiter, {
        name: 'A',
        phone: '123',
      });
      expect(fieldsOf(bad).sort()).toEqual(['name', 'phone']);
      await get('/customers?q=meera', kitchenUser).expect(403);

      const o = await order({ customerId: saved.body.id });
      expect(o).toMatchObject({
        customerId: saved.body.id,
        customerName: 'Meera S.',
        customerPhone: '9820011111',
      });
      const unlinked = await send('patch', `/orders/${o.id}`, waiter, {
        customerId: null,
        customerName: '',
        customerPhone: '',
      });
      expect(unlinked.body).toMatchObject({
        customerId: null,
        customerName: null,
        customerPhone: null,
      });
      const foreign = await send('patch', `/orders/${o.id}`, waiter, {
        customerId: randomUUID(),
      });
      expect(fieldsOf(foreign)).toEqual(['customerId']);
    });
  });
  describe('billing an order', () => {
    let o: any;
    let billId: string;
    const makeBill = (id: string, cookie = cashier) =>
      send('post', `/orders/${id}/bill`, cookie);
    const payUpi = (id: string, amountPaise: number) =>
      send('post', `/bills/${id}/payments`, cashier, {
        idempotencyKey: randomUUID(),
        method: 'upi',
        amountPaise,
      });

    it('needs something on the order, all of it sent, and a person who bills', async () => {
      o = await order();
      expect((await makeBill(o.id)).body.error.code).toBe('ORDER_EMPTY');
      await send('post', `/orders/${o.id}/items`, waiter, {
        items: [
          { itemId: tea, quantity: 2 },
          { itemId: tea, note: 'No sugar' },
          { itemId: cake },
        ],
      });
      const unsent = await makeBill(o.id);
      expect(unsent.status).toBe(409);
      expect(unsent.body.error.code).toBe('ORDER_HAS_UNSENT');
      await sendToKitchen(o.id).expect(200);
      const byWaiter = await makeBill(o.id, waiter);
      expect(byWaiter.status).toBe(403);
    });

    it('makes a draft bill from the items, one line for the same thing', async () => {
      const res = await makeBill(o.id);
      expect(res.status).toBe(200);
      expect(res.body.bill).toMatchObject({
        status: 'draft',
        invoiceNumber: null,
      });
      expect(res.body.bill.totalPaise).toBe(res.body.amounts.totalPaise);
      expect(res.body.events.at(-1).type).toBe('billed');
      billId = res.body.bill.id;
      const bill = (await get(`/bills/${billId}`, cashier)).body;
      expect(bill.order).toEqual({ id: o.id, number: o.number });
      expect(
        bill.lines.map((l: any) => [l.name, l.quantity, l.sentToKitchen]),
      ).toEqual([
        ['Masala tea', 3, true],
        ['Chocolate cake', 1, true],
      ]);
      // 60 + 3 GST, 100 + 18 GST.
      expect(bill.amounts.totalPaise).toBe(18100);
      // Asking again gives the same bill.
      expect((await makeBill(o.id)).body.bill.id).toBe(billId);
      const open = await get(`/outlets/${owner.mainId}/bills`, cashier);
      expect(open.body.map((b: any) => b.id)).toContain(billId);
    });

    it('changes the items on the order, not on the bill', async () => {
      const bill = (await get(`/bills/${billId}`, cashier)).body;
      const line = bill.lines[0].id;
      for (const tryIt of [
        add(billId, { itemId: tea }),
        send('patch', `/bills/${billId}/lines/${line}`, cashier, {
          quantity: 9,
        }),
        send('delete', `/bills/${billId}/lines/${line}`, manager, {
          reason: 'Mistake',
        }),
      ]) {
        const res = await tryIt;
        expect([res.status, res.body.error.code]).toEqual([
          409,
          'BILL_FROM_ORDER',
        ]);
      }
      // Discounts are given on the bill as usual.
      const discounted = await send(
        'patch',
        `/bills/${billId}/lines/${line}`,
        cashier,
        {
          discount: { type: 'percent', value: 1000, reason: 'Regular guest' },
        },
      );
      expect(discounted.status).toBe(200);
      expect(discounted.body.lines[0].itemDiscountPaise).toBe(600);
    });

    it('keeps a draft bill in step with the order, discounts included', async () => {
      await send('post', `/orders/${o.id}/items`, waiter, {
        items: [{ itemId: tea }],
      });
      const res = await sendToKitchen(o.id);
      const bill = (await get(`/bills/${billId}`, cashier)).body;
      expect(bill.lines.map((l: any) => [l.name, l.quantity])).toEqual([
        ['Masala tea', 4],
        ['Chocolate cake', 1],
      ]);
      expect(bill.lines[0].discount).toMatchObject({
        type: 'percent',
        value: 1000,
      });
      expect(bill.lines[0].itemDiscountPaise).toBe(800);
      expect(res.body.bill.totalPaise).toBe(bill.amounts.totalPaise);
      // A cancelled item leaves the bill.
      const cakeItem = res.body.items.find(
        (i: any) => i.name === 'Chocolate cake',
      );
      await send('delete', `/orders/${o.id}/items/${cakeItem.id}`, manager, {
        reason: 'Not available',
      }).expect(200);
      const after = (await get(`/bills/${billId}`, cashier)).body;
      expect(after.lines.map((l: any) => l.name)).toEqual(['Masala tea']);
      // 80 less 8, plus 5% GST = 75.60, rounded to 76.
      expect(after.amounts.totalPaise).toBe(7600);
    });

    it('fixes the items once the bill is issued, and completes the order when it is paid and served', async () => {
      const part = await payUpi(billId, 3000);
      expect(part.body.status).toBe('partially_paid');
      const locked = await send('post', `/orders/${o.id}/items`, waiter, {
        items: [{ itemId: tea }],
      });
      expect(locked.status).toBe(409);
      expect(locked.body.error.code).toBe('ORDER_BILLED');
      const first = (await get(`/orders/${o.id}`, waiter)).body.items[0].id;
      await send('delete', `/orders/${o.id}/items/${first}`, manager, {
        reason: 'Late',
      }).expect(409);
      await status(o.id, 'ready');
      await status(o.id, 'served');
      expect((await status(o.id, 'completed')).body.error.code).toBe(
        'ORDER_NOT_PAID',
      );
      const paid = await payUpi(billId, 4600);
      expect(paid.body.status).toBe('paid');
      const done = (await get(`/orders/${o.id}`, waiter)).body;
      expect(done.status).toBe('completed');
      expect(done.bill).toMatchObject({ status: 'paid', duePaise: 0 });
      expect(eventsOf(done).slice(-2)).toEqual(['paid', 'status_changed']);
      const live = await get(orders(), waiter);
      expect(live.body.map((x: any) => x.id)).not.toContain(o.id);
    });

    it('completes a takeaway order paid in advance as soon as it is ready', async () => {
      const t = (
        await take({ orderType: 'takeaway', items: [{ itemId: tea }] }, cashier)
      ).body;
      await sendToKitchen(t.id, cashier);
      const billed = (await makeBill(t.id)).body;
      await payUpi(billed.bill.id, 2100).expect(200);
      // Paid, but the tea is not ready yet.
      expect((await get(`/orders/${t.id}`, cashier)).body.status).toBe(
        'confirmed',
      );
      const ready = await status(t.id, 'ready', cashier);
      expect(ready.body.status).toBe('completed');
    });

    it('cannot cancel an order that is paid for, or whose bill is issued', async () => {
      const paid = await order({ items: [{ itemId: tea }] }, cashier);
      await sendToKitchen(paid.id, cashier);
      const b1 = (await makeBill(paid.id)).body.bill.id;
      await payUpi(b1, 2100);
      const res = await send('post', `/orders/${paid.id}/cancel`, manager, {
        reason: 'Mistake',
      });
      expect([res.status, res.body.error.code]).toEqual([409, 'ORDER_PAID']);

      const issued = await order({ items: [{ itemId: tea }] }, cashier);
      await sendToKitchen(issued.id, cashier);
      const b2 = (await makeBill(issued.id)).body.bill.id;
      await send('post', `/bills/${b2}/finalise`, cashier).expect(200);
      const blocked = await send(
        'post',
        `/orders/${issued.id}/cancel`,
        manager,
        { reason: 'Mistake' },
      );
      expect([blocked.status, blocked.body.error.code]).toEqual([
        409,
        'ORDER_BILLED',
      ]);
      // With the bill cancelled, the order can be cancelled, or billed again.
      await send('post', `/bills/${b2}/cancel`, manager, {
        reason: 'Wrong bill',
      }).expect(200);
      const again = (await makeBill(issued.id)).body;
      expect(again.bill.id).not.toBe(b2);
      expect(again.bill.status).toBe('draft');
      const cancelled = await send(
        'post',
        `/orders/${issued.id}/cancel`,
        manager,
        { reason: 'Guests left' },
      );
      expect(cancelled.body.status).toBe('cancelled');
      // The draft bill went with it.
      expect((await get(`/bills/${again.bill.id}`, cashier)).body.status).toBe(
        'cancelled',
      );
    });

    it('still bills at the counter without an order', async () => {
      const bill = await newBill();
      const res = await add(bill.id, { itemId: tea });
      expect(res.status).toBe(200);
      expect(res.body.order).toBeNull();
    });
  });
  describe('merging and splitting', () => {
    const merge = (id: string, sourceIds: string[], cookie = cashier) =>
      send('post', `/orders/${id}/merge`, cookie, { sourceIds });
    const split = (id: string, items: object[], cookie = cashier) =>
      send('post', `/orders/${id}/split`, cookie, { items });

    it('merges two tables into one order without sending anything again', async () => {
      const a = await order({
        guests: 2,
        items: [{ itemId: tea, quantity: 2 }],
      });
      const b = await order({
        guests: 3,
        items: [{ itemId: cake }, { itemId: tea }],
      });
      await sendToKitchen(a.id);
      await status(a.id, 'ready');
      await sendToKitchen(b.id);
      await send('post', `/orders/${b.id}/items`, waiter, {
        items: [{ itemId: tea, note: 'Later' }],
      });
      const res = await merge(a.id, [b.id]);
      expect(res.status).toBe(200);
      expect(
        res.body.items.map((i: any) => [i.name, i.quantity, i.sent]),
      ).toEqual([
        ['Masala tea', 2, true],
        ['Chocolate cake', 1, true],
        ['Masala tea', 1, true],
        ['Masala tea', 1, false],
      ]);
      // 40 + 100 + 20 + 20: the sum of both orders.
      expect(res.body.amounts.grossPaise).toBe(18000);
      expect(res.body.guests).toBe(5);
      // As far along as its least finished part.
      // One table's food is ready, the other's has just been asked for.
      expect(res.body.status).toBe('preparing');
      // No new ticket was made: the two that existed are now on this order.
      expect(res.body.kots.map((k: any) => [k.number, k.status])).toEqual([
        [1, 'ready'],
        [2, 'new'],
      ]);
      expect(
        res.body.events.find((e: any) => e.type === 'merged_in'),
      ).toMatchObject({
        byName: 'Staff cashier',
        detail: { from: b.number },
      });
      const source = (await get(`/orders/${b.id}`, waiter)).body;
      expect(source).toMatchObject({
        status: 'merged',
        mergedInto: { id: a.id, number: a.number },
        items: [],
      });
      // Its ticket went with its food.
      expect(source.kots).toHaveLength(0);
      const closed = await send('post', `/orders/${b.id}/items`, waiter, {
        items: [{ itemId: tea }],
      });
      expect(closed.body.error.code).toBe('ORDER_CLOSED');
      const live = (await get(orders(), waiter)).body.map((x: any) => x.id);
      expect(live).toContain(a.id);
      expect(live).not.toContain(b.id);
      expect(
        (await auditOf(owner.tenantId, 'order.merged')).at(-1),
      ).toMatchObject({
        orderNumber: b.number,
        into: a.number,
      });
    });

    it('refuses to merge what should not be merged', async () => {
      const a = await order({ items: [{ itemId: tea }] });
      const takeaway = (
        await take({ orderType: 'takeaway', items: [{ itemId: tea }] })
      ).body;
      const different = await merge(a.id, [takeaway.id]);
      expect([different.status, different.body.error.code]).toEqual([
        409,
        'ORDER_TYPES_DIFFER',
      ]);
      const cancelled = await order();
      await send('post', `/orders/${cancelled.id}/cancel`, waiter, {
        reason: 'Left',
      });
      expect((await merge(a.id, [cancelled.id])).body.error.code).toBe(
        'ORDER_CLOSED',
      );
      const billed = await order({ items: [{ itemId: tea }] });
      await sendToKitchen(billed.id);
      const billId = (await send('post', `/orders/${billed.id}/bill`, cashier))
        .body.bill.id;
      await send('post', `/bills/${billId}/finalise`, cashier).expect(200);
      expect((await merge(a.id, [billed.id])).body.error.code).toBe(
        'ORDER_BILLED',
      );
      expect((await merge(billed.id, [a.id])).body.error.code).toBe(
        'ORDER_BILLED',
      );
      const there = await take({ orderType: 'dine_in' }, owner.cookie, andheri);
      expect(fieldsOf(await merge(a.id, [there.body.id]))).toEqual([
        'sourceIds',
      ]);
      expect(fieldsOf(await merge(a.id, [a.id]))).toEqual(['sourceIds']);
      expect(fieldsOf(await merge(a.id, []))).toEqual(['sourceIds']);
      await merge(a.id, [cancelled.id], waiter).expect(403);
      await merge(a.id, [cancelled.id], other.cookie).expect(404);
      // Nothing changed.
      expect((await get(`/orders/${a.id}`, waiter)).body.items).toHaveLength(1);
    });

    it('drops draft bills when orders are merged, and bills the merged order afresh', async () => {
      const a = await order({ items: [{ itemId: tea }] });
      const b = await order({ items: [{ itemId: cake }] });
      await sendToKitchen(a.id);
      await sendToKitchen(b.id);
      const billA = (await send('post', `/orders/${a.id}/bill`, cashier)).body
        .bill.id;
      const billB = (await send('post', `/orders/${b.id}/bill`, cashier)).body
        .bill.id;
      const res = await merge(a.id, [b.id]);
      expect(res.body.bill.id).toBe(billA);
      // 20 + 5% and 100 + 18%.
      expect(res.body.bill.totalPaise).toBe(13900);
      expect((await get(`/bills/${billB}`, cashier)).body.status).toBe(
        'cancelled',
      );
      expect(
        (await get(`/bills/${billA}`, cashier)).body.lines.map(
          (l: any) => l.name,
        ),
      ).toEqual(['Masala tea', 'Chocolate cake']);
    });

    it('splits an order, part of a quantity included, and the totals still add up', async () => {
      const t = (
        await send('post', `/outlets/${owner.mainId}/tables`, manager, {
          name: 'Split 1',
        })
      ).body;
      const o = await order({
        tableId: t.id,
        items: [{ itemId: tea, quantity: 3 }, { itemId: cake }],
      });
      const sent = (await sendToKitchen(o.id)).body;
      const [teaItem, cakeItem] = sent.items;
      const before = sent.amounts.grossPaise;
      const res = await split(o.id, [
        { itemId: teaItem.id, quantity: 1 },
        { itemId: cakeItem.id, quantity: 1 },
      ]);
      expect(res.status).toBe(200);
      expect(res.body.id).not.toBe(o.id);
      expect(res.body).toMatchObject({
        status: 'confirmed',
        table: { id: t.id, name: 'Split 1' },
        splitFrom: { id: o.id, number: o.number },
        kots: [],
      });
      expect(res.body.number).toBeGreaterThan(o.number);
      expect(
        res.body.items.map((i: any) => [i.name, i.quantity, i.sent]),
      ).toEqual([
        ['Masala tea', 1, true],
        ['Chocolate cake', 1, true],
      ]);
      const left = (await get(`/orders/${o.id}`, waiter)).body;
      expect(left.items.map((i: any) => [i.name, i.quantity])).toEqual([
        ['Masala tea', 2],
      ]);
      expect(left.amounts.grossPaise + res.body.amounts.grossPaise).toBe(
        before,
      );
      // The kitchen was not sent anything new.
      expect(left.kots).toHaveLength(1);
      expect(left.events.at(-1)).toMatchObject({
        type: 'split',
        detail: { to: res.body.number },
      });
      expect(res.body.events.map((e: any) => e.type)).toEqual(['split_from']);
      // Both are at the table.
      const table = (
        await get(`/outlets/${owner.mainId}/tables`, waiter)
      ).body.find((x: any) => x.id === t.id);
      expect(table.orders.map((x: any) => x.number)).toEqual([
        o.number,
        res.body.number,
      ]);
      // Each can now be billed on its own.
      const billed = await send('post', `/orders/${res.body.id}/bill`, cashier);
      expect(billed.body.bill.totalPaise).toBe(13900);
    });

    it('refuses a split that leaves nothing, takes too much, or is not allowed', async () => {
      const o = await order({ items: [{ itemId: tea, quantity: 2 }] });
      const item = o.items[0].id;
      const all = await split(o.id, [{ itemId: item, quantity: 2 }]);
      expect(all.status).toBe(400);
      expect(all.body.error.details[0].message).toContain(
        'Leave at least one item on this order.',
      );
      const tooMany = await split(o.id, [{ itemId: item, quantity: 3 }]);
      expect(tooMany.body.error.details[0].message).toBe(
        'Only 2 × Masala tea is on the order.',
      );
      expect(
        fieldsOf(await split(o.id, [{ itemId: randomUUID(), quantity: 1 }])),
      ).toEqual(['items']);
      expect(fieldsOf(await split(o.id, []))).toEqual(['items']);
      await split(o.id, [{ itemId: item, quantity: 1 }], waiter).expect(403);
      // An order that never reached the kitchen splits into one that has not either.
      const ok = await split(o.id, [{ itemId: item, quantity: 1 }]);
      expect(ok.body.status).toBe('open');
      expect(ok.body.items[0].sent).toBe(false);
      await send('post', `/orders/${o.id}/cancel`, waiter, { reason: 'Left' });
      const closed = await split(o.id, [{ itemId: item, quantity: 1 }]);
      expect(closed.body.error.code).toBe('ORDER_CLOSED');
    });
  });

  describe('past orders', () => {
    const history = (query = '', cookie = waiter, outletId = owner.mainId) =>
      get(`/outlets/${outletId}/orders/history${query}`, cookie);

    it('lists every order of the outlet, newest first, with paging', async () => {
      const res = await history('?pageSize=5');
      expect(res.status).toBe(200);
      expect(res.body.meta).toMatchObject({ page: 1, pageSize: 5 });
      expect(res.body.meta.total).toBeGreaterThan(30);
      expect(res.body.data).toHaveLength(5);
      const times = res.body.data.map((o: any) => o.createdAt);
      expect(times).toEqual(
        [...times].sort((a: string, b: string) => b.localeCompare(a)),
      );
      const next = await history('?pageSize=5&page=2');
      expect(next.body.data.map((o: any) => o.id)).not.toContain(
        res.body.data[0].id,
      );
    });

    it('includes cancelled, merged and completed orders, each under its status', async () => {
      for (const status of [
        'cancelled',
        'merged',
        'completed',
        'open',
        'confirmed',
      ]) {
        const res = await history(`?status=${status}&pageSize=100`);
        expect(res.body.data.length).toBeGreaterThan(0);
        expect(res.body.data.every((o: any) => o.status === status)).toBe(true);
      }
      expect((await history('?status=eaten')).status).toBe(400);
    });

    it('filters by kind, person and day, and the filters combine', async () => {
      const takeaway = (await history('?orderType=takeaway&pageSize=100')).body
        .data;
      expect(takeaway.length).toBeGreaterThan(3);
      expect(takeaway.every((o: any) => o.orderType === 'takeaway')).toBe(true);
      const cashierId = (await get('/auth/me', cashier)).body.user.id;
      const mine = (await history(`?staffId=${cashierId}&pageSize=100`)).body
        .data;
      expect(mine.length).toBeGreaterThan(2);
      expect(mine.every((o: any) => o.createdByName === 'Staff cashier')).toBe(
        true,
      );
      const both = (
        await history(`?staffId=${cashierId}&orderType=takeaway&pageSize=100`)
      ).body.data;
      expect(
        both.every(
          (o: any) =>
            o.orderType === 'takeaway' && o.createdByName === 'Staff cashier',
        ),
      ).toBe(true);
      expect(both.length).toBeLessThan(mine.length);
      const day = mine[0].businessDate;
      expect(
        (await history(`?from=${day}&to=${day}&pageSize=1`)).body.meta.total,
      ).toBeGreaterThan(30);
      expect((await history('?to=2020-01-01')).body.data).toEqual([]);
      expect(fieldsOf(await history('?from=2026-12-18&to=2026-12-01'))).toEqual(
        ['to'],
      );
    });

    it('finds an order by its number, customer, mobile number or table', async () => {
      expect(
        (await history('?q=%231')).body.data.map((o: any) => o.number),
      ).toEqual([1]);
      expect(
        (await history('?q=1')).body.data.map((o: any) => o.number),
      ).toContain(1);
      const byName = (await history('?q=meera')).body.data;
      expect(byName.length).toBeGreaterThan(0);
      expect(byName.every((o: any) => /meera/i.test(o.customerName))).toBe(
        true,
      );
      const byPhone = (await history('?q=98200123')).body.data;
      expect(byPhone.every((o: any) => o.customerPhone === '9820012345')).toBe(
        true,
      );
      expect(byPhone.length).toBeGreaterThan(0);
      const byTable = (await history('?q=garden')).body.data;
      expect(byTable.every((o: any) => o.table?.name === 'Garden 7')).toBe(
        true,
      );
      expect((await history('?q=zzzz-nothing')).body.data).toEqual([]);
      expect((await history('?q=%25')).body.data).toEqual([]);
    });

    it('is read only and belongs to the outlet', async () => {
      await history('', elsewhere).expect(403);
      await history('', kitchenUser).expect(403);
      await history('', other.cookie).expect(404);
      const there = await history('', owner.cookie, andheri);
      expect(there.body.data.every((o: any) => o.outletId === andheri)).toBe(
        true,
      );
      const any = (await history('?pageSize=1')).body.data[0];
      await send('delete', `/orders/${any.id}`, owner.cookie).expect(404);
    });
  });
  describe('packaging and delivery charges', () => {
    const settings = (body: object) =>
      send('patch', `/outlets/${owner.mainId}/settings`, owner.cookie, body);

    afterAll(async () => {
      await settings({
        packagingChargePaise: null,
        deliveryChargePaise: null,
        orderTypes: null,
      }).expect(200);
    });

    it('adds the packaging charge once to a takeaway order and its bill, with GST', async () => {
      await settings({
        packagingChargePaise: 1000,
        deliveryChargePaise: 4000,
        orderTypes: ['dine_in', 'takeaway', 'delivery'],
      }).expect(200);
      const o = (
        await take(
          { orderType: 'takeaway', items: [{ itemId: tea, quantity: 2 }] },
          cashier,
        )
      ).body;
      // 40 + 10 packaging, 5% GST on both = 52.50, rounded to 53.
      expect(o.amounts).toEqual({
        grossPaise: 4000,
        serviceChargePaise: 0,
        chargePaise: 1000,
        taxPaise: 250,
        roundOffPaise: 50,
        totalPaise: 5300,
      });
      await sendToKitchen(o.id, cashier);
      const billId = (await send('post', `/orders/${o.id}/bill`, cashier)).body
        .bill.id;
      const bill = (await get(`/bills/${billId}`, cashier)).body;
      expect(bill.charge).toEqual({
        label: 'Packaging charge',
        amountPaise: 1000,
        taxRateBps: 500,
      });
      expect(bill.amounts).toMatchObject({
        grossPaise: 4000,
        chargePaise: 1000,
        taxablePaise: 5000,
        cgstPaise: 125,
        sgstPaise: 125,
        totalPaise: 5300,
      });
      expect(bill.taxGroups).toEqual([
        { rateBps: 500, taxablePaise: 5000, cgstPaise: 125, sgstPaise: 125 },
      ]);
      // A discount does not touch the charge.
      const discounted = await send(
        'put',
        `/bills/${billId}/discount`,
        manager,
        {
          type: 'percent',
          value: 5000,
          reason: 'Staff meal',
        },
      );
      expect(discounted.body.amounts).toMatchObject({
        billDiscountPaise: 2000,
        chargePaise: 1000,
        taxablePaise: 3000,
      });
    });

    it('adds the delivery charge to a delivery order, and none to dine-in', async () => {
      const d = (
        await take(
          {
            orderType: 'delivery',
            customerName: 'Ravi',
            customerPhone: '9820054321',
            deliveryAddress: '12 Hill Road',
            items: [{ itemId: tea }],
          },
          cashier,
        )
      ).body;
      // 20 + 40 delivery, 5% GST = 63.
      expect(d.amounts).toMatchObject({ chargePaise: 4000, totalPaise: 6300 });
      const dine = await order({ items: [{ itemId: tea }] });
      expect(dine.amounts).toMatchObject({ chargePaise: 0, totalPaise: 2100 });
      // An order with nothing on it has no charge yet.
      const empty = (await take({ orderType: 'takeaway' }, cashier)).body;
      expect(empty.amounts).toMatchObject({ chargePaise: 0, totalPaise: 0 });
    });

    it('charges a takeaway bill made at the counter too, and keeps it on the bill for ever', async () => {
      const bill = await newBill(cashier, 'takeaway');
      const res = await add(bill.id, { itemId: tea });
      expect(res.body.charge).toMatchObject({
        label: 'Packaging charge',
        amountPaise: 1000,
      });
      expect(res.body.amounts.totalPaise).toBe(3200);
      const paid = await send('post', `/bills/${bill.id}/payments`, cashier, {
        idempotencyKey: randomUUID(),
        method: 'upi',
        amountPaise: 3200,
      });
      expect(paid.body.status).toBe('paid');
      await settings({ packagingChargePaise: 5000 }).expect(200);
      const later = (await get(`/bills/${bill.id}`, cashier)).body;
      expect(later.charge.amountPaise).toBe(1000);
      expect(later.amounts.totalPaise).toBe(3200);
    });

    it('checks the amounts in the settings', async () => {
      for (const [body, field] of [
        [{ packagingChargePaise: -1 }, 'packagingChargePaise'],
        [{ deliveryChargePaise: 10.5 }, 'deliveryChargePaise'],
        [{ deliveryChargePaise: 100001 }, 'deliveryChargePaise'],
      ] as [object, string][]) {
        const res = await settings(body);
        expect([res.status, fieldsOf(res)]).toEqual([400, [field]]);
      }
    });
  });
});
