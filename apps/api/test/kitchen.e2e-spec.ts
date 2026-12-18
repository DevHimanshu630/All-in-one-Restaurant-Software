import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AuditModule } from '../src/audit/audit.module.js';
import { AuthModule } from '../src/auth/auth.module.js';
import { BillingModule } from '../src/billing/billing.module.js';
import { CacheModule } from '../src/cache/cache.module.js';
import { ConfigModule } from '../src/config/config.module.js';
import { configureApp, initApp } from '../src/configure-app.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { PlatformDbService } from '../src/database/platform-db.service.js';
import { KitchenModule } from '../src/kitchen/kitchen.module.js';
import { JsonLogger } from '../src/logging/json-logger.js';
import { MailModule } from '../src/mail/mail.module.js';
import { MenuModule } from '../src/menu/menu.module.js';
import { OrdersModule } from '../src/orders/orders.module.js';
import { OutletsModule } from '../src/outlets/outlets.module.js';
import { RealtimeModule } from '../src/realtime/realtime.module.js';
import {
  type OutletEvent,
  RealtimeService,
} from '../src/realtime/realtime.service.js';
import { StaffModule } from '../src/staff/staff.module.js';

const RUN = randomUUID().slice(0, 8);
const email = (name: string) => `${name}-${RUN}@kitchen-test.example`;
const PASSWORD = 'blue kettle forty';
const NEW_PASSWORD = 'green ladder sixty';

