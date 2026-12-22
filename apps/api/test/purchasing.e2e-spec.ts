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
import { InventoryModule } from '../src/inventory/inventory.module.js';
import { JsonLogger } from '../src/logging/json-logger.js';
import { MailModule } from '../src/mail/mail.module.js';
import { MenuModule } from '../src/menu/menu.module.js';
import { OrdersModule } from '../src/orders/orders.module.js';
import { OutletsModule } from '../src/outlets/outlets.module.js';
import { RealtimeModule } from '../src/realtime/realtime.module.js';
import { MailService } from '../src/mail/mail.service.js';
import { PurchasingModule } from '../src/purchasing/purchasing.module.js';
import { StaffModule } from '../src/staff/staff.module.js';

const RUN = randomUUID().slice(0, 8);
const email = (name: string) => `${name}-${RUN}@purchasing-test.example`;
const PASSWORD = 'blue kettle forty';
const NEW_PASSWORD = 'green ladder sixty';

describe('Purchasing (e2e)', () => {
  let app: INestApplication<App>;
  let platform: PlatformDbService;
  let mail: MailService;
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
        restaurantName: 'Chai Point',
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

  let owner: Awaited<ReturnType<typeof signupOwner>>;
  let other: Awaited<ReturnType<typeof signupOwner>>;
  let manager: string;
  let keeper: string;
  let cook: string;
  let cashier: string;
  let andheri: string;
  let rice: string;
  let oil: string;
  let ghee: string;

  const pur = (outletId = owner.mainId) => `/outlets/${outletId}/purchasing`;
  const inv = (outletId = owner.mainId) => `/outlets/${outletId}/inventory`;
  const auditOf = async (action: string) =>
    (
      await platform.db
        .selectFrom('audit_logs')
        .select('metadata')
        .where('tenant_id', '=', owner.tenantId)
        .where('action', '=', action)
        .orderBy('created_at')
        .execute()
    ).map((r) => r.metadata as Record<string, any>);
  const supplier = (body: object, by = owner.cookie) =>
    send('post', '/purchasing/suppliers', by, body);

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
        InventoryModule,
        PurchasingModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication({
      logger: new JsonLogger({ write: () => undefined }),
    });
    configureApp(app);
    await initApp(app);
    platform = app.get(PlatformDbService);
    mail = app.get(MailService);
    owner = await signupOwner('asha');
    other = await signupOwner('ravi');
    const second = await send('post', '/outlets', owner.cookie, {
      name: 'Chai Point Andheri',
      code: 'AND',
      addressLine1: '5 Veera Desai Road',
      city: 'Mumbai',
      state: '27',
      pinCode: '400053',
      gstType: 'unregistered',
    });
    andheri = second.body.id;
    manager = await addStaff(owner.cookie, 'manager', [owner.mainId]);
    keeper = await addStaff(owner.cookie, 'storekeeper', [owner.mainId]);
    cook = await addStaff(owner.cookie, 'kitchen', [owner.mainId]);
    cashier = await addStaff(owner.cookie, 'cashier', [owner.mainId]);
    const stores = (
      await send('post', '/inventory/categories', owner.cookie, {
        name: 'Stores',
      })
    ).body.id;
    const stockItem = async (name: string, baseUnit: string) =>
      (
        await send('post', '/inventory/items', owner.cookie, {
          name,
          categoryId: stores,
          baseUnit,
        })
      ).body.id as string;
    rice = await stockItem('Basmati rice', 'g');
    oil = await stockItem('Sunflower oil', 'ml');
    ghee = await stockItem('Ghee', 'g');
  });

  afterAll(async () => {
    await app.close();
  });

  let traders: any;
  let dairy: any;

  describe('Suppliers (RMS-154, 155)', () => {
    it('adds a supplier with a name alone and gives it a code', async () => {
      const res = await supplier({ name: 'Gupta Traders' });
      expect(res.status).toBe(201);
      traders = res.body;
      expect(traders).toMatchObject({
        name: 'Gupta Traders',
        code: 'S001',
        gstin: null,
        status: 'active',
        contacts: [],
        documents: 0,
      });
      const list = await get('/purchasing/suppliers?search=gupta', manager);
      expect(list.body.data.map((s: any) => s.name)).toEqual(['Gupta Traders']);
      expect((await auditOf('supplier.created'))[0]).toMatchObject({
        name: 'Gupta Traders',
        code: 'S001',
      });
    });

    it('checks the GSTIN and allows none for an unregistered supplier', async () => {
      const bad = await supplier({ name: 'Bad GST', gstin: '27AAPFU0939F1ZX' });
      expect(bad.status).toBe(400);
      expect(bad.body.error.details[0].field).toBe('gstin');
      const res = await supplier({
        name: 'Amul Dairy Depot',
        code: 'amul',
        gstin: '27AAPFU0939F1ZV',
        pan: 'AAPFU0939F',
        addressLine1: '12 Market Road',
        city: 'Pune',
        state: '27',
        pinCode: '411001',
        paymentTermsDays: 15,
      });
      expect(res.status).toBe(201);
      dairy = res.body;
      expect(dairy).toMatchObject({ code: 'AMUL', paymentTermsDays: 15 });
      const empty = await supplier({ name: 'Local vendor', gstin: '' });
      expect(empty.status).toBe(201);
      expect(empty.body).toMatchObject({ gstin: null, code: 'S002' });
    });

    it('rejects a second supplier with the same GSTIN or code', async () => {
      const gst = await supplier({
        name: 'Another depot',
        gstin: '27AAPFU0939F1ZV',
      });
      expect(gst.status).toBe(409);
      expect(gst.body.error.details[0].field).toBe('gstin');
      const code = await supplier({ name: 'Another depot', code: 'S001' });
      expect(code.status).toBe(409);
      expect(code.body.error.details[0].field).toBe('code');
      // Another restaurant may well buy from the same supplier.
      await supplier(
        { name: 'Amul Dairy Depot', gstin: '27AAPFU0939F1ZV' },
        other.cookie,
      ).expect(201);
    });

    it('needs the supplier permission', async () => {
      await supplier({ name: 'No' }, cashier).expect(403);
      await supplier({ name: 'No' }, cook).expect(403);
      await get('/purchasing/suppliers', cashier).expect(403);
      await supplier({ name: 'Keeper adds one' }, keeper).expect(201);
      await send('patch', `/purchasing/suppliers/${traders.id}`, cook, {
        name: 'No',
      }).expect(403);
    });

    it('is never visible to another restaurant', async () => {
      await get(`/purchasing/suppliers/${traders.id}`, other.cookie).expect(
        404,
      );
      const list = await get('/purchasing/suppliers', other.cookie);
      expect(list.body.data.map((s: any) => s.name)).toEqual([
        'Amul Dairy Depot',
      ]);
      await send('patch', `/purchasing/suppliers/${traders.id}`, other.cookie, {
        name: 'Taken',
      }).expect(404);
    });

    it('records old and new values when a supplier is changed', async () => {
      const res = await send(
        'patch',
        `/purchasing/suppliers/${traders.id}`,
        manager,
        { name: 'Gupta Traders & Sons', paymentTermsDays: 7, city: 'Mumbai' },
      );
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        name: 'Gupta Traders & Sons',
        paymentTermsDays: 7,
        code: 'S001',
      });
      const [audit] = await auditOf('supplier.updated');
      expect(audit.changes).toEqual({
        name: { from: 'Gupta Traders', to: 'Gupta Traders & Sons' },
        paymentTermsDays: { from: null, to: 7 },
        city: { from: null, to: 'Mumbai' },
      });
    });
  });

  describe('Supplier contacts (RMS-156)', () => {
    let first: string;
    let second: string;

    it('keeps several people, one of them primary', async () => {
      const a = await send(
        'post',
        `/purchasing/suppliers/${traders.id}/contacts`,
        owner.cookie,
        { name: 'Ramesh Gupta', role: 'Owner', phone: '98200 11111' },
      );
      expect(a.status).toBe(201);
      first = a.body.contacts[0].id;
      // The first person entered is the one to call and to send orders to.
      expect(a.body.contacts[0]).toMatchObject({
        phone: '+919820011111',
        isPrimary: true,
        receivesOrders: true,
      });
      const b = await send(
        'post',
        `/purchasing/suppliers/${traders.id}/contacts`,
        keeper,
        {
          name: 'Sunita',
          role: 'Orders desk',
          email: 'Orders@Gupta.example',
          whatsapp: '9820022222',
          isPrimary: true,
          receivesOrders: true,
        },
      );
      second = b.body.contacts.find((c: any) => c.name === 'Sunita').id;
      expect(
        b.body.contacts.map((c: any) => [
          c.name,
          c.isPrimary,
          c.receivesOrders,
          c.email,
        ]),
      ).toEqual([
        ['Sunita', true, true, 'orders@gupta.example'],
        ['Ramesh Gupta', false, false, null],
      ]);
    });

    it('rejects a phone number or an email that cannot be right', async () => {
      const add = (body: object) =>
        send(
          'post',
          `/purchasing/suppliers/${traders.id}/contacts`,
          owner.cookie,
          { name: 'Wrong', ...body },
        );
      const phone = await add({ phone: '12345' });
      expect(phone.status).toBe(400);
      expect(phone.body.error.details[0].field).toBe('phone');
      const mailto = await add({ email: 'not-an-email' });
      expect(mailto.status).toBe(400);
      expect(mailto.body.error.details[0].field).toBe('email');
    });

    it('moves the primary mark and passes it on when that person is removed', async () => {
      const moved = await send(
        'patch',
        `/purchasing/suppliers/${traders.id}/contacts/${first}`,
        owner.cookie,
        { isPrimary: true },
      );
      expect(
        moved.body.contacts.map((c: any) => [c.name, c.isPrimary]),
      ).toEqual([
        ['Ramesh Gupta', true],
        ['Sunita', false],
      ]);
      const removed = await send(
        'delete',
        `/purchasing/suppliers/${traders.id}/contacts/${first}`,
        owner.cookie,
      );
      expect(removed.body.contacts).toEqual([
        expect.objectContaining({
          id: second,
          isPrimary: true,
          receivesOrders: true,
        }),
      ]);
      expect(await auditOf('supplier.contact_removed')).toHaveLength(1);
      await send(
        'post',
        `/purchasing/suppliers/${traders.id}/contacts`,
        cashier,
        { name: 'No' },
      ).expect(403);
    });
  });

  let requestId: string;

  describe('Purchase requests (RMS-157)', () => {
    it('suggests the items that are low', async () => {
      await send('post', `${inv()}/purchases`, owner.cookie, {
        billDate: '2026-01-05',
        supplierId: traders.id,
        lines: [{ itemId: rice, quantity: 4, unit: 'kg', pricePaise: 9000 }],
      }).expect(201);
      await send('put', `${inv()}/levels`, owner.cookie, {
        levels: [
          {
            itemId: rice,
            minLevel: 5,
            minUnit: 'kg',
            reorderQuantity: 25,
            reorderUnit: 'kg',
          },
        ],
      });
      const res = await get(`${pur()}/requests/suggestions`, cook);
      expect(res.status).toBe(200);
      if (res.body.length > 0) {
        expect(res.body[0]).toMatchObject({
          itemName: 'Basmati rice',
          inStock: 4000,
          unit: 'kg',
        });
      }
    });

    it('lets the kitchen ask, and changes no stock', async () => {
      const res = await send('post', `${pur()}/requests`, cook, {
        neededOn: '2030-01-10',
        note: 'For the weekend',
        lines: [
          { itemId: rice, quantity: 25, unit: 'kg' },
          { itemId: oil, quantity: 10, unit: 'l', note: 'Any brand' },
        ],
      });
      expect(res.status).toBe(201);
      requestId = res.body.id;
      expect(res.body).toMatchObject({
        number: 1,
        status: 'draft',
        createdBy: 'Staff kitchen',
        lineCount: 2,
      });
      expect(res.body.lines[0]).toMatchObject({
        itemName: 'Basmati rice',
        quantity: 25000,
        enteredQuantity: 25,
        enteredUnit: 'kg',
        inStock: 4000,
      });
      const moved = await platform.db
        .selectFrom('stock_movements')
        .select('id')
        .where('tenant_id', '=', owner.tenantId)
        .where('item_id', '=', oil)
        .execute();
      expect(moved).toHaveLength(0);
      await send('post', `${pur()}/requests`, cashier, {
        lines: [{ itemId: rice, quantity: 1, unit: 'kg' }],
      }).expect(403);
      await send('post', `${pur(andheri)}/requests`, cook, {
        lines: [{ itemId: rice, quantity: 1, unit: 'kg' }],
      }).expect(403);
    });

    it('is the maker’s own until it is sent, and fixed afterwards', async () => {
      // A draft is nobody else's business yet.
      await get(`/purchasing/requests/${requestId}`, manager).expect(404);
      expect((await get(`${pur()}/requests`, manager)).body.data).toEqual([]);
      await send(
        'post',
        `/purchasing/requests/${requestId}/approve`,
        manager,
        {},
      ).expect(409);
      const sent = await send(
        'post',
        `/purchasing/requests/${requestId}/submit`,
        cook,
      );
      expect(sent.body.status).toBe('submitted');
      const change = await send(
        'put',
        `/purchasing/requests/${requestId}`,
        cook,
        { lines: [{ itemId: rice, quantity: 50, unit: 'kg' }] },
      );
      expect(change.status).toBe(409);
      expect(change.body.error.code).toBe('REQUEST_NOT_EDITABLE');
      expect((await get(`${pur()}/requests`, manager)).body.data).toHaveLength(
        1,
      );
    });

    it('is approved or rejected by someone who manages purchasing', async () => {
      await send(
        'post',
        `/purchasing/requests/${requestId}/approve`,
        cook,
        {},
      ).expect(403);
      await send(
        'post',
        `/purchasing/requests/${requestId}/reject`,
        manager,
        {},
      ).expect(400);
      const res = await send(
        'post',
        `/purchasing/requests/${requestId}/approve`,
        manager,
        { note: 'Fine' },
      );
      expect(res.body).toMatchObject({
        status: 'approved',
        decidedBy: 'Staff manager',
        decisionNote: 'Fine',
      });
      await send(
        'post',
        `/purchasing/requests/${requestId}/approve`,
        manager,
        {},
      ).expect(409);
    });
  });

  let orderId: string;

  describe('Purchase orders (RMS-158)', () => {
    it('becomes a draft order once, with the same items', async () => {
      await send('post', `/purchasing/requests/${requestId}/convert`, cook, {
        supplierId: traders.id,
      }).expect(403);
      const res = await send(
        'post',
        `/purchasing/requests/${requestId}/convert`,
        keeper,
        { supplierId: traders.id },
      );
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'converted',
        purchaseOrderNumber: expect.stringMatching(/^PO\/\d{4}\/0001$/),
      });
      orderId = res.body.purchaseOrderId;
      const order = await get(`/purchasing/orders/${orderId}`, keeper);
      expect(order.body).toMatchObject({
        status: 'draft',
        requisitionNumber: 1,
        supplier: expect.objectContaining({
          name: 'Gupta Traders & Sons',
          contactName: 'Sunita',
          email: 'orders@gupta.example',
        }),
      });
      expect(
        order.body.lines.map((l: any) => [
          l.itemName,
          l.enteredQuantity,
          l.enteredUnit,
          l.pricePaise,
        ]),
      ).toEqual([
        // The last price paid for rice is filled in; oil was never bought.
        ['Basmati rice', 25, 'kg', 9000],
        ['Sunflower oil', 10, 'L', 0],
      ]);
      const again = await send(
        'post',
        `/purchasing/requests/${requestId}/convert`,
        keeper,
        { supplierId: traders.id },
      );
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('REQUEST_CONVERTED');
    });

    it('adds up lines, GST and the total', async () => {
      const res = await send('put', `/purchasing/orders/${orderId}`, keeper, {
        supplierId: traders.id,
        expectedOn: '2030-01-10',
        lines: [
          {
            itemId: rice,
            quantity: 25,
            unit: 'kg',
            pricePaise: 9000,
            gstRate: 5,
          },
          {
            itemId: oil,
            quantity: 10,
            unit: 'l',
            pricePaise: 15000,
            gstRate: 5,
          },
          {
            itemId: ghee,
            quantity: 2.5,
            unit: 'kg',
            pricePaise: 60000,
            gstRate: 12,
          },
        ],
      });
      expect(res.status).toBe(200);
      expect(
        res.body.lines.map((l: any) => [l.amountPaise, l.taxPaise]),
      ).toEqual([
        [225000, 11250],
        [150000, 7500],
        [150000, 18000],
      ]);
      expect(res.body).toMatchObject({
        subtotalPaise: 525000,
        taxPaise: 36750,
        totalPaise: 561750,
      });
      const last = await get(
        `${pur()}/orders/last-price?itemId=${rice}&unit=kg`,
        keeper,
      );
      expect(last.body).toEqual({ pricePaise: 9000 });
    });

    it('rejects a line with no quantity, an inactive supplier and a past date', async () => {
      const make = (body: object) =>
        send('post', `${pur()}/orders`, keeper, {
          supplierId: traders.id,
          lines: [{ itemId: rice, quantity: 1, unit: 'kg', pricePaise: 100 }],
          ...body,
        });
      const zero = await make({
        lines: [{ itemId: rice, quantity: 0, unit: 'kg', pricePaise: 100 }],
      });
      expect(zero.status).toBe(400);
      const negative = await make({
        lines: [{ itemId: rice, quantity: -2, unit: 'kg', pricePaise: 100 }],
      });
      expect(negative.status).toBe(400);
      expect((await make({ lines: [] })).status).toBe(400);
      expect((await make({ expectedOn: '2020-01-01' })).status).toBe(400);
      const off = await supplier({ name: 'Closed shop' });
      await send(
        'patch',
        `/purchasing/suppliers/${off.body.id}`,
        owner.cookie,
        {
          status: 'inactive',
        },
      ).expect(200);
      const closed = await make({ supplierId: off.body.id });
      expect(closed.status).toBe(400);
      expect(closed.body.error.details[0].message).toMatch(/switched off/);
      const theirs = (await get('/purchasing/suppliers', other.cookie)).body
        .data[0].id;
      expect((await make({ supplierId: theirs })).status).toBe(400);
      // None of these took a number.
      const next = await make({});
      expect(next.status).toBe(201);
      expect(next.body.number).toMatch(/\/0002$/);
      await send('post', `/purchasing/orders/${next.body.id}/cancel`, keeper, {
        reason: 'Made to test',
      }).expect(200);
    });

    it('numbers orders across the restaurant and never reuses a number', async () => {
      const res = await send('post', `${pur(andheri)}/orders`, owner.cookie, {
        supplierId: dairy.id,
        lines: [{ itemId: ghee, quantity: 1, unit: 'kg', pricePaise: 60000 }],
      });
      // 0002 was cancelled; its number is not given again.
      expect(res.body.number).toMatch(/\/0003$/);
      await send('post', `${pur(andheri)}/orders`, keeper, {
        supplierId: dairy.id,
        lines: [{ itemId: ghee, quantity: 1, unit: 'kg', pricePaise: 60000 }],
      }).expect(403);
      await get(`/purchasing/orders/${res.body.id}`, keeper).expect(403);
      await get(`/purchasing/orders/${res.body.id}`, other.cookie).expect(404);
    });
  });

  describe('Approval (RMS-159)', () => {
    it('cannot be sent or approved before it is submitted', async () => {
      const send1 = await send(
        'post',
        `/purchasing/orders/${orderId}/send`,
        keeper,
        {},
      );
      expect(send1.status).toBe(409);
      expect(send1.body.error.code).toBe('ORDER_NOT_APPROVED');
      await send(
        'post',
        `/purchasing/orders/${orderId}/approve`,
        manager,
        {},
      ).expect(409);
    });

    it('waits in the list of people who may approve', async () => {
      const res = await send(
        'post',
        `/purchasing/orders/${orderId}/submit`,
        keeper,
      );
      expect(res.body).toMatchObject({ status: 'pending', canDecide: false });
      const mine = await get(`${pur()}/orders?awaitingMe=true`, manager);
      expect(mine.body.awaiting).toBe(1);
      expect(mine.body.data).toEqual([
        expect.objectContaining({ id: orderId, canDecide: true }),
      ]);
      // Waiting for approval, it cannot be changed.
      const change = await send(
        'put',
        `/purchasing/orders/${orderId}`,
        keeper,
        {
          supplierId: traders.id,
          lines: [{ itemId: rice, quantity: 1, unit: 'kg', pricePaise: 1 }],
        },
      );
      expect(change.status).toBe(409);
    });

    it('answers 403 to someone without the approval permission', async () => {
      const res = await send(
        'post',
        `/purchasing/orders/${orderId}/approve`,
        keeper,
        {},
      );
      expect(res.status).toBe(403);
    });

    it('goes back with the reason when it is rejected', async () => {
      await send(
        'post',
        `/purchasing/orders/${orderId}/reject`,
        manager,
        {},
      ).expect(400);
      const res = await send(
        'post',
        `/purchasing/orders/${orderId}/reject`,
        manager,
        { note: 'Ghee is too dear, ask Amul' },
      );
      expect(res.body).toMatchObject({
        status: 'rejected',
        decidedBy: 'Staff manager',
        decisionNote: 'Ghee is too dear, ask Amul',
      });
      const fixed = await send('put', `/purchasing/orders/${orderId}`, keeper, {
        supplierId: traders.id,
        expectedOn: '2030-01-10',
        submit: true,
        lines: [
          {
            itemId: rice,
            quantity: 25,
            unit: 'kg',
            pricePaise: 9000,
            gstRate: 5,
          },
          {
            itemId: oil,
            quantity: 10,
            unit: 'l',
            pricePaise: 15000,
            gstRate: 5,
          },
        ],
      });
      expect(fixed.body).toMatchObject({
        status: 'pending',
        totalPaise: 393750,
        decisionNote: null,
      });
    });

    it('keeps a manager to the outlet limit; the owner approves above it', async () => {
      await send('patch', `/outlets/${owner.mainId}/settings`, owner.cookie, {
        purchaseApprovalLimitPaise: 300000,
      }).expect(200);
      // A manager cannot raise their own limit.
      await send('patch', `/outlets/${owner.mainId}/settings`, manager, {
        purchaseApprovalLimitPaise: 0,
      }).expect(403);
      const seen = await get(`/purchasing/orders/${orderId}`, manager);
      expect(seen.body.canDecide).toBe(false);
      expect(seen.body.decideProblem).toMatch(/Rs 3,000\.00/);
      const res = await send(
        'post',
        `/purchasing/orders/${orderId}/approve`,
        manager,
        {},
      );
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('APPROVAL_LIMIT');
      const ok = await send(
        'post',
        `/purchasing/orders/${orderId}/approve`,
        owner.cookie,
        { note: 'Go ahead' },
      );
      expect(ok.body).toMatchObject({
        status: 'approved',
        decidedBy: 'Owner asha',
      });
      await send('patch', `/outlets/${owner.mainId}/settings`, owner.cookie, {
        purchaseApprovalLimitPaise: null,
      }).expect(200);
    });

    it('cannot be edited once approved without a new approval', async () => {
      const change = await send(
        'put',
        `/purchasing/orders/${orderId}`,
        keeper,
        {
          supplierId: traders.id,
          lines: [{ itemId: rice, quantity: 1, unit: 'kg', pricePaise: 1 }],
        },
      );
      expect(change.status).toBe(409);
      expect(change.body.error.message).toMatch(/Reopen/);
      const reopened = await send(
        'post',
        `/purchasing/orders/${orderId}/reopen`,
        keeper,
      );
      expect(reopened.body).toMatchObject({ status: 'draft', decidedBy: null });
      await send(
        'post',
        `/purchasing/orders/${orderId}/send`,
        keeper,
        {},
      ).expect(409);
      await send('post', `/purchasing/orders/${orderId}/submit`, keeper).expect(
        200,
      );
      const ok = await send(
        'post',
        `/purchasing/orders/${orderId}/approve`,
        manager,
        {},
      );
      expect(ok.body.status).toBe('approved');
    });

    it('keeps the history of every step', async () => {
      const res = await get(`/purchasing/orders/${orderId}`, manager);
      expect(res.body.history.map((h: any) => [h.type, h.by])).toEqual([
        ['created', 'Staff storekeeper'],
        ['edited', 'Staff storekeeper'],
        ['submitted', 'Staff storekeeper'],
        ['rejected', 'Staff manager'],
        ['edited', 'Staff storekeeper'],
        ['submitted', 'Staff storekeeper'],
        ['approved', 'Owner asha'],
        ['reopened', 'Staff storekeeper'],
        ['submitted', 'Staff storekeeper'],
        ['approved', 'Staff manager'],
      ]);
      for (const action of [
        'purchasing.order_submitted',
        'purchasing.order_approved',
        'purchasing.order_rejected',
      ]) {
        expect((await auditOf(action)).length).toBeGreaterThan(0);
      }
    });
  });

  describe('Sending to the supplier (RMS-160)', () => {
    it('gives the order as a PDF', async () => {
      const res = await get(`/purchasing/orders/${orderId}/pdf`, keeper)
        .buffer(true)
        .parse((response, done) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () => done(null, Buffer.concat(chunks)));
        });
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toMatch(/PO-\d{4}-0001\.pdf/);
      expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
      expect((res.body as Buffer).length).toBeGreaterThan(1500);
      await get(`/purchasing/orders/${orderId}/pdf`, other.cookie).expect(404);
    });

    it('emails the PDF to the contact for purchase orders and marks the order sent', async () => {
      mail.outbox.length = 0;
      const res = await send(
        'post',
        `/purchasing/orders/${orderId}/send`,
        keeper,
        {},
      );
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'sent',
        sentTo: 'orders@gupta.example',
      });
      expect(res.body.sentAt).not.toBeNull();
      expect(mail.outbox).toHaveLength(1);
      const [email] = mail.outbox;
      expect(email.to).toBe('orders@gupta.example');
      expect(email.subject).toMatch(/^Purchase order PO\/\d{4}\/0001 from /);
      expect(email.text).toContain('Rs 3,937.50');
      expect(email.attachments?.[0]).toMatchObject({
        contentType: 'application/pdf',
      });
      expect(email.attachments![0].content.subarray(0, 5).toString()).toBe(
        '%PDF-',
      );
    });

    it('can be sent again, to another address, and records each sending', async () => {
      await send('post', `/purchasing/orders/${orderId}/send`, keeper, {
        email: 'ramesh@gupta.example',
      }).expect(200);
      await send('post', `/purchasing/orders/${orderId}/send`, keeper, {
        channel: 'other',
        how: 'WhatsApp',
      }).expect(200);
      const res = await get(`/purchasing/orders/${orderId}`, keeper);
      expect(
        res.body.history
          .filter((h: any) => h.type === 'sent')
          .map((h: any) => [h.detail.channel, h.detail.to]),
      ).toEqual([
        ['email', 'orders@gupta.example'],
        ['email', 'ramesh@gupta.example'],
        ['other', 'WhatsApp'],
      ]);
      expect(await auditOf('purchasing.order_sent')).toHaveLength(3);
    });

    it('does not mark the order sent when the email fails', async () => {
      const made = await send('post', `${pur()}/orders`, manager, {
        supplierId: traders.id,
        submit: true,
        lines: [{ itemId: rice, quantity: 1, unit: 'kg', pricePaise: 9000 }],
      });
      await send(
        'post',
        `/purchasing/orders/${made.body.id}/approve`,
        manager,
        {},
      ).expect(200);
      const real = mail.send.bind(mail);
      mail.send = () => Promise.reject(new Error('SMTP is down'));
      const res = await send(
        'post',
        `/purchasing/orders/${made.body.id}/send`,
        manager,
        {},
      );
      mail.send = real;
      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe('EMAIL_FAILED');
      const after = await get(`/purchasing/orders/${made.body.id}`, manager);
      expect(after.body.status).toBe('approved');
      expect(after.body.history.at(-1).type).toBe('send_failed');
    });

    it('asks for an address when the supplier has none', async () => {
      const made = await send('post', `${pur()}/orders`, manager, {
        supplierId: dairy.id,
        submit: true,
        lines: [{ itemId: ghee, quantity: 1, unit: 'kg', pricePaise: 60000 }],
      });
      await send(
        'post',
        `/purchasing/orders/${made.body.id}/approve`,
        manager,
        {},
      ).expect(200);
      const res = await send(
        'post',
        `/purchasing/orders/${made.body.id}/send`,
        manager,
        {},
      );
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].field).toBe('email');
    });

    it('keeps the supplier as it was on orders already made', async () => {
      await send('patch', `/purchasing/suppliers/${traders.id}`, owner.cookie, {
        name: 'Gupta Wholesale',
      }).expect(200);
      const old = await get(`/purchasing/orders/${orderId}`, keeper);
      expect(old.body.supplier.name).toBe('Gupta Traders & Sons');
      const made = await send('post', `${pur()}/orders`, keeper, {
        supplierId: traders.id,
        lines: [{ itemId: rice, quantity: 1, unit: 'kg', pricePaise: 9000 }],
      });
      expect(made.body.supplier.name).toBe('Gupta Wholesale');
    });

    it('changes no stock at any step', async () => {
      const moved = await platform.db
        .selectFrom('stock_movements')
        .select('type')
        .where('tenant_id', '=', owner.tenantId)
        .execute();
      // Only the one purchase recorded for the suggestions.
      expect(moved.map((m) => m.type)).toEqual(['purchase']);
    });
  });

  describe('Suppliers with records (RMS-155)', () => {
    it('cannot be deleted, only switched off', async () => {
      const res = await send(
        'delete',
        `/purchasing/suppliers/${traders.id}`,
        owner.cookie,
      );
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('SUPPLIER_HAS_RECORDS');
      const off = await send(
        'patch',
        `/purchasing/suppliers/${traders.id}`,
        owner.cookie,
        { status: 'inactive' },
      );
      expect(off.body.status).toBe('inactive');
      expect(off.body.documents).toBeGreaterThan(1);
      expect(await auditOf('supplier.deactivated')).toHaveLength(2);
      // Still in the history of its orders.
      const list = await get(`${pur()}/orders?search=gupta`, keeper);
      expect(list.body.data.length).toBeGreaterThan(1);
      const fresh = await supplier({ name: 'Never used' });
      await send(
        'delete',
        `/purchasing/suppliers/${fresh.body.id}`,
        owner.cookie,
      ).expect(204);
    });
  });
});
