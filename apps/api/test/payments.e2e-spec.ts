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
const email = (name: string) => `${name}-${RUN}@payments-test.example`;
const PASSWORD = 'blue kettle forty';
const NEW_PASSWORD = 'green ladder sixty';

describe('Billing: invoices, payments and the cash register (e2e)', () => {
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
      .where('email', 'like', `%-${RUN}@payments-test.example`)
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
  const fyNow = () => {
    const now = new Date(Date.now() + 5.5 * 3600 * 1000 - 4 * 3600 * 1000);
    const year = now.getUTCFullYear() % 100;
    const start = now.getUTCMonth() + 1 >= 4 ? year : year - 1;
    return `${String(start).padStart(2, '0')}${String(start + 1).padStart(2, '0')}`;
  };

  describe('issuing a bill', () => {
    let first: any;

    it('gives the bill its number and fixes the seller on it', async () => {
      const bill = await teaBill();
      const res = await send('post', `/bills/${bill.id}/finalise`, cashier);
      expect(res.status).toBe(200);
      first = res.body;
      expect(first).toMatchObject({
        status: 'finalised',
        invoiceNumber: `MAIN-${fyNow()}-000001`,
        documentType: 'tax_invoice',
        issuedByName: 'Staff cashier',
        payments: [],
      });
      expect(first.businessDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(first.seller).toMatchObject({
        restaurantName: 'Spice Garden',
        gstin: '27AAPFU0939F1ZV',
        footer: 'Thank you. Please visit again.',
      });
      expect(first.amounts).toMatchObject({ totalPaise: 4200, duePaise: 4200 });
      const [entry] = await auditOf(owner.tenantId, 'bill.issued');
      expect(entry).toMatchObject({
        billId: bill.id,
        invoiceNumber: first.invoiceNumber,
        totalPaise: 4200,
      });
    });

    it('returns the same bill when asked again, never a second number', async () => {
      const again = await send('post', `/bills/${first.id}/finalise`, cashier);
      expect(again.status).toBe(200);
      expect(again.body.invoiceNumber).toBe(first.invoiceNumber);
      expect(await auditOf(owner.tenantId, 'bill.issued')).toHaveLength(1);
    });

    it('locks an issued bill against every change', async () => {
      const line = first.lines[0].id;
      const tries = await Promise.all([
        add(first.id, { itemId: tea }),
        send('patch', `/bills/${first.id}/lines/${line}`, cashier, {
          quantity: 9,
        }),
        send('delete', `/bills/${first.id}/lines/${line}`, cashier, {}),
        send('put', `/bills/${first.id}/discount`, manager, {
          type: 'percent',
          value: 500,
          reason: 'Late',
        }),
        send('patch', `/bills/${first.id}`, cashier, { tableLabel: '9' }),
        send('put', `/bills/${first.id}/service-charge`, cashier, {
          apply: false,
          reason: 'Guest asked',
        }),
      ]);
      for (const res of tries) {
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('BILL_NOT_EDITABLE');
      }
      const same = await get(`/bills/${first.id}`, cashier);
      expect(same.body.amounts.totalPaise).toBe(4200);
    });

    it('does not issue an empty bill', async () => {
      const empty = await newBill();
      const res = await send('post', `/bills/${empty.id}/finalise`, cashier);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('BILL_EMPTY');
      expect(
        (await get(`/bills/${empty.id}`, cashier)).body.invoiceNumber,
      ).toBeNull();
    });

    it('numbers bills one after another even when issued at the same moment', async () => {
      const bills = await Promise.all(
        Array.from({ length: 6 }, () => teaBill(1)),
      );
      const issued = await Promise.all(
        bills.map((b) => send('post', `/bills/${b.id}/finalise`, cashier)),
      );
      const numbers = issued.map((r) => r.body.invoiceNumber as string).sort();
      expect(issued.every((r) => r.status === 200)).toBe(true);
      expect(numbers).toEqual(
        [2, 3, 4, 5, 6, 7].map(
          (n) => `MAIN-${fyNow()}-${String(n).padStart(6, '0')}`,
        ),
      );
    });

    it('keeps the bill as issued when the menu, the settings or the outlet change later', async () => {
      await send('patch', `/menu/items/${tea}`, owner.cookie, {
        pricePaise: 9900,
      }).expect(200);
      await send('patch', `/outlets/${owner.mainId}/settings`, owner.cookie, {
        serviceChargePercent: 10,
        billFooter: 'New footer',
      }).expect(200);
      const same = await get(`/bills/${first.id}`, cashier);
      expect(same.body.amounts).toMatchObject({
        serviceChargePaise: 0,
        totalPaise: 4200,
      });
      expect(same.body.lines[0].unitPricePaise).toBe(2000);
      expect(same.body.seller.footer).toBe('Thank you. Please visit again.');
      await send('patch', `/menu/items/${tea}`, owner.cookie, {
        pricePaise: 2000,
      }).expect(200);
      await send('patch', `/outlets/${owner.mainId}/settings`, owner.cookie, {
        serviceChargePercent: null,
        billFooter: null,
      }).expect(200);
    });

    it('issues a plain bill at an outlet without GST, with its own numbers', async () => {
      const bill = await newBill(owner.cookie, 'dine_in', andheri);
      await add(bill.id, { itemId: tea }, owner.cookie);
      const res = await send(
        'post',
        `/bills/${bill.id}/finalise`,
        owner.cookie,
      );
      expect(res.body).toMatchObject({
        invoiceNumber: `AND-${fyNow()}-000001`,
        documentType: 'bill',
        chargeTax: false,
      });
      expect(res.body.seller.gstin).toBeNull();
    });

    it('refuses to issue when another outlet would get the same number', async () => {
      await send('patch', `/outlets/${andheri}/settings`, owner.cookie, {
        billPrefix: 'MAIN',
      }).expect(200);
      const bill = await newBill(owner.cookie, 'dine_in', andheri);
      await add(bill.id, { itemId: tea }, owner.cookie);
      const res = await send(
        'post',
        `/bills/${bill.id}/finalise`,
        owner.cookie,
      );
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('BILL_PREFIX_CLASH');
      expect((await get(`/bills/${bill.id}`, owner.cookie)).body.status).toBe(
        'draft',
      );
      await send('patch', `/outlets/${andheri}/settings`, owner.cookie, {
        billPrefix: null,
      }).expect(200);
      // The number that could not be used was not lost.
      const ok = await send('post', `/bills/${bill.id}/finalise`, owner.cookie);
      expect(ok.body.invoiceNumber).toBe(`AND-${fyNow()}-000002`);
    });

    it('is for people who bill at that outlet', async () => {
      const bill = await teaBill();
      await send('post', `/bills/${bill.id}/finalise`, elsewhere).expect(403);
      await send('post', `/bills/${bill.id}/finalise`, waiter).expect(403);
      await send('post', `/bills/${bill.id}/finalise`, other.cookie).expect(
        404,
      );
    });
  });

  describe('the cash register', () => {
    it('starts closed, and cash cannot be taken until it is opened', async () => {
      const res = await get(register(), cashier);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ session: null, lastClosed: null });
      const bill = await teaBill();
      const cash = await pay(bill.id, { method: 'cash', tenderedPaise: 5000 });
      expect(cash.status).toBe(409);
      expect(cash.body.error.code).toBe('CASH_REGISTER_CLOSED');
      // Nothing happened to the bill: it was not even issued.
      expect((await get(`/bills/${bill.id}`, cashier)).body.status).toBe(
        'draft',
      );
      await send('post', register('/movements'), cashier, {
        type: 'in',
        amountPaise: 1000,
        reason: 'Change',
      }).expect(409);
      await send('post', register('/close'), cashier, {
        countedPaise: 0,
      }).expect(409);
    });

    it('opens once, with the cash in the drawer', async () => {
      const bad = await send('post', register('/open'), cashier, {
        openingPaise: -5,
      });
      expect(bad.status).toBe(400);
      const res = await send('post', register('/open'), cashier, {
        openingPaise: 200000,
      });
      expect(res.status).toBe(200);
      expect(res.body.session).toMatchObject({
        status: 'open',
        openingPaise: 200000,
        openedByName: 'Staff cashier',
        cashSalesPaise: 0,
        expectedPaise: 200000,
        movements: [],
        countedPaise: null,
      });
      const twice = await send('post', register('/open'), manager, {
        openingPaise: 0,
      });
      expect(twice.status).toBe(409);
      expect(twice.body.error.code).toBe('CASH_REGISTER_OPEN');
      expect(await auditOf(owner.tenantId, 'cash.register_opened')).toEqual([
        {
          outletId: owner.mainId,
          outletName: expect.any(String),
          openingPaise: 200000,
        },
      ]);
    });

    it('belongs to one outlet and to people who bill there', async () => {
      await get(register(), elsewhere).expect(403);
      await get(register(), waiter).expect(403);
      await get(register(), other.cookie).expect(404);
      expect(
        (await get(register('', owner.cookie, andheri), owner.cookie)).body
          .session,
      ).toBeNull();
    });
  });

  describe('paying a bill', () => {
    it('takes cash, works out the change and marks the bill paid', async () => {
      const bill = await teaBill(); // 42.00
      const res = await pay(bill.id, { method: 'cash', tenderedPaise: 5000 });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'paid',
        documentType: 'tax_invoice',
      });
      expect(res.body.invoiceNumber).toMatch(/^MAIN-\d{4}-\d{6}$/);
      expect(res.body.amounts).toMatchObject({
        totalPaise: 4200,
        paidPaise: 4200,
        duePaise: 0,
      });
      expect(res.body.payments).toEqual([
        {
          id: expect.any(String),
          method: 'cash',
          amountPaise: 4200,
          tenderedPaise: 5000,
          changePaise: 800,
          reference: null,
          cardLast4: null,
          createdAt: expect.any(String),
          createdByName: 'Staff cashier',
        },
      ]);
      const again = await pay(bill.id, { method: 'cash', tenderedPaise: 5000 });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('BILL_PAID');
      const audit = await auditOf(owner.tenantId, 'bill.payment_recorded');
      expect(audit.at(-1)).toMatchObject({
        billId: bill.id,
        method: 'cash',
        amountPaise: 4200,
        paidInFull: true,
      });
    });

    it('records the same request only once', async () => {
      const bill = await teaBill();
      const body = {
        idempotencyKey: key(),
        method: 'cash',
        tenderedPaise: 4200,
      };
      const [a, b, c] = await Promise.all([
        send('post', `/bills/${bill.id}/payments`, cashier, body),
        send('post', `/bills/${bill.id}/payments`, cashier, body),
        send('post', `/bills/${bill.id}/payments`, cashier, body),
      ]);
      for (const res of [a, b, c]) {
        expect(res.status).toBe(200);
        expect(res.body.payments).toHaveLength(1);
        expect(res.body.status).toBe('paid');
      }
      const later = await send(
        'post',
        `/bills/${bill.id}/payments`,
        cashier,
        body,
      );
      expect(later.status).toBe(200);
      expect(later.body.payments).toHaveLength(1);
      // The key of one bill cannot pay another.
      const other = await teaBill();
      const reused = await send(
        'post',
        `/bills/${other.id}/payments`,
        cashier,
        body,
      );
      expect(reused.status).toBe(409);
      expect(reused.body.error.code).toBe('PAYMENT_KEY_USED');
    });

    it('records UPI with its reference, which cannot be used twice at the outlet', async () => {
      const bill = await teaBill();
      const tooMuch = await pay(bill.id, { method: 'upi', amountPaise: 5000 });
      expect(tooMuch.status).toBe(400);
      expect(fieldsOf(tooMuch)).toEqual(['amountPaise']);
      const res = await pay(bill.id, {
        method: 'upi',
        amountPaise: 4200,
        reference: '434512345678',
      });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('paid');
      expect(res.body.payments[0]).toMatchObject({
        method: 'upi',
        amountPaise: 4200,
        tenderedPaise: null,
        changePaise: 0,
        reference: '434512345678',
      });
      const next = await teaBill();
      const dup = await pay(next.id, {
        method: 'upi',
        amountPaise: 4200,
        reference: '434512345678',
      });
      expect(dup.status).toBe(400);
      expect(dup.body.error.details[0]).toEqual({
        field: 'reference',
        message:
          'This reference number is already on another payment at this outlet.',
      });
      // The reference is optional.
      const none = await pay(next.id, { method: 'upi', amountPaise: 4200 });
      expect(none.body.status).toBe('paid');
    });

    it('records a card with the approval number and last four digits, never the card number', async () => {
      const bill = await teaBill();
      const number = await pay(bill.id, {
        method: 'card',
        amountPaise: 4200,
        reference: '4111111111111111',
      });
      expect(number.status).toBe(400);
      expect(number.body.error.details[0].message).toBe(
        'Enter the approval number from the card machine, never the card number.',
      );
      const digits = await pay(bill.id, {
        method: 'card',
        amountPaise: 4200,
        cardLast4: '41111',
      });
      expect(fieldsOf(digits)).toEqual(['cardLast4']);
      const res = await pay(bill.id, {
        method: 'card',
        amountPaise: 4200,
        reference: 'A1B2C3',
        cardLast4: '4242',
      });
      expect(res.body.status).toBe('paid');
      expect(res.body.payments[0]).toMatchObject({
        method: 'card',
        reference: 'A1B2C3',
        cardLast4: '4242',
      });
    });

    it('takes a bill in parts: partly paid until the parts add up', async () => {
      const bill = await teaBill(5); // 105.00
      const first = await pay(bill.id, { method: 'upi', amountPaise: 5000 });
      expect(first.body.status).toBe('partially_paid');
      expect(first.body.amounts).toMatchObject({
        paidPaise: 5000,
        duePaise: 5500,
      });
      const open = await get(`/outlets/${owner.mainId}/bills`, cashier);
      expect(open.body.find((b: any) => b.id === bill.id)).toMatchObject({
        status: 'partially_paid',
        duePaise: 5500,
      });
      const over = await pay(bill.id, { method: 'card', amountPaise: 5501 });
      expect(over.status).toBe(400);
      // Less cash than is due is a part payment of what was handed over.
      const some = await pay(bill.id, { method: 'cash', tenderedPaise: 2000 });
      expect(some.body.amounts.duePaise).toBe(3500);
      expect(some.body.payments.at(-1)).toMatchObject({
        amountPaise: 2000,
        changePaise: 0,
      });
      // Extra cash on the last part comes back as change.
      const last = await pay(bill.id, { method: 'cash', tenderedPaise: 5000 });
      expect(last.body.status).toBe('paid');
      expect(
        last.body.payments.map((p: any) => [
          p.method,
          p.amountPaise,
          p.changePaise,
        ]),
      ).toEqual([
        ['upi', 5000, 0],
        ['cash', 2000, 0],
        ['cash', 3500, 1500],
      ]);
      const gone = await get(`/outlets/${owner.mainId}/bills`, cashier);
      expect(gone.body.map((b: any) => b.id)).not.toContain(bill.id);
    });

    it('checks what is sent', async () => {
      const bill = await teaBill();
      const cases: [object, string][] = [
        [{ method: 'cash' }, 'tenderedPaise'],
        [{ method: 'upi' }, 'amountPaise'],
        [{ method: 'cheque', amountPaise: 100 }, 'method'],
        [{ method: 'upi', amountPaise: 0 }, 'amountPaise'],
        [{ method: 'upi', amountPaise: 10.5 }, 'amountPaise'],
        [{ method: 'upi', amountPaise: 100, cardLast4: '1234' }, 'cardLast4'],
        [
          { method: 'card', amountPaise: 100, tenderedPaise: 100 },
          'tenderedPaise',
        ],
        [
          { method: 'cash', tenderedPaise: 1000, amountPaise: 2000 },
          'tenderedPaise',
        ],
        [{ method: 'upi', amountPaise: 100, reference: 'a b' }, 'reference'],
      ];
      for (const [body, field] of cases) {
        const res = await pay(bill.id, body);
        expect([res.status, fieldsOf(res)]).toEqual([400, [field]]);
      }
      const noKey = await send('post', `/bills/${bill.id}/payments`, cashier, {
        method: 'upi',
        amountPaise: 100,
      });
      expect(fieldsOf(noKey)).toEqual(['idempotencyKey']);
      expect((await get(`/bills/${bill.id}`, cashier)).body.status).toBe(
        'draft',
      );
    });

    it('takes only the methods the outlet accepts', async () => {
      await send('patch', `/outlets/${owner.mainId}/settings`, owner.cookie, {
        paymentMethods: ['cash', 'upi'],
      }).expect(200);
      const bill = await teaBill();
      const res = await pay(bill.id, { method: 'card', amountPaise: 4200 });
      expect(res.status).toBe(400);
      expect(res.body.error.details[0]).toEqual({
        field: 'method',
        message: 'This outlet does not take card payments.',
      });
      await send('patch', `/outlets/${owner.mainId}/settings`, owner.cookie, {
        paymentMethods: null,
      }).expect(200);
    });

    it('cannot pay a cancelled bill, an empty bill or a bill of someone else', async () => {
      const cancelled = await teaBill();
      await send('post', `/bills/${cancelled.id}/cancel`, cashier, {
        reason: 'Guest left',
      }).expect(200);
      const res = await pay(cancelled.id, { method: 'upi', amountPaise: 4200 });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('BILL_CANCELLED');
      const empty = await newBill();
      const none = await pay(empty.id, { method: 'upi', amountPaise: 100 });
      expect(none.body.error.code).toBe('BILL_EMPTY');
      const bill = await teaBill();
      const body = { method: 'upi', amountPaise: 4200 };
      await pay(bill.id, body, elsewhere).expect(403);
      await pay(bill.id, body, waiter).expect(403);
      await pay(bill.id, body, other.cookie).expect(404);
    });

    it('marks a bill that comes to nothing as paid when it is issued', async () => {
      const bill = await teaBill(1);
      await send('put', `/bills/${bill.id}/discount`, manager, {
        type: 'percent',
        value: 10000,
        reason: 'On the house',
      }).expect(200);
      const res = await send('post', `/bills/${bill.id}/finalise`, cashier);
      expect(res.body).toMatchObject({ status: 'paid', payments: [] });
      expect(res.body.amounts.totalPaise).toBe(0);
    });
  });

  describe('counting the drawer', () => {
    it('adds cash sales and cash in, and takes cash out, with reasons', async () => {
      const before = (await get(register(), cashier)).body.session;
      // Cash taken so far: 42 + 42 + 20 + 35 = 139.00. Card and UPI are not in the drawer.
      expect(before.cashSalesPaise).toBe(13900);
      expect(before.expectedPaise).toBe(213900);
      expect(before.totals).toMatchObject({ cash: 13900, card: 4200 });
      expect(before.totals.upi).toBe(4200 + 4200 + 5000);

      const noReason = await send('post', register('/movements'), cashier, {
        type: 'out',
        amountPaise: 5000,
      });
      expect(fieldsOf(noReason)).toEqual(['reason']);
      const tooMuch = await send('post', register('/movements'), cashier, {
        type: 'out',
        amountPaise: 99999900,
        reason: 'Bank',
      });
      expect(tooMuch.status).toBe(400);
      expect(tooMuch.body.error.details[0].message).toBe(
        'There is not that much cash in the drawer.',
      );
      await send('post', register('/movements'), cashier, {
        type: 'in',
        amountPaise: 50000,
        reason: 'Change from the bank',
      }).expect(200);
      const out = await send('post', register('/movements'), cashier, {
        type: 'out',
        amountPaise: 12000,
        reason: 'Milk supplier',
      });
      expect(out.body.session).toMatchObject({
        cashInPaise: 50000,
        cashOutPaise: 12000,
        expectedPaise: 251900,
      });
      expect(
        out.body.session.movements.map((m: any) => [
          m.type,
          m.amountPaise,
          m.reason,
          m.createdByName,
        ]),
      ).toEqual([
        ['in', 50000, 'Change from the bank', 'Staff cashier'],
        ['out', 12000, 'Milk supplier', 'Staff cashier'],
      ]);
      expect(await auditOf(owner.tenantId, 'cash.taken_out')).toEqual([
        {
          outletId: owner.mainId,
          outletName: expect.any(String),
          amountPaise: 12000,
          reason: 'Milk supplier',
        },
      ]);
    });

    it('closes with a count, keeps the difference, and needs a note for one', async () => {
      const noNote = await send('post', register('/close'), cashier, {
        countedPaise: 251400,
      });
      expect(noNote.status).toBe(400);
      expect(fieldsOf(noNote)).toEqual(['note']);
      const res = await send('post', register('/close'), cashier, {
        countedPaise: 251400,
        note: 'Five rupees short',
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'closed',
        openingPaise: 200000,
        expectedPaise: 251900,
        countedPaise: 251400,
        differencePaise: -500,
        closeNote: 'Five rupees short',
        closedByName: 'Staff cashier',
      });
      expect(await auditOf(owner.tenantId, 'cash.register_closed')).toEqual([
        {
          outletId: owner.mainId,
          outletName: expect.any(String),
          expectedPaise: 251900,
          countedPaise: 251400,
          differencePaise: -500,
          note: 'Five rupees short',
        },
      ]);
      const now = (await get(register(), cashier)).body;
      expect(now.session).toBeNull();
      expect(now.lastClosed.countedPaise).toBe(251400);
      await send('post', register('/close'), cashier, {
        countedPaise: 0,
      }).expect(409);
    });

    it('shows closed sessions to managers and owners only', async () => {
      const res = await get(register('/sessions'), manager);
      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0]).toMatchObject({
        differencePaise: -500,
        status: 'closed',
      });
      await get(register('/sessions'), cashier).expect(403);
      await get(register('/sessions'), other.cookie).expect(404);
    });

    it('can be opened again, and a matching count needs no note', async () => {
      await send('post', register('/open'), cashier, {
        openingPaise: 251400,
      }).expect(200);
      const bill = await teaBill();
      await pay(bill.id, { method: 'cash', tenderedPaise: 4200 }).expect(200);
      const res = await send('post', register('/close'), manager, {
        countedPaise: 255600,
      });
      expect(res.body).toMatchObject({ differencePaise: 0, closeNote: null });
      // The first session did not change.
      const history = (await get(register('/sessions'), owner.cookie)).body;
      expect(history.map((s: any) => s.expectedPaise)).toEqual([
        255600, 251900,
      ]);
    });
  });
});