describe('Kitchen (e2e)', () => {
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
  let cook: string;
  let elsewhere: string;
  let andheri: string;
  let drinks: string;
  let mains: string;
  let tea: string;
  let lassi: string;
  let paneer: string;
  let naan: string;
  let main: string;
  let tandoor: string;
  let bar: string;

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
        KitchenModule,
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
    cook = await addStaff(owner.cookie, 'kitchen');
    const category = async (name: string) =>
      (await send('post', '/menu/categories', owner.cookie, { name })).body
        .id as string;
    const item = async (categoryId: string, name: string) =>
      (
        await send('post', '/menu/items', owner.cookie, {
          name,
          categoryId,
          foodType: 'veg',
          pricePaise: 10000,
        })
      ).body.id as string;
    drinks = await category('Drinks');
    mains = await category('Mains');
    tea = await item(drinks, 'Masala tea');
    lassi = await item(drinks, 'Lassi');
    paneer = await item(mains, 'Paneer tikka');
    naan = await item(mains, 'Butter naan');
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
    elsewhere = await addStaff(owner.cookie, 'kitchen', [andheri]);
  });

  afterAll(async () => {
    const users = await platform.db
      .selectFrom('users')
      .select('tenant_id')
      .where('email', 'like', `%-${RUN}@kitchen-test.example`)
      .execute();
    const ids = [...new Set(users.map((u) => u.tenant_id))];
    if (ids.length > 0)
      await platform.db.deleteFrom('tenants').where('id', 'in', ids).execute();
    await app.close();
  });

  const kitchen = (outletId = owner.mainId) => `/outlets/${outletId}/kitchen`;
  const order = async (
    items: object[],
    extra: object = {},
    outletId = owner.mainId,
  ) => {
    const res = await send(
      'post',
      `/outlets/${outletId}/orders`,
      owner.cookie,
      {
        orderType: 'dine_in',
        items,
        ...extra,
      },
    );
    expect(res.status).toBe(201);
    return res.body;
  };
  const sendToKitchen = async (id: string) => {
    const res = await send('post', `/orders/${id}/send`, waiter);
    expect(res.status).toBe(200);
    return res.body;
  };
  const board = async (cookie = cook, query = '', outletId = owner.mainId) =>
    (await get(`${kitchen(outletId)}/board${query}`, cookie)).body;
  const act = (id: string, step: string, cookie = cook, body: object = {}) =>
    send('post', `/kitchen/tickets/${id}/${step}`, cookie, body);
  const orderOf = async (id: string) =>
    (await get(`/orders/${id}`, waiter)).body;

  describe('stations', () => {
    it('gives every outlet a default station', async () => {
      const res = await get(`${kitchen()}/stations`, cook);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject([
        { name: 'Main kitchen', isDefault: true, status: 'active' },
      ]);
      main = res.body[0].id;
    });

    it('lets a manager add stations with unique names, and nobody below', async () => {
      await send('post', `${kitchen()}/stations`, cashier, {
        name: 'Bar',
      }).expect(403);
      await send('post', `${kitchen()}/stations`, cook, { name: 'Bar' }).expect(
        403,
      );
      const made = await send('post', `${kitchen()}/stations`, manager, {
        name: 'Tandoor',
        targetMinutes: 20,
      });
      expect(made.status).toBe(201);
      tandoor = made.body.id;
      bar = (
        await send('post', `${kitchen()}/stations`, manager, { name: 'Bar' })
      ).body.id;
      const again = await send('post', `${kitchen()}/stations`, manager, {
        name: 'tandoor',
      });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('STATION_NAME_TAKEN');
      // The same name is free at another outlet.
      await send('post', `${kitchen(andheri)}/stations`, owner.cookie, {
        name: 'Tandoor',
      }).expect(201);
      expect(
        (await auditOf(owner.tenantId, 'kitchen.station_created'))[0],
      ).toMatchObject({
        name: 'Tandoor',
        outletId: owner.mainId,
      });
    });

    it('never turns off the default station', async () => {
      const res = await send('patch', `/kitchen/stations/${main}`, manager, {
        status: 'inactive',
      });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('STATION_IS_DEFAULT');
    });

    it('maps a category to a station, and one item somewhere else', async () => {
      const res = await send('put', `${kitchen()}/routes`, manager, {
        categories: [
          { categoryId: drinks, stationId: bar },
          { categoryId: mains, stationId: tandoor },
        ],
        items: [{ itemId: naan, stationId: main }],
      });
      expect(res.status).toBe(200);
      const byName = Object.fromEntries(
        res.body.categories.map((c: any) => [c.name, c]),
      );
      expect(byName.Drinks.stationId).toBe(bar);
      expect(
        byName.Mains.items.find((i: any) => i.name === 'Butter naan').stationId,
      ).toBe(main);
      expect(res.body.stations.find((s: any) => s.id === bar)).toMatchObject({
        categoryCount: 1,
        itemCount: 0,
      });
      const foreign = await send(
        'put',
        `${kitchen(andheri)}/routes`,
        owner.cookie,
        {
          categories: [{ categoryId: drinks, stationId: bar }],
        },
      );
      expect(foreign.status).toBe(400);
    });

    it('hides stations from another restaurant and another outlet', async () => {
      await get(`${kitchen()}/stations`, other.cookie).expect(404);
      await get(`${kitchen()}/stations`, elsewhere).expect(403);
      await send('patch', `/kitchen/stations/${bar}`, other.cookie, {
        name: 'Theirs',
      }).expect(404);
    });
  });

  describe('tickets', () => {
    let first: any;
    let ticket: any;

    it('numbers tickets through the outlet for the day and routes each item', async () => {
      first = await order([
        { itemId: tea, quantity: 2, note: 'Less sugar' },
        { itemId: paneer },
        { itemId: naan },
      ]);
      const sent = await sendToKitchen(first.id);
      expect(sent.kots).toMatchObject([
        { number: 1, dayNumber: 1, status: 'new' },
      ]);
      const second = await order([{ itemId: lassi }]);
      const again = await sendToKitchen(second.id);
      // 1 within its own order, 2 for the kitchen.
      expect(again.kots).toMatchObject([{ number: 1, dayNumber: 2 }]);
      const all = await board();
      expect(all.tickets.map((t: any) => t.number)).toEqual([1, 2]);
      ticket = all.tickets[0];
      expect(ticket).toMatchObject({
        status: 'new',
        targetMinutes: 20,
        order: { number: first.number, orderType: 'dine_in' },
      });
      expect(
        ticket.items.map((i: any) => [
          i.name,
          i.quantity,
          i.note,
          i.station.name,
        ]),
      ).toEqual([
        ['Masala tea', 2, 'Less sugar', 'Bar'],
        ['Paneer tikka', 1, null, 'Tandoor'],
        ['Butter naan', 1, null, 'Main kitchen'],
      ]);
      // The other outlet starts its own count.
      const there = await order([{ itemId: tea }], {}, andheri);
      const res = await send('post', `/orders/${there.id}/send`, owner.cookie);
      expect(res.body.kots[0].dayNumber).toBe(1);
    });

    it('shows a station only its own items', async () => {
      const atBar = await board(cook, `?stationId=${bar}`);
      expect(atBar.tickets).toHaveLength(2);
      expect(atBar.tickets[0].items.map((i: any) => i.name)).toEqual([
        'Masala tea',
      ]);
      const atTandoor = await board(cook, `?stationId=${tandoor}`);
      expect(atTandoor.tickets.map((t: any) => t.number)).toEqual([1]);
      expect(atTandoor.tickets[0].items.map((i: any) => i.name)).toEqual([
        'Paneer tikka',
      ]);
    });

    it('keeps the board to people of the kitchen at this outlet', async () => {
      await get(`${kitchen()}/board`, waiter).expect(403);
      await get(`${kitchen()}/board`, elsewhere).expect(403);
      await get(`${kitchen()}/board`, other.cookie).expect(404);
      await get(`/kitchen/tickets/${ticket.id}`, other.cookie).expect(404);
      await act(ticket.id, 'accept', elsewhere).expect(403);
      await act(ticket.id, 'accept', waiter).expect(403);
      expect((await board(elsewhere, '', andheri)).tickets).toHaveLength(1);
    });

    it('accepts a ticket once, even when two people tap together', async () => {
      const [a, b] = await Promise.all([
        act(ticket.id, 'accept'),
        act(ticket.id, 'accept', manager),
      ]);
      expect([a.status, b.status].sort((x, y) => x - y)).toEqual([200, 409]);
      const done = a.status === 200 ? a : b;
      expect(done.body.status).toBe('accepted');
      expect(done.body.accepted.byName).toMatch(/Staff/);
      expect((a.status === 409 ? a : b).body.error.code).toBe('KOT_STATUS');
      expect((await orderOf(first.id)).status).toBe('confirmed');
    });

    it('marks the order preparing when cooking starts', async () => {
      const res = await act(ticket.id, 'start', cook, { stationId: tandoor });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('preparing');
      expect(res.body.items.map((i: any) => i.status)).toEqual([
        'accepted',
        'preparing',
        'accepted',
      ]);
      expect((await orderOf(first.id)).status).toBe('preparing');
    });

    it('marks one station ready without touching the others', async () => {
      const res = await act(ticket.id, 'ready', cook, { stationId: tandoor });
      expect(res.body.status).toBe('preparing');
      expect(res.body.items.map((i: any) => i.status)).toEqual([
        'accepted',
        'ready',
        'accepted',
      ]);
      // The tandoor has finished its part; the bar has not.
      expect((await board(cook, `?stationId=${tandoor}`)).tickets).toHaveLength(
        0,
      );
      expect((await board(cook, `?stationId=${bar}`)).tickets).toHaveLength(2);
      expect((await orderOf(first.id)).status).toBe('preparing');
    });

    it('lets a waiter serve only what is ready, and not the kitchen', async () => {
      const teaItem = ticket.items[0].id;
      const early = await act(ticket.id, 'serve', waiter, {
        itemIds: [teaItem],
      });
      expect(early.status).toBe(409);
      await act(ticket.id, 'serve', cook).expect(403);
      const waiting = await get(`${kitchen()}/ready`, waiter);
      expect(waiting.body.map((t: any) => t.number)).toEqual([1]);
      await get(`${kitchen()}/ready`, cook).expect(403);
    });

    it('takes back a "ready" given by mistake', async () => {
      const res = await act(ticket.id, 'reopen', cook, {
        itemIds: [ticket.items[1].id],
      });
      expect(res.status).toBe(200);
      expect(res.body.items[1]).toMatchObject({
        status: 'preparing',
        readyAt: null,
      });
    });

    it('makes the ticket ready when every item is, and the order with it', async () => {
      const res = await act(ticket.id, 'ready');
      expect(res.body.status).toBe('ready');
      expect(res.body.ready.at).toEqual(expect.any(String));
      const now = await board();
      expect(now.tickets.map((t: any) => t.number)).toEqual([2]);
      expect(now.ready.map((t: any) => t.number)).toEqual([1]);
      expect((await orderOf(first.id)).status).toBe('ready');
      const again = await act(ticket.id, 'ready');
      expect(again.status).toBe(409);
    });

    it('serves item by item, and the order is served when all of it is', async () => {
      const one = await act(ticket.id, 'serve', waiter, {
        itemIds: [ticket.items[0].id],
      });
      expect(one.body.status).toBe('ready');
      expect((await orderOf(first.id)).status).toBe('ready');
      const rest = await act(ticket.id, 'serve', cashier);
      expect(rest.body.status).toBe('served');
      expect(rest.body.served.byName).toBe('Staff cashier');
      const done = await orderOf(first.id);
      expect(done.status).toBe('served');
      expect(done.events.map((e: any) => e.type)).toEqual(
        expect.arrayContaining([
          'kitchen_accepted',
          'kitchen_ready',
          'kitchen_served',
        ]),
      );
      expect((await act(ticket.id, 'reopen')).status).toBe(409);
      expect((await get(`${kitchen()}/ready`, waiter)).body).toEqual([]);
    });

    it('closes the tickets when the counter moves the order on by hand', async () => {
      const o = await order([{ itemId: lassi }, { itemId: naan }]);
      await sendToKitchen(o.id);
      await send('post', `/orders/${o.id}/status`, waiter, {
        status: 'ready',
      }).expect(200);
      const after = await orderOf(o.id);
      expect(after.kots[0].status).toBe('ready');
      expect(
        (await board()).tickets.some((t: any) => t.order.id === o.id),
      ).toBe(false);
    });

    it('puts urgent orders first', async () => {
      const o = await order([{ itemId: tea }]);
      await sendToKitchen(o.id);
      await send('post', `/orders/${o.id}/priority`, waiter, {
        priority: 'urgent',
      });
      const now = await board();
      expect(now.tickets[0].order).toMatchObject({
        id: o.id,
        priority: 'urgent',
      });
    });

    it('counts paper copies and calls the second a duplicate', async () => {
      const a = await act(ticket.id, 'prints', waiter);
      expect(a.body).toEqual({ duplicate: false, printCount: 1 });
      const b = await act(ticket.id, 'prints', cook);
      expect(b.body).toEqual({ duplicate: true, printCount: 2 });
    });
  });

  describe('cancellations', () => {
    let o: any;
    let sent: any;

    it('strikes one cancelled item off its ticket and tells the kitchen', async () => {
      o = await order([{ itemId: paneer, quantity: 2 }, { itemId: naan }]);
      sent = await sendToKitchen(o.id);
      const kot = sent.kots[0];
      await act(kot.id, 'ready', cook, { stationId: tandoor });
      const res = await send(
        'delete',
        `/orders/${o.id}/items/${sent.items[0].id}`,
        manager,
        { reason: 'Guest left' },
      );
      expect(res.status).toBe(200);
      const now = await board();
      const live = now.tickets.find((t: any) => t.id === kot.id);
      expect(
        live.items.map((i: any) => [i.name, i.status, i.cancelReason]),
      ).toEqual([
        ['Paneer tikka', 'cancelled', 'Guest left'],
        ['Butter naan', 'new', null],
      ]);
      expect(now.cancellations).toHaveLength(1);
      expect(now.cancellations[0]).toMatchObject({
        kind: 'cancel',
        reason: 'Guest left',
        items: [{ name: 'Paneer tikka', quantity: 2, wasStatus: 'ready' }],
      });
      // Only the tandoor is told.
      expect(
        (await board(cook, `?stationId=${bar}`)).cancellations,
      ).toHaveLength(0);
      expect(
        (await board(cook, `?stationId=${tandoor}`)).cancellations,
      ).toHaveLength(1);
      const blocked = await act(kot.id, 'ready', cook, {
        itemIds: [live.items[0].id],
      });
      expect(blocked.status).toBe(409);
    });

    it('lets the kitchen confirm it saw it and say the food was made', async () => {
      const cancel = (await board()).cancellations[0];
      await act(cancel.id, 'seen', waiter).expect(403);
      const res = await act(cancel.id, 'seen', cook, { wasted: true });
      expect(res.status).toBe(200);
      expect(res.body.items[0]).toMatchObject({
        wasted: true,
        seenByName: 'Staff kitchen',
      });
      expect((await board()).cancellations).toHaveLength(0);
      expect(
        (await auditOf(owner.tenantId, 'kitchen.cancelled_food_wasted'))[0],
      ).toMatchObject({
        reason: 'Guest left',
        items: [{ name: 'Paneer tikka' }],
      });
    });

    it('counts a part cancellation without closing the line', async () => {
      const p = await order([{ itemId: tea, quantity: 3 }]);
      const s = await sendToKitchen(p.id);
      await send('patch', `/orders/${p.id}/items/${s.items[0].id}`, manager, {
        quantity: 1,
        reason: 'Fewer guests',
      }).expect(200);
      const live = (await board()).tickets.find(
        (t: any) => t.order.id === p.id,
      );
      expect(live.items[0]).toMatchObject({
        quantity: 3,
        cancelledQuantity: 2,
        status: 'new',
      });
    });

    it('cancels every open ticket of a cancelled order and keeps them', async () => {
      const kot = sent.kots[0];
      await send('post', `/orders/${o.id}/cancel`, manager, {
        reason: 'Walked out',
      }).expect(200);
      const now = await board();
      expect(now.tickets.some((t: any) => t.id === kot.id)).toBe(false);
      const kept = await get(`/kitchen/tickets/${kot.id}`, cook);
      expect(kept.body.status).toBe('cancelled');
      expect(kept.body.cancelledAt).toEqual(expect.any(String));
      const res = await act(kot.id, 'ready');
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('KOT_CANCELLED');
      expect(
        (await auditOf(owner.tenantId, 'order.cancelled')).at(-1),
      ).toMatchObject({
        reason: 'Walked out',
      });
    });
  });

  describe('history and timing', () => {
    it('lists finished and cancelled tickets with filters and search', async () => {
      const all = await get(`${kitchen()}/history`, cook);
      expect(all.status).toBe(200);
      expect(all.body.data.every((t: any) => t.kind === 'new')).toBe(true);
      const cancelled = await get(
        `${kitchen()}/history?status=cancelled`,
        cook,
      );
      expect(cancelled.body.data.length).toBeGreaterThanOrEqual(2);
      expect(
        cancelled.body.data.some((t: any) =>
          t.items.some((i: any) => i.cancelReason === 'Guest left'),
        ),
      ).toBe(true);
      const done = await get(`${kitchen()}/history?status=completed`, cook);
      expect(
        done.body.data.every((t: any) =>
          ['ready', 'served'].includes(t.status),
        ),
      ).toBe(true);
      const one = await get(`${kitchen()}/history?q=1`, cook);
      expect(one.body.data.some((t: any) => t.number === 1)).toBe(true);
      const atBar = await get(
        `${kitchen()}/history?stationId=${bar}&status=completed`,
        cook,
      );
      expect(
        atBar.body.data.every((t: any) =>
          t.items.every((i: any) => i.station.name === 'Bar'),
        ),
      ).toBe(true);
      const past = await get(`${kitchen()}/history?to=2020-01-01`, cook);
      expect(past.body.data).toEqual([]);
      await get(`${kitchen()}/history`, waiter).expect(403);
      await get(`${kitchen()}/history`, other.cookie).expect(404);
    });

    it('measures preparation time and leaves cancelled tickets out', async () => {
      // Ticket 1 took 25 minutes against the tandoor's 20.
      const kot = await platform.db
        .selectFrom('kots')
        .select(['id', 'created_at'])
        .where('outlet_id', '=', owner.mainId)
        .where('seq', '=', 1)
        .executeTakeFirstOrThrow();
      const at = (minutes: number) =>
        new Date(kot.created_at.getTime() + minutes * 60_000);
      await platform.db
        .updateTable('kot_items')
        .set({ preparing_at: at(5), ready_at: at(25) })
        .where('kot_id', '=', kot.id)
        .execute();
      await get(`${kitchen()}/performance`, cook).expect(403);
      const res = await get(`${kitchen()}/performance`, manager);
      expect(res.status).toBe(200);
      const late = res.body.lateTickets.find((t: any) => t.number === 1);
      expect(late).toMatchObject({ totalSeconds: 1500, targetMinutes: 20 });
      expect(res.body.summary.tickets).toBeGreaterThanOrEqual(2);
      expect(res.body.summary.late).toBeGreaterThanOrEqual(1);
      expect(res.body.byDay).toHaveLength(1);
      const names = res.body.byStation.map((s: any) => s.name);
      expect(names).toEqual(
        expect.arrayContaining(['Bar', 'Tandoor', 'Main kitchen']),
      );
      const atTandoor = await get(
        `${kitchen()}/performance?stationId=${tandoor}`,
        manager,
      );
      expect(atTandoor.body.byStation).toMatchObject([
        {
          name: 'Tandoor',
          avgWaitSeconds: 300,
          avgPrepSeconds: 1200,
          avgTotalSeconds: 1500,
        },
      ]);
      const bad = await get(
        `${kitchen()}/performance?from=2026-01-01&to=2026-12-01`,
        manager,
      );
      expect(bad.status).toBe(400);
      await get(`${kitchen()}/performance`, other.cookie).expect(404);
    });

    it('will not turn off a station that still has food to cook', async () => {
      const o = await order([{ itemId: tea }]);
      await sendToKitchen(o.id);
      const res = await send('patch', `/kitchen/stations/${bar}`, manager, {
        status: 'inactive',
      });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('STATION_BUSY');
    });

    it('leaves open tickets where they are when the mapping changes', async () => {
      await send('put', `${kitchen()}/routes`, manager, {
        categories: [{ categoryId: drinks, stationId: null }],
      }).expect(200);
      const before = (await board(cook, `?stationId=${bar}`)).tickets.length;
      expect(before).toBeGreaterThan(0);
      const o = await order([{ itemId: tea }]);
      const sent = await sendToKitchen(o.id);
      expect(sent.kots[0].items[0].station).toBe('Main kitchen');
      expect((await board(cook, `?stationId=${bar}`)).tickets).toHaveLength(
        before,
      );
    });
  });

  describe('live updates', () => {
    it('refuses a stream without a sign-in, or for another outlet', async () => {
      await http().get(`/api/v1/outlets/${owner.mainId}/stream`).expect(401);
      await get(`/outlets/${owner.mainId}/stream`, elsewhere).expect(403);
      await get(`/outlets/${owner.mainId}/stream`, other.cookie).expect(404);
    });

    it('tells the outlet, and only that outlet, when a ticket is made and when food is ready', async () => {
      const realtime = app.get(RealtimeService);
      const here: OutletEvent[] = [];
      const there: OutletEvent[] = [];
      const foreign: OutletEvent[] = [];
      const subs = [
        realtime
          .listen(owner.tenantId, owner.mainId)
          .subscribe((e) => here.push(e)),
        realtime
          .listen(owner.tenantId, andheri)
          .subscribe((e) => there.push(e)),
        realtime
          .listen(other.tenantId, other.mainId)
          .subscribe((e) => foreign.push(e)),
      ];
      const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
      const o = await order([{ itemId: paneer }], {});
      const failed = await send('post', `/orders/${o.id}/send`, cook);
      expect(failed.status).toBe(403);
      const sent = await sendToKitchen(o.id);
      await settle();
      const created = here.filter(
        (e) => e.topic === 'kot' && e.action === 'created',
      );
      // Sent once, heard once.
      expect(created).toHaveLength(1);
      expect(created[0]).toMatchObject({
        kotId: sent.kots[0].id,
        stationIds: [tandoor],
      });
      await act(sent.kots[0].id, 'ready').expect(200);
      await settle();
      expect(
        here.find((e) => e.topic === 'kot' && e.action === 'ready'),
      ).toMatchObject({
        orderNumber: o.number,
        items: ['Paneer tikka'],
      });
      expect(
        here.some((e) => e.topic === 'order' && e.status === 'ready'),
      ).toBe(true);
      expect(there).toEqual([]);
      expect(foreign).toEqual([]);
      subs.forEach((s) => s.unsubscribe());
    });
  });

  describe('permissions of a role', () => {
    it('lists every role with its built-in permissions', async () => {
      const res = await get('/roles', owner.cookie);
      expect(res.status).toBe(200);
      const waiterRole = res.body.roles.find((r: any) => r.role === 'waiter');
      expect(waiterRole).toMatchObject({
        editable: true,
        changed: false,
        permissions: ['orders.manage'],
      });
      expect(res.body.roles.find((r: any) => r.role === 'owner').editable).toBe(
        false,
      );
      await get('/roles', waiter).expect(403);
    });

    it('lets only the owner change a role, never the owner role or owner-only rights', async () => {
      await send('put', '/roles/waiter/permissions', manager, {
        permissions: ['orders.manage'],
      }).expect(403);
      await send('put', '/roles/owner/permissions', owner.cookie, {
        permissions: [],
      }).expect(400);
      const blocked = await send(
        'put',
        '/roles/manager/permissions',
        owner.cookie,
        {
          permissions: ['subscription.manage'],
        },
      );
      expect(blocked.status).toBe(400);
      const unknown = await send(
        'put',
        '/roles/waiter/permissions',
        owner.cookie,
        {
          permissions: ['fly.planes'],
        },
      );
      expect(unknown.status).toBe(400);
    });

    it('applies a change at once, in this restaurant only, and records it', async () => {
      await get(`${kitchen()}/board`, waiter).expect(403);
      const res = await send('put', '/roles/waiter/permissions', owner.cookie, {
        permissions: ['orders.manage', 'kitchen.use'],
      });
      expect(res.status).toBe(200);
      expect(
        res.body.roles.find((r: any) => r.role === 'waiter'),
      ).toMatchObject({
        changed: true,
        permissions: ['orders.manage', 'kitchen.use'],
      });
      // No new sign-in needed.
      await get(`${kitchen()}/board`, waiter).expect(200);
      expect((await get('/auth/me', waiter)).body.permissions).toEqual([
        'orders.manage',
        'kitchen.use',
      ]);
      expect(
        (await auditOf(owner.tenantId, 'role.permissions_updated'))[0],
      ).toMatchObject({ role: 'waiter', added: ['kitchen.use'], removed: [] });
      const theirs = await get('/roles', other.cookie);
      expect(
        theirs.body.roles.find((r: any) => r.role === 'waiter').changed,
      ).toBe(false);
    });

    it('takes a permission away and puts the built-in set back', async () => {
      await send('put', '/roles/cashier/permissions', owner.cookie, {
        permissions: ['dashboard.view', 'billing.use'],
      }).expect(200);
      const o = await order([{ itemId: tea }]);
      await send('post', `/orders/${o.id}/send`, cashier).expect(403);
      const reset = await send(
        'delete',
        '/roles/cashier/permissions',
        owner.cookie,
      );
      expect(
        reset.body.roles.find((r: any) => r.role === 'cashier').changed,
      ).toBe(false);
      await send('post', `/orders/${o.id}/send`, cashier).expect(200);
      await send('delete', '/roles/waiter/permissions', owner.cookie).expect(
        200,
      );
      await get(`${kitchen()}/board`, waiter).expect(403);
    });
  });
});
