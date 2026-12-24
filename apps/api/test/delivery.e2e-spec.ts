import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp, initApp } from '../src/configure-app.js';
import { PlatformDbService } from '../src/database/platform-db.service.js';
import {
  DELIVERY_PLATFORMS,
  type DeliveryPlatform,
  type DemoDeliveryPlatform,
  type ExternalOrder,
} from '../src/delivery/platforms.js';
import { IntegrationMessagesService } from '../src/integrations/messages.service.js';
import { JsonLogger } from '../src/logging/json-logger.js';

const RUN = randomUUID().slice(0, 8);
const API = '/api/v1';
const PASSWORD = 'blue kettle forty';
const email = (name: string) => `${name}-${RUN}@delivery-test.example`;
const mobile = () => `9${String(randomInt(100_000_000, 999_999_999))}`;
const RESTAURANT = `demo-rest-${RUN}`;
const SECRET = `delivery-secret-${RUN}`;

describe('Orders from delivery apps (e2e)', () => {
  let app: INestApplication<App>;
  let platform: PlatformDbService;
  let queue: IntegrationMessagesService;
  let demo: DemoDeliveryPlatform;
  const http = () => request(app.getHttpServer());
  const cookieOf = (res: request.Response) =>
    (res.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
  const as = (cookie: string) => ({
    get: (path: string) =>
      http()
        .get(API + path)
        .set('Cookie', cookie),
    post: (path: string, body: object = {}) =>
      http()
        .post(API + path)
        .set('Cookie', cookie)
        .send(body),
    put: (path: string, body: object) =>
      http()
        .put(API + path)
        .set('Cookie', cookie)
        .send(body),
  });
  const signup = async (key: string) => {
    const res = await http()
      .post(`${API}/auth/signup`)
      .send({
        restaurantName: `Delivery ${key} ${RUN}`,
        name: `Owner ${key}`,
        email: email(key),
        password: PASSWORD,
      });
    expect(res.status).toBe(201);
    return {
      cookie: cookieOf(res),
      tenantId: res.body.tenant.id as string,
      outletId: res.body.outlets[0].id as string,
    };
  };
  const staff = async (owner: string, role: string) => {
    const number = mobile();
    const created = await as(owner).post('/staff', {
      name: `Staff ${role}`,
      role,
      mobile: number,
    });
    const login = await http()
      .post(`${API}/auth/login`)
      .send({ identifier: number, password: created.body.temporaryPassword });
    const cookie = cookieOf(login);
    await as(cookie).post('/auth/change-password', {
      currentPassword: created.body.temporaryPassword,
      newPassword: 'green ladder sixty',
    });
    return cookie;
  };

  let spice: Awaited<ReturnType<typeof signup>>;
  let tandoor: Awaited<ReturnType<typeof signup>>;
  let cashier = '';
  let tea = '';

  const orderOf = (
    platformOrderId: string,
    items: ExternalOrder['items'],
  ): ExternalOrder => ({
    platformOrderId,
    customerName: 'Riya Kapoor',
    deliveryAddress: '4 Lake Road',
    note: 'Ring the bell',
    items,
    amounts: {
      subtotalPaise: 70000,
      discountPaise: 5000,
      taxPaise: 3250,
      chargesPaise: 2000,
      totalPaise: 70250,
    },
  });
  const teaAnd = (...more: ExternalOrder['items']) => [
    {
      platformItemId: 'app-tea',
      name: 'masala TEA',
      quantity: 2,
      unitPricePaise: 22000,
    },
    ...more,
  ];
  const wrap = {
    platformItemId: 'app-wrap',
    name: 'Mystery Wrap',
    quantity: 1,
    unitPricePaise: 26000,
  };
  const deliver = (
    message: { rawBody: string; signature?: string },
    app_ = 'demo_delivery',
  ) => {
    const req = http()
      .post(`${API}/delivery/${app_}/webhook`)
      .set('Content-Type', 'application/json');
    if (message.signature) req.set('x-delivery-signature', message.signature);
    return req.send(message.rawBody);
  };
  const place = (order: ExternalOrder, id?: string) =>
    deliver(
      demo.message(RESTAURANT, SECRET, { id, type: 'order.placed', order }),
    );
  const live = async () =>
    (await as(cashier).get(`/outlets/${spice.outletId}/orders`)).body as {
      id: string;
      status: string;
      orderType: string;
      source: { key: string; name: string; ref: string } | null;
    }[];
  const fromApp = async (ref: string) =>
    (await live()).find((order) => order.source?.ref === ref);
  const details = async (orderId: string) =>
    (await as(cashier).get(`/orders/${orderId}/delivery`)).body.data;
  /** Lets the queue send what was written down just now. */
  const drain = async () => {
    for (let i = 0; i < 6; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      await queue.work();
    }
  };
  const told = (ref: string) =>
    demo.told.filter((t) => t.platformOrderId === ref).map((t) => t.status);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({
      logger: new JsonLogger({ write: () => undefined }),
      rawBody: true,
    });
    configureApp(app);
    await initApp(app);
    platform = app.get(PlatformDbService);
    queue = app.get(IntegrationMessagesService);
    demo = (app.get(DELIVERY_PLATFORMS) as DeliveryPlatform[]).find(
      (p) => p.key === 'demo_delivery',
    ) as DemoDeliveryPlatform;
    spice = await signup('Spice');
    tandoor = await signup('Tandoor');
    cashier = await staff(spice.cookie, 'cashier');
    const category = await as(spice.cookie).post('/menu/categories', {
      name: 'Drinks',
    });
    tea = (
      await as(spice.cookie).post('/menu/items', {
        name: 'Masala tea',
        categoryId: category.body.id,
        foodType: 'veg',
        pricePaise: 20000,
      })
    ).body.id;
    const saved = await as(spice.cookie).put('/integrations/credentials', {
      provider: 'demo_delivery',
      outletId: spice.outletId,
      values: { restaurantId: RESTAURANT, webhookSecret: SECRET },
    });
    expect(saved.status).toBe(200);
  });

  afterAll(async () => {
    const ids = [spice?.tenantId, tandoor?.tenantId].filter(Boolean);
    if (ids.length > 0)
      await platform.db.deleteFrom('tenants').where('id', 'in', ids).execute();
    await app.close();
  });

  it('turns an order from the app into a delivery order in the kitchen, with its source shown', async () => {
    const res = await place(orderOf(`A-${RUN}-1`, teaAnd(wrap)));
    expect(res.status).toBe(200);
    expect(res.body.outcome).toBe('created');
    const order = await fromApp(`A-${RUN}-1`);
    expect(order).toMatchObject({
      orderType: 'delivery',
      status: 'confirmed',
      source: { key: 'demo_delivery', name: 'Demo delivery app' },
    });
    const full = (await as(cashier).get(`/orders/${order!.id}`)).body;
    expect(full.customerName).toBe('Riya Kapoor');
    expect(full.deliveryAddress).toBe('4 Lake Road');
    expect(full.items).toHaveLength(1);
    expect(full.items[0]).toMatchObject({ name: 'Masala tea', quantity: 2 });
    // The item the menu does not have is not lost: staff see it on the order.
    expect(full.notes).toContain('NOT ON THE MENU: 1 × Mystery Wrap');
    expect(full.notes).toContain('Ring the bell');
    expect(full.kots).toHaveLength(1);
    const board = await as(spice.cookie).get(
      `/outlets/${spice.outletId}/kitchen/board`,
    );
    expect(JSON.stringify(board.body)).toContain(
      '"source":"Demo delivery app"',
    );
    const row = await platform.db
      .selectFrom('orders')
      .select(['tenant_id', 'outlet_id'])
      .where('id', '=', order!.id)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({
      tenant_id: spice.tenantId,
      outlet_id: spice.outletId,
    });
  });

  it("keeps the app's prices and totals exactly as received, and flags the unmatched item", async () => {
    const order = await fromApp(`A-${RUN}-1`);
    const sent = await details(order!.id);
    expect(sent).toMatchObject({
      platformName: 'Demo delivery app',
      platformOrderId: `A-${RUN}-1`,
      status: 'received',
      needsAttention: true,
      amounts: {
        subtotalPaise: 70000,
        discountPaise: 5000,
        taxPaise: 3250,
        chargesPaise: 2000,
        totalPaise: 70250,
      },
    });
    expect(sent.attentionNote).toContain('One item is not matched');
    expect(sent.items).toEqual([
      expect.objectContaining({
        name: 'masala TEA',
        unitPricePaise: 22000,
        matched: true,
      }),
      expect.objectContaining({
        name: 'Mystery Wrap',
        unitPricePaise: 26000,
        matched: false,
      }),
    ]);
    const waiting = await as(cashier).get(
      `/outlets/${spice.outletId}/delivery-orders?attention=true`,
    );
    expect(waiting.body.data).toHaveLength(1);
    const seen = await as(cashier).post(
      `/delivery-orders/${waiting.body.data[0].id}/seen`,
    );
    expect(seen.body.needsAttention).toBe(false);
    expect(
      (
        await as(tandoor.cookie).post(
          `/delivery-orders/${waiting.body.data[0].id}/seen`,
        )
      ).status,
    ).toBe(404);
  });

  it('never makes a second order from the same order or the same message', async () => {
    const order = orderOf(`A-${RUN}-2`, teaAnd());
    const id = `evt-${RUN}-2`;
    const results = await Promise.all([
      place(order, id),
      place(order, id),
      place(order, id),
    ]);
    expect(
      results
        .map((r) => r.body.outcome as string)
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual(['created', 'duplicate', 'duplicate']);
    // The app syncs again under a new message id.
    expect((await place(order)).body.outcome).toBe('duplicate');
    const mine = (await live()).filter((o) => o.source?.ref === `A-${RUN}-2`);
    expect(mine).toHaveLength(1);
  });

  it('rejects a message that fails its check, and one for a restaurant it does not know', async () => {
    const order = orderOf(`A-${RUN}-bad`, teaAnd());
    const forged = demo.message(RESTAURANT, 'not-the-secret', {
      type: 'order.placed',
      order,
    });
    expect((await deliver(forged)).status).toBe(401);
    expect((await deliver({ rawBody: forged.rawBody })).status).toBe(401);
    expect(await fromApp(`A-${RUN}-bad`)).toBeUndefined();
    const logged = await platform.db
      .selectFrom('integration_messages')
      .select('id')
      .where('tenant_id', '=', spice.tenantId)
      .where('kind', '=', 'delivery.message')
      .execute();
    expect(logged.length).toBeGreaterThanOrEqual(2);
    const elsewhere = demo.message('nobody-has-this-id', SECRET, {
      type: 'order.placed',
      order,
    });
    const res = await deliver(elsewhere);
    expect(res.status).toBe(200);
    expect(res.body.outcome).toBe('unknown');
    expect((await deliver(elsewhere, 'swiggy')).status).toBe(404);
    // Nothing reached the other restaurant.
    const theirs = await as(tandoor.cookie).get(
      `/outlets/${tandoor.outletId}/orders`,
    );
    expect(theirs.body).toHaveLength(0);
  });

  it('tells the app when the order is accepted and ready, and tries again when the app is down', async () => {
    const ref = `A-${RUN}-1`;
    await drain();
    expect(told(ref)).toEqual(['accepted']);
    const order = await fromApp(ref);
    demo.down = true;
    const ready = await as(cashier).post(`/orders/${order!.id}/status`, {
      status: 'ready',
    });
    expect(ready.status).toBe(200);
    await drain();
    expect(told(ref)).toEqual(['accepted']);
    const failed = await platform.db
      .selectFrom('integration_messages')
      .select(['id', 'status', 'error'])
      .where('subject_id', '=', order!.id)
      .where('status', '=', 'failed')
      .execute();
    expect(failed).toHaveLength(1);
    expect(failed[0].error).toContain('did not answer');
    demo.down = false;
    const again = await as(spice.cookie).post(
      `/integrations/messages/${failed[0].id}/retry`,
    );
    expect(again.status).toBe(200);
    await drain();
    expect(told(ref)).toEqual(['accepted', 'ready']);
  });

  it('makes no bill for an order paid on the app, and lets it be completed', async () => {
    const order = await fromApp(`A-${RUN}-1`);
    const bill = await as(cashier).post(`/orders/${order!.id}/bill`);
    expect(bill.status).toBe(409);
    expect(bill.body.error.code).toBe('ORDER_PAID_ON_APP');
    const done = await as(cashier).post(`/orders/${order!.id}/status`, {
      status: 'completed',
    });
    expect(done.status).toBe(200);
    expect(done.body.status).toBe('completed');
  });

  it('cancels the order here when the app cancels it, alerts staff, and does not echo it back', async () => {
    const ref = `A-${RUN}-2`;
    const order = await fromApp(ref);
    const cancelled = await deliver(
      demo.message(RESTAURANT, SECRET, {
        type: 'order.cancelled',
        reason: 'Customer changed their mind',
        order: orderOf(ref, []),
      }),
    );
    expect(cancelled.body.outcome).toBe('cancelled');
    const after = (await as(cashier).get(`/orders/${order!.id}`)).body;
    expect(after.status).toBe('cancelled');
    const sent = await details(order!.id);
    expect(sent).toMatchObject({
      status: 'cancelled',
      needsAttention: true,
      cancelReason: 'Customer changed their mind',
    });
    expect(sent.attentionNote).toContain('Stop preparing it');
    await drain();
    expect(told(ref)).not.toContain('cancelled');
  });

  it('tells the app when staff cancel, and flags a change made on the app', async () => {
    const ref = `A-${RUN}-3`;
    await place(orderOf(ref, teaAnd()));
    await drain();
    const order = await fromApp(ref);
    const changed = await deliver(
      demo.message(RESTAURANT, SECRET, {
        type: 'order.updated',
        order: orderOf(ref, teaAnd(wrap)),
      }),
    );
    expect(changed.body.outcome).toBe('updated');
    const sent = await details(order!.id);
    expect(sent.needsAttention).toBe(true);
    expect(sent.attentionNote).toContain('changed this order');
    expect(sent.items).toHaveLength(2);
    const gone = await as(spice.cookie).post(`/orders/${order!.id}/cancel`, {
      reason: 'Out of milk',
    });
    expect(gone.status).toBe(200);
    await drain();
    expect(told(ref)).toEqual(['accepted', 'cancelled']);
  });

  it('adds an item by itself once a person has matched it to the menu', async () => {
    const links = await as(spice.cookie).get('/delivery/item-links');
    expect(links.status).toBe(200);
    const unmatched = links.body.data[0];
    expect(unmatched).toMatchObject({
      name: 'Mystery Wrap',
      itemId: null,
      platformName: 'Demo delivery app',
    });
    expect((await as(cashier).get('/delivery/item-links')).status).toBe(403);
    const wrong = await as(spice.cookie).put(
      `/delivery/item-links/${unmatched.id}`,
      { itemId: randomUUID() },
    );
    expect(wrong.status).toBe(400);
    const linked = await as(spice.cookie).put(
      `/delivery/item-links/${unmatched.id}`,
      { itemId: tea },
    );
    expect(linked.body).toMatchObject({ itemId: tea, itemName: 'Masala tea' });
    const ref = `A-${RUN}-4`;
    await place(orderOf(ref, [wrap]));
    const order = await fromApp(ref);
    const sent = await details(order!.id);
    expect(sent.needsAttention).toBe(false);
    expect(sent.items[0].matched).toBe(true);
    const full = (await as(cashier).get(`/orders/${order!.id}`)).body;
    expect(full.items[0]).toMatchObject({ name: 'Masala tea', quantity: 1 });
  });

  it('can send itself a test order from the demo app', async () => {
    const res = await as(spice.cookie).post(
      `/outlets/${spice.outletId}/delivery-orders/demo`,
    );
    expect(res.status).toBe(200);
    expect(res.body.result).toBe('created');
    const order = await fromApp(res.body.platformOrderId);
    expect(order?.status).toBe('confirmed');
    const sent = await details(order!.id);
    expect(sent.needsAttention).toBe(true);
    const cancel = await as(spice.cookie).post(
      `/delivery-orders/${sent.id}/demo-cancel`,
    );
    expect(cancel.body.result).toBe('cancelled');
    const none = await as(tandoor.cookie).post(
      `/outlets/${tandoor.outletId}/delivery-orders/demo`,
    );
    expect(none.status).toBe(409);
  });
});
