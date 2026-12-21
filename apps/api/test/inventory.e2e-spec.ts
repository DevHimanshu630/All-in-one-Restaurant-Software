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
import { TenantDbService } from '../src/database/tenant-db.service.js';
import { DeductionsService } from '../src/inventory/deductions.service.js';
import { InventoryModule } from '../src/inventory/inventory.module.js';
import { JsonLogger } from '../src/logging/json-logger.js';
import { MailModule } from '../src/mail/mail.module.js';
import { MenuModule } from '../src/menu/menu.module.js';
import { OrdersModule } from '../src/orders/orders.module.js';
import { OutletsModule } from '../src/outlets/outlets.module.js';
import { RealtimeModule } from '../src/realtime/realtime.module.js';
import { StaffModule } from '../src/staff/staff.module.js';

const RUN = randomUUID().slice(0, 8);
const email = (name: string) => `${name}-${RUN}@inventory-test.example`;
const PASSWORD = 'blue kettle forty';
const NEW_PASSWORD = 'green ladder sixty';

describe('Inventory (e2e)', () => {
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
  const ledgerSum = async (outletId: string, itemId: string) => {
    const row = await platform.db
      .selectFrom('stock_movements')
      .select((eb) => eb.fn.sum<string>('quantity').as('total'))
      .where('outlet_id', '=', outletId)
      .where('item_id', '=', itemId)
      .executeTakeFirstOrThrow();
    return Number(row.total ?? 0);
  };
  const movementsOf = (outletId: string, itemId: string) =>
    platform.db
      .selectFrom('stock_movements')
      .selectAll()
      .where('outlet_id', '=', outletId)
      .where('item_id', '=', itemId)
      .orderBy('seq')
      .execute();

  let owner: Awaited<ReturnType<typeof signupOwner>>;
  let other: Awaited<ReturnType<typeof signupOwner>>;
  let manager: string;
  let keeper: string;
  let cook: string;
  let cashier: string;
  let elsewhere: string;
  let andheri: string;
  let grains: string;
  let dairy: string;

  const inv = (outletId = owner.mainId) => `/outlets/${outletId}/inventory`;
  const item = async (body: object, by = owner.cookie) => {
    const res = await send('post', '/inventory/items', by, body);
    expect(res.status).toBe(201);
    return res.body as {
      id: string;
      code: string;
      units: any[];
      packUnits: any[];
    };
  };
  const buy = async (
    lines: object[],
    extra: object = {},
    outletId = owner.mainId,
    by = owner.cookie,
  ) =>
    send('post', `${inv(outletId)}/purchases`, by, {
      billDate: '2026-01-05',
      lines,
      ...extra,
    });
  const stockOf = async (
    itemId: string,
    outletId = owner.mainId,
    by = owner.cookie,
  ) => {
    const res = await get(`${inv(outletId)}/stock/${itemId}`, by);
    expect(res.status).toBe(200);
    return res.body;
  };
  /** A new item with `quantity` of its purchase unit in stock at the main outlet. */
  const stocked = async (
    name: string,
    quantity: number,
    pricePaise = 4000,
    extra: object = {},
  ) => {
    const created = await item({
      name,
      categoryId: grains,
      baseUnit: 'g',
      purchaseUnit: 'kg',
      ...extra,
    });
    const res = await buy([
      { itemId: created.id, quantity, unit: 'kg', pricePaise },
    ]);
    expect(res.status).toBe(201);
    return created.id;
  };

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
    manager = await addStaff(owner.cookie, 'manager', [owner.mainId, andheri]);
    keeper = await addStaff(owner.cookie, 'storekeeper', [owner.mainId]);
    cook = await addStaff(owner.cookie, 'kitchen', [owner.mainId]);
    cashier = await addStaff(owner.cookie, 'cashier', [owner.mainId]);
    elsewhere = await addStaff(owner.cookie, 'storekeeper', [andheri]);
    const category = async (name: string) =>
      (await send('post', '/inventory/categories', owner.cookie, { name })).body
        .id as string;
    grains = await category('Grains');
    dairy = await category('Dairy');
  });

  afterAll(async () => {
    const users = await platform.db
      .selectFrom('users')
      .select('tenant_id')
      .where('email', 'like', `%-${RUN}@inventory-test.example`)
      .execute();
    const ids = [...new Set(users.map((u) => u.tenant_id))];
    if (ids.length > 0)
      await platform.db.deleteFrom('tenants').where('id', 'in', ids).execute();
    await app.close();
  });

  describe('Categories (RMS-119)', () => {
    it('lets a storekeeper create, rename and switch off a category', async () => {
      const created = await send('post', '/inventory/categories', keeper, {
        name: 'Packaging',
      });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({
        name: 'Packaging',
        status: 'active',
        itemCount: 0,
      });
      const renamed = await send(
        'patch',
        `/inventory/categories/${created.body.id}`,
        keeper,
        { name: 'Packing material', status: 'inactive' },
      );
      expect(renamed.body).toMatchObject({
        name: 'Packing material',
        status: 'inactive',
      });
      await send(
        'delete',
        `/inventory/categories/${created.body.id}`,
        keeper,
      ).expect(204);
    });

    it('rejects the same name under the same parent, and allows it under another', async () => {
      const again = await send('post', '/inventory/categories', owner.cookie, {
        name: 'grains',
      });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('CATEGORY_NAME_TAKEN');
      const child = await send('post', '/inventory/categories', owner.cookie, {
        name: 'Rice',
        parentId: grains,
      });
      expect(child.status).toBe(201);
      expect(child.body.parentName).toBe('Grains');
      await send('post', '/inventory/categories', owner.cookie, {
        name: 'Rice',
        parentId: grains,
      }).expect(409);
      await send('post', '/inventory/categories', owner.cookie, {
        name: 'Rice',
        parentId: dairy,
      }).expect(201);
      // One level deep only.
      await send('post', '/inventory/categories', owner.cookie, {
        name: 'Basmati',
        parentId: child.body.id,
      }).expect(400);
    });

    it('does not delete a category that has items', async () => {
      const category = await send(
        'post',
        '/inventory/categories',
        owner.cookie,
        { name: 'Spices' },
      );
      await item({
        name: 'Turmeric',
        categoryId: category.body.id,
        baseUnit: 'g',
      });
      const res = await send(
        'delete',
        `/inventory/categories/${category.body.id}`,
        owner.cookie,
      );
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('CATEGORY_IN_USE');
      expect(res.body.error.message).toMatch(/Switch it off/);
    });

    it('keeps categories inside the restaurant and behind the permission', async () => {
      const theirs = await get('/inventory/categories', other.cookie);
      expect(theirs.body).toEqual([]);
      await send('patch', `/inventory/categories/${grains}`, other.cookie, {
        name: 'Stolen',
      }).expect(404);
      await get('/inventory/categories', cashier).expect(403);
      await send('post', '/inventory/categories', cook, {
        name: 'Nope',
      }).expect(403);
    });
  });

  describe('Items (RMS-120)', () => {
    it('creates an item with a category and a base unit', async () => {
      const created = await item({
        name: 'Basmati rice',
        categoryId: grains,
        baseUnit: 'g',
        purchaseUnit: 'kg',
      });
      expect(created).toMatchObject({
        name: 'Basmati rice',
        categoryName: 'Grains',
        baseUnit: 'g',
        purchaseUnit: { value: 'kg', factor: 1000 },
        hasMovements: false,
      });
      expect(created.code).toMatch(/^I\d{4}$/);
      const list = await get('/inventory/items?search=basmati', owner.cookie);
      expect(list.body.data.map((i: any) => i.id)).toContain(created.id);
      // No quantity can be given with an item.
      expect(created).not.toHaveProperty('quantity');
      expect(
        (await auditOf(owner.tenantId, 'inventory.item_created')).some(
          (a) => a.itemId === created.id,
        ),
      ).toBe(true);
    });

    it('rejects a code that is already used in the restaurant', async () => {
      await item({
        name: 'Sugar',
        code: 'SUG-1',
        categoryId: grains,
        baseUnit: 'g',
      });
      const again = await send('post', '/inventory/items', owner.cookie, {
        name: 'Brown sugar',
        code: 'sug-1',
        categoryId: grains,
        baseUnit: 'g',
      });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('ITEM_CODE_TAKEN');
      // Another restaurant can use the same code.
      const category = await send(
        'post',
        '/inventory/categories',
        other.cookie,
        { name: 'Grains' },
      );
      await send('post', '/inventory/items', other.cookie, {
        name: 'Sugar',
        code: 'SUG-1',
        categoryId: category.body.id,
        baseUnit: 'g',
      }).expect(201);
    });

    it('locks the base unit and forbids deleting once the item has movements', async () => {
      const fresh = await item({
        name: 'Maida',
        categoryId: grains,
        baseUnit: 'g',
      });
      await send('patch', `/inventory/items/${fresh.id}`, owner.cookie, {
        baseUnit: 'pc',
      }).expect(200);
      await send('patch', `/inventory/items/${fresh.id}`, owner.cookie, {
        baseUnit: 'g',
      }).expect(200);
      await buy([
        { itemId: fresh.id, quantity: 1, unit: 'kg', pricePaise: 3000 },
      ]);
      const change = await send(
        'patch',
        `/inventory/items/${fresh.id}`,
        owner.cookie,
        { baseUnit: 'pc' },
      );
      expect(change.status).toBe(409);
      expect(change.body.error.code).toBe('ITEM_HAS_MOVEMENTS');
      const remove = await send(
        'delete',
        `/inventory/items/${fresh.id}`,
        owner.cookie,
      );
      expect(remove.status).toBe(409);
      const off = await send(
        'patch',
        `/inventory/items/${fresh.id}`,
        owner.cookie,
        { status: 'inactive' },
      );
      expect(off.body.status).toBe('inactive');
      expect(
        (await auditOf(owner.tenantId, 'inventory.item_deactivated')).some(
          (a) => a.itemId === fresh.id,
        ),
      ).toBe(true);
      // A switched-off item cannot be bought.
      const res = await buy([
        { itemId: fresh.id, quantity: 1, unit: 'kg', pricePaise: 3000 },
      ]);
      expect(res.status).toBe(400);
    });

    it('deletes an item that was never used and hides items from other restaurants', async () => {
      const unused = await item({
        name: 'Saffron',
        categoryId: grains,
        baseUnit: 'g',
      });
      await get(`/inventory/items/${unused.id}`, other.cookie).expect(404);
      await send(
        'delete',
        `/inventory/items/${unused.id}`,
        other.cookie,
      ).expect(404);
      await send(
        'delete',
        `/inventory/items/${unused.id}`,
        owner.cookie,
      ).expect(204);
      await get(`/inventory/items/${unused.id}`, owner.cookie).expect(404);
    });
  });

  describe('Units (RMS-121)', () => {
    it('stores 2.5 kg as 2500 g', async () => {
      const id = await stocked('Wheat flour', 2.5);
      const stock = await stockOf(id);
      expect(stock.quantity).toBe(2500);
      expect(stock.baseUnit).toBe('g');
      expect(stock.purchaseQuantity).toBe(2.5);
      const [movement] = await movementsOf(owner.mainId, id);
      expect(movement.quantity).toBe('2500.000');
      expect(movement.entered_quantity).toBe('2.500');
      expect(movement.entered_unit).toBe('kg');
    });

    it('rejects a unit of another kind', async () => {
      const oil = await item({
        name: 'Sunflower oil',
        categoryId: grains,
        baseUnit: 'ml',
      });
      const res = await buy([
        { itemId: oil.id, quantity: 1, unit: 'kg', pricePaise: 100 },
      ]);
      expect(res.status).toBe(400);
      expect(res.body.error.details[0]).toMatchObject({
        field: 'lines.0.unit',
      });
      expect(res.body.error.details[0].message).toMatch(/kept in ml/);
      await send('post', '/inventory/items', owner.cookie, {
        name: 'Wrong unit',
        categoryId: grains,
        baseUnit: 'ml',
        purchaseUnit: 'kg',
      }).expect(400);
    });

    it('has packs per item, with a factor above zero', async () => {
      const eggs = await item({
        name: 'Eggs',
        categoryId: dairy,
        baseUnit: 'pc',
        packUnits: [{ name: 'Tray', factor: 30 }],
        purchaseUnit: 'Tray',
      });
      expect(eggs.packUnits).toHaveLength(1);
      const tray = eggs.packUnits[0];
      expect(tray).toMatchObject({ name: 'Tray', factor: 30, used: false });
      for (const factor of [0, -2]) {
        await send('post', `/inventory/items/${eggs.id}/packs`, owner.cookie, {
          name: 'Bad',
          factor,
        }).expect(400);
      }
      const bag = await send(
        'post',
        `/inventory/items/${eggs.id}/packs`,
        owner.cookie,
        { name: 'Crate', factor: 180 },
      );
      expect(bag.status).toBe(201);
      await buy([
        { itemId: eggs.id, quantity: 2, unit: tray.id, pricePaise: 18000 },
      ]);
      expect((await stockOf(eggs.id)).quantity).toBe(60);
      expect((await stockOf(eggs.id)).purchaseQuantity).toBe(2);
      // Used in a movement: what it holds can no longer change.
      const change = await send(
        'patch',
        `/inventory/packs/${tray.id}`,
        owner.cookie,
        { factor: 24 },
      );
      expect(change.status).toBe(409);
      expect(change.body.error.code).toBe('PACK_IN_USE');
      await send('patch', `/inventory/packs/${tray.id}`, owner.cookie, {
        status: 'inactive',
      }).expect(200);
      await send('post', `/inventory/items/${eggs.id}/packs`, owner.cookie, {
        name: 'Tray of 24',
        factor: 24,
      }).expect(201);
      // A pack of another item, or of another restaurant, is not a unit here.
      const rice = await item({
        name: 'Idli rice',
        categoryId: grains,
        baseUnit: 'g',
      });
      const wrong = await buy([
        {
          itemId: rice.id,
          quantity: 1,
          unit: bag.body.packUnits[1].id,
          pricePaise: 1,
        },
      ]);
      expect(wrong.status).toBe(400);
      await send('patch', `/inventory/packs/${tray.id}`, other.cookie, {
        name: 'Stolen',
      }).expect(404);
    });

    it('keeps a bag in kilograms as grams', async () => {
      const dal = await item({
        name: 'Toor dal',
        categoryId: grains,
        baseUnit: 'g',
        packUnits: [{ name: 'Bag', factor: 25, unit: 'kg' }],
      });
      expect(dal.packUnits[0].factor).toBe(25000);
      await buy([
        {
          itemId: dal.id,
          quantity: 3,
          unit: dal.packUnits[0].id,
          pricePaise: 250000,
        },
      ]);
      const stock = await stockOf(dal.id);
      expect(stock.quantity).toBe(75000);
      // 2,500 rupees for 25 kg is 100 rupees a kilogram.
      expect(stock.unitCostPaise).toBe(10000);
      expect(stock.valuePaise).toBe(750000);
    });
  });

  describe('Opening stock (RMS-122)', () => {
    let salt: string;
    let pepper: string;

    it('makes the stock equal to the opening quantity', async () => {
      salt = (
        await item({
          name: 'Salt',
          code: 'SALT',
          categoryId: grains,
          baseUnit: 'g',
        })
      ).id;
      pepper = (
        await item({
          name: 'Pepper',
          code: 'PEP',
          categoryId: grains,
          baseUnit: 'g',
        })
      ).id;
      const res = await send('post', `${inv(andheri)}/opening`, manager, {
        lines: [
          { itemId: salt, quantity: 12.5, unit: 'kg', unitCostPaise: 2000 },
        ],
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ saved: 1, errors: [] });
      expect(res.body.opening.lines[0]).toMatchObject({
        itemId: salt,
        quantity: 12500,
        enteredQuantity: 12.5,
        enteredUnit: 'kg',
        unitCostPaise: 2000,
        valuePaise: 25000,
      });
      expect((await stockOf(salt, andheri)).quantity).toBe(12500);
      const [movement] = await movementsOf(andheri, salt);
      expect(movement).toMatchObject({
        type: 'opening',
        source_type: 'opening',
        outlet_id: andheri,
      });
      expect(movement.created_by).toBeTruthy();
      expect(movement.created_at).toBeInstanceOf(Date);
    });

    it('reports bad rows of an import and saves the rest', async () => {
      const res = await send('post', `${inv(andheri)}/opening`, manager, {
        lines: [
          {
            itemCode: 'pep',
            quantity: '1,250',
            unit: 'g',
            unitCostPaise: '80000',
          },
          { itemCode: 'NOPE', quantity: 3 },
          { itemCode: 'SALT', quantity: 1 },
          { itemCode: 'SUG-1', quantity: 'many' },
          { itemCode: 'SUG-1', quantity: -4 },
        ],
      });
      expect(res.status).toBe(200);
      expect(res.body.saved).toBe(1);
      expect(res.body.errors.map((e: any) => e.row)).toEqual([2, 3, 4, 5]);
      expect(res.body.errors[0].message).toMatch(/No item has this code/);
      expect(res.body.errors[1].message).toMatch(/already entered/);
      expect(res.body.errors[2].message).toMatch(/Quantity/);
      expect((await stockOf(pepper, andheri)).quantity).toBe(1250);
      expect((await stockOf(salt, andheri)).quantity).toBe(12500);
    });

    it('lets an entry be removed until opening stock is finalised', async () => {
      const removed = await send(
        'delete',
        `${inv(andheri)}/opening/${pepper}`,
        manager,
      );
      expect(removed.status).toBe(200);
      expect(removed.body.lines.map((l: any) => l.itemId)).toEqual([salt]);
      expect((await stockOf(pepper, andheri)).quantity).toBe(0);
      // The ledger keeps both the entry and its reversal.
      expect(await movementsOf(andheri, pepper)).toHaveLength(2);
      const done = await send(
        'post',
        `${inv(andheri)}/opening/finalise`,
        manager,
      );
      expect(done.body.finalisedAt).toBeTruthy();
      for (const attempt of [
        send('post', `${inv(andheri)}/opening`, manager, {
          lines: [{ itemId: pepper, quantity: 1 }],
        }),
        send('delete', `${inv(andheri)}/opening/${salt}`, manager),
        send('post', `${inv(andheri)}/opening/finalise`, manager),
      ]) {
        const res = await attempt;
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('OPENING_FINALISED');
      }
    });

    it('is only for outlets the person works at', async () => {
      await send('post', `${inv(andheri)}/opening`, keeper, {
        lines: [{ itemId: pepper, quantity: 1 }],
      }).expect(403);
      await get(`${inv(andheri)}/opening`, keeper).expect(403);
      await get(`${inv(andheri)}/opening`, other.cookie).expect(404);
    });
  });

  describe('Purchases (RMS-123)', () => {
    let ghee: string;
    let purchaseId: string;

    it('adds the stock and remembers where it came from', async () => {
      ghee = (
        await item({
          name: 'Ghee',
          categoryId: dairy,
          baseUnit: 'ml',
          purchaseUnit: 'l',
        })
      ).id;
      const res = await send('post', `${inv()}/purchases`, keeper, {
        supplierName: 'Amul Dairy',
        supplierGstin: '27AAPFU0939F1ZV',
        billNumber: 'AD/118',
        billDate: '2026-01-05',
        lines: [
          {
            itemId: ghee,
            quantity: 5,
            unit: 'l',
            pricePaise: 60000,
            gstRate: 12,
          },
        ],
      });
      expect(res.status).toBe(201);
      purchaseId = res.body.id;
      expect(res.body).toMatchObject({
        number: expect.any(Number),
        supplierName: 'Amul Dairy',
        subtotalPaise: 300000,
        taxPaise: 36000,
        totalPaise: 336000,
        status: 'posted',
      });
      expect(res.body.lines[0]).toMatchObject({
        quantity: 5000,
        enteredQuantity: 5,
        enteredUnit: 'L',
        amountPaise: 300000,
        taxPaise: 36000,
      });
      expect((await stockOf(ghee)).quantity).toBe(5000);
      const [movement] = await movementsOf(owner.mainId, ghee);
      expect(movement).toMatchObject({
        type: 'purchase',
        source_type: 'purchase',
        source_id: purchaseId,
        source_ref: `Purchase ${res.body.number}`,
      });
      expect(movement.created_by).toBeTruthy();
      // Stock is valued without GST.
      expect((await stockOf(ghee)).unitCostPaise).toBe(60000);
    });

    it('adds each price to the history without changing older ones', async () => {
      await buy([{ itemId: ghee, quantity: 5, unit: 'l', pricePaise: 70000 }]);
      const stock = await stockOf(ghee);
      expect(stock.prices.map((p: any) => p.pricePaise)).toEqual([
        70000, 60000,
      ]);
      expect(stock.prices[1].supplierName).toBe('Amul Dairy');
      // Weighted average of 5 l at 600 and 5 l at 700.
      expect(stock.unitCostPaise).toBe(65000);
      expect(stock.valuePaise).toBe(650000);
    });

    it('cannot be edited, only cancelled with reversing movements', async () => {
      await send('patch', `/inventory/purchases/${purchaseId}`, owner.cookie, {
        billNumber: 'X',
      }).expect(404);
      await send('post', `/inventory/purchases/${purchaseId}/cancel`, keeper, {
        reason: 'Entered twice',
      }).expect(403);
      const res = await send(
        'post',
        `/inventory/purchases/${purchaseId}/cancel`,
        manager,
        { reason: 'Entered twice' },
      );
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'cancelled',
        cancelReason: 'Entered twice',
      });
      expect((await stockOf(ghee)).quantity).toBe(5000);
      const movements = await movementsOf(owner.mainId, ghee);
      expect(movements).toHaveLength(3);
      expect(movements[2]).toMatchObject({
        quantity: '-5000.000',
        reverses_id: movements[0].id,
        source_id: purchaseId,
      });
      await send('post', `/inventory/purchases/${purchaseId}/cancel`, manager, {
        reason: 'Again',
      }).expect(409);
    });

    it('does not cancel a purchase whose stock was already used', async () => {
      const id = await stocked('Besan', 2);
      const reasons = await get('/inventory/wastage-reasons', owner.cookie);
      await send('post', `${inv()}/wastage`, owner.cookie, {
        itemId: id,
        quantity: 1.5,
        unit: 'kg',
        reasonId: reasons.body[0].id,
      }).expect(201);
      const list = await get(`${inv()}/purchases?pageSize=1`, owner.cookie);
      const res = await send(
        'post',
        `/inventory/purchases/${list.body.data[0].id}/cancel`,
        owner.cookie,
        { reason: 'Wrong bill' },
      );
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('PURCHASE_USED');
      expect((await stockOf(id)).quantity).toBe(500);
    });

    it('is limited to the restaurant, the outlet and the permission', async () => {
      const line = { itemId: ghee, quantity: 1, unit: 'l', pricePaise: 1 };
      expect((await buy([line], {}, andheri, keeper)).status).toBe(403);
      expect((await buy([line], {}, owner.mainId, cook)).status).toBe(403);
      expect((await buy([line], {}, owner.mainId, other.cookie)).status).toBe(
        404,
      );
      await get(`/inventory/purchases/${purchaseId}`, other.cookie).expect(404);
      await get(`/inventory/purchases/${purchaseId}`, elsewhere).expect(403);
      expect((await buy([line], { billDate: '2999-01-01' })).status).toBe(400);
      expect((await buy([line], { supplierGstin: 'NOTAGSTIN' })).status).toBe(
        400,
      );
    });
  });

  describe('Stock in hand (RMS-124) and movements (RMS-125)', () => {
    it('always equals the sum of the ledger', async () => {
      const id = await stocked('Poha', 10);
      const reasons = await get('/inventory/wastage-reasons', owner.cookie);
      await send('post', `${inv()}/wastage`, owner.cookie, {
        itemId: id,
        quantity: 750,
        unit: 'g',
        reasonId: reasons.body[0].id,
      }).expect(201);
      await send('post', `${inv()}/adjustments`, owner.cookie, {
        itemId: id,
        direction: 'add',
        quantity: 0.333,
        unit: 'kg',
        reason: 'Found',
        note: 'Behind the shelf',
      }).expect(201);
      const stock = await stockOf(id);
      expect(stock.quantity).toBe(9583);
      expect(await ledgerSum(owner.mainId, id)).toBe(9583);
      const list = await get(`${inv()}/stock?search=poha`, owner.cookie);
      expect(list.body.data).toHaveLength(1);
      expect(list.body.data[0].quantity).toBe(9583);
      const history = await get(
        `${inv()}/movements?itemId=${id}`,
        owner.cookie,
      );
      expect(history.body.data.map((m: any) => m.type)).toEqual([
        'adjustment',
        'wastage',
        'purchase',
      ]);
      expect(history.body.data.map((m: any) => m.balanceAfter)).toEqual([
        9583, 9250, 10000,
      ]);
      expect(history.body.data[0]).toMatchObject({
        sourceRef: expect.stringMatching(/^Adjustment \d+$/),
        by: 'Owner asha',
        reversal: false,
      });
      const typed = await get(
        `${inv()}/movements?itemId=${id}&type=wastage`,
        owner.cookie,
      );
      expect(typed.body.meta.total).toBe(1);
    });

    it('has no way to set a quantity directly', async () => {
      const id = await stocked('Rava', 1);
      for (const method of ['put', 'patch', 'post'] as const) {
        const res = await send(method, `${inv()}/stock/${id}`, owner.cookie, {
          quantity: 999,
        });
        expect(res.status).toBe(404);
      }
      await send('patch', `/inventory/items/${id}`, owner.cookie, {
        quantity: 999,
      });
      expect((await stockOf(id)).quantity).toBe(1000);
    });

    it('never changes or deletes a movement', async () => {
      const id = await stocked('Jaggery', 1);
      const [movement] = await movementsOf(owner.mainId, id);
      await expect(
        platform.db
          .updateTable('stock_movements')
          .set({ quantity: '5' })
          .where('id', '=', movement.id)
          .execute(),
      ).rejects.toThrow(/cannot be changed or deleted/);
      await expect(
        platform.db
          .deleteFrom('stock_movements')
          .where('id', '=', movement.id)
          .execute(),
      ).rejects.toThrow(/cannot be changed or deleted/);
      // A movement always says where it came from.
      await expect(
        platform.db
          .insertInto('stock_movements')
          .values({
            tenant_id: owner.tenantId,
            outlet_id: owner.mainId,
            item_id: id,
            type: 'adjustment',
            quantity: '1',
            unit_cost: '0',
            value_paise: 0,
            balance_after: '1',
            avg_cost_after: '0',
            source_type: 'adjustment',
            source_id: null as unknown as string,
            business_date: '2026-01-01',
          })
          .execute(),
      ).rejects.toThrow(/source_id/);
    });

    it('applies movements made at the same moment', async () => {
      const created = await item({
        name: 'Peanuts',
        categoryId: grains,
        baseUnit: 'g',
      });
      const results = await Promise.all(
        Array.from({ length: 8 }, () =>
          buy([
            { itemId: created.id, quantity: 1, unit: 'kg', pricePaise: 12000 },
          ]),
        ),
      );
      expect(results.map((r) => r.status)).toEqual(Array(8).fill(201));
      expect((await stockOf(created.id)).quantity).toBe(8000);
      expect(await ledgerSum(owner.mainId, created.id)).toBe(8000);
      const numbers = results.map((r) => r.body.number);
      expect(new Set(numbers).size).toBe(8);
    });

    it('shows stock only for the outlets a person works at', async () => {
      await get(`${inv()}/stock`, keeper).expect(200);
      await get(`${inv(andheri)}/stock`, keeper).expect(403);
      await get(`${inv(andheri)}/movements`, keeper).expect(403);
      await get(`${inv(andheri)}/stock`, owner.cookie).expect(200);
      await get(`${inv()}/stock`, other.cookie).expect(404);
      await get(`${inv()}/stock`, cashier).expect(403);
      const theirs = await get(`${inv(other.mainId)}/stock`, other.cookie);
      expect(theirs.body.data.map((r: any) => r.name)).toEqual(['Sugar']);
    });

    it('pages through a long list', async () => {
      const first = await get(`${inv()}/stock?pageSize=5`, owner.cookie);
      expect(first.body.data).toHaveLength(5);
      expect(first.body.meta.total).toBeGreaterThan(10);
      const second = await get(
        `${inv()}/stock?pageSize=5&page=2`,
        owner.cookie,
      );
      expect(second.body.data[0].itemId).not.toBe(first.body.data[0].itemId);
      const names = first.body.data.map((r: any) => r.name.toLowerCase());
      expect(names).toEqual(
        [...names].sort((a: string, b: string) => a.localeCompare(b)),
      );
      // Costs are for people who may see them.
      const plain = await get(`${inv()}/stock?pageSize=5`, keeper);
      expect(plain.body.data[0].unitCostPaise).toBeNull();
      expect(plain.body.data[0].valuePaise).toBeNull();
      expect(first.body.data[0].unitCostPaise).not.toBeNull();
    });
  });

  describe('Minimum levels (RMS-126) and low-stock alerts (RMS-127)', () => {
    let id: string;
    const alertsOf = async (outletId = owner.mainId, by = owner.cookie) =>
      (await get(`${inv(outletId)}/alerts`, by)).body;
    const openAlerts = () =>
      platform.db
        .selectFrom('stock_alerts')
        .selectAll()
        .where('item_id', '=', id)
        .where('outlet_id', '=', owner.mainId)
        .orderBy('opened_at')
        .execute();

    it('saves a level per item and outlet', async () => {
      id = await stocked('Chana dal', 5);
      const res = await send('put', `${inv()}/levels`, keeper, {
        levels: [{ itemId: id, minLevel: 2, reorderQuantity: 10, unit: 'kg' }],
      });
      expect(res.body).toEqual({ updated: 1 });
      await send('put', `${inv(andheri)}/levels`, manager, {
        levels: [{ itemId: id, minLevel: 500 }],
      }).expect(200);
      expect(await stockOf(id)).toMatchObject({
        minLevel: 2000,
        reorderQuantity: 10000,
        low: false,
      });
      expect((await stockOf(id, andheri)).minLevel).toBe(500);
      const [audit] = (
        await auditOf(owner.tenantId, 'inventory.level_changed')
      ).filter((a) => a.itemId === id);
      expect(audit).toMatchObject({
        from: { minLevel: null },
        to: { minLevel: '2000 g', reorderQuantity: '10000 g' },
      });
    });

    it('rejects a negative level and people without the permission', async () => {
      await send('put', `${inv()}/levels`, keeper, {
        levels: [{ itemId: id, minLevel: -1 }],
      }).expect(400);
      await send('put', `${inv()}/levels`, cook, {
        levels: [{ itemId: id, minLevel: 1 }],
      }).expect(403);
      await send('put', `${inv(andheri)}/levels`, keeper, {
        levels: [{ itemId: id, minLevel: 1 }],
      }).expect(403);
    });

    it('opens one alert when stock reaches the minimum', async () => {
      const reasons = await get('/inventory/wastage-reasons', owner.cookie);
      const waste = (quantity: number) =>
        send('post', `${inv()}/wastage`, owner.cookie, {
          itemId: id,
          quantity,
          unit: 'kg',
          reasonId: reasons.body[0].id,
        }).expect(201);
      await waste(2.5);
      expect(
        (await alertsOf()).lowStock.some((a: any) => a.itemId === id),
      ).toBe(false);
      // Exactly at the minimum counts as low.
      await waste(0.5);
      const alerts = await alertsOf();
      expect(alerts.lowStock.find((a: any) => a.itemId === id)).toMatchObject({
        name: 'Chana dal',
        quantity: 2000,
        minLevel: 2000,
        reorderQuantity: 10000,
      });
      expect((await stockOf(id)).low).toBe(true);
      const low = await get(`${inv()}/stock?low=true`, owner.cookie);
      expect(low.body.data.map((r: any) => r.itemId)).toContain(id);
      // More movements while it is open make no second alert.
      await waste(0.5);
      await waste(0.25);
      expect(await openAlerts()).toHaveLength(1);
    });

    it('closes the alert when stock is above the minimum again', async () => {
      await buy([{ itemId: id, quantity: 5, unit: 'kg', pricePaise: 9000 }]);
      const rows = await openAlerts();
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe('resolved');
      expect(rows[0].resolved_at).toBeTruthy();
      expect(
        (await alertsOf()).lowStock.some((a: any) => a.itemId === id),
      ).toBe(false);
    });

    it('never marks an item without a level, and follows a changed level', async () => {
      const none = await item({
        name: 'Cardamom',
        categoryId: grains,
        baseUnit: 'g',
      });
      expect((await stockOf(none.id)).low).toBe(false);
      // Raising the level above the stock opens the alert at once.
      await send('put', `${inv()}/levels`, keeper, {
        levels: [{ itemId: id, minLevel: 50, unit: 'kg' }],
      }).expect(200);
      expect(
        (await alertsOf()).lowStock.some((a: any) => a.itemId === id),
      ).toBe(true);
      await send('put', `${inv()}/levels`, keeper, {
        levels: [{ itemId: id, minLevel: null }],
      }).expect(200);
      expect(
        (await alertsOf()).lowStock.some((a: any) => a.itemId === id),
      ).toBe(false);
      expect((await stockOf(id)).low).toBe(false);
    });

    it('shows alerts only to people of that outlet', async () => {
      await get(`${inv()}/alerts`, elsewhere).expect(403);
      await get(`${inv()}/alerts`, other.cookie).expect(404);
      await get(`${inv()}/alerts`, cashier).expect(403);
    });
  });

  describe('Wastage (RMS-128)', () => {
    let id: string;
    let reasonId: string;
    let entryId: string;

    it('has reasons the restaurant can add to', async () => {
      const reasons = await get('/inventory/wastage-reasons', cook);
      expect(reasons.body.map((r: any) => r.name)).toEqual(
        expect.arrayContaining(['Spoiled', 'Expired', 'Spilled', 'Damaged']),
      );
      const added = await send('post', '/inventory/wastage-reasons', keeper, {
        name: 'Burnt',
      });
      reasonId = added.body.find((r: any) => r.name === 'Burnt').id;
      await send('post', '/inventory/wastage-reasons', keeper, {
        name: 'burnt',
      }).expect(409);
      const expired = reasons.body.find((r: any) => r.name === 'Expired');
      expect(expired.builtIn).toBe(true);
      await send(
        'patch',
        `/inventory/wastage-reasons/${expired.id}`,
        owner.cookie,
        { status: 'inactive' },
      ).expect(409);
      expect(
        (await get('/inventory/wastage-reasons', other.cookie)).body.map(
          (r: any) => r.name,
        ),
      ).not.toContain('Burnt');
    });

    it('lets the kitchen record wastage, which reduces the stock', async () => {
      id = await stocked('Paneer', 4, 32000);
      const res = await send('post', `${inv()}/wastage`, cook, {
        itemId: id,
        quantity: 250,
        unit: 'g',
        reasonId,
        note: 'Left on the stove',
      });
      expect(res.status).toBe(201);
      entryId = res.body.id;
      expect(res.body).toMatchObject({
        kind: 'wastage',
        quantity: -250,
        reason: 'Burnt',
        quantityBefore: 4000,
        quantityAfter: 3750,
        status: 'posted',
        createdBy: 'Staff kitchen',
        // The cook may not see what it cost.
        valuePaise: null,
      });
      expect((await stockOf(id)).quantity).toBe(3750);
      const movements = await movementsOf(owner.mainId, id);
      expect(movements[1]).toMatchObject({
        type: 'wastage',
        source_type: 'wastage',
        source_id: entryId,
        reason: 'Burnt',
        value_paise: '-8000',
      });
      const list = await get(`${inv()}/wastage?itemId=${id}`, owner.cookie);
      expect(list.body.data[0]).toMatchObject({
        id: entryId,
        valuePaise: 8000,
      });
      const [audit] = (
        await auditOf(owner.tenantId, 'inventory.wastage_recorded')
      ).filter((a) => a.entryId === entryId);
      expect(audit).toMatchObject({ reason: 'Burnt', quantity: '-250 g' });
    });

    it('needs a reason and enough stock', async () => {
      await send('post', `${inv()}/wastage`, cook, {
        itemId: id,
        quantity: 1,
        unit: 'kg',
      }).expect(400);
      const tooMuch = await send('post', `${inv()}/wastage`, cook, {
        itemId: id,
        quantity: 40,
        unit: 'kg',
        reasonId,
      });
      expect(tooMuch.status).toBe(409);
      expect(tooMuch.body.error.code).toBe('INSUFFICIENT_STOCK');
      expect(tooMuch.body.error.message).toMatch(/Only 3750 g/);
      await send('post', `${inv(andheri)}/wastage`, cook, {
        itemId: id,
        quantity: 1,
        unit: 'g',
        reasonId,
      }).expect(403);
      await send('post', `${inv()}/wastage`, cashier, {
        itemId: id,
        quantity: 1,
        unit: 'g',
        reasonId,
      }).expect(403);
    });

    it('is taken back with a reversal that stays on record', async () => {
      await send('patch', `/inventory/wastage/${entryId}`, owner.cookie, {
        quantity: 1,
      }).expect(404);
      await send(
        'delete',
        `/inventory/wastage/${entryId}`,
        owner.cookie,
      ).expect(404);
      await send('post', `/inventory/wastage/${entryId}/reverse`, cook, {
        reason: 'Wrong item',
      }).expect(403);
      const res = await send(
        'post',
        `/inventory/wastage/${entryId}/reverse`,
        manager,
        { reason: 'Wrong item' },
      );
      expect(res.body).toMatchObject({
        status: 'reversed',
        reverseReason: 'Wrong item',
        reversedBy: 'Staff manager',
      });
      expect((await stockOf(id)).quantity).toBe(4000);
      expect(await movementsOf(owner.mainId, id)).toHaveLength(3);
      expect(
        (await auditOf(owner.tenantId, 'inventory.wastage_reversed')).some(
          (a) => a.entryId === entryId,
        ),
      ).toBe(true);
      await send('post', `/inventory/wastage/${entryId}/reverse`, manager, {
        reason: 'Again',
      }).expect(409);
    });
  });

  describe('Adjustments (RMS-129)', () => {
    let id: string;

    it('changes stock by exactly the quantity, up or down', async () => {
      id = await stocked('Cashew', 2, 90000);
      const up = await send('post', `${inv()}/adjustments`, manager, {
        itemId: id,
        direction: 'add',
        quantity: 0.125,
        unit: 'kg',
        reason: 'Entry mistake',
        note: 'Purchase 4 was short by 125 g',
      });
      expect(up.status).toBe(201);
      expect(up.body).toMatchObject({
        quantity: 125,
        quantityBefore: 2000,
        quantityAfter: 2125,
      });
      const down = await send('post', `${inv()}/adjustments`, manager, {
        itemId: id,
        direction: 'remove',
        quantity: 25,
        unit: 'g',
        reason: 'Entry mistake',
        note: 'Typed 125 instead of 100',
      });
      expect(down.body).toMatchObject({
        quantity: -25,
        quantityBefore: 2125,
        quantityAfter: 2100,
      });
      expect((await stockOf(id)).quantity).toBe(2100);
      const audits = (
        await auditOf(owner.tenantId, 'inventory.adjustment_recorded')
      ).filter((a) => a.itemId === id);
      expect(audits[1]).toMatchObject({
        quantityBefore: 2125,
        quantityAfter: 2100,
        reason: 'Entry mistake',
        outletName: expect.any(String),
      });
      const list = await get(`${inv()}/adjustments?itemId=${id}`, keeper);
      expect(list.body.meta.total).toBe(2);
    });

    it('needs a reason, a note and the adjustment permission', async () => {
      const body = { itemId: id, direction: 'add', quantity: 1, unit: 'kg' };
      await send('post', `${inv()}/adjustments`, manager, {
        ...body,
        reason: 'x',
      }).expect(400);
      await send('post', `${inv()}/adjustments`, manager, {
        ...body,
        note: 'x',
      }).expect(400);
      const before = (await movementsOf(owner.mainId, id)).length;
      await send('post', `${inv()}/adjustments`, keeper, {
        ...body,
        reason: 'Found',
        note: 'On the shelf',
      }).expect(403);
      expect(await movementsOf(owner.mainId, id)).toHaveLength(before);
      await send('post', `${inv(owner.mainId)}/adjustments`, other.cookie, {
        ...body,
        reason: 'Found',
        note: 'On the shelf',
      }).expect(404);
      // Cannot take out more than there is.
      await send('post', `${inv()}/adjustments`, manager, {
        ...body,
        direction: 'remove',
        quantity: 50,
        reason: 'Entry mistake',
        note: 'Too much',
      }).expect(409);
    });
  });

  describe('Stock counts (RMS-130) and reconciliation (RMS-131)', () => {
    let countId: string;
    let almond: string;
    let raisin: string;
    let fig: string;
    let nuts: string;

    it('counts over several sittings without changing stock', async () => {
      nuts = (
        await send('post', '/inventory/categories', owner.cookie, {
          name: 'Dry fruits',
        })
      ).body.id;
      const make = async (name: string, kg: number) => {
        const created = await item({ name, categoryId: nuts, baseUnit: 'g' });
        await buy([
          { itemId: created.id, quantity: kg, unit: 'kg', pricePaise: 80000 },
        ]);
        return created.id;
      };
      almond = await make('Almond', 3);
      raisin = await make('Raisin', 2);
      fig = await make('Fig', 1);
      const started = await send('post', `${inv()}/counts`, keeper, {
        categoryId: nuts,
      });
      expect(started.status).toBe(201);
      countId = started.body.id;
      expect(started.body).toMatchObject({
        status: 'draft',
        itemCount: 3,
        countedCount: 0,
        startedBy: 'Staff storekeeper',
        showsSystem: false,
      });
      // Blind: the person counting does not see what the system expects.
      expect(started.body.lines[0].systemQuantity).toBeNull();
      await send('post', `${inv()}/counts`, keeper, {}).expect(409);
      const first = await send(
        'put',
        `/inventory/counts/${countId}/lines`,
        keeper,
        { lines: [{ itemId: almond, quantity: 2.8, unit: 'kg' }] },
      );
      expect(first.body).toMatchObject({
        status: 'in_progress',
        countedCount: 1,
      });
      const second = await send(
        'put',
        `/inventory/counts/${countId}/lines`,
        keeper,
        {
          lines: [
            { itemId: raisin, quantity: 2000 },
            { itemId: almond, quantity: 2.75, unit: 'kg' },
          ],
        },
      );
      expect(second.body.countedCount).toBe(2);
      expect(
        second.body.lines.find((l: any) => l.itemId === almond),
      ).toMatchObject({ countedQuantity: 2750, enteredQuantity: 2.75 });
      expect((await stockOf(almond)).quantity).toBe(3000);
      expect(await movementsOf(owner.mainId, almond)).toHaveLength(1);
      await send('put', `/inventory/counts/${countId}/lines`, elsewhere, {
        lines: [{ itemId: almond, quantity: 1 }],
      }).expect(403);
    });

    it('stores the system quantity when it is submitted, then locks', async () => {
      const res = await send(
        'post',
        `/inventory/counts/${countId}/submit`,
        keeper,
      );
      expect(res.body).toMatchObject({
        status: 'submitted',
        submittedBy: 'Staff storekeeper',
      });
      expect(res.body.submittedAt).toBeTruthy();
      // Still hidden from the storekeeper.
      expect(res.body.lines[0].systemQuantity).toBeNull();
      await send('put', `/inventory/counts/${countId}/lines`, keeper, {
        lines: [{ itemId: almond, quantity: 3 }],
      }).expect(409);
      await send('post', `/inventory/counts/${countId}/submit`, keeper).expect(
        409,
      );
      const lines = await platform.db
        .selectFrom('stock_count_lines')
        .selectAll()
        .where('count_id', '=', countId)
        .execute();
      expect(lines.find((l) => l.item_id === almond)).toMatchObject({
        counted_quantity: '2750.000',
        system_quantity: '3000.000',
      });
      expect(await movementsOf(owner.mainId, almond)).toHaveLength(1);
    });

    it('shows the difference to the manager', async () => {
      const res = await get(`/inventory/counts/${countId}`, manager);
      expect(res.body.showsSystem).toBe(true);
      const line = (id: string) =>
        res.body.lines.find((l: any) => l.itemId === id);
      expect(line(almond)).toMatchObject({
        systemQuantity: 3000,
        countedQuantity: 2750,
        variance: -250,
        varianceValuePaise: -20000,
      });
      expect(line(raisin)).toMatchObject({
        variance: 0,
        varianceValuePaise: 0,
      });
      // Not counted: no difference is claimed.
      expect(line(fig)).toMatchObject({
        countedQuantity: null,
        variance: null,
      });
      expect(res.body.varianceValuePaise).toBe(-20000);
    });

    it('rejecting changes nothing and lets it be counted again', async () => {
      await send('post', `/inventory/counts/${countId}/reject`, keeper, {
        comment: 'Count the almonds again',
      }).expect(403);
      await send(
        'post',
        `/inventory/counts/${countId}/reject`,
        manager,
        {},
      ).expect(400);
      const rejected = await send(
        'post',
        `/inventory/counts/${countId}/reject`,
        manager,
        { comment: 'Count the almonds again' },
      );
      expect(rejected.body).toMatchObject({
        status: 'rejected',
        decisionComment: 'Count the almonds again',
      });
      expect(await movementsOf(owner.mainId, almond)).toHaveLength(1);
      expect((await stockOf(almond)).quantity).toBe(3000);
      await send(
        'post',
        `/inventory/counts/${countId}/approve`,
        manager,
        {},
      ).expect(409);
      const again = await send(
        'post',
        `/inventory/counts/${countId}/recount`,
        keeper,
      );
      expect(again.body.status).toBe('in_progress');
      await send('put', `/inventory/counts/${countId}/lines`, keeper, {
        lines: [
          { itemId: almond, quantity: 2.9, unit: 'kg' },
          { itemId: fig, quantity: 1100 },
        ],
      }).expect(200);
      await send('post', `/inventory/counts/${countId}/submit`, keeper).expect(
        200,
      );
    });

    it('approving makes the stock equal the count, once', async () => {
      await send(
        'post',
        `/inventory/counts/${countId}/approve`,
        keeper,
        {},
      ).expect(403);
      const res = await send(
        'post',
        `/inventory/counts/${countId}/approve`,
        manager,
        { comment: 'Checked' },
      );
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'approved',
        decidedBy: 'Staff manager',
      });
      expect((await stockOf(almond)).quantity).toBe(2900);
      expect((await stockOf(fig)).quantity).toBe(1100);
      expect((await stockOf(raisin)).quantity).toBe(2000);
      const moved = await movementsOf(owner.mainId, almond);
      expect(moved[1]).toMatchObject({
        type: 'count',
        quantity: '-100.000',
        source_type: 'count',
        source_id: countId,
      });
      // No difference, no movement.
      expect(await movementsOf(owner.mainId, raisin)).toHaveLength(1);
      const second = await send(
        'post',
        `/inventory/counts/${countId}/approve`,
        manager,
        {},
      );
      expect(second.status).toBe(409);
      expect(second.body.error.code).toBe('COUNT_STATUS');
      expect(await movementsOf(owner.mainId, almond)).toHaveLength(2);
      const [audit] = (
        await auditOf(owner.tenantId, 'inventory.count_approved')
      ).filter((a) => a.countId === countId);
      expect(audit).toMatchObject({ itemsChanged: 2, comment: 'Checked' });
      // Everyone sees the result once it is approved.
      const seen = await get(`/inventory/counts/${countId}`, keeper);
      expect(
        seen.body.lines.find((l: any) => l.itemId === almond).variance,
      ).toBe(-100);
      await get(`/inventory/counts/${countId}`, other.cookie).expect(404);
    });

    it('discards a count that was not submitted', async () => {
      const started = await send('post', `${inv()}/counts`, keeper, {
        categoryId: nuts,
      });
      await send(
        'delete',
        `/inventory/counts/${started.body.id}`,
        keeper,
      ).expect(204);
      await get(`/inventory/counts/${started.body.id}`, keeper).expect(404);
      const list = await get(`${inv()}/counts`, keeper);
      expect(list.body.data.map((c: any) => c.id)).toEqual([countId]);
    });
  });

  describe('Transfers (RMS-132)', () => {
    let tea: string;
    let transferId: string;

    it('takes stock out of the sender when it is dispatched', async () => {
      tea = await stocked('Tea leaves', 10, 50000);
      const draft = await send('post', '/inventory/transfers', keeper, {
        fromOutletId: owner.mainId,
        toOutletId: andheri,
        lines: [{ itemId: tea, quantity: 4, unit: 'kg' }],
      });
      expect(draft.status).toBe(201);
      transferId = draft.body.id;
      expect(draft.body).toMatchObject({
        status: 'draft',
        canDispatch: true,
        canReceive: false,
      });
      // A draft changes nothing.
      expect((await stockOf(tea)).quantity).toBe(10000);
      await send('put', `/inventory/transfers/${transferId}`, keeper, {
        lines: [{ itemId: tea, quantity: 3, unit: 'kg' }],
      }).expect(200);
      // Only the sending outlet can send it.
      await send(
        'post',
        `/inventory/transfers/${transferId}/dispatch`,
        elsewhere,
      ).expect(403);
      const sent = await send(
        'post',
        `/inventory/transfers/${transferId}/dispatch`,
        keeper,
      );
      expect(sent.body.status).toBe('dispatched');
      expect((await stockOf(tea)).quantity).toBe(7000);
      expect((await stockOf(tea, andheri)).quantity).toBe(0);
      await send('put', `/inventory/transfers/${transferId}`, keeper, {
        lines: [{ itemId: tea, quantity: 1, unit: 'kg' }],
      }).expect(409);
    });

    it('adds what arrived to the receiver and writes off what did not', async () => {
      // Only the receiving outlet can receive it.
      await send(
        'post',
        `/inventory/transfers/${transferId}/receive`,
        keeper,
        {},
      ).expect(403);
      await send(
        'post',
        `/inventory/transfers/${transferId}/receive`,
        elsewhere,
        {
          lines: [{ itemId: tea, receivedQuantity: 3.5 }],
        },
      ).expect(400);
      const res = await send(
        'post',
        `/inventory/transfers/${transferId}/receive`,
        elsewhere,
        { lines: [{ itemId: tea, receivedQuantity: 2.5 }] },
      );
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'received',
        receivedBy: 'Staff storekeeper',
      });
      expect(res.body.lines[0]).toMatchObject({
        quantity: 3000,
        receivedQuantity: 2500,
        shortQuantity: 500,
      });
      expect((await stockOf(tea, andheri)).quantity).toBe(2500);
      const out = await movementsOf(owner.mainId, tea);
      const into = await movementsOf(andheri, tea);
      expect(out[1]).toMatchObject({
        type: 'transfer_out',
        quantity: '-3000.000',
        source_type: 'transfer',
        source_id: transferId,
      });
      expect(into[0]).toMatchObject({
        type: 'transfer_in',
        quantity: '3000.000',
        source_type: 'transfer',
        source_id: transferId,
        // It arrives at what it cost the sender.
        unit_cost: out[1].unit_cost,
      });
      expect(into[1]).toMatchObject({
        type: 'wastage',
        quantity: '-500.000',
        reason: 'Short received in transfer',
      });
      expect(out[1].created_by).not.toBe(into[0].created_by);
      const wastage = await get(`${inv(andheri)}/wastage`, manager);
      expect(wastage.body.data[0]).toMatchObject({
        reason: 'Short received in transfer',
        quantity: -500,
        valuePaise: 25000,
      });
    });

    it('cannot change once it is received', async () => {
      for (const action of ['dispatch', 'receive', 'cancel']) {
        const res = await send(
          'post',
          `/inventory/transfers/${transferId}/${action}`,
          owner.cookie,
          { reason: 'Too late', lines: [] },
        );
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('TRANSFER_STATUS');
      }
    });

    it('works only between outlets of the same restaurant', async () => {
      const res = await send('post', '/inventory/transfers', owner.cookie, {
        fromOutletId: owner.mainId,
        toOutletId: other.mainId,
        lines: [{ itemId: tea, quantity: 1, unit: 'kg' }],
      });
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].field).toBe('toOutletId');
      await send('post', '/inventory/transfers', owner.cookie, {
        fromOutletId: owner.mainId,
        toOutletId: owner.mainId,
        lines: [{ itemId: tea, quantity: 1, unit: 'kg' }],
      }).expect(400);
      // Sending needs access to the outlet that sends.
      await send('post', '/inventory/transfers', elsewhere, {
        fromOutletId: owner.mainId,
        toOutletId: andheri,
        lines: [{ itemId: tea, quantity: 1, unit: 'kg' }],
      }).expect(403);
      await get(`/inventory/transfers/${transferId}`, other.cookie).expect(404);
      expect(
        (await get('/inventory/transfers', other.cookie)).body.data,
      ).toEqual([]);
      // Both sides see it.
      for (const who of [keeper, elsewhere]) {
        const list = await get('/inventory/transfers', who);
        expect(list.body.data.map((t: any) => t.id)).toContain(transferId);
      }
    });

    it('puts stock back when a sent transfer is cancelled, and refuses to send what is not there', async () => {
      const tooMuch = await send('post', '/inventory/transfers', keeper, {
        fromOutletId: owner.mainId,
        toOutletId: andheri,
        lines: [{ itemId: tea, quantity: 70, unit: 'kg' }],
        dispatch: true,
      });
      expect(tooMuch.status).toBe(409);
      expect(tooMuch.body.error.code).toBe('INSUFFICIENT_STOCK');
      const sent = await send('post', '/inventory/transfers', keeper, {
        fromOutletId: owner.mainId,
        toOutletId: andheri,
        lines: [{ itemId: tea, quantity: 2, unit: 'kg' }],
        dispatch: true,
      });
      expect(sent.body.status).toBe('dispatched');
      expect((await stockOf(tea)).quantity).toBe(5000);
      const cancelled = await send(
        'post',
        `/inventory/transfers/${sent.body.id}/cancel`,
        keeper,
        { reason: 'Van broke down' },
      );
      expect(cancelled.body.status).toBe('cancelled');
      expect((await stockOf(tea)).quantity).toBe(7000);
      expect((await stockOf(tea, andheri)).quantity).toBe(2500);
    });
  });

  describe('Batches (RMS-134) and expiry (RMS-135)', () => {
    let milk: string;
    let curd: string;
    const day = (offset: number) => {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() + offset);
      return d.toISOString().slice(0, 10);
    };
    const line = (extra: object) => ({
      itemId: milk,
      quantity: 10,
      unit: 'l',
      pricePaise: 6000,
      ...extra,
    });

    it('needs a batch number, and an expiry date when expiry is tracked', async () => {
      milk = (
        await item({
          name: 'Milk',
          categoryId: dairy,
          baseUnit: 'ml',
          trackExpiry: true,
        })
      ).id;
      const noBatch = await buy([line({})]);
      expect(noBatch.status).toBe(400);
      expect(noBatch.body.error.details[0]).toMatchObject({
        field: 'lines.0.batchNumber',
      });
      const noExpiry = await buy([line({ batchNumber: 'M-1' })]);
      expect(noExpiry.status).toBe(400);
      expect(noExpiry.body.error.details[0].field).toBe('lines.0.expiryOn');
      expect((await stockOf(milk)).quantity).toBe(0);
      // Batch tracking without expiry needs only the number.
      curd = (
        await item({
          name: 'Curd',
          categoryId: dairy,
          baseUnit: 'g',
          trackBatches: true,
        })
      ).id;
      const res = await buy([
        {
          itemId: curd,
          quantity: 5,
          unit: 'kg',
          pricePaise: 8000,
          batchNumber: 'C-1',
        },
      ]);
      expect(res.status).toBe(201);
      // Items without tracking work as before.
      const plain = await stocked('Bay leaf', 1);
      expect((await stockOf(plain)).batches).toEqual([]);
    });

    it('keeps the batches equal to the stock, soonest expiry first', async () => {
      await buy([line({ batchNumber: 'M-LATE', expiryOn: day(20) })]);
      await buy([line({ batchNumber: 'M-SOON', expiryOn: day(3) })]);
      await buy([
        line({ batchNumber: 'M-OLD', expiryOn: day(-2), quantity: 4 }),
      ]);
      const stock = await stockOf(milk);
      expect(stock.quantity).toBe(24000);
      expect(
        stock.batches.map((b: any) => [b.batchNumber, b.quantity, b.state]),
      ).toEqual([
        ['M-OLD', 4000, 'expired'],
        ['M-SOON', 10000, 'expiring'],
        ['M-LATE', 10000, 'ok'],
      ]);
      expect(
        stock.batches.reduce((s: number, b: any) => s + b.quantity, 0),
      ).toBe(stock.quantity);
      expect(stock.looseQuantity).toBe(0);
      expect(stock.batches[1].daysLeft).toBe(3);
    });

    it('never takes more from a batch than it holds', async () => {
      const stock = await stockOf(milk);
      const soon = stock.batches.find((b: any) => b.batchNumber === 'M-SOON');
      const reasons = await get('/inventory/wastage-reasons', owner.cookie);
      const reasonId = reasons.body[0].id;
      const tooMuch = await send('post', `${inv()}/wastage`, owner.cookie, {
        itemId: milk,
        quantity: 11,
        unit: 'l',
        reasonId,
        batchId: soon.id,
      });
      expect(tooMuch.status).toBe(409);
      expect(tooMuch.body.error.code).toBe('BATCH_INSUFFICIENT');
      await send('post', `${inv()}/wastage`, owner.cookie, {
        itemId: milk,
        quantity: 2,
        unit: 'l',
        reasonId,
        batchId: soon.id,
      }).expect(201);
      const after = await stockOf(milk);
      expect(
        after.batches.find((b: any) => b.batchNumber === 'M-SOON').quantity,
      ).toBe(8000);
      expect(after.quantity).toBe(22000);
    });

    it('lists what has expired and what expires soon', async () => {
      const expired = await get(`${inv()}/batches?state=expired`, keeper);
      expect(expired.body.map((b: any) => b.batchNumber)).toEqual(['M-OLD']);
      const soon = await get(`${inv()}/batches?state=expiring`, keeper);
      expect(soon.body.map((b: any) => b.batchNumber)).toEqual(['M-SOON']);
      // Curd is tracked by batch but not by expiry: never on these lists.
      const all = await get(`${inv()}/batches`, keeper);
      expect(all.body.map((b: any) => b.batchNumber)).toContain('C-1');
      const alerts = await get(`${inv()}/alerts`, keeper);
      expect(alerts.body).toMatchObject({
        expired: 1,
        expiringSoon: 1,
        warningDays: 7,
      });
      await get(`${inv()}/batches`, elsewhere).expect(403);
      await get(`${inv()}/batches`, other.cookie).expect(404);
      // The warning period is a setting of the outlet.
      await send('patch', `/outlets/${owner.mainId}/settings`, owner.cookie, {
        expiryWarningDays: 30,
      }).expect(200);
      expect(
        (await get(`${inv()}/batches?state=expiring`, keeper)).body,
      ).toHaveLength(2);
      await send('patch', `/outlets/${owner.mainId}/settings`, owner.cookie, {
        expiryWarningDays: null,
      }).expect(200);
    });

    it('does not send expired stock to another outlet', async () => {
      const res = await send('post', '/inventory/transfers', keeper, {
        fromOutletId: owner.mainId,
        toOutletId: andheri,
        lines: [{ itemId: milk, quantity: 20, unit: 'l' }],
        dispatch: true,
      });
      expect(res.status).toBe(409);
      expect(res.body.error.message).toMatch(/expired/);
      // 18 litres are not expired: the soonest batch goes first.
      const ok = await send('post', '/inventory/transfers', keeper, {
        fromOutletId: owner.mainId,
        toOutletId: andheri,
        lines: [{ itemId: milk, quantity: 9, unit: 'l' }],
        dispatch: true,
      });
      expect(ok.status).toBe(201);
      const here = await stockOf(milk);
      expect(here.batches.map((b: any) => [b.batchNumber, b.quantity])).toEqual(
        [
          ['M-OLD', 4000],
          ['M-LATE', 9000],
        ],
      );
      await send(
        'post',
        `/inventory/transfers/${ok.body.id}/receive`,
        elsewhere,
        {},
      ).expect(200);
      // The batches arrive with their numbers and dates.
      const there = await stockOf(milk, andheri);
      expect(
        there.batches.map((b: any) => [b.batchNumber, b.quantity, b.expiryOn]),
      ).toEqual([
        ['M-SOON', 8000, day(3)],
        ['M-LATE', 1000, day(20)],
      ]);
    });

    it('writes off an expired batch as wastage in one step', async () => {
      const stock = await stockOf(milk);
      const old = stock.batches.find((b: any) => b.batchNumber === 'M-OLD');
      const late = stock.batches.find((b: any) => b.batchNumber === 'M-LATE');
      const notYet = await send(
        'post',
        `/inventory/batches/${late.id}/write-off`,
        cook,
        {},
      );
      expect(notYet.status).toBe(409);
      expect(notYet.body.error.code).toBe('BATCH_NOT_EXPIRED');
      await send(
        'post',
        `/inventory/batches/${old.id}/write-off`,
        cashier,
        {},
      ).expect(403);
      const res = await send(
        'post',
        `/inventory/batches/${old.id}/write-off`,
        cook,
        {},
      );
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        kind: 'wastage',
        reason: 'Expired',
        quantity: -4000,
        batchNumber: 'M-OLD',
      });
      expect(res.body.note).toMatch(/M-OLD expired on/);
      expect((await stockOf(milk)).quantity).toBe(9000);
      expect(
        (await get(`${inv()}/batches?state=expired`, keeper)).body,
      ).toEqual([]);
      expect(
        (await auditOf(owner.tenantId, 'inventory.wastage_recorded')).some(
          (a) => a.entryId === res.body.id && a.reason === 'Expired',
        ),
      ).toBe(true);
      await send(
        'post',
        `/inventory/batches/${old.id}/write-off`,
        cook,
        {},
      ).expect(409);
    });
  });

  describe('Valuation (RMS-133) and reports (RMS-136)', () => {
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 2 * 86_400_000)
      .toISOString()
      .slice(0, 10);

    it('values each item at quantity times cost, and adds up', async () => {
      const res = await get(
        `/inventory/valuation?outletId=${owner.mainId}`,
        owner.cookie,
      );
      expect(res.status).toBe(200);
      expect(res.body.method).toBe('weighted_average');
      const rows = res.body.rows as any[];
      expect(rows.length).toBeGreaterThan(10);
      for (const row of rows) {
        const perBase = row.unitCostPaise / (row.baseUnit === 'pc' ? 1 : 1000);
        expect(Math.abs(row.valuePaise - row.quantity * perBase)).toBeLessThan(
          2,
        );
      }
      const sum = (list: any[]) => list.reduce((s, r) => s + r.valuePaise, 0);
      expect(sum(res.body.categories)).toBe(sum(rows));
      expect(sum(res.body.outlets)).toBe(sum(rows));
      expect(res.body.totalPaise).toBe(sum(rows));
      const dairyTotal = res.body.categories.find(
        (c: any) => c.categoryId === dairy,
      ).valuePaise;
      expect(dairyTotal).toBe(sum(rows.filter((r) => r.categoryId === dairy)));
      // The stock screen shows the same value.
      const ghee = rows.find((r) => r.name === 'Ghee');
      expect(ghee).toMatchObject({ quantity: 5000, valuePaise: 350000 });
    });

    it('covers every outlet for an owner and only their own for others', async () => {
      const all = await get('/inventory/valuation', owner.cookie);
      expect(all.body.outlets).toHaveLength(2);
      const one = await get('/inventory/valuation', manager);
      expect(one.body.outlets).toHaveLength(2);
      await get(`/inventory/valuation?outletId=${andheri}`, keeper).expect(403);
      // Costs are not for the storekeeper at all.
      await get(`/inventory/valuation?outletId=${owner.mainId}`, keeper).expect(
        403,
      );
      const theirs = await get('/inventory/valuation', other.cookie);
      expect(theirs.body.rows).toEqual([]);
    });

    it('gives the value as it was at the end of a past day', async () => {
      const past = await get(
        `/inventory/valuation?outletId=${owner.mainId}&date=${yesterday}`,
        owner.cookie,
      );
      expect(past.body).toMatchObject({
        date: yesterday,
        rows: [],
        totalPaise: 0,
      });
      const now = await get(
        `/inventory/valuation?outletId=${owner.mainId}&date=${today}`,
        owner.cookie,
      );
      const live = await get(
        `/inventory/valuation?outletId=${owner.mainId}`,
        owner.cookie,
      );
      expect(now.body.totalPaise).toBe(live.body.totalPaise);
    });

    it('reports opening plus in minus out as closing, equal to the stock screen', async () => {
      const res = await get(
        `/inventory/reports/stock-summary?outletId=${owner.mainId}&from=${yesterday}&to=${today}`,
        owner.cookie,
      );
      expect(res.status).toBe(200);
      const stock = await get(`${inv()}/stock?pageSize=100`, owner.cookie);
      expect(res.body.rows.length).toBeGreaterThan(10);
      for (const row of res.body.rows) {
        expect(row.opening + row.inward - row.outward).toBeCloseTo(
          row.closing,
          3,
        );
        const shown = stock.body.data.find((s: any) => s.itemId === row.itemId);
        if (shown) expect(row.closing).toBe(shown.quantity);
        expect(row.inward).toBe(
          Number(
            (
              await platform.db
                .selectFrom('stock_movements')
                .select((eb) => eb.fn.sum<string>('quantity').as('n'))
                .where('outlet_id', '=', owner.mainId)
                .where('item_id', '=', row.itemId)
                .where('quantity', '>', '0')
                .executeTakeFirstOrThrow()
            ).n ?? 0,
          ),
        );
      }
      const valuation = await get(
        `/inventory/valuation?outletId=${owner.mainId}`,
        owner.cookie,
      );
      expect(res.body.closingValuePaise).toBe(valuation.body.totalPaise);
      // A later period starts from this closing.
      const later = await get(
        `/inventory/reports/stock-summary?outletId=${owner.mainId}&from=2999-01-01&to=2999-01-31`,
        owner.cookie,
      );
      const tea = (rows: any[]) => rows.find((r) => r.name === 'Tea leaves');
      expect(tea(later.body.rows)).toMatchObject({
        opening: tea(res.body.rows).closing,
        inward: 0,
        outward: 0,
      });
      await get(
        `/inventory/reports/stock-summary?from=${today}&to=${yesterday}`,
        owner.cookie,
      ).expect(400);
    });

    it('reports movements by type, wastage by reason and count differences', async () => {
      const range = `outletId=${owner.mainId}&from=${yesterday}&to=${today}`;
      const movements = await get(
        `/inventory/reports/movements?${range}`,
        owner.cookie,
      );
      expect(movements.body.types.map((t: any) => t.type)).toEqual(
        expect.arrayContaining([
          'purchase',
          'wastage',
          'adjustment',
          'count',
          'transfer_out',
        ]),
      );
      const ledger = await platform.db
        .selectFrom('stock_movements')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('outlet_id', '=', owner.mainId)
        .executeTakeFirstOrThrow();
      expect(
        movements.body.types.reduce((s: number, t: any) => s + t.movements, 0),
      ).toBe(Number(ledger.n));
      const wastage = await get(
        `/inventory/reports/wastage?${range}`,
        owner.cookie,
      );
      const expired = wastage.body.reasons.find(
        (r: any) => r.reason === 'Expired',
      );
      expect(expired).toMatchObject({ entries: 1, valuePaise: 24000 });
      // The entry that was taken back is not wastage.
      expect(
        wastage.body.reasons.find((r: any) => r.reason === 'Burnt'),
      ).toBeUndefined();
      expect(wastage.body.totalPaise).toBe(
        wastage.body.rows.reduce((s: number, r: any) => s + r.valuePaise, 0),
      );
      const variance = await get(
        `/inventory/reports/variance?${range}`,
        owner.cookie,
      );
      expect(
        variance.body.rows.map((r: any) => [r.name, r.variance]).sort(),
      ).toEqual([
        ['Almond', -100],
        ['Fig', 100],
      ]);
      expect(variance.body.totalPaise).toBe(0);
    });

    it('hides costs in reports and keeps them to permitted outlets', async () => {
      const range = `from=${yesterday}&to=${today}`;
      const res = await get(
        `/inventory/reports/stock-summary?outletId=${owner.mainId}&${range}`,
        keeper,
      );
      expect(res.body.closingValuePaise).toBeNull();
      expect(res.body.rows[0].closingValuePaise).toBeNull();
      const wastage = await get(`/inventory/reports/wastage?${range}`, keeper);
      expect(wastage.body.totalPaise).toBeNull();
      await get(
        `/inventory/reports/stock-summary?outletId=${andheri}&${range}`,
        keeper,
      ).expect(403);
      // Without an outlet, a storekeeper gets only their own.
      const own = await get(`/inventory/reports/movements?${range}`, elsewhere);
      expect(own.body.rows.every((r: any) => r.type !== 'purchase')).toBe(true);
      await get(`/inventory/reports/wastage?${range}`, cashier).expect(403);
      const theirs = await get(
        `/inventory/reports/stock-summary?${range}`,
        other.cookie,
      );
      expect(theirs.body.rows).toEqual([]);
    });
  });

  describe('Deducting ingredients for sales (RMS-137)', () => {
    let deductions: DeductionsService;
    let tenantDb: TenantDbService;
    let rice: string;
    let oil: string;
    let orderId: string;
    let lineIds: string[];
    const actor = () => ({ tenantId: owner.tenantId, userId: null });
    const ask = (lines: { orderItemId: string; ingredients: object[] }[]) =>
      tenantDb.withTenant(owner.tenantId, (trx) =>
        deductions.request(trx, actor(), {
          outletId: owner.mainId,
          orderId,
          lines: lines as never,
        }),
      );

    beforeAll(async () => {
      deductions = app.get(DeductionsService);
      tenantDb = app.get(TenantDbService);
      rice = await stocked('Sona masoori', 10);
      oil = (
        await item({ name: 'Mustard oil', categoryId: grains, baseUnit: 'ml' })
      ).id;
      await buy([{ itemId: oil, quantity: 2, unit: 'l', pricePaise: 18000 }]);
      const category = await send('post', '/menu/categories', owner.cookie, {
        name: 'Rice dishes',
      });
      const dish = await send('post', '/menu/items', owner.cookie, {
        name: 'Jeera rice',
        categoryId: category.body.id,
        foodType: 'veg',
        pricePaise: 18000,
      });
      const order = await send(
        'post',
        `/outlets/${owner.mainId}/orders`,
        owner.cookie,
        {
          orderType: 'takeaway',
          items: [
            { itemId: dish.body.id, quantity: 2 },
            { itemId: dish.body.id, quantity: 1, note: 'Less oil' },
          ],
        },
      );
      expect(order.status).toBe(201);
      orderId = order.body.id;
      const rows = await platform.db
        .selectFrom('order_items')
        .select('id')
        .where('order_id', '=', orderId)
        .orderBy('position')
        .execute();
      lineIds = rows.map((r) => r.id);
      expect(lineIds).toHaveLength(2);
    });

    it('posts one movement per ingredient, traced to the order line', async () => {
      await ask([
        {
          orderItemId: lineIds[0],
          ingredients: [
            { itemId: rice, quantity: '300.000' },
            { itemId: oil, quantity: '20.000' },
          ],
        },
      ]);
      // Asking does not change stock: billing is not slowed down.
      expect((await stockOf(rice)).quantity).toBe(10000);
      expect(await deductions.process()).toBeGreaterThanOrEqual(1);
      expect((await stockOf(rice)).quantity).toBe(9700);
      expect((await stockOf(oil)).quantity).toBe(1980);
      const [, sale] = await movementsOf(owner.mainId, rice);
      expect(sale).toMatchObject({
        type: 'sale',
        quantity: '-300.000',
        source_type: 'order',
        source_id: orderId,
        source_line_id: lineIds[0],
        outlet_id: owner.mainId,
      });
    });

    it('never deducts the same order line twice', async () => {
      await ask([
        {
          orderItemId: lineIds[0],
          ingredients: [{ itemId: rice, quantity: '300.000' }],
        },
      ]);
      await deductions.process();
      await deductions.process();
      expect((await stockOf(rice)).quantity).toBe(9700);
      expect(await movementsOf(owner.mainId, rice)).toHaveLength(2);
    });

    it('puts the ingredients back when the sale is cancelled', async () => {
      await tenantDb.withTenant(owner.tenantId, (trx) =>
        deductions.cancel(trx, [lineIds[0]]),
      );
      await deductions.process();
      expect((await stockOf(rice)).quantity).toBe(10000);
      expect((await stockOf(oil)).quantity).toBe(2000);
      const movements = await movementsOf(owner.mainId, rice);
      expect(movements[2]).toMatchObject({
        type: 'sale',
        quantity: '300.000',
        reverses_id: movements[1].id,
      });
      // Cancelling again puts nothing back twice.
      await tenantDb.withTenant(owner.tenantId, (trx) =>
        deductions.cancel(trx, [lineIds[0]]),
      );
      await deductions.process();
      expect((await stockOf(rice)).quantity).toBe(10000);
    });

    it('sells even when the stock screen says there is none', async () => {
      await ask([
        {
          orderItemId: lineIds[1],
          ingredients: [{ itemId: oil, quantity: '2500.000' }],
        },
      ]);
      await deductions.process();
      expect((await stockOf(oil)).quantity).toBe(-500);
      expect((await stockOf(oil)).valuePaise).toBe(0);
    });

    it('keeps a deduction that fails, tries again and gives up without blocking', async () => {
      const lineId = randomUUID();
      await ask([
        {
          orderItemId: lineId,
          ingredients: [{ itemId: randomUUID(), quantity: '1.000' }],
        },
      ]);
      const state = () =>
        platform.db
          .selectFrom('stock_deductions')
          .select(['status', 'attempts', 'last_error'])
          .where('order_item_id', '=', lineId)
          .executeTakeFirstOrThrow();
      await expect(deductions.process()).resolves.toBe(0);
      expect(await state()).toMatchObject({ status: 'pending', attempts: 1 });
      expect((await state()).last_error).toMatch(/does not exist/);
      for (let i = 0; i < 4; i++) await deductions.process();
      expect(await state()).toMatchObject({ status: 'failed', attempts: 5 });
      // It is no longer picked up.
      await deductions.process();
      expect((await state()).attempts).toBe(5);
    });
  });

  describe('The storekeeper role', () => {
    it('can be given to staff and changed by the owner', async () => {
      const roles = await get('/roles', owner.cookie);
      const storekeeper = roles.body.roles.find(
        (r: any) => r.role === 'storekeeper',
      );
      expect(storekeeper.permissions).toEqual([
        'inventory.view',
        'inventory.manage',
        'inventory.wastage',
      ]);
      await send('post', '/menu/categories', keeper, { name: 'No' }).expect(
        403,
      );
      await get(`/outlets/${owner.mainId}/orders`, keeper).expect(403);
      await send('put', '/roles/storekeeper/permissions', owner.cookie, {
        permissions: ['inventory.view'],
      }).expect(200);
      await send('post', '/inventory/categories', keeper, {
        name: 'Not allowed now',
      }).expect(403);
      await get('/inventory/categories', keeper).expect(200);
      await send(
        'delete',
        '/roles/storekeeper/permissions',
        owner.cookie,
      ).expect(200);
    });
  });
});
