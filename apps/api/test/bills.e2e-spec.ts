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
const email = (name: string) => `${name}-${RUN}@bills-test.example`;
const PASSWORD = 'blue kettle forty';
const NEW_PASSWORD = 'green ladder sixty';

describe('Billing: bills being made (e2e)', () => {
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
      .where('email', 'like', `%-${RUN}@bills-test.example`)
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

  describe('starting a bill', () => {
    it('starts an empty draft for an order type the outlet offers', async () => {
      const res = await send(
        'post',
        `/outlets/${owner.mainId}/bills`,
        cashier,
        {
          orderType: 'dine_in',
          tableLabel: ' T4 ',
        },
      );
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        status: 'draft',
        orderType: 'dine_in',
        tableLabel: 'T4',
        lines: [],
        discount: null,
        chargeTax: true,
        pricesIncludeTax: false,
        invoiceNumber: null,
        createdByName: 'Staff cashier',
      });
      expect(res.body.amounts).toMatchObject({ totalPaise: 0, duePaise: 0 });
    });

    it('tells the billing screen how the outlet bills and what the person may discount', async () => {
      const path = `/outlets/${owner.mainId}/bills/setup`;
      const res = await get(path, cashier);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        orderTypes: ['dine_in', 'takeaway'],
        serviceChargeBps: 0,
        serviceChargeOrderTypes: ['dine_in'],
        pricesIncludeTax: false,
        chargeTax: true,
        discountLimitBps: 1000,
        paymentMethods: ['cash', 'card', 'upi'],
        receiptPaper: '80mm',
        printAfterPayment: false,
      });
      expect((await get(path, manager)).body.discountLimitBps).toBeNull();
      await get(path, elsewhere).expect(403);
    });

    it('refuses an order type the outlet does not take', async () => {
      const res = await send(
        'post',
        `/outlets/${owner.mainId}/bills`,
        cashier,
        {
          orderType: 'delivery',
        },
      );
      expect(res.status).toBe(400);
      expect(fieldsOf(res)).toEqual(['orderType']);
    });

    it('is for people who bill, at their own outlet, in their own restaurant', async () => {
      const body = { orderType: 'dine_in' };
      const path = `/outlets/${owner.mainId}/bills`;
      expect((await send('post', path, waiter, body)).status).toBe(403);
      const wrongOutlet = await send('post', path, elsewhere, body);
      expect(wrongOutlet.status).toBe(403);
      expect(wrongOutlet.body.error.code).toBe('OUTLET_FORBIDDEN');
      expect((await send('post', path, other.cookie, body)).status).toBe(404);
      await http().post(`/api/v1${path}`).send(body).expect(401);
    });
  });

  describe('adding items', () => {
    let bill: any;

    it('copies the price and GST and works out the bill', async () => {
      bill = await newBill();
      const res = await add(bill.id, { itemId: tea, quantity: 2 });
      expect(res.status).toBe(200);
      expect(res.body.lines).toHaveLength(1);
      expect(res.body.lines[0]).toMatchObject({
        itemId: tea,
        name: 'Masala tea',
        unitPricePaise: 2000,
        quantity: 2,
        taxRateBps: 500,
        grossPaise: 4000,
        sentToKitchen: false,
      });
      expect(res.body.amounts).toMatchObject({
        grossPaise: 4000,
        taxablePaise: 4000,
        cgstPaise: 100,
        sgstPaise: 100,
        roundOffPaise: 0,
        totalPaise: 4200,
        duePaise: 4200,
      });
      expect(res.body.taxGroups).toEqual([
        { rateBps: 500, taxablePaise: 4000, cgstPaise: 100, sgstPaise: 100 },
      ]);
    });

    it('adds to the quantity when the same thing is ordered again', async () => {
      const res = await add(bill.id, { itemId: tea });
      expect(res.body.lines).toHaveLength(1);
      expect(res.body.lines[0].quantity).toBe(3);
      expect(res.body.amounts.totalPaise).toBe(6300);
    });

    it('needs a size and the required add-on, and prices them', async () => {
      const noSize = await add(bill.id, { itemId: pbm });
      expect(noSize.status).toBe(400);
      expect(fieldsOf(noSize)).toEqual(['variantId']);
      const noBread = await add(bill.id, { itemId: pbm, variantId: full });
      expect(noBread.status).toBe(400);
      expect(noBread.body.error.details[0]).toEqual({
        field: 'modifiers',
        message: 'Choose Bread.',
      });
      const tooMany = await add(bill.id, {
        itemId: pbm,
        variantId: full,
        modifiers: [
          { groupId: bread.id, optionIds: bread.options.map((o) => o.id) },
        ],
      });
      expect(tooMany.status).toBe(400);

      const res = await add(bill.id, {
        itemId: pbm,
        variantId: full,
        modifiers: [{ groupId: bread.id, optionIds: [naan()] }],
      });
      expect(res.status).toBe(200);
      expect(res.body.lines[1]).toMatchObject({
        name: 'Paneer butter masala',
        variantName: 'Full',
        variantId: full,
        unitPricePaise: 27900,
        modifiers: [{ groupName: 'Bread', name: 'Naan', pricePaise: 3000 }],
      });
      // A different size is a different line.
      const smaller = await add(bill.id, {
        itemId: pbm,
        variantId: half,
        modifiers: [{ groupId: bread.id, optionIds: [naan()] }],
      });
      expect(smaller.body.lines).toHaveLength(3);
      expect(smaller.body.lines[2].unitPricePaise).toBe(17900);
    });

    it('groups GST by rate', async () => {
      const res = await add(bill.id, { itemId: cake });
      expect(res.body.taxGroups.map((g: any) => g.rateBps)).toEqual([
        500, 1800,
      ]);
      expect(res.body.taxGroups[1]).toEqual({
        rateBps: 1800,
        taxablePaise: 10000,
        cgstPaise: 900,
        sgstPaise: 900,
      });
    });

    it('keeps the price on the bill when the menu changes later', async () => {
      await send('patch', `/menu/items/${tea}`, owner.cookie, {
        pricePaise: 2500,
        name: 'Kadak tea',
      }).expect(200);
      const same = await get(`/bills/${bill.id}`, cashier);
      expect(same.body.lines[0]).toMatchObject({
        name: 'Masala tea',
        unitPricePaise: 2000,
      });
      // A new price makes a new line, so the old one is never repriced.
      const res = await add(bill.id, { itemId: tea });
      const added = res.body.lines.at(-1);
      expect(added).toMatchObject({ name: 'Kadak tea', unitPricePaise: 2500 });
      await send('patch', `/menu/items/${tea}`, owner.cookie, {
        pricePaise: 2000,
        name: 'Masala tea',
      }).expect(200);
    });

    it('refuses an item that is sold out or not on this menu', async () => {
      await send(
        'put',
        `/outlets/${owner.mainId}/availability/${cake}`,
        owner.cookie,
        { available: false },
      ).expect(200);
      const soldOut = await add(bill.id, { itemId: cake });
      expect(soldOut.status).toBe(409);
      expect(soldOut.body.error).toMatchObject({
        code: 'ITEM_UNAVAILABLE',
        message: 'Chocolate cake is sold out.',
      });
      await send(
        'put',
        `/outlets/${owner.mainId}/availability/${cake}`,
        owner.cookie,
        { available: true },
      ).expect(200);
      const unknown = await add(bill.id, { itemId: randomUUID() });
      expect(unknown.status).toBe(400);
      expect(fieldsOf(unknown)).toEqual(['itemId']);
      const badQuantity = await add(bill.id, { itemId: tea, quantity: 0 });
      expect(fieldsOf(badQuantity)).toEqual(['quantity']);
    });

    it('changes a quantity and takes an item off', async () => {
      const fresh = await newBill();
      const withTea = (await add(fresh.id, { itemId: tea, quantity: 2 })).body;
      const line = withTea.lines[0].id;
      const more = await send(
        'patch',
        `/bills/${fresh.id}/lines/${line}`,
        cashier,
        { quantity: 5 },
      );
      expect(more.body.lines[0].quantity).toBe(5);
      expect(more.body.amounts.totalPaise).toBe(10500);
      const zero = await send(
        'patch',
        `/bills/${fresh.id}/lines/${line}`,
        cashier,
        { quantity: 0 },
      );
      expect(zero.status).toBe(400);
      const gone = await send(
        'delete',
        `/bills/${fresh.id}/lines/${line}`,
        cashier,
        {},
      );
      expect(gone.status).toBe(200);
      expect(gone.body.lines).toEqual([]);
      expect(gone.body.amounts.totalPaise).toBe(0);
      await send(
        'delete',
        `/bills/${fresh.id}/lines/${line}`,
        cashier,
        {},
      ).expect(404);
    });
  });

  describe('discounts', () => {
    let bill: any;
    let line: string;
    const lineDiscount = (cookie: string, discount: object | null) =>
      send('patch', `/bills/${bill.id}/lines/${line}`, cookie, { discount });

    beforeAll(async () => {
      bill = await newBill();
      line = (await add(bill.id, { itemId: tea, quantity: 3 })).body.lines[0]
        .id;
    });

    it('takes a percentage off one item, before GST', async () => {
      const res = await lineDiscount(cashier, {
        type: 'percent',
        value: 1000,
        reason: 'Regular guest',
      });
      expect(res.status).toBe(200);
      expect(res.body.lines[0]).toMatchObject({
        discount: { type: 'percent', value: 1000, reason: 'Regular guest' },
        itemDiscountPaise: 600,
      });
      expect(res.body.amounts).toMatchObject({
        grossPaise: 6000,
        itemDiscountPaise: 600,
        taxablePaise: 5400,
        cgstPaise: 135,
        sgstPaise: 135,
        roundOffPaise: 30,
        totalPaise: 5700,
      });
      const [entry] = await auditOf(
        owner.tenantId,
        'bill.line_discount_applied',
      );
      expect(entry).toMatchObject({
        billId: bill.id,
        outletId: owner.mainId,
        item: 'Masala tea',
        type: 'percent',
        value: 1000,
        reason: 'Regular guest',
      });
    });

    it('needs a reason and a sensible value', async () => {
      const noReason = await lineDiscount(cashier, {
        type: 'percent',
        value: 500,
      });
      expect(noReason.status).toBe(400);
      const tooMuch = await lineDiscount(manager, {
        type: 'percent',
        value: 10001,
        reason: 'Mistake',
      });
      expect(tooMuch.status).toBe(400);
      const moreThanItem = await lineDiscount(manager, {
        type: 'amount',
        value: 6001,
        reason: 'Mistake',
      });
      expect(moreThanItem.status).toBe(400);
      expect(fieldsOf(moreThanItem)).toEqual(['discount.value']);
    });

    it('lets a cashier give up to 10% and a manager more', async () => {
      const over = { type: 'percent', value: 1500, reason: 'Complaint' };
      const refused = await lineDiscount(cashier, over);
      expect(refused.status).toBe(403);
      expect(refused.body.error.message).toBe(
        'A discount above 10% of the bill needs a manager or owner.',
      );
      // Nothing was saved by the refused try.
      const still = await get(`/bills/${bill.id}`, cashier);
      expect(still.body.lines[0].discount.value).toBe(1000);

      const allowed = await lineDiscount(manager, over);
      expect(allowed.status).toBe(200);
      expect(allowed.body.amounts).toMatchObject({
        itemDiscountPaise: 900,
        cgstPaise: 128,
        sgstPaise: 128,
        totalPaise: 5400,
        roundOffPaise: 44,
      });
      const removed = await lineDiscount(cashier, null);
      expect(removed.body.lines[0].discount).toBeNull();
      expect(removed.body.amounts.totalPaise).toBe(6300);
      expect(
        await auditOf(owner.tenantId, 'bill.line_discount_removed'),
      ).toHaveLength(1);
    });

    it('takes an amount off the whole bill', async () => {
      const res = await send('put', `/bills/${bill.id}/discount`, cashier, {
        type: 'amount',
        value: 500,
        reason: 'Coupon',
      });
      expect(res.status).toBe(200);
      expect(res.body.discount).toEqual({
        type: 'amount',
        value: 500,
        reason: 'Coupon',
      });
      expect(res.body.amounts).toMatchObject({
        billDiscountPaise: 500,
        taxablePaise: 5500,
        cgstPaise: 138,
        sgstPaise: 138,
        totalPaise: 5800,
        roundOffPaise: 24,
      });
      const tooBig = await send('put', `/bills/${bill.id}/discount`, manager, {
        type: 'amount',
        value: 7000,
        reason: 'Coupon',
      });
      expect(tooBig.status).toBe(400);
      expect(fieldsOf(tooBig)).toEqual(['value']);
      // Item and bill discounts count together towards the cashier's limit.
      const together = await lineDiscount(cashier, {
        type: 'percent',
        value: 500,
        reason: 'Regular guest',
      });
      expect(together.status).toBe(403);
      const removed = await send(
        'delete',
        `/bills/${bill.id}/discount`,
        cashier,
      );
      expect(removed.status).toBe(200);
      expect(removed.body.discount).toBeNull();
      expect(removed.body.amounts.totalPaise).toBe(6300);
      expect(
        await auditOf(owner.tenantId, 'bill.discount_applied'),
      ).toHaveLength(1);
      expect(
        await auditOf(owner.tenantId, 'bill.discount_removed'),
      ).toHaveLength(1);
    });
  });

  describe('service charge', () => {
    let bill: any;

    beforeAll(async () => {
      await send('patch', `/outlets/${owner.mainId}/settings`, owner.cookie, {
        serviceChargePercent: 10,
      }).expect(200);
    });
    afterAll(async () => {
      await send('patch', `/outlets/${owner.mainId}/settings`, owner.cookie, {
        serviceChargePercent: 0,
      }).expect(200);
    });

    it('is added to a dine-in bill after discounts, and taxed', async () => {
      bill = await newBill();
      const res = await add(bill.id, { itemId: tea, quantity: 3 });
      expect(res.body.serviceCharge).toEqual({
        rateBps: 1000,
        removed: false,
        removedReason: null,
      });
      expect(res.body.amounts).toMatchObject({
        grossPaise: 6000,
        serviceChargePaise: 600,
        taxablePaise: 6600,
        cgstPaise: 165,
        sgstPaise: 165,
        roundOffPaise: -30,
        totalPaise: 6900,
      });
    });

    it('is not added to a takeaway bill', async () => {
      const takeaway = await newBill(cashier, 'takeaway');
      const res = await add(takeaway.id, { itemId: tea, quantity: 3 });
      expect(res.body.serviceCharge.rateBps).toBe(0);
      expect(res.body.amounts).toMatchObject({
        serviceChargePaise: 0,
        totalPaise: 6300,
      });
    });

    it('is added to the order types the outlet chooses', async () => {
      const bad = await send(
        'patch',
        `/outlets/${owner.mainId}/settings`,
        owner.cookie,
        { serviceChargeOrderTypes: [] },
      );
      expect(bad.status).toBe(400);
      expect(fieldsOf(bad)).toEqual(['serviceChargeOrderTypes']);
      await send('patch', `/outlets/${owner.mainId}/settings`, owner.cookie, {
        serviceChargeOrderTypes: ['takeaway', 'dine_in'],
      }).expect(200);
      const setup = await get(`/outlets/${owner.mainId}/bills/setup`, cashier);
      expect(setup.body.serviceChargeOrderTypes).toEqual([
        'dine_in',
        'takeaway',
      ]);
      const takeaway = await newBill(cashier, 'takeaway');
      const res = await add(takeaway.id, { itemId: tea, quantity: 3 });
      expect(res.body.amounts).toMatchObject({
        serviceChargePaise: 600,
        totalPaise: 6900,
      });
      await send('patch', `/outlets/${owner.mainId}/settings`, owner.cookie, {
        serviceChargeOrderTypes: null,
      }).expect(200);
      // A draft follows the setting: the next change works it out again.
      const after = await add(takeaway.id, { itemId: tea });
      expect(after.body.amounts.serviceChargePaise).toBe(0);
    });

    it('can be taken off for a guest, with a reason, and put back', async () => {
      const path = `/bills/${bill.id}/service-charge`;
      const noReason = await send('put', path, cashier, { apply: false });
      expect(noReason.status).toBe(400);
      expect(fieldsOf(noReason)).toEqual(['reason']);
      const off = await send('put', path, cashier, {
        apply: false,
        reason: 'Guest asked',
      });
      expect(off.body.serviceCharge).toEqual({
        rateBps: 1000,
        removed: true,
        removedReason: 'Guest asked',
      });
      expect(off.body.amounts).toMatchObject({
        serviceChargePaise: 0,
        totalPaise: 6300,
      });
      const back = await send('put', path, cashier, { apply: true });
      expect(back.body.amounts.totalPaise).toBe(6900);
      expect(
        await auditOf(owner.tenantId, 'bill.service_charge_removed'),
      ).toEqual([
        {
          billId: bill.id,
          outletId: owner.mainId,
          outletName: expect.any(String),
          reason: 'Guest asked',
        },
      ]);
      expect(
        await auditOf(owner.tenantId, 'bill.service_charge_restored'),
      ).toHaveLength(1);
    });
  });

  describe('items already sent to the kitchen', () => {
    let bill: any;
    let line: string;

    beforeAll(async () => {
      bill = await newBill();
      await add(bill.id, { itemId: cake });
      line = (await add(bill.id, { itemId: tea, quantity: 2 })).body.lines[1]
        .id;
      await platform.db
        .updateTable('bill_lines')
        .set({ kot_sent_at: new Date() })
        .where('id', '=', line)
        .execute();
    });

    it('starts a new line when the same item is ordered again', async () => {
      const res = await add(bill.id, { itemId: tea });
      expect(res.body.lines).toHaveLength(3);
      expect(res.body.lines[1]).toMatchObject({
        quantity: 2,
        sentToKitchen: true,
      });
      expect(res.body.lines[2]).toMatchObject({
        quantity: 1,
        sentToKitchen: false,
      });
    });

    it('can only be voided by a manager or owner, with a reason', async () => {
      const path = `/bills/${bill.id}/lines/${line}`;
      const byCashier = await send('delete', path, cashier, {
        reason: 'Guest left',
      });
      expect(byCashier.status).toBe(403);
      const fewer = await send('patch', path, cashier, {
        quantity: 1,
        reason: 'Guest left',
      });
      expect(fewer.status).toBe(403);
      const noReason = await send('delete', path, manager, {});
      expect(noReason.status).toBe(400);
      expect(fieldsOf(noReason)).toEqual(['reason']);

      const res = await send('delete', path, manager, { reason: 'Guest left' });
      expect(res.status).toBe(200);
      expect(res.body.lines).toHaveLength(3);
      expect(res.body.lines[1]).toMatchObject({
        status: 'void',
        voidReason: 'Guest left',
        totalPaise: 0,
      });
      // The voided teas are no longer charged: cake 118.00 + one tea 21.00.
      expect(res.body.amounts.totalPaise).toBe(13900);
      expect(await auditOf(owner.tenantId, 'bill.line_voided')).toEqual([
        {
          billId: bill.id,
          outletId: owner.mainId,
          outletName: expect.any(String),
          item: 'Masala tea',
          quantity: 2,
          reason: 'Guest left',
        },
      ]);
      const again = await send('patch', path, manager, { quantity: 4 });
      expect(again.status).toBe(409);
    });
  });

  describe('bill details', () => {
    it('saves the table and the customer, and checks them', async () => {
      const bill = await newBill();
      const res = await send('patch', `/bills/${bill.id}`, cashier, {
        tableLabel: 'T7',
        customerName: ' Meera Shah ',
        customerPhone: '9820012345',
        customerGstin: '27aapfu0939f1zv',
        notes: 'Less spicy',
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        tableLabel: 'T7',
        customerName: 'Meera Shah',
        customerPhone: '9820012345',
        customerGstin: '27AAPFU0939F1ZV',
        notes: 'Less spicy',
      });
      const bad = await send('patch', `/bills/${bill.id}`, cashier, {
        customerPhone: '12345',
        customerGstin: 'ABC',
      });
      expect(bad.status).toBe(400);
      expect(fieldsOf(bad).sort()).toEqual(['customerGstin', 'customerPhone']);
      const cleared = await send('patch', `/bills/${bill.id}`, cashier, {
        customerName: '',
      });
      expect(cleared.body.customerName).toBeNull();
      expect(cleared.body.customerPhone).toBe('9820012345');
    });

    it('changes the order type only while the bill is empty', async () => {
      const bill = await newBill();
      const empty = await send('patch', `/bills/${bill.id}`, cashier, {
        orderType: 'takeaway',
      });
      expect(empty.body.orderType).toBe('takeaway');
      await add(bill.id, { itemId: tea });
      const withItems = await send('patch', `/bills/${bill.id}`, cashier, {
        orderType: 'dine_in',
      });
      expect(withItems.status).toBe(409);
      expect(withItems.body.error.code).toBe('BILL_HAS_ITEMS');
      const notOffered = await send('patch', `/bills/${bill.id}`, cashier, {
        orderType: 'delivery',
      });
      expect(notOffered.status).toBe(400);
    });
  });

  describe('open bills and cancelling', () => {
    it('lists the open bills of the outlet, oldest first', async () => {
      const res = await get(`/outlets/${owner.mainId}/bills`, cashier);
      expect(res.status).toBe(200);
      expect(res.body.length).toBeGreaterThan(5);
      const times = res.body.map((b: any) => b.createdAt);
      expect(times).toEqual([...times].sort((a, b) => a.localeCompare(b)));
      expect(res.body[0]).toMatchObject({
        status: 'draft',
        tableLabel: 'T4',
        itemCount: 0,
        totalPaise: 0,
        createdByName: 'Staff cashier',
      });
      expect(
        (await get(`/outlets/${andheri}/bills`, owner.cookie)).body,
      ).toEqual([]);
      await get(`/outlets/${owner.mainId}/bills`, elsewhere).expect(403);
    });

    it('cancels a draft with a reason, keeps it, and locks it', async () => {
      const bill = await newBill();
      await add(bill.id, { itemId: tea });
      const noReason = await send(
        'post',
        `/bills/${bill.id}/cancel`,
        cashier,
        {},
      );
      expect(noReason.status).toBe(400);
      const res = await send('post', `/bills/${bill.id}/cancel`, cashier, {
        reason: 'Guest walked out',
      });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('cancelled');
      const open = await get(`/outlets/${owner.mainId}/bills`, cashier);
      expect(open.body.map((b: any) => b.id)).not.toContain(bill.id);
      const after = await add(bill.id, { itemId: tea });
      expect(after.status).toBe(409);
      expect(after.body.error.code).toBe('BILL_NOT_EDITABLE');
      expect((await get(`/bills/${bill.id}`, cashier)).body.lines).toHaveLength(
        1,
      );
      expect(await auditOf(owner.tenantId, 'bill.cancelled')).toEqual([
        {
          billId: bill.id,
          outletId: owner.mainId,
          outletName: expect.any(String),
          totalPaise: 2100,
          reason: 'Guest walked out',
        },
      ]);
    });

    it('never shows a bill to another restaurant or another outlet', async () => {
      const bill = await newBill();
      await get(`/bills/${bill.id}`, other.cookie).expect(404);
      await add(bill.id, { itemId: tea }, other.cookie).expect(404);
      await get(`/bills/${bill.id}`, elsewhere).expect(403);
      await get(`/bills/${bill.id}`, waiter).expect(403);
      await get(`/bills/${randomUUID()}`, cashier).expect(404);
    });
  });

  describe('how GST is charged', () => {
    it('takes GST out of the price when menu prices include it', async () => {
      await platform.db
        .updateTable('tenants')
        .set({ prices_include_tax: true })
        .where('id', '=', owner.tenantId)
        .execute();
      const bill = await newBill();
      const res = await add(bill.id, { itemId: tea });
      expect(res.body.pricesIncludeTax).toBe(true);
      expect(res.body.amounts).toMatchObject({
        grossPaise: 2000,
        taxablePaise: 1904,
        cgstPaise: 48,
        sgstPaise: 48,
        totalPaise: 2000,
      });
      await platform.db
        .updateTable('tenants')
        .set({ prices_include_tax: false })
        .where('id', '=', owner.tenantId)
        .execute();
    });

    it('charges no GST at an outlet that is not a regular taxpayer', async () => {
      const bill = await newBill(owner.cookie, 'dine_in', andheri);
      const res = await add(
        bill.id,
        { itemId: tea, quantity: 2 },
        owner.cookie,
      );
      expect(res.body.chargeTax).toBe(false);
      expect(res.body.taxGroups).toEqual([]);
      expect(res.body.amounts).toMatchObject({
        cgstPaise: 0,
        sgstPaise: 0,
        totalPaise: 4000,
      });
    });

    it('keeps paise when the outlet does not round', async () => {
      await send('patch', `/outlets/${andheri}/settings`, owner.cookie, {
        rounding: 'none',
      }).expect(200);
      await platform.db
        .updateTable('outlets')
        .set({ gst_type: 'regular', gstin: '27AAPFU0939F1ZV' })
        .where('id', '=', andheri)
        .execute();
      const bill = await newBill(owner.cookie, 'dine_in', andheri);
      await add(bill.id, { itemId: tea, quantity: 3 }, owner.cookie);
      const res = await send(
        'put',
        `/bills/${bill.id}/discount`,
        owner.cookie,
        { type: 'percent', value: 1500, reason: 'Staff meal' },
      );
      expect(res.body.amounts).toMatchObject({
        billDiscountPaise: 900,
        cgstPaise: 128,
        sgstPaise: 128,
        roundOffPaise: 0,
        totalPaise: 5356,
      });
    });
  });
});
