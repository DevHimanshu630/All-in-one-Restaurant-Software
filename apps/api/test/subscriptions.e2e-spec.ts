import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { hashPassword } from '../src/auth/password.js';
import { configureApp, initApp } from '../src/configure-app.js';
import { PlatformDbService } from '../src/database/platform-db.service.js';
import type { PlatformRole } from '../src/database/types.js';
import { JsonLogger } from '../src/logging/json-logger.js';
import { MailService } from '../src/mail/mail.service.js';
import { PlatformSettingsService } from '../src/platform/platform-settings.service.js';
import {
  PAYMENT_PROVIDER,
  type TestProvider,
} from '../src/subscriptions/payment-providers.js';
import { gstFor } from '../src/subscriptions/subscription-calc.js';
import { SubscriptionLifecycleService } from '../src/subscriptions/subscription-lifecycle.service.js';

const RUN = randomUUID().slice(0, 8);
const STARTED = new Date();
const API = '/api/v1';
const P = `${API}/platform`;
const PASSWORD = 'blue kettle forty';
const DAY = 86_400_000;
const teamEmail = (name: string) => `${name}-${RUN}@subs-team.example`;
const ownerEmail = (name: string) => `${name}-${RUN}@subs-rest.example`;
const mobile = () => `9${String(randomInt(100_000_000, 999_999_999))}`;
const code = (name: string) => `${name}_${RUN}`.toLowerCase();

interface Restaurant {
  cookie: string;
  tenantId: string;
  name: string;
}

