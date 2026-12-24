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
import { MenuModule } from '../src/menu/menu.module.js';
import { OutletsModule } from '../src/outlets/outlets.module.js';
import { StaffModule } from '../src/staff/staff.module.js';

const RUN = randomUUID().slice(0, 8);
const email = (name: string) => `${name}-${RUN}@history-test.example`;
const PASSWORD = 'blue kettle forty';
const NEW_PASSWORD = 'green ladder sixty';

describe('Billing: refunds, cancellation and history (e2e)', () => {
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
      .where('email', 'like', `%-${RUN}@history-test.example`)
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
    await send('put', `/menu/items/${pbm}/variants`, owner.cookie, {
      variants: [
        { name: 'Half', pricePaise: 14900 },
        { name: 'Full', pricePaise: 24900 },
      ],
    });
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
  const fieldsOf = (res: request.Response) =>
    res.body.error.details.map((d: any) => d.field);

  const key = () => randomUUID();
  const pay = (billId: string, body: object, cookie = cashier) =>
    send('post', `/bills/${billId}/payments`, cookie, {
      idempotencyKey: key(),
      ...body,
    });
  const register = (path = '', cookie = cashier, outletId = owner.mainId) =>
    `/outlets/${outletId}/cash-register${path}`;
  const teaBill = async (quantity = 2, orderType = 'dine_in') => {
    const bill = await newBill(cashier, orderType);
    const res = await add(bill.id, { itemId: tea, quantity });
    return res.body;
  };

  const refund = (billId: string, body: object, cookie = manager) =>
    send('post', `/bills/${billId}/refunds`, cookie, {
      idempotencyKey: key(),
      reason: 'Guest complaint',
      ...body,
    });
  const history = (query = '', cookie = cashier, outletId = owner.mainId) =>
    get(`/outlets/${outletId}/bills/history${query}`, cookie);
  const paidBill = async (quantity: number, payments: object[]) => {
    const bill = await teaBill(quantity);
    let last: any;
    for (const payment of payments) {
      last = await pay(bill.id, payment);
      expect(last.status).toBe(200);
    }
    return last.body;
  };

  beforeAll(async () => {
    await send('post', register('/open'), cashier, {
      openingPaise: 100000,
    }).expect(200);
  });

  describe('refunds', () => {
    let bill: any;

    it('gives money back as a new record and leaves the bill as it was', async () => {
      bill = await paidBill(5, [
        { method: 'upi', amountPaise: 5000, reference: 'UPI1000001' },
        { method: 'cash', tenderedPaise: 6000 },
      ]); // 105.00: 50 by UPI, 55 by cash
      expect(bill.refundable).toEqual({
        cash: 5500,
        card: 0,
        upi: 5000,
        online: 0,
      });
      const res = await refund(bill.id, { method: 'cash', amountPaise: 2000 });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('paid');
      expect(res.body.amounts).toMatchObject({
        totalPaise: 10500,
        paidPaise: 10500,
        refundedPaise: 2000,
        duePaise: 0,
      });
      expect(res.body.payments).toHaveLength(2);
      expect(res.body.refunds).toEqual([
        {
          id: expect.any(String),
          method: 'cash',
          amountPaise: 2000,
          reason: 'Guest complaint',
          items: [],
          createdAt: expect.any(String),
          createdByName: 'Staff manager',
        },
      ]);
      expect(res.body.refundable).toEqual({
        cash: 3500,
        card: 0,
        upi: 5000,
        online: 0,
      });
      expect(res.body.lines[0].quantity).toBe(5);
      const [entry] = await auditOf(owner.tenantId, 'bill.refunded');
      expect(entry).toMatchObject({
        billId: bill.id,
        invoiceNumber: bill.invoiceNumber,
        method: 'cash',
        amountPaise: 2000,
        reason: 'Guest complaint',
        full: false,
      });
    });

    it('takes cash refunds out of the drawer', async () => {
      const session = (await get(register(), cashier)).body.session;
      expect(session).toMatchObject({
        cashSalesPaise: 5500,
        cashRefundsPaise: 2000,
        expectedPaise: 103500,
      });
    });

    it('never gives back more than was paid, in total or by one method', async () => {
      const tooMuch = await refund(bill.id, {
        method: 'cash',
        amountPaise: 3501,
      });
      expect(tooMuch.status).toBe(400);
      expect(tooMuch.body.error.details[0]).toEqual({
        field: 'amountPaise',
        message: 'At most ₹35.00 can be refunded by cash.',
      });
      const notPaid = await refund(bill.id, {
        method: 'card',
        amountPaise: 100,
      });
      expect(notPaid.body.error.details[0]).toEqual({
        field: 'method',
        message: 'Nothing was paid by card on this bill.',
      });
      await refund(bill.id, { method: 'cash', amountPaise: 3500 }).expect(200);
      const used = await refund(bill.id, { method: 'cash', amountPaise: 100 });
      expect(used.body.error.details[0].message).toBe(
        'Everything paid by cash has already been refunded.',
      );
      const rest = await refund(bill.id, { method: 'upi', amountPaise: 5000 });
      expect(rest.body.amounts.refundedPaise).toBe(10500);
      expect(rest.body.refundable).toEqual({
        cash: 0,
        card: 0,
        upi: 0,
        online: 0,
      });
      const none = await refund(bill.id, { method: 'upi', amountPaise: 1 });
      expect(none.status).toBe(409);
      expect(none.body.error.code).toBe('NOTHING_TO_REFUND');
      expect(
        (await auditOf(owner.tenantId, 'bill.refunded')).at(-1),
      ).toMatchObject({ full: true });
    });

    it('works the amount out from the items given back', async () => {
      const b = await paidBill(4, [{ method: 'upi', amountPaise: 8400 }]); // 4 teas, 84.00
      const line = b.lines[0].id;
      const tooMany = await refund(b.id, {
        method: 'upi',
        items: [{ lineId: line, quantity: 5 }],
      });
      expect(tooMany.body.error.details[0]).toEqual({
        field: 'items',
        message: 'Only 4 × Masala tea is on the bill.',
      });
      const unknown = await refund(b.id, {
        method: 'upi',
        items: [{ lineId: randomUUID(), quantity: 1 }],
      });
      expect(fieldsOf(unknown)).toEqual(['items']);
      const res = await refund(b.id, {
        method: 'upi',
        items: [{ lineId: line, quantity: 1 }],
      });
      // One tea with its GST: 21.00.
      expect(res.body.refunds[0]).toMatchObject({
        amountPaise: 2100,
        items: [{ name: 'Masala tea', quantity: 1 }],
      });
    });

    it('needs a reason, a way and an amount', async () => {
      const b = await paidBill(1, [{ method: 'upi', amountPaise: 2100 }]);
      const cases: [object, string][] = [
        [{ method: 'upi', amountPaise: 100, reason: '' }, 'reason'],
        [{ method: 'upi' }, 'amountPaise'],
        [{ method: 'upi', amountPaise: 0 }, 'amountPaise'],
        [{ method: 'cheque', amountPaise: 100 }, 'method'],
      ];
      for (const [body, field] of cases) {
        const res = await refund(b.id, body);
        expect([res.status, fieldsOf(res)]).toEqual([400, [field]]);
      }
      const noKey = await send('post', `/bills/${b.id}/refunds`, manager, {
        method: 'upi',
        amountPaise: 100,
        reason: 'Complaint',
      });
      expect(fieldsOf(noKey)).toEqual(['idempotencyKey']);
    });

    it('records the same request only once', async () => {
      const b = await paidBill(1, [{ method: 'upi', amountPaise: 2100 }]);
      const body = {
        idempotencyKey: key(),
        method: 'upi',
        amountPaise: 1000,
        reason: 'Cold tea',
      };
      const results = await Promise.all(
        [1, 2, 3].map(() =>
          send('post', `/bills/${b.id}/refunds`, manager, body),
        ),
      );
      for (const res of results) {
        expect(res.status).toBe(200);
        expect(res.body.refunds).toHaveLength(1);
        expect(res.body.amounts.refundedPaise).toBe(1000);
      }
    });

    it('is for managers and owners, at their outlet', async () => {
      const b = await paidBill(1, [{ method: 'upi', amountPaise: 2100 }]);
      const body = { method: 'upi', amountPaise: 100 };
      await refund(b.id, body, cashier).expect(403);
      await refund(b.id, body, waiter).expect(403);
      await refund(b.id, body, other.cookie).expect(404);
      await refund(b.id, body, owner.cookie).expect(200);
    });

    it('does not refund what was never paid, or cash the drawer does not hold', async () => {
      const unpaid = await teaBill();
      await send('post', `/bills/${unpaid.id}/finalise`, cashier).expect(200);
      const res = await refund(unpaid.id, { method: 'cash', amountPaise: 100 });
      expect(res.status).toBe(409);
      expect(res.body.error.message).toBe(
        'Nothing has been paid on this bill.',
      );
      const big = await paidBill(60, [
        { method: 'cash', tenderedPaise: 200000 },
      ]); // 1260.00
      const drawer = (await get(register(), cashier)).body.session
        .expectedPaise;
      await send('post', register('/movements'), cashier, {
        type: 'out',
        amountPaise: drawer - 5000,
        reason: 'Bank deposit',
      }).expect(200);
      const short = await refund(big.id, {
        method: 'cash',
        amountPaise: 100000,
      });
      expect(short.status).toBe(409);
      expect(short.body.error).toMatchObject({
        code: 'NOT_ENOUGH_CASH',
        message: 'There is only ₹50.00 in the cash drawer.',
      });
    });
  });

  describe('cancelling an issued bill', () => {
    it('is done by a manager or owner, with a reason, and keeps the bill and its number', async () => {
      const bill = await teaBill();
      const issued = (await send('post', `/bills/${bill.id}/finalise`, cashier))
        .body;
      const byCashier = await send(
        'post',
        `/bills/${bill.id}/cancel`,
        cashier,
        {
          reason: 'Guest left',
        },
      );
      expect(byCashier.status).toBe(403);
      expect(byCashier.body.error.message).toBe(
        'Only a manager or owner can cancel a bill that has been issued.',
      );
      await send('post', `/bills/${bill.id}/cancel`, manager, {}).expect(400);
      const res = await send('post', `/bills/${bill.id}/cancel`, manager, {
        reason: 'Guest left without paying',
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'cancelled',
        invoiceNumber: issued.invoiceNumber,
        cancelReason: 'Guest left without paying',
        cancelledByName: 'Staff manager',
      });
      expect(res.body.lines).toHaveLength(1);
      expect(res.body.amounts.totalPaise).toBe(4200);
      // Cancelled is the end: it cannot be paid, changed or cancelled again.
      await pay(bill.id, { method: 'upi', amountPaise: 4200 }).expect(409);
      await add(bill.id, { itemId: tea }).expect(409);
      const again = await send('post', `/bills/${bill.id}/cancel`, manager, {
        reason: 'Twice',
      });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('BILL_CANCELLED');
      // The number is not given to another bill.
      const next = await teaBill();
      const nextIssued = (
        await send('post', `/bills/${next.id}/finalise`, cashier)
      ).body;
      expect(nextIssued.invoiceNumber).not.toBe(issued.invoiceNumber);
      expect(
        (await auditOf(owner.tenantId, 'bill.cancelled')).at(-1),
      ).toMatchObject({
        billId: bill.id,
        invoiceNumber: issued.invoiceNumber,
        reason: 'Guest left without paying',
      });
    });

    it('needs the payments refunded first', async () => {
      const bill = await paidBill(1, [{ method: 'upi', amountPaise: 2100 }]);
      const held = await send('post', `/bills/${bill.id}/cancel`, manager, {
        reason: 'Wrong table',
      });
      expect(held.status).toBe(409);
      expect(held.body.error).toMatchObject({
        code: 'BILL_HAS_PAYMENTS',
        message: 'This bill has payments. Refund them first, then cancel it.',
      });
      await refund(bill.id, { method: 'upi', amountPaise: 2100 }).expect(200);
      const res = await send('post', `/bills/${bill.id}/cancel`, manager, {
        reason: 'Wrong table',
      });
      expect(res.body.status).toBe('cancelled');
      expect(res.body.amounts).toMatchObject({
        paidPaise: 2100,
        refundedPaise: 2100,
      });
    });

    it('tells the story of a bill in order', async () => {
      const bill = await paidBill(1, [
        { method: 'upi', amountPaise: 2100, reference: 'UPI7770001' },
      ]);
      await refund(bill.id, {
        method: 'upi',
        amountPaise: 2100,
        reason: 'Wrong order',
      });
      const res = await send('post', `/bills/${bill.id}/cancel`, owner.cookie, {
        reason: 'Made by mistake',
      });
      expect(
        res.body.events.map((e: any) => [
          e.type,
          e.byName,
          e.detail,
          e.amountPaise,
        ]),
      ).toEqual([
        ['created', 'Staff cashier', null, null],
        ['issued', 'Staff cashier', bill.invoiceNumber, 2100],
        ['payment', 'Staff cashier', 'UPI · UPI7770001', 2100],
        ['refund', 'Staff manager', 'UPI · Wrong order', 2100],
        ['cancelled', 'Owner asha', 'Made by mistake', null],
      ]);
    });
  });

  describe('billing history', () => {
    it('lists every bill of the outlet, newest first, with paging', async () => {
      const res = await history('?pageSize=5');
      expect(res.status).toBe(200);
      expect(res.body.meta).toMatchObject({ page: 1, pageSize: 5 });
      expect(res.body.meta.total).toBeGreaterThan(10);
      expect(res.body.data).toHaveLength(5);
      const times = res.body.data.map((b: any) => b.at);
      expect(times).toEqual([...times].sort((a, b) => b.localeCompare(a)));
      expect(res.body.data[0]).toMatchObject({
        status: 'cancelled',
        cashierName: 'Staff cashier',
        methods: ['upi'],
        paidPaise: 2100,
        refundedPaise: 2100,
        cancelReason: 'Made by mistake',
        itemCount: 1,
      });
      const second = await history('?pageSize=5&page=2');
      expect(second.body.data.map((b: any) => b.id)).not.toContain(
        res.body.data[0].id,
      );
    });

    it('filters by status', async () => {
      const count = async (status: string) => {
        const res = await history(`?status=${status}&pageSize=100`);
        expect(res.status).toBe(200);
        return res.body.data as any[];
      };
      const cancelled = await count('cancelled');
      expect(cancelled).toHaveLength(3);
      expect(cancelled.every((b) => b.status === 'cancelled')).toBe(true);
      const refunded = await count('refunded');
      expect(refunded.every((b) => b.refundedPaise > 0)).toBe(true);
      expect(refunded.length).toBeGreaterThanOrEqual(6);
      const paid = await count('paid');
      expect(
        paid.every((b) => b.status === 'paid' && b.refundedPaise === 0),
      ).toBe(true);
      const unpaid = await count('unpaid');
      expect(unpaid.every((b) => b.status === 'finalised')).toBe(true);
      expect(unpaid).toHaveLength(2);
      expect(await count('part_paid')).toEqual([]);
      expect((await history('?status=nonsense')).status).toBe(400);
    });

    it('filters by payment method, cashier and bill number', async () => {
      const cash = (await history('?method=cash&pageSize=100')).body.data;
      expect(cash.length).toBe(2);
      expect(cash.every((b: any) => b.methods.includes('cash'))).toBe(true);
      const people = (
        await get(`/outlets/${owner.mainId}/bills/cashiers`, cashier)
      ).body;
      expect(people.map((p: any) => p.name)).toEqual(['Staff cashier']);
      const mine = await history(`?cashierId=${people[0].id}&pageSize=1`);
      expect(mine.body.meta.total).toBeGreaterThan(10);
      const nobody = await history(`?cashierId=${randomUUID()}`);
      expect(nobody.body.data).toEqual([]);
      const all = (await history('?pageSize=100')).body.data;
      const number = all.find((b: any) => b.invoiceNumber)
        .invoiceNumber as string;
      const found = await history(`?q=${number.toLowerCase()}`);
      expect(found.body.data.map((b: any) => b.invoiceNumber)).toEqual([
        number,
      ]);
      const part = await history(`?q=${number.slice(-4)}`);
      expect(part.body.data.map((b: any) => b.invoiceNumber)).toContain(number);
      expect((await history('?q=NOPE-0000')).body.data).toEqual([]);
      // A search with % or _ is text, not a pattern.
      expect((await history('?q=%25')).body.data).toEqual([]);
    });

    it('filters by business day', async () => {
      const today = (await history('?pageSize=1')).body.data[0].at.slice(0, 10);
      const d = new Date(Date.now() + 1.5 * 3600 * 1000); // 05:30 offset less the 04:00 day start
      const day = d.toISOString().slice(0, 10);
      const on = await history(`?from=${day}&to=${day}&pageSize=1`);
      expect(on.body.meta.total).toBeGreaterThan(10);
      const before = await history(`?to=2020-01-01`);
      expect(before.body.data).toEqual([]);
      const after = await history(`?from=2099-01-01`);
      expect(after.body.data).toEqual([]);
      expect((await history('?from=2026-13-40')).status).toBe(400);
      const wrongOrder = await history('?from=2026-12-18&to=2026-12-01');
      expect(fieldsOf(wrongOrder)).toEqual(['to']);
      expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('is read only and belongs to the outlet', async () => {
      await history('', elsewhere).expect(403);
      await history('', waiter).expect(403);
      await history('', other.cookie).expect(404);
      expect((await history('', owner.cookie, andheri)).body.data).toEqual([]);
      const bill = (await history('?status=paid&pageSize=1')).body.data[0];
      await send('delete', `/bills/${bill.id}`, owner.cookie).expect(404);
      const detail = await get(`/bills/${bill.id}`, cashier);
      expect(detail.body.amounts.totalPaise).toBe(bill.totalPaise);
    });
  });
});
