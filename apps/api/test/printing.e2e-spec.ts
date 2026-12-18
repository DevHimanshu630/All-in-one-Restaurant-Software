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
const email = (name: string) => `${name}-${RUN}@printing-test.example`;
const PASSWORD = 'blue kettle forty';
const NEW_PASSWORD = 'green ladder sixty';

describe('Billing: printing and printers (e2e)', () => {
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
      .where('email', 'like', `%-${RUN}@printing-test.example`)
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
  const teaBill = async (quantity = 2, orderType = 'dine_in') => {
    const bill = await newBill(cashier, orderType);
    const res = await add(bill.id, { itemId: tea, quantity });
    return res.body;
  };

  const printers = (outletId = owner.mainId) => `/outlets/${outletId}/printers`;
  const addPrinter = (
    body: object,
    cookie = manager,
    outletId = owner.mainId,
  ) => send('post', printers(outletId), cookie, body);
  const print = (billId: string, cookie = cashier) =>
    send('post', `/bills/${billId}/prints`, cookie);

  describe('printers', () => {
    let counter: any;
    let kitchen: any;
    let second: any;

    it('starts with none, and receipts use 80 mm paper', async () => {
      expect((await get(printers(), cashier)).body).toEqual([]);
      const setup = await get(`/outlets/${owner.mainId}/bills/setup`, cashier);
      expect(setup.body).toMatchObject({
        receiptPaper: '80mm',
        printAfterPayment: false,
      });
    });

    it('adds a printer; the first for a purpose is the default', async () => {
      const res = await addPrinter({
        name: ' Counter printer ',
        purpose: 'receipt',
        paperWidth: '58mm',
      });
      expect(res.status).toBe(201);
      counter = res.body;
      expect(counter).toEqual({
        id: expect.any(String),
        outletId: owner.mainId,
        name: 'Counter printer',
        purpose: 'receipt',
        paperWidth: '58mm',
        isDefault: true,
        status: 'active',
      });
      kitchen = (
        await addPrinter({
          name: 'Kitchen',
          purpose: 'kitchen',
          paperWidth: '80mm',
        })
      ).body;
      expect(kitchen.isDefault).toBe(true);
      second = (
        await addPrinter({
          name: 'Office A4',
          purpose: 'receipt',
          paperWidth: 'a4',
        })
      ).body;
      expect(second.isDefault).toBe(false);
      const setup = await get(`/outlets/${owner.mainId}/bills/setup`, cashier);
      expect(setup.body.receiptPaper).toBe('58mm');
      expect(await auditOf(owner.tenantId, 'printer.added')).toHaveLength(3);
    });

    it('checks the name, the purpose and the paper', async () => {
      const cases: [object, string][] = [
        [{ name: 'X', purpose: 'receipt', paperWidth: '80mm' }, 'name'],
        [{ name: 'Bar', purpose: 'bar', paperWidth: '80mm' }, 'purpose'],
        [
          { name: 'Bar', purpose: 'receipt', paperWidth: '100mm' },
          'paperWidth',
        ],
        [
          { name: 'counter PRINTER', purpose: 'receipt', paperWidth: '80mm' },
          'name',
        ],
      ];
      for (const [body, field] of cases) {
        const res = await addPrinter(body);
        expect([res.status, fieldsOf(res)]).toEqual([400, [field]]);
      }
      const dup = await addPrinter({
        name: 'counter PRINTER',
        purpose: 'receipt',
        paperWidth: '80mm',
      });
      expect(dup.body.error.details[0].message).toBe(
        'This outlet already has a printer with this name.',
      );
    });

    it('keeps one default per purpose', async () => {
      const res = await send('patch', `/printers/${second.id}`, manager, {
        isDefault: true,
      });
      expect(res.body.isDefault).toBe(true);
      const list = (await get(printers(), cashier)).body;
      expect(
        list.filter((p: any) => p.purpose === 'receipt' && p.isDefault),
      ).toHaveLength(1);
      expect(list.find((p: any) => p.id === counter.id).isDefault).toBe(false);
      expect(list.find((p: any) => p.id === kitchen.id).isDefault).toBe(true);
      expect(
        (await get(`/outlets/${owner.mainId}/bills/setup`, cashier)).body
          .receiptPaper,
      ).toBe('a4');
    });

    it('stops using a printer that is switched off, and the next one takes over', async () => {
      const off = await send('patch', `/printers/${second.id}`, manager, {
        status: 'inactive',
      });
      expect(off.body).toMatchObject({ status: 'inactive', isDefault: false });
      const list = (await get(printers(), cashier)).body;
      expect(list.find((p: any) => p.id === counter.id).isDefault).toBe(true);
      expect(
        (await get(`/outlets/${owner.mainId}/bills/setup`, cashier)).body
          .receiptPaper,
      ).toBe('58mm');
      // Switched off, it cannot be made the default.
      const forced = await send('patch', `/printers/${second.id}`, manager, {
        isDefault: true,
      });
      expect(forced.body.isDefault).toBe(false);
      const on = await send('patch', `/printers/${second.id}`, manager, {
        status: 'active',
        name: 'Office printer',
        paperWidth: '80mm',
      });
      expect(on.body).toMatchObject({
        status: 'active',
        name: 'Office printer',
        paperWidth: '80mm',
        isDefault: false,
      });
      expect(await auditOf(owner.tenantId, 'printer.deactivated')).toHaveLength(
        1,
      );
      expect(await auditOf(owner.tenantId, 'printer.reactivated')).toHaveLength(
        1,
      );
    });

    it('is changed by owners and managers of the outlet only', async () => {
      const body = { name: 'Mine', purpose: 'receipt', paperWidth: '80mm' };
      await addPrinter(body, cashier).expect(403);
      await addPrinter(body, waiter).expect(403);
      await addPrinter(body, other.cookie).expect(404);
      await send('patch', `/printers/${counter.id}`, cashier, {
        name: 'Hack',
      }).expect(403);
      await send('patch', `/printers/${counter.id}`, other.cookie, {
        name: 'Hack',
      }).expect(404);
      await send('patch', `/printers/${randomUUID()}`, manager, {
        name: 'None',
      }).expect(404);
      await get(printers(), elsewhere).expect(403);
      // Another outlet has its own printers.
      expect((await get(printers(andheri), owner.cookie)).body).toEqual([]);
      const there = await addPrinter(
        { name: 'Counter printer', purpose: 'receipt', paperWidth: '80mm' },
        owner.cookie,
        andheri,
      );
      expect(there.status).toBe(201);
    });

    it('lets the outlet print the receipt as soon as a bill is paid', async () => {
      await send('patch', `/outlets/${owner.mainId}/settings`, manager, {
        printAfterPayment: true,
      }).expect(200);
      const setup = await get(`/outlets/${owner.mainId}/bills/setup`, cashier);
      expect(setup.body.printAfterPayment).toBe(true);
      const bad = await send(
        'patch',
        `/outlets/${owner.mainId}/settings`,
        manager,
        {
          printAfterPayment: 'yes',
        },
      );
      expect(fieldsOf(bad)).toEqual(['printAfterPayment']);
    });
  });

  describe('printing a bill', () => {
    let bill: any;

    it('does not print a bill that is not issued', async () => {
      const draft = await teaBill();
      const res = await print(draft.id);
      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({
        code: 'BILL_NOT_ISSUED',
        message: 'Issue the bill before printing it.',
      });
    });

    it('prints the original first, and marks every later copy a duplicate', async () => {
      const draft = await teaBill();
      bill = (await pay(draft.id, { method: 'upi', amountPaise: 4200 })).body;
      const first = await print(bill.id);
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({ duplicate: false, copy: 1 });
      expect(first.body.bill.invoiceNumber).toBe(bill.invoiceNumber);
      expect(first.body.bill.printCount).toBe(1);
      const second = await print(bill.id, manager);
      expect(second.body).toMatchObject({ duplicate: true, copy: 2 });
      const third = await print(bill.id);
      expect(third.body).toMatchObject({ duplicate: true, copy: 3 });
      expect(
        third.body.bill.events
          .filter((e: any) => e.type === 'printed')
          .map((e: any) => [e.byName, e.detail]),
      ).toEqual([
        ['Staff cashier', null],
        ['Staff manager', 'Duplicate copy'],
        ['Staff cashier', 'Duplicate copy'],
      ]);
      expect(await auditOf(owner.tenantId, 'bill.printed')).toEqual([
        {
          billId: bill.id,
          outletId: owner.mainId,
          outletName: expect.any(String),
          invoiceNumber: bill.invoiceNumber,
          copy: 1,
        },
      ]);
      expect(await auditOf(owner.tenantId, 'bill.reprinted')).toHaveLength(2);
    });

    it('prints the bill as it was issued, whatever changed since', async () => {
      await send('patch', `/menu/items/${tea}`, owner.cookie, {
        pricePaise: 9900,
        hsnCode: '996331',
      }).expect(200);
      await send('patch', `/outlets/${owner.mainId}/settings`, owner.cookie, {
        billFooter: 'New footer',
        serviceChargePercent: 10,
      }).expect(200);
      const again = (await print(bill.id)).body.bill;
      expect(again.invoiceNumber).toBe(bill.invoiceNumber);
      expect(again.amounts).toEqual(bill.amounts);
      expect(again.lines[0]).toMatchObject({
        unitPricePaise: 2000,
        hsnCode: null,
      });
      expect(again.seller).toEqual(bill.seller);
      expect(again.taxGroups).toEqual(bill.taxGroups);
      // A new bill carries the new code.
      const next = await teaBill(1);
      expect(next.lines[0]).toMatchObject({
        unitPricePaise: 9900,
        hsnCode: '996331',
      });
      await send('patch', `/menu/items/${tea}`, owner.cookie, {
        pricePaise: 2000,
      }).expect(200);
      await send('patch', `/outlets/${owner.mainId}/settings`, owner.cookie, {
        billFooter: null,
        serviceChargePercent: null,
      }).expect(200);
    });

    it('prints the receipt after a payment as an original, not as a copy of the unpaid bill', async () => {
      const draft = await teaBill();
      const issued = (
        await send('post', `/bills/${draft.id}/finalise`, cashier)
      ).body;
      expect((await print(issued.id)).body).toMatchObject({
        duplicate: false,
        copy: 1,
      });
      expect((await print(issued.id)).body).toMatchObject({
        duplicate: true,
        copy: 2,
      });
      await pay(issued.id, { method: 'upi', amountPaise: 2000 }).expect(200);
      expect((await print(issued.id)).body).toMatchObject({
        duplicate: false,
        copy: 3,
      });
      await pay(issued.id, { method: 'upi', amountPaise: 2200 }).expect(200);
      const receipt = (await print(issued.id)).body;
      expect(receipt).toMatchObject({ duplicate: false, copy: 4 });
      expect(receipt.bill.status).toBe('paid');
      expect((await print(issued.id)).body).toMatchObject({
        duplicate: true,
        copy: 5,
      });
    });

    it('can reprint a cancelled bill, and only at its own outlet', async () => {
      const draft = await teaBill();
      const issued = (
        await send('post', `/bills/${draft.id}/finalise`, cashier)
      ).body;
      await send('post', `/bills/${issued.id}/cancel`, manager, {
        reason: 'Guest left',
      }).expect(200);
      const res = await print(issued.id);
      expect(res.body.bill.status).toBe('cancelled');
      expect(res.body.duplicate).toBe(false);
      await print(bill.id, elsewhere).expect(403);
      await print(bill.id, waiter).expect(403);
      await print(bill.id, other.cookie).expect(404);
    });
  });
});
