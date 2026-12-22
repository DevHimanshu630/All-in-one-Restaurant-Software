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
import { DeductionsService } from '../src/inventory/deductions.service.js';
import { InventoryModule } from '../src/inventory/inventory.module.js';
import { JsonLogger } from '../src/logging/json-logger.js';
import { MailModule } from '../src/mail/mail.module.js';
import { MenuModule } from '../src/menu/menu.module.js';
import { OrdersModule } from '../src/orders/orders.module.js';
import { OutletsModule } from '../src/outlets/outlets.module.js';
import { RealtimeModule } from '../src/realtime/realtime.module.js';
import { RecipeCostsService } from '../src/recipes/recipe-costs.service.js';
import { RecipesModule } from '../src/recipes/recipes.module.js';
import { StaffModule } from '../src/staff/staff.module.js';

const RUN = randomUUID().slice(0, 8);
const email = (name: string) => `${name}-${RUN}@recipes-test.example`;
const PASSWORD = 'blue kettle forty';
const NEW_PASSWORD = 'green ladder sixty';

describe('Recipes (e2e)', () => {
  let app: INestApplication<App>;
  let platform: PlatformDbService;
  let deductions: DeductionsService;
  let costs: RecipeCostsService;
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
  let cook: string;
  let cashier: string;
  let andheri: string;
  let stores: string;
  let counted: string;
  // Stock items
  let milk: string;
  let tea: string;
  let sugar: string;
  let onion: string;
  let oil: string;
  let ricebran: string;
  let paneer: string;
  let gravy: string;
  let masala: string;
  // Menu
  let chai: string;
  let curry: string;
  let half: string;
  let full: string;
  let samosa: string;
  let extraSugar: string;
  let extras: string;

  const inv = (outletId = owner.mainId) => `/outlets/${outletId}/inventory`;
  const rec = (outletId = owner.mainId) => `/outlets/${outletId}/recipes`;
  const stockItem = async (body: object) => {
    const res = await send('post', '/inventory/items', owner.cookie, {
      categoryId: stores,
      ...body,
    });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };
  const buy = async (
    itemId: string,
    quantity: number,
    unit: string,
    pricePaise: number,
    outletId = owner.mainId,
  ) => {
    const res = await send('post', `${inv(outletId)}/purchases`, owner.cookie, {
      billDate: '2026-01-05',
      lines: [{ itemId, quantity, unit, pricePaise }],
    });
    expect(res.status).toBe(201);
  };
  const stockOf = async (itemId: string, outletId = owner.mainId) => {
    const res = await get(`${inv(outletId)}/stock/${itemId}`, owner.cookie);
    expect(res.status).toBe(200);
    return res.body.quantity as number;
  };
  const movementsOf = (itemId: string, type?: string) => {
    let query = platform.db
      .selectFrom('stock_movements')
      .selectAll()
      .where('outlet_id', '=', owner.mainId)
      .where('item_id', '=', itemId);
    if (type) query = query.where('type', '=', type as never);
    return query.orderBy('seq').execute();
  };
  const q = () => `?outletId=${owner.mainId}`;
  const recipe = (body: object, by = owner.cookie) =>
    send('post', `/recipes${by === other?.cookie ? '' : q()}`, by, body);
  const view = (id: string, by = owner.cookie, outletId = owner.mainId) =>
    get(`/recipes/${id}?outletId=${outletId}`, by);
  /** Bills the lines, issues the bill and lets the stock catch up. */
  const sell = async (lines: object[]) => {
    const bill = await send('post', `/outlets/${owner.mainId}/bills`, cashier, {
      orderType: 'takeaway',
    });
    expect(bill.status).toBe(201);
    for (const line of lines) {
      const added = await send(
        'post',
        `/bills/${bill.body.id}/lines`,
        cashier,
        line,
      );
      expect(added.status).toBe(200);
    }
    const issued = await send(
      'post',
      `/bills/${bill.body.id}/finalise`,
      cashier,
    );
    expect(issued.status).toBe(200);
    await deductions.process();
    return issued.body as { id: string; invoiceNumber: string };
  };
  const deductionsOf = (billId: string) =>
    platform.db
      .selectFrom('stock_deductions')
      .selectAll()
      .where('bill_id', '=', billId)
      .orderBy('created_at')
      .execute();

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
        RecipesModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication({
      logger: new JsonLogger({ write: () => undefined }),
    });
    configureApp(app);
    await initApp(app);
    platform = app.get(PlatformDbService);
    deductions = app.get(DeductionsService);
    costs = app.get(RecipeCostsService);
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
    cook = await addStaff(owner.cookie, 'kitchen', [owner.mainId]);
    cashier = await addStaff(owner.cookie, 'cashier', [owner.mainId]);

    const group = async (name: string) =>
      (await send('post', '/inventory/categories', owner.cookie, { name })).body
        .id as string;
    stores = await group('Stores');
    counted = await group('Counted');
    milk = await stockItem({ name: 'Milk', baseUnit: 'ml' });
    tea = await stockItem({ name: 'Tea leaves', baseUnit: 'g' });
    sugar = await stockItem({ name: 'Sugar', baseUnit: 'g' });
    onion = await stockItem({ name: 'Onion', baseUnit: 'g' });
    oil = await stockItem({ name: 'Sunflower oil', baseUnit: 'ml' });
    ricebran = await stockItem({ name: 'Rice bran oil', baseUnit: 'ml' });
    masala = await stockItem({ name: 'Garam masala', baseUnit: 'g' });
    paneer = await stockItem({
      name: 'Paneer',
      baseUnit: 'g',
      categoryId: counted,
    });
    gravy = await stockItem({
      name: 'Gravy base',
      baseUnit: 'g',
      itemType: 'semi_finished',
    });
    // Rs 60 a litre, Rs 400 a kg, Rs 40 a kg, Rs 30 a kg, Rs 150 and Rs 200 a litre.
    await buy(milk, 10, 'l', 6000);
    await buy(tea, 1, 'kg', 40000);
    await buy(sugar, 5, 'kg', 4000);
    await buy(onion, 10, 'kg', 3000);
    await buy(oil, 5, 'l', 15000);
    await buy(ricebran, 5, 'l', 20000);
    await buy(paneer, 5, 'kg', 40000);

    const drinks = await send('post', '/menu/categories', owner.cookie, {
      name: 'Drinks',
    });
    const dish = async (name: string, pricePaise: number) =>
      (
        await send('post', '/menu/items', owner.cookie, {
          name,
          categoryId: drinks.body.id,
          foodType: 'veg',
          pricePaise,
        })
      ).body.id as string;
    chai = await dish('Masala chai', 2000);
    curry = await dish('Paneer curry', 20000);
    samosa = await dish('Samosa', 1500);
    const sizes = await send(
      'put',
      `/menu/items/${curry}/variants`,
      owner.cookie,
      {
        variants: [
          { name: 'Half', pricePaise: 12000 },
          { name: 'Full', pricePaise: 20000, isDefault: true },
        ],
      },
    );
    expect(sizes.status).toBe(200);
    const variants = (await get(`/menu/items/${curry}`, owner.cookie)).body
      .variants;
    half = variants.find((v: any) => v.name === 'Half').id;
    full = variants.find((v: any) => v.name === 'Full').id;
    const addons = await send('post', '/menu/modifier-groups', owner.cookie, {
      name: 'Extras',
      minSelect: 0,
      maxSelect: 2,
      options: [{ name: 'Extra sugar', pricePaise: 200 }],
    });
    expect(addons.status).toBe(201);
    extras = addons.body.id;
    extraSugar = addons.body.options[0].id;
    await send('put', `/menu/items/${chai}/modifier-groups`, owner.cookie, {
      groupIds: [extras],
    }).expect(200);
    // Everything bought so far has been costed before the tests look.
    await costs.process();
  });

  afterAll(async () => {
    await app.close();
  });

  let chaiRecipe: string;

  describe('Creating a recipe (RMS-139, 140, 141, 142)', () => {
    it('saves a draft linked to one menu item', async () => {
      const res = await recipe({
        kind: 'dish',
        menuItemId: chai,
        lines: [
          { itemId: milk, quantity: 100, unit: 'ml' },
          // Entered in kilograms, kept in grams: 0.005 kg is 5 g.
          { itemId: tea, quantity: 0.005, unit: 'kg' },
          { itemId: sugar, quantity: 10, unit: 'g' },
        ],
      });
      expect(res.status).toBe(201);
      chaiRecipe = res.body.id;
      expect(res.body).toMatchObject({
        kind: 'dish',
        status: 'draft',
        version: 1,
        name: 'Masala chai',
        yieldQuantity: 1,
      });
      expect(
        res.body.lines.map((l: any) => [
          l.itemName,
          l.quantity,
          l.enteredQuantity,
          l.enteredUnit,
        ]),
      ).toEqual([
        ['Milk', 100, 100, 'ml'],
        ['Tea leaves', 5, 0.005, 'kg'],
        ['Sugar', 10, 10, 'g'],
      ]);
    });

    it('allows one recipe for a dish', async () => {
      const res = await recipe({
        kind: 'dish',
        menuItemId: chai,
        lines: [{ itemId: milk, quantity: 1, unit: 'ml' }],
      });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('RECIPE_EXISTS');
    });

    it('checks every ingredient line', async () => {
      const save = (lines: object[]) =>
        send('put', `/recipes/${chaiRecipe}${q()}`, owner.cookie, { lines });
      const zero = await save([{ itemId: milk, quantity: 0, unit: 'ml' }]);
      expect(zero.status).toBe(400);
      // Litres for something kept by weight.
      const wrong = await save([{ itemId: tea, quantity: 1, unit: 'l' }]);
      expect(wrong.status).toBe(400);
      expect(wrong.body.error.details[0].field).toBe('lines.0.unit');
      const twice = await save([
        { itemId: milk, quantity: 100, unit: 'ml' },
        { itemId: milk, quantity: 50, unit: 'ml' },
      ]);
      expect(twice.status).toBe(400);
      expect(twice.body.error.details[0].field).toBe('lines.1.itemId');
      const foreign = await save([
        { itemId: randomUUID(), quantity: 1, unit: 'g' },
      ]);
      expect(foreign.status).toBe(400);
      // Nothing of the failed saves was kept.
      expect((await view(chaiRecipe)).body.lines).toHaveLength(3);
    });

    it('keeps a pinch of spice without rounding it away', async () => {
      const res = await recipe({
        kind: 'dish',
        menuItemId: samosa,
        lines: [{ itemId: masala, quantity: 0.002, unit: 'kg' }],
      });
      expect(res.status).toBe(201);
      expect(res.body.lines[0].quantity).toBe(2);
      await send(
        'post',
        `/recipes/${res.body.id}/archive`,
        owner.cookie,
      ).expect(200);
    });

    it('needs the recipe permission to write and allows the kitchen to read', async () => {
      const body = { kind: 'dish', menuItemId: samosa, lines: [] };
      await recipe(body, cashier).expect(403);
      await recipe(body, cook).expect(403);
      await get('/recipes/targets', cashier).expect(403);
      const seen = await view(chaiRecipe, cook);
      expect(seen.status).toBe(200);
      // The kitchen reads the recipe, not what it costs.
      expect(seen.body.cost).toBeNull();
      expect(seen.body.lines[0].costPaise).toBeNull();
      await send('put', `/recipes/${chaiRecipe}${q()}`, cook, {
        lines: [],
      }).expect(403);
    });

    it('is never visible to another restaurant', async () => {
      await view(chaiRecipe, other.cookie, other.mainId).expect(404);
      const list = await get('/recipes/targets', other.cookie);
      expect(list.body.rows).toEqual([]);
      await recipe(
        { kind: 'dish', menuItemId: chai, lines: [] },
        other.cookie,
      ).expect(400);
    });

    it('cannot be put in use with no ingredients', async () => {
      const empty = await recipe({
        kind: 'addon',
        optionId: extraSugar,
        lines: [],
      });
      expect(empty.status).toBe(201);
      const res = await send(
        'post',
        `/recipes/${empty.body.id}/activate${q()}`,
        owner.cookie,
      );
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('RECIPE_EMPTY');
      await send('put', `/recipes/${empty.body.id}${q()}`, owner.cookie, {
        lines: [{ itemId: sugar, quantity: 5, unit: 'g' }],
      }).expect(200);
      await send(
        'post',
        `/recipes/${empty.body.id}/activate${q()}`,
        owner.cookie,
      ).expect(200);
    });
  });

  describe('Cost and food cost (RMS-144, 145)', () => {
    it('adds up the ingredients at what the outlet paid', async () => {
      await send(
        'post',
        `/recipes/${chaiRecipe}/activate${q()}`,
        owner.cookie,
      ).expect(200);
      const res = await view(chaiRecipe);
      // 100 ml milk at Rs 60/L = Rs 6; 5 g tea at Rs 400/kg = Rs 2; 10 g sugar at Rs 40/kg = Rs 0.40.
      expect(res.body.lines.map((l: any) => l.costPaise)).toEqual([
        600, 200, 40,
      ]);
      expect(res.body.lines[0].unitCostPaise).toBe(6000);
      expect(res.body.cost).toMatchObject({
        batchPaise: 840,
        costPaise: 840,
        complete: true,
        foodCostPercent: 42,
        aboveTarget: true,
      });
      expect(res.body.targetPercent).toBe(35);
      expect(res.body.netPricePaise).toBe(2000);
    });

    it('says "no price" instead of costing an ingredient at zero', async () => {
      const res = await recipe({
        kind: 'dish',
        menuItemId: samosa,
        activate: true,
        lines: [
          { itemId: onion, quantity: 50, unit: 'g' },
          { itemId: masala, quantity: 2, unit: 'g' },
        ],
      });
      // The archived samosa recipe is still the samosa's recipe.
      expect(res.status).toBe(409);
      const targets = await get(
        `/recipes/targets?outletId=${owner.mainId}`,
        owner.cookie,
      );
      const row = targets.body.rows.find((r: any) => r.menuItemId === samosa);
      expect(row.recipe.status).toBe('archived');
      await send('put', `/recipes/${row.recipe.id}${q()}`, owner.cookie, {
        lines: [
          { itemId: onion, quantity: 50, unit: 'g' },
          { itemId: masala, quantity: 2, unit: 'g' },
        ],
      }).expect(200);
      const active = await send(
        'post',
        `/recipes/${row.recipe.id}/activate${q()}`,
        owner.cookie,
      );
      expect(active.body.lines[1]).toMatchObject({
        noPrice: true,
        costPaise: null,
      });
      expect(active.body.cost).toMatchObject({
        complete: false,
        costPaise: 150,
        foodCostPercent: null,
      });
      // Archived again: the samosa is sold with no recipe further down.
      await send('post', `/recipes/${row.recipe.id}/archive`, owner.cookie);
    });

    it('lists every dish with its recipe, cost and food cost', async () => {
      const res = await get(
        `/recipes/targets?outletId=${owner.mainId}`,
        owner.cookie,
      );
      expect(res.body.targetPercent).toBe(35);
      expect(
        res.body.rows.map((r: any) => [r.name, r.detail, r.recipe?.status]),
      ).toEqual([
        ['Masala chai', null, 'active'],
        ['Paneer curry', 'All sizes', undefined],
        ['Paneer curry', 'Half', undefined],
        ['Paneer curry', 'Full', undefined],
        ['Samosa', null, 'archived'],
      ]);
      expect(res.body.rows[0].cost).toMatchObject({
        costPaise: 840,
        foodCostPercent: 42,
        aboveTarget: true,
      });
      // No recipe, or one not in use: nothing is shown as costing zero.
      expect(res.body.rows[1].cost).toBeNull();
      expect(res.body.rows[4].cost).toBeNull();
      const manages = await get(
        `/recipes/targets?outletId=${owner.mainId}`,
        cook,
      );
      expect(manages.body.rows[0].cost).toBeNull();
    });

    it('follows the target the outlet sets', async () => {
      await send('patch', `/outlets/${owner.mainId}/settings`, owner.cookie, {
        foodCostTargetPercent: 45,
      }).expect(200);
      const res = await view(chaiRecipe);
      expect(res.body.cost.aboveTarget).toBe(false);
      await send('patch', `/outlets/${owner.mainId}/settings`, owner.cookie, {
        foodCostTargetPercent: null,
      }).expect(200);
    });
  });

  describe('Versions (RMS-139, 141)', () => {
    it('keeps the old version when a recipe in use is changed', async () => {
      const res = await send('put', `/recipes/${chaiRecipe}${q()}`, manager, {
        lines: [
          { itemId: milk, quantity: 100, unit: 'ml' },
          { itemId: tea, quantity: 5, unit: 'g' },
          { itemId: sugar, quantity: 12, unit: 'g' },
        ],
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'active',
        version: 2,
        updatedBy: 'Staff manager',
      });
      expect(res.body.id).not.toBe(chaiRecipe);
      expect(res.body.versions.map((v: any) => [v.version, v.status])).toEqual([
        [2, 'active'],
        [1, 'superseded'],
      ]);
      const old = await view(chaiRecipe);
      expect(old.body.status).toBe('superseded');
      expect(old.body.lines[2].quantity).toBe(10);
      // An old version is read, not changed or brought back.
      await send('put', `/recipes/${chaiRecipe}${q()}`, manager, {
        lines: [],
      }).expect(409);
      await send(
        'post',
        `/recipes/${chaiRecipe}/activate${q()}`,
        manager,
      ).expect(409);
      chaiRecipe = res.body.id;
    });

    it('makes no new version when nothing changed', async () => {
      const res = await send('put', `/recipes/${chaiRecipe}${q()}`, manager, {
        lines: [
          { itemId: milk, quantity: 100, unit: 'ml' },
          { itemId: tea, quantity: 5, unit: 'g' },
          { itemId: sugar, quantity: 12, unit: 'g' },
        ],
      });
      expect(res.body).toMatchObject({ id: chaiRecipe, version: 2 });
    });

    it('refuses to empty a recipe that is in use', async () => {
      const res = await send('put', `/recipes/${chaiRecipe}${q()}`, manager, {
        lines: [],
      });
      expect(res.status).toBe(400);
      expect((await view(chaiRecipe)).body).toMatchObject({
        status: 'active',
        version: 2,
      });
    });
  });

  let fullRecipe: string;

  describe('Yield, trim loss and sizes (RMS-141, 143, 146)', () => {
    it('costs a portion from the yield and the trim loss', async () => {
      const res = await recipe({
        kind: 'dish',
        menuItemId: curry,
        activate: true,
        yieldQuantity: 4,
        lines: [
          { itemId: paneer, quantity: 800, unit: 'g' },
          // A fifth of the onion is peel: 500 g leaves the store for 400 g in the pan.
          { itemId: onion, quantity: 400, unit: 'g', wastagePercent: 20 },
          { itemId: oil, quantity: 40, unit: 'ml' },
          { itemId: masala, quantity: 4, unit: 'g', optional: true },
        ],
      });
      expect(res.status).toBe(201);
      fullRecipe = res.body.id;
      expect(res.body.lines[1]).toMatchObject({
        quantity: 400,
        grossQuantity: 500,
        costPaise: 1500,
      });
      // 800 g paneer Rs 320 + 500 g onion Rs 15 + 40 ml oil Rs 6 = Rs 341 for 4 portions.
      expect(res.body.cost).toMatchObject({
        batchPaise: 34100,
        costPaise: 8525,
        complete: true,
      });
      expect(res.body.usableYield).toBe(4);
    });

    it('raises the cost of a portion by the cooking loss', async () => {
      const res = await send(
        'put',
        `/recipes/${fullRecipe}${q()}`,
        owner.cookie,
        {
          yieldQuantity: 4,
          lossPercent: 20,
          lines: [
            { itemId: paneer, quantity: 800, unit: 'g' },
            { itemId: onion, quantity: 400, unit: 'g', wastagePercent: 20 },
            { itemId: oil, quantity: 40, unit: 'ml' },
          ],
        },
      );
      expect(res.body.usableYield).toBe(3.2);
      expect(res.body.cost.costPaise).toBe(10656.25);
      const back = await send(
        'put',
        `/recipes/${res.body.id}${q()}`,
        owner.cookie,
        {
          yieldQuantity: 4,
          lines: [
            { itemId: paneer, quantity: 800, unit: 'g' },
            { itemId: onion, quantity: 400, unit: 'g', wastagePercent: 20 },
            { itemId: oil, quantity: 40, unit: 'ml' },
          ],
        },
      );
      fullRecipe = back.body.id;
      expect(back.body.version).toBe(3);
    });

    it('rejects a yield of zero', async () => {
      const res = await send(
        'put',
        `/recipes/${fullRecipe}${q()}`,
        owner.cookie,
        {
          yieldQuantity: 0,
          lines: [{ itemId: paneer, quantity: 800, unit: 'g' }],
        },
      );
      expect(res.status).toBe(400);
    });

    it('makes a size a multiple of the recipe for all sizes', async () => {
      const res = await recipe({
        kind: 'dish',
        menuItemId: curry,
        variantId: half,
        multiplier: 0.6,
        activate: true,
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        name: 'Paneer curry (Half)',
        multiplier: 0.6,
        baseRecipeId: fullRecipe,
        lines: [],
      });
      expect(res.body.cost.costPaise).toBe(5115);
      // Half sells at Rs 120: 5115 / 12000.
      expect(res.body.cost.foodCostPercent).toBe(42.63);
      const lines = await recipe({
        kind: 'dish',
        menuItemId: chai,
        variantId: half,
        lines: [],
      });
      expect(lines.status).toBe(400);
    });

    it('shows each size with its own cost, or the one it is sold with', async () => {
      const res = await get(
        `/recipes/targets?outletId=${owner.mainId}`,
        owner.cookie,
      );
      const rows = res.body.rows.filter((r: any) => r.menuItemId === curry);
      expect(
        rows.map((r: any) => [
          r.detail,
          r.recipe?.multiplier ?? null,
          r.inherits,
          r.cost?.costPaise,
          r.cost?.foodCostPercent,
        ]),
      ).toEqual([
        ['All sizes', null, false, 8525, null],
        ['Half', 0.6, false, 5115, 42.63],
        // Full has no recipe of its own: it is sold with the item's.
        ['Full', null, true, 8525, 42.63],
      ]);
    });

    it('copies a recipe to another dish as a draft', async () => {
      const res = await send(
        'post',
        `/recipes/${fullRecipe}/copy`,
        owner.cookie,
        { kind: 'dish', menuItemId: curry, variantId: full },
      );
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        status: 'draft',
        name: 'Paneer curry (Full)',
        yieldQuantity: 4,
      });
      expect(res.body.lines).toHaveLength(3);
      await send('post', `/recipes/${res.body.id}/archive`, owner.cookie);
    });
  });

  describe('Deducting what was sold (RMS-147)', () => {
    let billId: string;

    it('takes the recipe quantity for each portion sold, add-ons too', async () => {
      const bill = await sell([
        {
          itemId: chai,
          quantity: 2,
          modifiers: [{ groupId: extras, optionIds: [extraSugar] }],
        },
      ]);
      billId = bill.id;
      expect(await stockOf(milk)).toBe(10000 - 200);
      expect(await stockOf(tea)).toBe(1000 - 10);
      // 12 g a cup and 5 g extra, twice.
      expect(await stockOf(sugar)).toBe(5000 - 34);
      const [sale] = await movementsOf(milk, 'sale');
      expect(sale).toMatchObject({
        quantity: '-200.000',
        source_type: 'bill',
        source_id: billId,
        source_ref: `Bill ${bill.invoiceNumber}`,
        outlet_id: owner.mainId,
      });
    });

    it('remembers the version of the recipe and what the sale cost', async () => {
      const [row] = await deductionsOf(billId);
      expect(row).toMatchObject({
        status: 'done',
        name: 'Masala chai',
        quantity: 2,
        // (Rs 6 + Rs 2 + Rs 0.48) x 2 + Rs 0.40 of extra sugar.
        cost_paise: '1736',
      });
      expect((row.recipes as any[]).map((r) => [r.name, r.version])).toEqual([
        ['Masala chai', 2],
        ['Extras: Extra sugar', 1],
      ]);
    });

    it('puts the stock back once when the bill is cancelled', async () => {
      await send('post', `/bills/${billId}/cancel`, manager, {
        reason: 'Rung up by mistake',
      }).expect(200);
      await deductions.process();
      await deductions.process();
      expect(await stockOf(milk)).toBe(10000);
      expect(await stockOf(sugar)).toBe(5000);
      const [row] = await deductionsOf(billId);
      expect(row.status).toBe('reversed');
      expect(await movementsOf(milk, 'sale')).toHaveLength(2);
    });

    it('takes the size that was sold, not the item', async () => {
      await sell([{ itemId: curry, variantId: half, quantity: 1 }]);
      // 0.6 of a portion: 200 g paneer and 125 g onion each.
      expect(await stockOf(paneer)).toBe(5000 - 120);
      expect(await stockOf(onion)).toBe(10000 - 75);
      await sell([{ itemId: curry, variantId: full, quantity: 2 }]);
      expect(await stockOf(paneer)).toBe(5000 - 120 - 400);
      expect(await stockOf(onion)).toBe(10000 - 75 - 250);
      // Written on the recipe for the kitchen only: never deducted.
      expect(await movementsOf(masala)).toHaveLength(0);
    });

    it('lists a dish sold with no recipe and deducts it once it has one', async () => {
      const bill = await sell([{ itemId: samosa, quantity: 3 }]);
      const [row] = await deductionsOf(bill.id);
      expect(row).toMatchObject({ status: 'no_recipe', name: 'Samosa' });
      const list = await get(`${rec()}/deductions`, owner.cookie);
      expect(list.body.data).toEqual([
        expect.objectContaining({
          status: 'no_recipe',
          name: 'Samosa',
          quantity: 3,
          invoiceNumber: bill.invoiceNumber,
        }),
      ]);
      expect(list.body.counts).toEqual({ no_recipe: 1 });
      await send('post', `${rec()}/deductions/retry`, cook, {}).expect(403);
      const nothing = await send(
        'post',
        `${rec()}/deductions/retry`,
        owner.cookie,
        {},
      );
      expect(nothing.body).toEqual({ retried: 0, stillWithoutRecipe: 1 });

      const targets = await get('/recipes/targets', owner.cookie);
      const id = targets.body.rows.find((r: any) => r.menuItemId === samosa)
        .recipe.id;
      await send('put', `/recipes/${id}${q()}`, owner.cookie, {
        lines: [{ itemId: onion, quantity: 50, unit: 'g' }],
      }).expect(200);
      await send('post', `/recipes/${id}/activate${q()}`, owner.cookie).expect(
        200,
      );
      const before = await stockOf(onion);
      const again = await send(
        'post',
        `${rec()}/deductions/retry`,
        owner.cookie,
        {},
      );
      expect(again.body).toEqual({ retried: 1, stillWithoutRecipe: 0 });
      await deductions.process();
      expect(await stockOf(onion)).toBe(before - 150);
      expect(
        (await get(`${rec()}/deductions`, owner.cookie)).body.data,
      ).toEqual([]);
    });

    it('does not stop a sale when the stock screen says there is none', async () => {
      const before = await stockOf(tea);
      await sell([{ itemId: chai, quantity: 250 }]);
      expect(await stockOf(tea)).toBe(before - 1250);
      expect(await stockOf(tea)).toBeLessThan(0);
    });
  });

  let gravyRecipe: string;

  describe('Preparations (RMS-152)', () => {
    it('writes a recipe for a semi-finished item with its yield', async () => {
      const notOne = await recipe({
        kind: 'preparation',
        itemId: onion,
        lines: [{ itemId: oil, quantity: 1, unit: 'ml' }],
      });
      expect(notOne.status).toBe(400);
      const res = await recipe({
        kind: 'preparation',
        itemId: gravy,
        activate: true,
        yieldQuantity: 1,
        yieldUnit: 'kg',
        lossPercent: 20,
        lines: [
          { itemId: onion, quantity: 1, unit: 'kg' },
          { itemId: oil, quantity: 100, unit: 'ml' },
        ],
      });
      expect(res.status).toBe(201);
      gravyRecipe = res.body.id;
      expect(res.body).toMatchObject({
        name: 'Gravy base',
        yieldQuantity: 1,
        yieldUnit: 'kg',
        usableYield: 800,
      });
      // Rs 30 of onion and Rs 15 of oil give 800 g: Rs 56.25 a kg.
      expect(res.body.cost).toMatchObject({
        batchPaise: 4500,
        costPaise: 5625,
      });
    });

    it('rejects a preparation that would be made of itself', async () => {
      const self = await send(
        'put',
        `/recipes/${gravyRecipe}${q()}`,
        owner.cookie,
        {
          yieldQuantity: 1,
          yieldUnit: 'kg',
          lines: [{ itemId: gravy, quantity: 100, unit: 'g' }],
        },
      );
      expect(self.status).toBe(400);
      const base = await stockItem({
        name: 'Onion paste',
        baseUnit: 'g',
        itemType: 'semi_finished',
      });
      await recipe({
        kind: 'preparation',
        itemId: base,
        activate: true,
        yieldQuantity: 500,
        yieldUnit: 'g',
        lines: [{ itemId: gravy, quantity: 100, unit: 'g' }],
      }).expect(201);
      const round = await send(
        'put',
        `/recipes/${gravyRecipe}${q()}`,
        owner.cookie,
        {
          yieldQuantity: 1,
          yieldUnit: 'kg',
          lossPercent: 20,
          lines: [
            { itemId: onion, quantity: 1, unit: 'kg' },
            { itemId: base, quantity: 100, unit: 'g' },
          ],
        },
      );
      expect(round.status).toBe(409);
      expect(round.body.error.code).toBe('RECIPE_CIRCULAR');
      expect(round.body.error.message).toContain(
        'Gravy base → Onion paste → Gravy base',
      );
      // The recipe in use is as it was.
      expect((await view(gravyRecipe)).body).toMatchObject({
        status: 'active',
        version: 1,
      });
    });

    let productionId: string;

    it('turns raw stock into the preparation when a batch is made', async () => {
      const onions = await stockOf(onion);
      const oils = await stockOf(oil);
      await send('post', `${rec()}/productions`, cook, {
        recipeId: gravyRecipe,
        batches: 2,
      }).expect(403);
      const res = await send('post', `${rec()}/productions`, manager, {
        recipeId: gravyRecipe,
        batches: 2,
      });
      expect(res.status).toBe(201);
      productionId = res.body.id;
      expect(res.body).toMatchObject({
        number: 1,
        itemName: 'Gravy base',
        batches: 2,
        expectedQuantity: 1600,
        quantity: 1600,
        costPaise: 9000,
        status: 'posted',
        createdBy: 'Staff manager',
      });
      expect(res.body.used).toEqual([
        { itemName: 'Onion', baseUnit: 'g', quantity: 2000 },
        { itemName: 'Sunflower oil', baseUnit: 'ml', quantity: 200 },
      ]);
      expect(await stockOf(onion)).toBe(onions - 2000);
      expect(await stockOf(oil)).toBe(oils - 200);
      expect(await stockOf(gravy)).toBe(1600);
      const [made] = await movementsOf(gravy);
      expect(made).toMatchObject({
        type: 'production_in',
        source_type: 'production',
        source_id: productionId,
        source_ref: 'Production 1',
        // Rs 90 of ingredients over 1,600 g.
        unit_cost: '5.625000',
      });
      const [used] = await movementsOf(onion, 'production_out');
      expect(used.source_id).toBe(productionId);
    });

    it('does not make a batch out of stock that is not there', async () => {
      const res = await send('post', `${rec()}/productions`, manager, {
        recipeId: gravyRecipe,
        batches: 50,
      });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
      expect(await stockOf(gravy)).toBe(1600);
    });

    it('uses the preparation in a dish and deducts it when the dish is sold', async () => {
      const res = await send(
        'put',
        `/recipes/${fullRecipe}${q()}`,
        owner.cookie,
        {
          yieldQuantity: 4,
          lines: [
            { itemId: paneer, quantity: 800, unit: 'g' },
            { itemId: gravy, quantity: 400, unit: 'g' },
          ],
        },
      );
      fullRecipe = res.body.id;
      expect(res.body.lines[1]).toMatchObject({
        isPreparation: true,
        unitCostPaise: 5625,
        costPaise: 2250,
      });
      const onions = await stockOf(onion);
      await sell([{ itemId: curry, variantId: full, quantity: 1 }]);
      expect(await stockOf(gravy)).toBe(1500);
      expect(await stockOf(onion)).toBe(onions);
    });

    it('takes the raw ingredients instead when the preparation is made to order', async () => {
      const made = await send(
        'put',
        `/recipes/${gravyRecipe}${q()}`,
        owner.cookie,
        {
          yieldQuantity: 1,
          yieldUnit: 'kg',
          lossPercent: 20,
          madeToOrder: true,
          lines: [
            { itemId: onion, quantity: 1, unit: 'kg' },
            { itemId: oil, quantity: 100, unit: 'ml' },
          ],
        },
      );
      expect(made.body.version).toBe(2);
      const onions = await stockOf(onion);
      await sell([{ itemId: curry, variantId: full, quantity: 1 }]);
      // 100 g of gravy is an eighth of a batch: 125 g onion and 12.5 ml oil.
      expect(await stockOf(onion)).toBe(onions - 125);
      expect(await stockOf(gravy)).toBe(1500);
      const none = await send('post', `${rec()}/productions`, manager, {
        recipeId: made.body.id,
        batches: 1,
      });
      expect(none.body.error.code).toBe('PRODUCTION_NOT_STOCKED');
      const back = await send(
        'put',
        `/recipes/${made.body.id}${q()}`,
        owner.cookie,
        {
          yieldQuantity: 1,
          yieldUnit: 'kg',
          lossPercent: 20,
          lines: [
            { itemId: onion, quantity: 1, unit: 'kg' },
            { itemId: oil, quantity: 100, unit: 'ml' },
          ],
        },
      );
      gravyRecipe = back.body.id;
    });

    it('is taken back with reversing movements, never edited', async () => {
      const used = await send(
        'post',
        `/recipes/productions/${productionId}/reverse`,
        manager,
        { reason: 'Entered twice' },
      );
      // 100 g of it has been sold.
      expect(used.status).toBe(409);
      expect(used.body.error.code).toBe('PRODUCTION_USED');
      const second = await send('post', `${rec()}/productions`, manager, {
        recipeId: gravyRecipe,
        batches: 1,
        quantity: 0.75,
        unit: 'kg',
      });
      expect(second.body).toMatchObject({
        expectedQuantity: 800,
        quantity: 750,
      });
      const onions = await stockOf(onion);
      const res = await send(
        'post',
        `/recipes/productions/${second.body.id}/reverse`,
        manager,
        { reason: 'Entered twice' },
      );
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'reversed',
        reversedBy: 'Staff manager',
        reverseReason: 'Entered twice',
      });
      expect(await stockOf(gravy)).toBe(1500);
      expect(await stockOf(onion)).toBe(onions + 1000);
      await send(
        'post',
        `/recipes/productions/${second.body.id}/reverse`,
        manager,
        { reason: 'Again' },
      ).expect(409);
      const list = await get(`${rec()}/productions`, cook);
      expect(list.body.data.map((p: any) => [p.number, p.status])).toEqual([
        [2, 'reversed'],
        [1, 'posted'],
      ]);
      // The kitchen sees what was made, not what it cost.
      expect(list.body.data[0].costPaise).toBeNull();
    });
  });

  describe('Substitutes (RMS-148)', () => {
    let substituteId: string;
    let substitutionId: string;

    it('lists what may stand in for an ingredient', async () => {
      await send('post', '/recipes/substitutes', owner.cookie, {
        itemId: oil,
        substituteItemId: oil,
        ratio: 1,
      }).expect(400);
      await send('post', '/recipes/substitutes', owner.cookie, {
        itemId: oil,
        substituteItemId: ricebran,
        ratio: 0,
      }).expect(400);
      const res = await send('post', '/recipes/substitutes', owner.cookie, {
        itemId: oil,
        substituteItemId: ricebran,
        ratio: 1.1,
      });
      expect(res.status).toBe(201);
      substituteId = res.body.id;
      await send('post', '/recipes/substitutes', owner.cookie, {
        itemId: oil,
        substituteItemId: ricebran,
        ratio: 1,
      }).expect(409);
      const list = await get(
        `/recipes/substitutes?outletId=${owner.mainId}`,
        cook,
      );
      expect(list.body).toEqual([
        expect.objectContaining({
          itemName: 'Sunflower oil',
          substituteName: 'Rice bran oil',
          ratio: 1.1,
          active: null,
        }),
      ]);
    });

    it('deducts the substitute, in its ratio, while it is switched on at the outlet', async () => {
      // The chai now takes a little oil, so a sale shows which oil goes.
      const changed = await send(
        'put',
        `/recipes/${chaiRecipe}${q()}`,
        owner.cookie,
        {
          lines: [
            { itemId: milk, quantity: 100, unit: 'ml' },
            { itemId: oil, quantity: 10, unit: 'ml' },
          ],
        },
      );
      chaiRecipe = changed.body.id;
      await send('post', `${rec()}/substitutions`, cook, {
        substituteId,
      }).expect(403);
      const started = await send('post', `${rec()}/substitutions`, manager, {
        substituteId,
        note: 'Sunflower oil not delivered',
      });
      expect(started.status).toBe(201);
      substitutionId = started.body.id;
      await send('post', `${rec()}/substitutions`, manager, {
        substituteId,
      }).expect(409);

      const oils = await stockOf(oil);
      const brans = await stockOf(ricebran);
      await sell([{ itemId: chai, quantity: 2 }]);
      expect(await stockOf(oil)).toBe(oils);
      expect(await stockOf(ricebran)).toBe(brans - 22);
      const sales = await movementsOf(ricebran, 'sale');
      expect(sales.at(-1)).toMatchObject({
        quantity: '-22.000',
        note: 'Instead of Sunflower oil',
      });
    });

    it('costs the recipe at the price of the substitute', async () => {
      const res = await view(chaiRecipe);
      // 11 ml of rice bran oil at Rs 200 a litre, not 10 ml at Rs 150.
      expect(res.body.lines[1]).toMatchObject({
        substituteName: 'Rice bran oil',
        costPaise: 220,
      });
    });

    it('leaves other outlets alone', async () => {
      const list = await get(
        `/recipes/substitutes?outletId=${andheri}`,
        owner.cookie,
      );
      expect(list.body[0].active).toBeNull();
      const here = await get(
        `/recipes/substitutes?outletId=${owner.mainId}`,
        owner.cookie,
      );
      expect(here.body[0].active.id).toBe(substitutionId);
      const there = await view(chaiRecipe, owner.cookie, andheri);
      expect(there.body.lines[1].substituteName).toBeNull();
    });

    it('goes back to the ingredient when switched off, and keeps the history', async () => {
      await send(
        'delete',
        `/recipes/substitutes/${substituteId}`,
        owner.cookie,
      ).expect(409);
      await send(
        'post',
        `${rec()}/substitutions/${substitutionId}/end`,
        manager,
      ).expect(204);
      const oils = await stockOf(oil);
      await sell([{ itemId: chai, quantity: 1 }]);
      expect(await stockOf(oil)).toBe(oils - 10);
      const history = await get(`${rec()}/substitutions`, owner.cookie);
      expect(history.body.data).toEqual([
        expect.objectContaining({
          itemName: 'Sunflower oil',
          substituteName: 'Rice bran oil',
          ratio: 1.1,
          startedBy: 'Staff manager',
          endedBy: 'Staff manager',
          note: 'Sunflower oil not delivered',
          active: false,
        }),
      ]);
      const audit = await platform.db
        .selectFrom('audit_logs')
        .select('action')
        .where('tenant_id', '=', owner.tenantId)
        .where('action', 'like', 'recipe.substitution%')
        .orderBy('created_at')
        .execute();
      expect(audit.map((a) => a.action)).toEqual([
        'recipe.substitution_started',
        'recipe.substitution_ended',
      ]);
      await send(
        'delete',
        `/recipes/substitutes/${substituteId}`,
        owner.cookie,
      ).expect(204);
    });
  });

  describe('Costs that follow purchase prices (RMS-149)', () => {
    it('writes history for the recipes that use what was bought, and no others', async () => {
      await costs.process();
      const before = await get(
        `${rec()}/cost-changes?pageSize=100`,
        owner.cookie,
      );
      const count = before.body.meta.total;
      // Milk goes up: 10 L more at Rs 100 a litre.
      await buy(milk, 10, 'l', 10000);
      expect(await costs.process()).toBe(1);
      const res = await get(`${rec()}/cost-changes?pageSize=100`, owner.cookie);
      expect(res.body.meta.total).toBe(count + 1);
      const [change] = res.body.data;
      expect(change).toMatchObject({
        name: 'Masala chai',
        cause: 'purchase',
        causeItemName: 'Milk',
        complete: true,
      });
      expect(change.newCostPaise).toBeGreaterThan(change.oldCostPaise);
      const now = await view(chaiRecipe);
      expect(now.body.cost.costPaise).toBe(change.newCostPaise);
      // Nothing waits and nothing is written twice.
      expect(await costs.process()).toBe(0);
    });

    it('reaches a dish through the preparation it uses', async () => {
      await buy(onion, 10, 'kg', 6000);
      await costs.process();
      const res = await get(`${rec()}/cost-changes?pageSize=100`, owner.cookie);
      const names = res.body.data
        .filter((c: any) => c.causeItemName === 'Onion')
        .map((c: any) => c.name)
        .sort();
      expect(names).toEqual([
        'Gravy base',
        'Onion paste',
        'Paneer curry',
        'Paneer curry (Half)',
        'Samosa',
      ]);
    });

    it('is for people who may see costs', async () => {
      await get(`${rec()}/cost-changes`, cook).expect(403);
      await get(`${rec()}/cost-changes`, cashier).expect(403);
      await get(
        `/outlets/${owner.mainId}/recipes/cost-changes`,
        other.cookie,
      ).expect(404);
    });
  });

  describe('Profit by dish (RMS-150)', () => {
    it('shows price, cost and profit, and what was sold in the period', async () => {
      const res = await get(`${rec()}/profitability`, owner.cookie);
      expect(res.status).toBe(200);
      const row = (name: string, detail: string | null = null) =>
        res.body.rows.find((r: any) => r.name === name && r.detail === detail);
      const fullRow = row('Paneer curry', 'Full');
      expect(fullRow.profitPaise).toBe(
        Math.round((fullRow.pricePaise - fullRow.costPaise) * 100) / 100,
      );
      expect(fullRow.soldQuantity).toBe(4);
      expect(fullRow.salesPaise).toBe(80000);
      expect(fullRow.soldProfitPaise).toBe(
        fullRow.salesPaise - fullRow.soldCostPaise,
      );
      // The cancelled bill of two cups is not a sale.
      expect(row('Masala chai').soldQuantity).toBe(253);
      expect(res.body.totals.profitPaise).toBe(
        res.body.totals.salesPaise - res.body.totals.costPaise,
      );
      const none = await get(
        `${rec()}/profitability?from=2020-01-01&to=2020-01-31`,
        owner.cookie,
      );
      expect(none.body.rows.every((r: any) => r.soldQuantity === 0)).toBe(true);
    });

    it('lists a dish with no recipe apart, not as costing nothing', async () => {
      const lassi = await send('post', '/menu/items', owner.cookie, {
        name: 'Lassi',
        categoryId: (await get('/menu/categories', owner.cookie)).body[0].id,
        foodType: 'veg',
        pricePaise: 6000,
      });
      expect(lassi.status).toBe(201);
      const res = await get(`${rec()}/profitability`, owner.cookie);
      expect(res.body.rows.find((r: any) => r.name === 'Lassi')).toMatchObject({
        missing: 'no_recipe',
        costPaise: null,
        profitPaise: null,
        foodCostPercent: null,
      });
    });

    it('answers 403 without the permission to see costs', async () => {
      await get(`${rec()}/profitability`, cook).expect(403);
      await get(`${rec()}/profitability`, cashier).expect(403);
      await get(`${rec(andheri)}/profitability`, manager).expect(403);
    });
  });

  describe('Theoretical against actual consumption (RMS-151)', () => {
    const count = async (kg: number) => {
      const started = await send('post', `${inv()}/counts`, owner.cookie, {
        categoryId: counted,
      });
      expect(started.status).toBe(201);
      const id = started.body.id as string;
      await send('put', `/inventory/counts/${id}/lines`, owner.cookie, {
        lines: [{ itemId: paneer, quantity: kg, unit: 'kg' }],
      }).expect(200);
      await send('post', `/inventory/counts/${id}/submit`, owner.cookie).expect(
        200,
      );
      await send(
        'post',
        `/inventory/counts/${id}/approve`,
        owner.cookie,
        {},
      ).expect(200);
      return id;
    };

    it('compares what the recipes used with what left the shelves', async () => {
      const inStock = (await stockOf(paneer)) / 1000;
      const first = await count(inStock);
      await sell([{ itemId: curry, variantId: full, quantity: 3 }]);
      const reasons = await get('/inventory/wastage-reasons', owner.cookie);
      await send('post', `${inv()}/wastage`, owner.cookie, {
        itemId: paneer,
        quantity: 100,
        unit: 'g',
        reasonId: reasons.body[0].id,
      }).expect(201);
      // 600 g sold and 100 g thrown away, yet 800 g is gone.
      const second = await count(inStock - 0.8);

      const missing = await get(
        `${rec()}/consumption?fromCountId=${second}&toCountId=${first}`,
        owner.cookie,
      );
      expect(missing.status).toBe(400);
      const res = await get(
        `${rec()}/consumption?fromCountId=${first}&toCountId=${second}`,
        owner.cookie,
      );
      expect(res.status).toBe(200);
      expect(res.body.rows).toEqual([
        expect.objectContaining({
          itemName: 'Paneer',
          opening: inStock * 1000,
          closing: inStock * 1000 - 800,
          actual: 800,
          theoretical: 600,
          wastage: 100,
          unexplained: 100,
          unexplainedPercent: 16.67,
          // 100 g at Rs 400 a kg.
          unexplainedPaise: 4000,
          flagged: true,
        }),
      ]);
      expect(res.body.totals).toEqual({ unexplainedPaise: 4000, flagged: 1 });
      const cooks = await get(
        `${rec()}/consumption?fromCountId=${first}&toCountId=${second}`,
        cook,
      );
      expect(cooks.body.rows[0].unexplained).toBe(100);
      expect(cooks.body.rows[0].unexplainedPaise).toBeNull();
    });

    it('needs a stock count at each end', async () => {
      const res = await get(
        `${rec()}/consumption?fromCountId=${randomUUID()}&toCountId=${randomUUID()}`,
        owner.cookie,
      );
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].message).toMatch(/approved stock count/);
    });
  });

  describe('Stock items used in recipes (RMS-140)', () => {
    it('warns with the recipes before an item is switched off', async () => {
      const res = await send(
        'patch',
        `/inventory/items/${milk}`,
        owner.cookie,
        { status: 'inactive' },
      );
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('ITEM_IN_RECIPES');
      expect(res.body.error.message).toContain('Masala chai');
      const unit = await send(
        'patch',
        `/inventory/items/${masala}`,
        owner.cookie,
        { status: 'inactive' },
      );
      // Only in a recipe line that is not counted, and in no recipe in use.
      expect(unit.status).toBe(200);
      const sure = await send(
        'patch',
        `/inventory/items/${milk}`,
        owner.cookie,
        { status: 'inactive', confirmRecipes: true },
      );
      expect(sure.status).toBe(200);
      // A recipe cannot take an item that is switched off.
      const add = await recipe({
        kind: 'dish',
        menuItemId: curry,
        variantId: full,
        lines: [{ itemId: milk, quantity: 10, unit: 'ml' }],
      });
      expect(add.status).toBeGreaterThanOrEqual(400);
    });
  });

  describe('Audit', () => {
    it('records who created, changed and archived recipes', async () => {
      const rows = await platform.db
        .selectFrom('audit_logs')
        .select(['action', 'metadata'])
        .where('tenant_id', '=', owner.tenantId)
        .where('action', 'like', 'recipe.%')
        .execute();
      const actions = new Set(rows.map((r) => r.action));
      for (const action of [
        'recipe.created',
        'recipe.updated',
        'recipe.activated',
        'recipe.archived',
        'recipe.production_recorded',
        'recipe.production_reversed',
      ]) {
        expect(actions).toContain(action);
      }
      const update = rows.find(
        (r) =>
          r.action === 'recipe.updated' &&
          (r.metadata as any).name === 'Masala chai' &&
          (r.metadata as any).version === 2,
      );
      expect((update!.metadata as any).fromVersion).toBe(1);
    });
  });
});