describe('Subscriptions (e2e)', () => {
  let app: INestApplication<App>;
  let platform: PlatformDbService;
  let mail: MailService;
  let gateway: TestProvider;
  let clock: SubscriptionLifecycleService;
  let dbOwner: Kysely<unknown>;
  const http = () => request(app.getHttpServer());
  const cookieOf = (res: request.Response) =>
    (res.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
  const as = (cookie: string, base = API) => ({
    get: (path: string) =>
      http()
        .get(base + path)
        .set('Cookie', cookie),
    post: (path: string, body: object = {}) =>
      http()
        .post(base + path)
        .set('Cookie', cookie)
        .send(body),
    put: (path: string, body: object) =>
      http()
        .put(base + path)
        .set('Cookie', cookie)
        .send(body),
    patch: (path: string, body: object) =>
      http()
        .patch(base + path)
        .set('Cookie', cookie)
        .send(body),
    delete: (path: string) =>
      http()
        .delete(base + path)
        .set('Cookie', cookie),
  });
  const team = (cookie: string) => as(cookie, P);

  const addMember = async (name: string, role: PlatformRole) => {
    await platform.db
      .insertInto('platform_users')
      .values({
        name: `${name} ${RUN}`,
        email: teamEmail(name),
        role,
        status: 'active',
        password_hash: await hashPassword(PASSWORD),
      })
      .execute();
    const sent = mail.outbox.length;
    const first = await http()
      .post(`${P}/auth/login`)
      .send({ email: teamEmail(name), password: PASSWORD });
    let message;
    for (let i = 0; i < 50 && !message; i += 1) {
      message = mail.outbox.slice(sent).find((m) => m.to === teamEmail(name));
      if (!message) await new Promise((r) => setTimeout(r, 20));
    }
    const second = await http()
      .post(`${P}/auth/verify`)
      .send({
        challengeId: first.body.challengeId,
        code: /\b(\d{6})\b/.exec(message!.subject)![1],
      });
    expect(second.status).toBe(200);
    return cookieOf(second);
  };
  const signup = async (key: string): Promise<Restaurant> => {
    const res = await http()
      .post(`${API}/auth/signup`)
      .send({
        restaurantName: `Subs ${key} ${RUN}`,
        name: `Owner ${key}`,
        email: ownerEmail(key),
        mobile: mobile(),
        password: PASSWORD,
      });
    expect(res.status).toBe(201);
    return {
      cookie: cookieOf(res),
      tenantId: res.body.tenant.id as string,
      name: `Subs ${key} ${RUN}`,
    };
  };
  const billing = (r: Restaurant, state = '27', gstin = '') =>
    as(r.cookie).put('/subscription/billing-details', {
      legalName: `${r.name} Foods Pvt Ltd`,
      addressLine1: '5 Veera Desai Road',
      city: state === '27' ? 'Mumbai' : 'Bengaluru',
      state,
      pinCode: state === '27' ? '400053' : '560001',
      gstin,
    });
  const view = async (r: Restaurant) =>
    (await as(r.cookie).get('/subscription')).body;
  const pay = async (
    r: Restaurant,
    checkout: { checkout: { orderId: string } },
    outcome = 'success',
  ) =>
    as(r.cookie).post('/subscription/test-payment', {
      orderId: checkout.checkout.orderId,
      outcome,
    });
  /** Chooses a plan and pays for it. */
  const subscribe = async (
    r: Restaurant,
    planCode: string,
    cycle = 'monthly',
  ) => {
    const checkout = await as(r.cookie).post('/subscription/checkout', {
      planCode,
      cycle,
    });
    expect([planCode, checkout.status, checkout.body.error?.message]).toEqual([
      planCode,
      200,
      undefined,
    ]);
    expect((await pay(r, checkout.body)).body.outcome).toBe('paid');
    return checkout.body as {
      invoiceId: string;
      invoiceNumber: string;
      amountPaise: number;
    };
  };
  const subscriptionRow = (r: Restaurant) =>
    platform.db
      .selectFrom('subscriptions')
      .selectAll()
      .where('tenant_id', '=', r.tenantId)
      .executeTakeFirstOrThrow();
  /** Moves the clock for one restaurant of this test: never for anyone else's, nor for another test's. */
  const tick = (now: Date, r: Restaurant) => clock.run(now, [r.tenantId]);
  const outlet = (n: number) => ({
    name: `Branch ${n}`,
    code: `B${n}${RUN.slice(0, 2).toUpperCase()}`.slice(0, 6),
    addressLine1: '5 Veera Desai Road',
    city: 'Mumbai',
    state: '27',
    pinCode: '400053',
    gstType: 'unregistered',
  });
  const auditOf = async (action: string) =>
    (
      await platform.db
        .selectFrom('platform_audit_logs')
        .selectAll()
        .where('action', '=', action)
        .where('created_at', '>=', STARTED)
        .orderBy('created_at', 'desc')
        .execute()
    ).filter((row) => JSON.stringify(row).includes(RUN));

  let asha = ''; // platform owner
  let farah = ''; // finance
  let sunil = ''; // support
  let spice: Restaurant;
  let tandoor: Restaurant;
  let udupi: Restaurant; // in another state
  const settingsBefore = new Map<string, unknown>();
  const made: Restaurant[] = [];
  const restaurant = async (key: string) => {
    const r = await signup(key);
    made.push(r);
    return r;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({
      logger: new JsonLogger({ write: () => undefined }),
    });
    configureApp(app);
    await initApp(app);
    platform = app.get(PlatformDbService);
    mail = app.get(MailService);
    gateway = app.get(PAYMENT_PROVIDER);
    clock = app.get(SubscriptionLifecycleService);
    dbOwner = new Kysely<unknown>({
      dialect: new PostgresDialect({
        pool: new pg.Pool({
          connectionString: process.env.DATABASE_MIGRATION_URL,
          max: 1,
        }),
      }),
    });
    for (const row of await platform.db
      .selectFrom('platform_settings')
      .select(['key', 'value'])
      .execute())
      settingsBefore.set(row.key, row.value);
    asha = await addMember('asha', 'owner');
    farah = await addMember('farah', 'finance');
    sunil = await addMember('sunil', 'support');
    // The platform bills from Maharashtra (state code 27).
    const saved = await team(asha).put('/settings/billing', {
      legalName: `RMS Technologies ${RUN}`,
      addressLine1: '1 Platform Road',
      city: 'Mumbai',
      stateCode: '27',
      pinCode: '400001',
      gstin: '27AAPFU0939F1ZV',
    });
    expect(saved.status).toBe(200);
    // The trial this test expects, whatever is set on this machine. Put back at the end.
    const trial = await team(asha).put('/settings/subscription', {
      trialDays: 14,
      graceDays: 7,
      trialPlanCode: 'pro',
      gstRateBps: 1800,
      sac: '997331',
      pricesIncludeGst: false,
    });
    expect(trial.status).toBe(200);
    spice = await restaurant('Spice');
    tandoor = await restaurant('Tandoor');
    udupi = await restaurant('Udupi');
  });

  afterAll(async () => {
    const tenants = made.map((r) => r.tenantId);
    const members = (
      await platform.db
        .selectFrom('platform_users')
        .select('id')
        .where('email', 'like', `%-${RUN}@subs-team.example`)
        .execute()
    ).map((row) => row.id);
    if (tenants.length > 0) {
      await platform.db
        .deleteFrom('subscription_payments')
        .where('tenant_id', 'in', tenants)
        .execute();
      await platform.db
        .deleteFrom('subscription_invoices')
        .where('tenant_id', 'in', tenants)
        .execute();
    }
    await platform.db
      .deleteFrom('payment_webhook_events')
      .where('received_at', '>=', STARTED)
      .execute();
    await platform.db
      .deleteFrom('integration_events')
      .where('integration', '=', 'payments')
      .where('created_at', '>=', STARTED)
      .execute();
    await sql`
      delete from platform_audit_logs
      where actor_id = any(${members}::uuid[]) or restaurant_id = any(${tenants}::uuid[])
    `.execute(dbOwner);
    if (tenants.length > 0)
      await platform.db
        .deleteFrom('tenants')
        .where('id', 'in', tenants)
        .execute();
    const plans = (
      await platform.db
        .selectFrom('subscription_plans')
        .select('id')
        .where('code', 'like', `%_${RUN}`)
        .execute()
    ).map((row) => row.id);
    if (plans.length > 0) {
      await platform.db
        .deleteFrom('plan_prices')
        .where('plan_id', 'in', plans)
        .execute();
      await platform.db
        .deleteFrom('subscription_plans')
        .where('id', 'in', plans)
        .execute();
    }
    await platform.db.deleteFrom('platform_settings').execute();
    for (const [key, value] of settingsBefore)
      await platform.db
        .insertInto('platform_settings')
        .values({ key, value: JSON.stringify(value) })
        .execute();
    app.get(PlatformSettingsService).forget();
    if (members.length > 0)
      await platform.db
        .deleteFrom('platform_users')
        .where('id', 'in', members)
        .execute();
    await dbOwner.destroy();
    await app.close();
  });

  describe('plans', () => {
    let planId = '';

    it('are listed for anyone, without saying how many restaurants are on each', async () => {
      const res = await http().get(`${API}/plans`);
      expect(res.status).toBe(200);
      const codes = res.body.data.map((p: { code: string }) => p.code);
      expect(codes).toEqual(
        expect.arrayContaining(['starter', 'growth', 'pro']),
      );
      const growth = res.body.data.find(
        (p: { code: string }) => p.code === 'growth',
      );
      expect(growth).toMatchObject({
        prices: { monthly: 199_900, yearly: 1_999_000 },
        features: { inventory: true, purchasing: false },
        limits: { outlets: 3 },
        subscribers: 0,
      });
      expect(res.body.features.inventory.label).toBe('Inventory');
    });

    it('cannot be touched by a restaurant, and support can look but not change', async () => {
      expect((await as(spice.cookie).get('/platform/plans')).status).toBe(403);
      expect(
        (
          await as(spice.cookie).post('/platform/plans', {
            code: code('mine'),
            name: 'Mine',
          })
        ).status,
      ).toBe(403);
      expect((await team(sunil).get('/plans')).status).toBe(200);
      expect(
        (
          await team(sunil).post('/plans', {
            code: code('sup'),
            name: 'Support plan',
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await team(farah).post('/plans', {
            code: code('fin'),
            name: 'Finance plan',
          })
        ).status,
      ).toBe(403);
    });

    it('start as a draft and cannot be offered until they have contents and a price', async () => {
      const created = await team(asha).post('/plans', {
        code: code('cafe'),
        name: `Cafe ${RUN}`,
        description: 'For a small cafe.',
        displayOrder: 9,
      });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({
        status: 'draft',
        prices: { monthly: null, yearly: null },
      });
      expect(created.body.missing.length).toBe(7);
      planId = created.body.id;

      const again = await team(asha).post('/plans', {
        code: code('cafe'),
        name: 'Cafe again',
      });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('PLAN_CODE_TAKEN');

      const early = await team(asha).put(`/plans/${planId}/status`, {
        status: 'active',
      });
      expect(early.body.error.code).toBe('PLAN_INCOMPLETE');
      expect(
        (await http().get(`${API}/plans`)).body.data.map(
          (p: { code: string }) => p.code,
        ),
      ).not.toContain(code('cafe'));
    });

    it('refuse a feature or limit that does not exist, and a value of the wrong kind', async () => {
      const unknown = await team(asha).put(`/plans/${planId}/contents`, {
        loyalty: true,
      });
      expect(unknown.status).toBe(400);
      expect(unknown.body.error.details[0].field).toBe('loyalty');
      const wrong = await team(asha).put(`/plans/${planId}/contents`, {
        inventory: 3,
        outlets: -1,
      });
      expect(
        wrong.body.error.details.map((d: { field: string }) => d.field).sort(),
      ).toEqual(['inventory', 'outlets']);
    });

    it('can be offered once complete, and keep the history of their prices', async () => {
      const contents = await team(asha).put(`/plans/${planId}/contents`, {
        kitchen_display: false,
        inventory: false,
        recipes: false,
        purchasing: false,
        outlets: 1,
        staff: 3,
        menu_items: null,
      });
      expect(contents.body.missing).toEqual([]);
      expect(contents.body.limits).toEqual({
        outlets: 1,
        staff: 3,
        menu_items: null,
      });
      const noPrice = await team(asha).put(`/plans/${planId}/status`, {
        status: 'active',
      });
      expect(noPrice.body.error.code).toBe('PLAN_HAS_NO_PRICE');

      expect(
        (
          await team(asha).put(`/plans/${planId}/price`, {
            cycle: 'monthly',
            amountPaise: 49_900.5,
          })
        ).status,
      ).toBe(400);
      await team(asha).put(`/plans/${planId}/price`, {
        cycle: 'monthly',
        amountPaise: 49_900,
      });
      const raised = await team(asha).put(`/plans/${planId}/price`, {
        cycle: 'monthly',
        amountPaise: 59_900,
      });
      expect(raised.body.prices.monthly).toBe(59_900);
      const history = (await team(asha).get(`/plans/${planId}/prices`)).body
        .data;
      expect(
        history.map((h: { amountPaise: number }) => h.amountPaise),
      ).toEqual([59_900, 49_900]);

      const live = await team(asha).put(`/plans/${planId}/status`, {
        status: 'active',
      });
      expect(live.body.status).toBe('active');
      expect(
        (await http().get(`${API}/plans`)).body.data.map(
          (p: { code: string }) => p.code,
        ),
      ).toContain(code('cafe'));

      expect((await auditOf('plan.created')).length).toBe(1);
      expect((await auditOf('plan.contents_changed')).length).toBe(1);
      expect((await auditOf('plan.price_changed'))[0]).toMatchObject({
        old_values: { amountPaise: 49_900 },
        new_values: { amountPaise: 59_900 },
      });
      expect((await auditOf('plan.activated')).length).toBe(1);
    });

    it('when archived are hidden from new choices, and can be deleted only if never used', async () => {
      const archived = await team(asha).put(`/plans/${planId}/status`, {
        status: 'archived',
      });
      expect(archived.body.status).toBe('archived');
      expect(
        (await http().get(`${API}/plans`)).body.data.map(
          (p: { code: string }) => p.code,
        ),
      ).not.toContain(code('cafe'));
      const refused = await as(spice.cookie).post('/subscription/preview', {
        planCode: code('cafe'),
        cycle: 'monthly',
      });
      expect(refused.status).toBe(404);

      const pro = (await team(asha).get('/plans')).body.data.find(
        (p: { code: string }) => p.code === 'pro',
      );
      expect(pro.subscribers).toBeGreaterThanOrEqual(3);
      const inUse = await team(asha).delete(`/plans/${pro.id}`);
      expect(inUse.status).toBe(409);
      expect(inUse.body.error.code).toBe('PLAN_IN_USE');
      expect((await team(asha).delete(`/plans/${planId}`)).status).toBe(204);
      expect((await auditOf('plan.deleted')).length).toBe(1);
    });
  });

  describe('a new restaurant', () => {
    it('starts a free trial on the full plan, with no payment', async () => {
      const s = await view(spice);
      expect(s).toMatchObject({
        status: 'trial',
        access: 'full',
        plan: { code: 'pro' },
        trial: { daysLeft: 14 },
        period: null,
        openInvoice: null,
        features: { inventory: true, purchasing: true },
        limits: { outlets: null },
        usage: { outlets: 1, staff: 1 },
        payment: { provider: 'test', online: true },
      });
      const everyone = await as(spice.cookie).get('/entitlements');
      expect(everyone.body).toMatchObject({
        status: 'trial',
        access: 'full',
        plan: { code: 'pro' },
      });
    });

    it('lets only the owner see or change the subscription', async () => {
      const number = mobile();
      const staff = await as(spice.cookie).post('/staff', {
        name: 'Ravi Manager',
        role: 'manager',
        mobile: number,
      });
      expect(staff.status).toBe(201);
      const login = await http()
        .post(`${API}/auth/login`)
        .send({ identifier: number, password: staff.body.temporaryPassword });
      const manager = cookieOf(login);
      await as(manager).post('/auth/change-password', {
        currentPassword: staff.body.temporaryPassword,
        newPassword: 'green ladder sixty',
      });
      expect((await as(manager).get('/subscription')).status).toBe(403);
      expect(
        (
          await as(manager).post('/subscription/checkout', {
            planCode: 'growth',
            cycle: 'monthly',
          })
        ).status,
      ).toBe(403);
      expect((await as(manager).post('/subscription/cancel', {})).status).toBe(
        403,
      );
      expect((await as(manager).get('/subscription/invoices')).status).toBe(
        403,
      );
      expect((await as(manager).get('/entitlements')).status).toBe(200);
    });
  });

  describe('choosing a plan and paying', () => {
    let checkout: {
      invoiceId: string;
      invoiceNumber: string;
      amountPaise: number;
      checkout: { orderId: string };
    };

    it('asks for billing details first, and checks the GSTIN against the state', async () => {
      const early = await as(spice.cookie).post('/subscription/checkout', {
        planCode: 'growth',
        cycle: 'monthly',
      });
      expect(early.status).toBe(400);
      expect(early.body.error.code).toBe('BILLING_DETAILS_NEEDED');
      expect(
        early.body.error.details.map((d: { field: string }) => d.field),
      ).toEqual(['legalName', 'state']);

      const wrongState = await billing(spice, '29', '27AAPFU0939F1ZV');
      expect(wrongState.status).toBe(400);
      expect(wrongState.body.error.details[0].field).toBe('gstin');
      expect((await billing(spice, '27', '27AAPFU0939F1ZV')).status).toBe(200);
    });

    it('works the amount out on the server, with CGST and SGST inside the state', async () => {
      const preview = await as(spice.cookie).post('/subscription/preview', {
        planCode: 'growth',
        cycle: 'monthly',
      });
      const expected = gstFor(199_900, 1800, true);
      expect(preview.body).toMatchObject({
        when: 'now',
        charge: { taxablePaise: 199_900, totalPaise: expected.totalPaise },
      });
      const res = await as(spice.cookie).post('/subscription/checkout', {
        planCode: 'growth',
        cycle: 'monthly',
      });
      expect(res.status).toBe(200);
      checkout = res.body;
      expect(checkout.amountPaise).toBe(expected.totalPaise);
      const invoice = await platform.db
        .selectFrom('subscription_invoices')
        .selectAll()
        .where('id', '=', checkout.invoiceId)
        .executeTakeFirstOrThrow();
      expect(invoice).toMatchObject({
        kind: 'first',
        status: 'issued',
        taxable_paise: 199_900,
        cgst_paise: expected.cgstPaise,
        sgst_paise: expected.sgstPaise,
        igst_paise: 0,
        total_paise: expected.totalPaise,
        sac: '997331',
      });
      expect(invoice.number).toMatch(/^RMS\/\d{4}\/\d{6}$/);
      expect(invoice.seller).toMatchObject({
        stateCode: '27',
        gstin: '27AAPFU0939F1ZV',
      });
      expect(invoice.buyer).toMatchObject({
        stateCode: '27',
        gstin: '27AAPFU0939F1ZV',
      });
    });

    it('gives nothing until the server itself has confirmed the payment', async () => {
      expect((await view(spice)).status).toBe('trial');
      // A message that is not signed by the gateway, saying "paid".
      const forged = JSON.stringify({
        id: `forged_${RUN}`,
        orderId: checkout.checkout.orderId,
        paymentId: 'pay_forged',
        amountPaise: checkout.amountPaise,
        outcome: 'succeeded',
      });
      for (const signature of [
        undefined,
        'deadbeef',
        gateway.sign(`${forged} `),
      ]) {
        const req = http()
          .post(`${API}/payments/webhook`)
          .set('Content-Type', 'application/json');
        if (signature) void req.set('x-payment-signature', signature);
        const res = await req.send(forged);
        expect(res.status).toBe(401);
      }
      expect((await view(spice)).status).toBe('trial');
      const logged = await platform.db
        .selectFrom('payment_webhook_events')
        .select(['signature_ok', 'outcome'])
        .where('received_at', '>=', STARTED)
        .where('signature_ok', '=', false)
        .execute();
      expect(logged.length).toBeGreaterThanOrEqual(1);
      expect(logged[0].outcome).toBe('bad_signature');
    });

    it('activates on the gateway’s signed message, once, however often it arrives', async () => {
      const message = gateway.message({
        orderId: checkout.checkout.orderId,
        paymentId: `pay_${RUN}`,
        amountPaise: checkout.amountPaise,
        outcome: 'succeeded',
        method: 'upi',
        failureReason: null,
      });
      const send = () =>
        http()
          .post(`${API}/payments/webhook`)
          .set('Content-Type', 'application/json')
          .set('x-payment-signature', message.signature)
          .send(message.rawBody);
      const sent = mail.outbox.length;
      const [first, second] = await Promise.all([send(), send()]);
      expect([first.status, second.status]).toEqual([200, 200]);
      expect(
        [first.body.outcome, second.body.outcome].sort((a, b) =>
          a.localeCompare(b),
        ),
      ).toEqual(['duplicate', 'paid']);
      expect((await send()).body.outcome).toBe('duplicate');

      const s = await view(spice);
      expect(s).toMatchObject({
        status: 'active',
        plan: { code: 'growth' },
        pricePaise: 199_900,
        trial: null,
        openInvoice: null,
      });
      const row = await subscriptionRow(spice);
      const length =
        row.current_period_end!.getTime() - row.current_period_start!.getTime();
      expect(length).toBeGreaterThanOrEqual(28 * DAY);
      expect(length).toBeLessThanOrEqual(31 * DAY);
      const payments = await platform.db
        .selectFrom('subscription_payments')
        .select(['status', 'method'])
        .where('tenant_id', '=', spice.tenantId)
        .execute();
      expect(payments).toEqual([{ status: 'succeeded', method: 'upi' }]);
      // Nothing about a card or a UPI id is kept.
      expect(
        JSON.stringify(
          await platform.db
            .selectFrom('subscription_payments')
            .selectAll()
            .where('tenant_id', '=', spice.tenantId)
            .execute(),
        ),
      ).not.toMatch(/card_number|vpa|cvv|pin/i);
      const email = mail.outbox
        .slice(sent)
        .find((m) => m.to === ownerEmail('spice'));
      expect(email?.subject).toContain('subscription is active');
    });

    it('applies the plan at once, without signing in again', async () => {
      const purchasing = await as(spice.cookie).get('/purchasing/suppliers');
      expect(purchasing.status).toBe(403);
      expect(purchasing.body.error.code).toBe('FEATURE_NOT_IN_PLAN');
      expect((await as(spice.cookie).get('/inventory/items')).status).toBe(200);
      expect((await as(spice.cookie).get('/entitlements')).body).toMatchObject({
        status: 'active',
        features: { purchasing: false, inventory: true },
        limits: { outlets: 3 },
      });
    });

    it('charges IGST to a restaurant in another state', async () => {
      await billing(udupi, '29');
      const res = await as(udupi.cookie).post('/subscription/checkout', {
        planCode: 'starter',
        cycle: 'yearly',
      });
      const expected = gstFor(999_000, 1800, false);
      expect(res.body.amountPaise).toBe(expected.totalPaise);
      const invoice = await platform.db
        .selectFrom('subscription_invoices')
        .select(['cgst_paise', 'sgst_paise', 'igst_paise', 'cycle'])
        .where('id', '=', res.body.invoiceId)
        .executeTakeFirstOrThrow();
      expect(invoice).toEqual({
        cgst_paise: 0,
        sgst_paise: 0,
        igst_paise: expected.igstPaise,
        cycle: 'yearly',
      });
    });

    it('does not activate when the payment fails, or when the amount is not the invoice’s', async () => {
      const open = await as(udupi.cookie).get('/subscription');
      const first = await as(udupi.cookie).post('/subscription/pay', {
        invoiceId: open.body.openInvoice.id,
      });
      expect((await pay(udupi, first.body, 'failure')).body.outcome).toBe(
        'failed',
      );
      expect((await view(udupi)).status).toBe('trial');

      const second = await as(udupi.cookie).post('/subscription/pay', {
        invoiceId: open.body.openInvoice.id,
      });
      expect((await pay(udupi, second.body, 'wrong_amount')).body.outcome).toBe(
        'amount_mismatch',
      );
      expect((await view(udupi)).status).toBe('trial');
      const statuses = (
        await platform.db
          .selectFrom('subscription_payments')
          .select('status')
          .where('tenant_id', '=', udupi.tenantId)
          .execute()
      ).map((row) => row.status);
      // The checkout that was opened and left, the one that failed, and the one to look at.
      expect(statuses.sort()).toEqual(['created', 'failed', 'review']);

      // A third attempt, paid in full, goes through.
      const third = await as(udupi.cookie).post('/subscription/pay', {
        invoiceId: open.body.openInvoice.id,
      });
      expect((await pay(udupi, third.body)).body.outcome).toBe('paid');
      expect((await view(udupi)).status).toBe('active');
      const again = await as(udupi.cookie).post('/subscription/pay', {
        invoiceId: open.body.openInvoice.id,
      });
      expect(again.body.error.code).toBe('INVOICE_ALREADY_PAID');
    });

    it('cannot play the gateway for another restaurant’s payment', async () => {
      await billing(tandoor);
      const theirs = await as(tandoor.cookie).post('/subscription/checkout', {
        planCode: 'starter',
        cycle: 'monthly',
      });
      const res = await as(spice.cookie).post('/subscription/test-payment', {
        orderId: theirs.body.checkout.orderId,
        outcome: 'success',
      });
      expect(res.status).toBe(404);
      expect((await view(tandoor)).status).toBe('trial');
    });
  });

  describe('plan limits', () => {
    it('stop one more than the plan allows, also when two are added at the same moment', async () => {
      // Growth allows 3 outlets; Spice has 1.
      expect((await as(spice.cookie).post('/outlets', outlet(1))).status).toBe(
        201,
      );
      const [a, b] = await Promise.all([
        as(spice.cookie).post('/outlets', outlet(2)),
        as(spice.cookie).post('/outlets', outlet(3)),
      ]);
      expect([a.status, b.status].sort((x, y) => x - y)).toEqual([201, 403]);
      const refused = a.status === 403 ? a : b;
      expect(refused.body.error.code).toBe('PLAN_LIMIT_REACHED');
      expect(refused.body.error.message).toContain('allows 3 outlets');
      expect((await view(spice)).usage.outlets).toBe(3);
    });
  });

  describe('upgrading', () => {
    it('costs the difference for the days left, and applies as soon as it is paid', async () => {
      const before = await subscriptionRow(spice);
      const preview = await as(spice.cookie).post('/subscription/preview', {
        planCode: 'pro',
        cycle: 'monthly',
      });
      expect(preview.body.when).toBe('now');
      // Almost the whole period is left, so almost the whole difference of Rs 1,500.
      expect(preview.body.charge.taxablePaise).toBeGreaterThan(149_000);
      expect(preview.body.charge.taxablePaise).toBeLessThanOrEqual(150_000);
      expect(preview.body.charge.totalPaise).toBe(
        gstFor(preview.body.charge.taxablePaise, 1800, true).totalPaise,
      );

      const checkout = await as(spice.cookie).post('/subscription/checkout', {
        planCode: 'pro',
        cycle: 'monthly',
      });
      expect(
        Math.abs(checkout.body.amountPaise - preview.body.charge.totalPaise),
      ).toBeLessThanOrEqual(2);
      // Until it is paid, nothing changes.
      expect((await view(spice)).plan.code).toBe('growth');
      expect((await pay(spice, checkout.body, 'failure')).body.outcome).toBe(
        'failed',
      );
      expect((await view(spice)).plan.code).toBe('growth');

      const retry = await as(spice.cookie).post('/subscription/pay', {
        invoiceId: checkout.body.invoiceId,
      });
      expect((await pay(spice, retry.body)).body.outcome).toBe('paid');
      const after = await subscriptionRow(spice);
      expect(await view(spice)).toMatchObject({
        plan: { code: 'pro' },
        pricePaise: 349_900,
        status: 'active',
      });
      expect(after.current_period_end).toEqual(before.current_period_end);
      expect((await as(spice.cookie).get('/purchasing/suppliers')).status).toBe(
        200,
      );
      expect((await as(spice.cookie).post('/outlets', outlet(4))).status).toBe(
        201,
      );
      const events = await platform.db
        .selectFrom('subscription_events')
        .select('type')
        .where('tenant_id', '=', spice.tenantId)
        .execute();
      expect(events.map((e) => e.type)).toEqual(
        expect.arrayContaining([
          'trial_started',
          'trial_converted',
          'upgraded',
        ]),
      );
    });

    it('says so when the restaurant is already on the plan', async () => {
      const res = await as(spice.cookie).post('/subscription/checkout', {
        planCode: 'pro',
        cycle: 'monthly',
      });
      expect(res.body.error.code).toBe('ALREADY_ON_PLAN');
    });
  });

  describe('downgrading', () => {
    it('shows what is over the new limits and waits for the renewal', async () => {
      const preview = await as(spice.cookie).post('/subscription/preview', {
        planCode: 'starter',
        cycle: 'monthly',
      });
      expect(preview.body).toMatchObject({ when: 'at_renewal', charge: null });
      expect(preview.body.overLimit).toEqual([
        { key: 'outlets', label: 'Outlets', have: 4, allowed: 1 },
      ]);
      expect(
        preview.body.featuresLost.map((f: { key: string }) => f.key).sort(),
      ).toEqual(['inventory', 'kitchen_display', 'purchasing', 'recipes']);
      const paidNow = await as(spice.cookie).post('/subscription/checkout', {
        planCode: 'starter',
        cycle: 'monthly',
      });
      expect(paidNow.body.error.code).toBe('CHANGE_AT_RENEWAL');

      expect(
        (
          await as(spice.cookie).post('/subscription/change-at-renewal', {
            planCode: 'starter',
            cycle: 'monthly',
          })
        ).status,
      ).toBe(204);
      expect(await view(spice)).toMatchObject({
        plan: { code: 'pro' },
        changeAtRenewal: { plan: { code: 'starter' } },
      });
      // Until then everything of the current plan still works.
      expect((await as(spice.cookie).get('/purchasing/suppliers')).status).toBe(
        200,
      );

      expect(
        (await as(spice.cookie).delete('/subscription/change-at-renewal'))
          .status,
      ).toBe(204);
      expect((await view(spice)).changeAtRenewal).toBeNull();
      await as(spice.cookie).post('/subscription/change-at-renewal', {
        planCode: 'starter',
        cycle: 'monthly',
      });
    });

    it('is applied at the renewal, deletes nothing, and blocks what the plan does not include', async () => {
      const row = await subscriptionRow(spice);
      const justBefore = new Date(row.current_period_end!.getTime() - 2 * DAY);
      await tick(justBefore, spice);
      await tick(justBefore, spice);
      const invoices = await platform.db
        .selectFrom('subscription_invoices')
        .select(['id', 'plan_name', 'taxable_paise', 'kind'])
        .where('tenant_id', '=', spice.tenantId)
        .where('kind', '=', 'renewal')
        .where('status', '=', 'issued')
        .execute();
      // One renewal invoice, however often the job runs, and for the plan that was booked.
      expect(invoices).toHaveLength(1);
      expect(invoices[0]).toMatchObject({
        plan_name: 'Starter',
        taxable_paise: 99_900,
      });

      const checkout = await as(spice.cookie).post('/subscription/pay', {
        invoiceId: invoices[0].id,
      });
      expect((await pay(spice, checkout.body)).body.outcome).toBe('paid');
      const after = await subscriptionRow(spice);
      expect(await view(spice)).toMatchObject({
        plan: { code: 'starter' },
        pricePaise: 99_900,
        changeAtRenewal: null,
        status: 'active',
      });
      // The period moved forward by exactly one cycle from where it ended.
      expect(after.current_period_start).toEqual(row.current_period_end);
      expect(
        after.current_period_end!.getTime() - row.current_period_end!.getTime(),
      ).toBeGreaterThanOrEqual(28 * DAY);

      // All four outlets are still there; a fifth is refused.
      const outlets = await as(spice.cookie).get('/outlets');
      expect(outlets.body.meta.total).toBe(4);
      const more = await as(spice.cookie).post('/outlets', outlet(5));
      expect(more.body.error.code).toBe('PLAN_LIMIT_REACHED');
      const inventory = await as(spice.cookie).get('/inventory/items');
      expect(inventory.status).toBe(403);
      expect(inventory.body.error.code).toBe('FEATURE_NOT_IN_PLAN');
      const types = (
        await platform.db
          .selectFrom('subscription_events')
          .select('type')
          .where('tenant_id', '=', spice.tenantId)
          .execute()
      ).map((e) => e.type);
      expect(types).toContain('renewed_on_new_plan');
    });
  });

  describe('renewal, grace and read-only', () => {
    it('renews for one more cycle when the renewal is paid, at the price the restaurant has', async () => {
      // The Starter price goes up; Udupi subscribed at the old one and keeps it.
      const starter = (await team(asha).get('/plans')).body.data.find(
        (p: { code: string }) => p.code === 'starter',
      );
      await team(asha).put(`/plans/${starter.id}/price`, {
        cycle: 'yearly',
        amountPaise: 1_099_000,
      });
      try {
        const row = await subscriptionRow(udupi);
        const justBefore = new Date(
          row.current_period_end!.getTime() - 3 * DAY,
        );
        const sent = mail.outbox.length;
        await tick(justBefore, udupi);
        await tick(justBefore, udupi);
        const reminders = mail.outbox
          .slice(sent)
          .filter((m) => m.to === ownerEmail('udupi'));
        expect(reminders).toHaveLength(1);
        expect(reminders[0].subject).toContain('renews in 3 days');
        const open = (await view(udupi)).openInvoice;
        expect(open).toMatchObject({
          kind: 'renewal',
          totalPaise: gstFor(999_000, 1800, false).totalPaise,
        });
        const checkout = await as(udupi.cookie).post('/subscription/pay', {
          invoiceId: open.id,
        });
        await pay(udupi, checkout.body);
        const after = await subscriptionRow(udupi);
        expect(after.current_period_start).toEqual(row.current_period_end);
        expect(after.price_paise).toBe(999_000);
        // The invoice already made at the old price is as it was.
        const first = await platform.db
          .selectFrom('subscription_invoices')
          .select('taxable_paise')
          .where('tenant_id', '=', udupi.tenantId)
          .where('kind', '=', 'first')
          .executeTakeFirstOrThrow();
        expect(first.taxable_paise).toBe(999_000);
      } finally {
        await team(asha).put(`/plans/${starter.id}/price`, {
          cycle: 'yearly',
          amountPaise: 999_000,
        });
      }
    });

    it('gives a grace period with everything working, then becomes read-only, and never deletes', async () => {
      const row = await subscriptionRow(udupi);
      const afterEnd = new Date(
        row.current_period_end!.getTime() + 1 * DAY + 3_600_000,
      );
      await tick(afterEnd, udupi);
      let s = await subscriptionRow(udupi);
      expect(s.status).toBe('grace');
      // Seven days from the end of the period.
      expect(
        s.grace_ends_at!.getTime() - row.current_period_end!.getTime(),
      ).toBe(7 * DAY);
      expect((await as(udupi.cookie).get('/entitlements')).body).toMatchObject({
        status: 'grace',
        access: 'full',
      });
      expect(
        (
          await as(udupi.cookie).post('/outlets', {
            ...outlet(7),
            code: 'GRACE',
          })
        ).status,
      ).toBe(403); // Starter: 1 outlet
      expect(
        (
          await as(udupi.cookie).post('/staff', {
            name: 'Grace Cashier',
            role: 'cashier',
            mobile: mobile(),
          })
        ).status,
      ).toBe(201);
      const change = await as(udupi.cookie).post('/subscription/checkout', {
        planCode: 'pro',
        cycle: 'yearly',
      });
      expect(change.body.error.code).toBe('RENEWAL_NOT_PAID');

      const staffBefore = await platform.db
        .selectFrom('users')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('tenant_id', '=', udupi.tenantId)
        .executeTakeFirstOrThrow();
      await tick(new Date(s.grace_ends_at!.getTime() + 60_000), udupi);
      s = await subscriptionRow(udupi);
      expect(s.status).toBe('restricted');
      expect((await as(udupi.cookie).get('/entitlements')).body).toMatchObject({
        status: 'restricted',
        access: 'read_only',
      });
      // Reading works; changing does not, also when the API is called directly.
      expect((await as(udupi.cookie).get('/outlets')).status).toBe(200);
      expect((await as(udupi.cookie).get('/staff')).status).toBe(200);
      const blocked = await as(udupi.cookie).post('/staff', {
        name: 'Late Cashier',
        role: 'cashier',
        mobile: mobile(),
      });
      expect(blocked.status).toBe(403);
      expect(blocked.body.error.code).toBe('SUBSCRIPTION_READ_ONLY');
      expect(
        (
          await as(udupi.cookie).put('/subscription/billing-details', {
            legalName: 'Udupi Foods',
            state: '29',
          })
        ).status,
      ).toBe(200);
      const staffAfter = await platform.db
        .selectFrom('users')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('tenant_id', '=', udupi.tenantId)
        .executeTakeFirstOrThrow();
      expect(staffAfter.n).toBe(staffBefore.n);
      // Signing out and in still works.
      expect(
        (
          await http()
            .post(`${API}/auth/login`)
            .send({ identifier: ownerEmail('udupi'), password: PASSWORD })
        ).status,
      ).toBe(200);
    });

    it('lets finance give more time to pay, with a reason, and support cannot', async () => {
      const noReason = await team(farah).post(
        `/restaurants/${udupi.tenantId}/subscription/extend-grace`,
        { days: 5, reason: '' },
      );
      expect(noReason.status).toBe(400);
      expect(
        (
          await team(sunil).post(
            `/restaurants/${udupi.tenantId}/subscription/extend-grace`,
            { days: 5, reason: 'Owner is travelling' },
          )
        ).status,
      ).toBe(403);
      const res = await team(farah).post(
        `/restaurants/${udupi.tenantId}/subscription/extend-grace`,
        {
          days: 5,
          reason: `Owner is travelling ${RUN}`,
        },
      );
      expect(res.status).toBe(200);
      expect((await subscriptionRow(udupi)).status).toBe('grace');
      expect(
        (
          await as(udupi.cookie).post('/staff', {
            name: 'Back Cashier',
            role: 'cashier',
            mobile: mobile(),
          })
        ).status,
      ).toBe(201);
      expect((await auditOf('subscription.grace_extended'))[0]).toMatchObject({
        restaurant_id: udupi.tenantId,
        note: `Owner is travelling ${RUN}`,
      });
      const lists = await team(farah).get('/subscriptions/renewals');
      expect(lists.body.failed.map((f: { id: string }) => f.id)).toContain(
        udupi.tenantId,
      );
    });

    it('works again in full as soon as the renewal is paid', async () => {
      const open = (await view(udupi)).openInvoice;
      expect(open.kind).toBe('renewal');
      const checkout = await as(udupi.cookie).post('/subscription/pay', {
        invoiceId: open.id,
      });
      await pay(udupi, checkout.body);
      expect(await view(udupi)).toMatchObject({
        status: 'active',
        access: 'full',
        grace: null,
      });
    });
  });

  describe('trial end', () => {
    let chai: Restaurant;

    it('reminds the owner before the end, once', async () => {
      chai = await restaurant('Chai');
      const row = await subscriptionRow(chai);
      const sent = mail.outbox.length;
      const threeDaysBefore = new Date(
        row.trial_ends_at!.getTime() - 3 * DAY + 3_600_000,
      );
      await tick(threeDaysBefore, chai);
      await tick(threeDaysBefore, chai);
      const reminders = mail.outbox
        .slice(sent)
        .filter((m) => m.to === ownerEmail('chai'));
      expect(reminders.map((m) => m.subject)).toEqual([
        'Your RMS trial ends in 3 days',
      ]);
    });

    it('makes the restaurant read-only when the trial ends unpaid, and a platform user can extend it', async () => {
      const row = await subscriptionRow(chai);
      await tick(new Date(row.trial_ends_at!.getTime() + 60_000), chai);
      expect(await view(chai)).toMatchObject({
        status: 'restricted',
        access: 'read_only',
        trial: null,
      });
      expect(
        (
          await as(chai.cookie).post('/staff', {
            name: 'After Trial',
            role: 'cashier',
            mobile: mobile(),
          })
        ).body.error.code,
      ).toBe('SUBSCRIPTION_READ_ONLY');
      const res = await team(farah).post(
        `/restaurants/${chai.tenantId}/subscription/extend-trial`,
        {
          days: 7,
          reason: `Pilot restaurant ${RUN}`,
        },
      );
      expect(res.status).toBe(200);
      const s = await view(chai);
      expect(s).toMatchObject({ status: 'trial', access: 'full' });
      expect(s.trial.daysLeft).toBeGreaterThanOrEqual(7);
      expect((await auditOf('subscription.trial_extended'))[0]).toMatchObject({
        note: `Pilot restaurant ${RUN}`,
      });
      const paying = await team(farah).post(
        `/restaurants/${spice.tenantId}/subscription/extend-trial`,
        { days: 7, reason: 'Not in trial' },
      );
      expect(paying.body.error.code).toBe('NOT_IN_TRIAL');
    });
  });

  describe('cancelling', () => {
    it('keeps the paid period, stops the next charge, and can be taken back', async () => {
      const sent = mail.outbox.length;
      const res = await as(spice.cookie).post('/subscription/cancel', {
        reason: `Closing for renovation ${RUN}`,
      });
      expect(res.status).toBe(204);
      let s = await view(spice);
      expect(s).toMatchObject({
        status: 'active',
        access: 'full',
        endsAtPeriodEnd: true,
        renewal: null,
      });
      expect(
        mail.outbox
          .slice(sent)
          .some(
            (m) =>
              m.to === ownerEmail('spice') && m.subject.includes('cancelled'),
          ),
      ).toBe(true);
      expect(
        (await auditOf('subscription.cancelled_by_restaurant'))[0],
      ).toMatchObject({
        restaurant_id: spice.tenantId,
        note: `Closing for renovation ${RUN}`,
      });
      const again = await as(spice.cookie).post('/subscription/cancel', {});
      expect(again.body.error.code).toBe('ALREADY_CANCELLED');

      // The renewal job makes no invoice for a restaurant that cancelled.
      const row = await subscriptionRow(spice);
      await tick(new Date(row.current_period_end!.getTime() - 2 * DAY), spice);
      expect((await view(spice)).openInvoice).toBeNull();

      expect((await as(spice.cookie).post('/subscription/keep')).status).toBe(
        204,
      );
      s = await view(spice);
      expect(s.endsAtPeriodEnd).toBe(false);
      await as(spice.cookie).post('/subscription/cancel', {
        reason: `Closing for renovation ${RUN}`,
      });
    });

    it('ends at the end of the period, keeps every record, and the restaurant can subscribe again', async () => {
      const row = await subscriptionRow(spice);
      const outletsBefore = (await as(spice.cookie).get('/outlets')).body.meta
        .total;
      await tick(new Date(row.current_period_end!.getTime() + 60_000), spice);
      expect(await view(spice)).toMatchObject({
        status: 'cancelled',
        access: 'read_only',
      });
      expect((await as(spice.cookie).get('/outlets')).body.meta.total).toBe(
        outletsBefore,
      );
      const blocked = await as(spice.cookie).post('/staff', {
        name: 'Too Late',
        role: 'cashier',
        mobile: mobile(),
      });
      expect(blocked.body.error.code).toBe('SUBSCRIPTION_READ_ONLY');
      const invoicesBefore = await platform.db
        .selectFrom('subscription_invoices')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('tenant_id', '=', spice.tenantId)
        .where('status', '=', 'issued')
        .executeTakeFirstOrThrow();
      expect(Number(invoicesBefore.n)).toBe(0);

      await subscribe(spice, 'growth');
      const s = await view(spice);
      // Active at once: there is no second trial.
      expect(s).toMatchObject({
        status: 'active',
        plan: { code: 'growth' },
        trial: null,
        cancelledAt: null,
      });
      expect((await as(spice.cookie).get('/outlets')).body.meta.total).toBe(
        outletsBefore,
      );
    });
  });

  describe('invoices', () => {
    it('get numbers with no gaps and no repeats, also when made at the same moment', async () => {
      const five = await Promise.all(
        ['A', 'B', 'C', 'D', 'E'].map((key) => restaurant(`Race${key}`)),
      );
      for (const r of five) await billing(r);
      const results = await Promise.all(
        five.map((r) =>
          as(r.cookie).post('/subscription/checkout', {
            planCode: 'starter',
            cycle: 'monthly',
          }),
        ),
      );
      expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
      const seqs = results
        .map((r) => Number((r.body.invoiceNumber as string).slice(-6)))
        .sort((a, b) => a - b);
      expect(new Set(seqs).size).toBe(5);
      expect(seqs[4] - seqs[0]).toBe(4);
    });

    it('cannot be changed once issued, not even by the restaurant’s own database account', async () => {
      const invoice = await platform.db
        .selectFrom('subscription_invoices')
        .select('id')
        .where('tenant_id', '=', spice.tenantId)
        .limit(1)
        .executeTakeFirstOrThrow();
      const appDb = new Kysely<unknown>({
        dialect: new PostgresDialect({
          pool: new pg.Pool({
            connectionString: process.env.DATABASE_URL,
            max: 1,
          }),
        }),
      });
      try {
        const attempt = (statement: ReturnType<typeof sql>) =>
          appDb.transaction().execute(async (trx) => {
            await sql`select set_config('app.tenant_id', ${spice.tenantId}, true)`.execute(
              trx,
            );
            await statement.execute(trx);
          });
        await expect(
          attempt(
            sql`update subscription_invoices set total_paise = 1 where id = ${invoice.id}`,
          ),
        ).rejects.toThrow(/permission denied/);
        await expect(
          attempt(
            sql`update subscriptions set status = 'active', plan_id = plan_id`,
          ),
        ).rejects.toThrow(/permission denied/);
        await expect(
          attempt(
            sql`insert into subscription_payments (tenant_id, invoice_id, amount_paise, provider, status) values (${spice.tenantId}, ${invoice.id}, 1, 'manual', 'succeeded')`,
          ),
        ).rejects.toThrow(/permission denied/);
        await expect(
          attempt(sql`update subscription_plans set name = 'Free'`),
        ).rejects.toThrow(/permission denied/);
      } finally {
        await appDb.destroy();
      }
      for (const method of ['put', 'patch', 'delete'] as const)
        expect(
          (
            await as(spice.cookie)[method](
              `/subscription/invoices/${invoice.id}`,
              {},
            )
          ).status,
        ).toBe(404);
    });

    it('are listed with what was paid, and download as a PDF the restaurant alone can open', async () => {
      const list = await as(spice.cookie).get(
        '/subscription/invoices?pageSize=50',
      );
      expect(list.status).toBe(200);
      const paid = list.body.data.filter(
        (i: { status: string }) => i.status === 'paid',
      );
      expect(paid.length).toBeGreaterThanOrEqual(3);
      for (const row of list.body.data)
        expect(row.taxablePaise + row.gstPaise).toBe(row.totalPaise);
      expect(paid[0].payment).toMatchObject({
        status: 'succeeded',
        method: 'upi',
      });
      // Newest first.
      const dates = list.body.data.map((i: { date: string }) => i.date);
      expect([...dates].sort((a, b) => a.localeCompare(b)).reverse()).toEqual(
        dates,
      );
      const failed = await as(udupi.cookie).get(
        '/subscription/invoices?status=paid',
      );
      expect(
        failed.body.data.every((i: { status: string }) => i.status === 'paid'),
      ).toBe(true);

      const pdf = await as(spice.cookie)
        .get(`/subscription/invoices/${paid[0].id}/pdf`)
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => done(null, Buffer.concat(chunks)));
        });
      expect(pdf.status).toBe(200);
      expect(pdf.headers['content-type']).toBe('application/pdf');
      expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
      expect((pdf.body as Buffer).length).toBeGreaterThan(1500);

      expect(
        (
          await as(tandoor.cookie).get(
            `/subscription/invoices/${paid[0].id}/pdf`,
          )
        ).status,
      ).toBe(404);
      const theirs = await as(tandoor.cookie).get('/subscription/invoices');
      expect(
        theirs.body.data.every(
          (i: { number: string }) =>
            !paid.map((p: { number: string }) => p.number).includes(i.number),
        ),
      ).toBe(true);
      expect(
        (
          await as(tandoor.cookie).post('/subscription/pay', {
            invoiceId: paid[0].id,
          })
        ).status,
      ).toBe(404);
    });
  });

  describe('the platform team', () => {
    it('activates a subscription for a payment made outside the gateway, with a reason', async () => {
      const body = {
        planCode: 'growth',
        cycle: 'yearly',
        method: 'bank_transfer',
        reference: `NEFT${RUN}`,
        reason: `Paid by bank transfer ${RUN}`,
      };
      expect(
        (
          await team(sunil).post(
            `/restaurants/${tandoor.tenantId}/subscription/activate`,
            body,
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await team(farah).post(
            `/restaurants/${tandoor.tenantId}/subscription/activate`,
            { ...body, reason: '' },
          )
        ).status,
      ).toBe(400);
      expect(
        (
          await as(tandoor.cookie).post(
            `/platform/restaurants/${tandoor.tenantId}/subscription/activate`,
            body,
          )
        ).status,
      ).toBe(403);
      const res = await team(farah).post(
        `/restaurants/${tandoor.tenantId}/subscription/activate`,
        body,
      );
      expect(res.status).toBe(204);
      expect(await view(tandoor)).toMatchObject({
        status: 'active',
        plan: { code: 'growth' },
        cycle: 'yearly',
        pricePaise: 1_999_000,
      });
      const seen = await team(sunil).get(
        `/restaurants/${tandoor.tenantId}/subscription`,
      );
      expect(seen.body.data).toMatchObject({
        status: 'active',
        plan: { code: 'growth' },
      });
      expect(seen.body.data.invoices[0]).toMatchObject({
        status: 'paid',
        payment: 'manual, bank_transfer',
      });
      // The checkout the owner had opened and never paid was given up.
      expect(
        seen.body.data.invoices.filter(
          (i: { status: string }) => i.status === 'issued',
        ),
      ).toEqual([]);
      expect(
        (await auditOf('subscription.activated_manually'))[0],
      ).toMatchObject({
        restaurant_id: tandoor.tenantId,
        note: `Paid by bank transfer ${RUN}`,
      });
    });

    it('sees subscription numbers that agree with the subscriptions themselves', async () => {
      const today = new Date(Date.now() + 5.5 * 3_600_000)
        .toISOString()
        .slice(0, 10);
      expect(
        (
          await team(sunil).get(
            `/subscriptions/stats?from=${today}&to=${today}`,
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await as(spice.cookie).get(
            `/platform/subscriptions/stats?from=${today}&to=${today}`,
          )
        ).status,
      ).toBe(403);
      const res = await team(farah).get(
        `/subscriptions/stats?from=${today}&to=${today}`,
      );
      expect(res.status).toBe(200);
      const counts = await platform.db
        .selectFrom('subscriptions')
        .select('status')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .groupBy('status')
        .execute();
      for (const row of counts)
        expect([row.status, res.body.byStatus[row.status]]).toEqual([
          row.status,
          Number(row.n),
        ]);
      const plans = res.body.byPlan.reduce(
        (sum: number, p: { restaurants: number }) => sum + p.restaurants,
        0,
      );
      expect(plans).toBe(counts.reduce((sum, row) => sum + Number(row.n), 0));
      // This run: 9 restaurants started a trial; Spice, Udupi and Tandoor paid; Spice upgraded, downgraded and cancelled.
      expect(res.body.period.trialsStarted).toBeGreaterThanOrEqual(9);
      expect(res.body.period.newPaying).toBeGreaterThanOrEqual(4);
      expect(res.body.period.upgrades).toBeGreaterThanOrEqual(1);
      expect(res.body.period.downgrades).toBeGreaterThanOrEqual(1);
      expect(res.body.period.cancellations).toBeGreaterThanOrEqual(1);
      const cancelled = await team(farah).get(
        `/subscriptions/stats/list?kind=cancellations&from=${today}&to=${today}`,
      );
      expect(cancelled.body.data.map((r: { id: string }) => r.id)).toContain(
        spice.tenantId,
      );
      expect(JSON.stringify(res.body)).not.toMatch(/bill|order|customer/i);
      expect(
        (
          await team(farah).get(
            '/subscriptions/stats?from=2026-12-31&to=2026-12-01',
          )
        ).status,
      ).toBe(400);
    });

    it('sees revenue that equals the paid invoices, with tax apart, and can export it', async () => {
      const today = new Date(Date.now() + 5.5 * 3_600_000)
        .toISOString()
        .slice(0, 10);
      const res = await team(farah).get(`/revenue?from=${today}&to=${today}`);
      expect(res.status).toBe(200);
      const real = await sql<{ total: number; taxable: number; n: number }>`
        select coalesce(sum(total_paise), 0)::int as total, coalesce(sum(taxable_paise), 0)::int as taxable, count(*)::int as n
        from subscription_invoices
        where status = 'paid' and (issued_at at time zone 'Asia/Kolkata')::date = ${today}::date
      `.execute(platform.db);
      const t = res.body.totals;
      expect([t.totalPaise, t.taxablePaise, t.invoices]).toEqual([
        real.rows[0].total,
        real.rows[0].taxable,
        real.rows[0].n,
      ]);
      expect(t.taxablePaise + t.cgstPaise + t.sgstPaise + t.igstPaise).toBe(
        t.totalPaise,
      );
      expect(t.igstPaise).toBeGreaterThan(0);
      expect(t.cgstPaise).toBe(t.sgstPaise);
      const sum = (rows: { totalPaise: number }[]) =>
        rows.reduce((n, row) => n + row.totalPaise, 0);
      expect(sum(res.body.byPlan)).toBe(t.totalPaise);
      expect(sum(res.body.byMonth)).toBe(t.totalPaise);
      expect(res.body.needsReview.length).toBeGreaterThanOrEqual(1);
      expect(res.body.failedPayments.length).toBeGreaterThanOrEqual(2);
      expect(res.body.unpaid.length).toBeGreaterThanOrEqual(5);

      expect(
        (await team(sunil).get(`/revenue?from=${today}&to=${today}`)).status,
      ).toBe(403);
      const csv = await team(farah).get(
        `/revenue/export?from=${today}&to=${today}`,
      );
      expect(csv.status).toBe(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      const lines = csv.text.trim().split('\r\n');
      expect(lines[0]).toContain('Invoice number,Invoice date');
      expect(lines.length - 1).toBe(t.invoices);
      expect(
        (await auditOf('report.revenue_exported'))[0].new_values,
      ).toMatchObject({
        rows: t.invoices,
        from: today,
      });
    });
  });
});
