import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp, initApp } from '../src/configure-app.js';
import { PlatformDbService } from '../src/database/platform-db.service.js';
import { JsonLogger } from '../src/logging/json-logger.js';
import {
  CUSTOMER_GATEWAY,
  type PretendGateway,
} from '../src/online-payments/gateway.js';
import { OnlinePaymentsService } from '../src/online-payments/online-payments.service.js';

const RUN = randomUUID().slice(0, 8);
const API = '/api/v1';
const PASSWORD = 'blue kettle forty';
const email = (name: string) => `${name}-${RUN}@pay-test.example`;
const mobile = () => `9${String(randomInt(100_000_000, 999_999_999))}`;
const KEY_SECRET = `key-secret-${RUN}-do-not-leak`;
const WEBHOOK = `webhook-secret-${RUN}-do-not-leak`;
const MINUTE = 60_000;

describe('Customers paying online (e2e)', () => {
  let app: INestApplication<App>;
  let platform: PlatformDbService;
  let gateway: PretendGateway;
  let service: OnlinePaymentsService;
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
        restaurantName: `Pay ${key} ${RUN}`,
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
  let manager = '';
  let cashier = '';
  let tea = '';

  /** A bill with tea on it, not yet issued. */
  const newBill = async (quantity = 1) => {
    const bill = await as(cashier).post(`/outlets/${spice.outletId}/bills`, {
      orderType: 'takeaway',
    });
    expect(bill.status).toBe(201);
    const line = await as(cashier).post(`/bills/${bill.body.id}/lines`, {
      itemId: tea,
      quantity,
    });
    expect(line.status).toBe(200);
    return line.body as { id: string; totalPaise: number };
  };
  /** The bill, with its amounts beside its other fields. */
  const billOf = async (id: string) => {
    const { body } = await as(cashier).get(`/bills/${id}`);
    return { ...body, ...body.amounts };
  };
  const start = (billId: string, key = randomUUID(), extra: object = {}) =>
    as(cashier).post(`/bills/${billId}/online-payments`, {
      idempotencyKey: key,
      ...extra,
    });
  const tokenOf = (payUrl: string) =>
    new URL(payUrl).searchParams.get('token')!;
  const orderOf = async (id: string) =>
    (
      await platform.db
        .selectFrom('online_payments')
        .select('gateway_order_id')
        .where('id', '=', id)
        .executeTakeFirstOrThrow()
    ).gateway_order_id;
  const deliver = (message: { rawBody: string; signature?: string }) => {
    const req = http()
      .post(`${API}/online-payments/webhook`)
      .set('Content-Type', 'application/json');
    if (message.signature) req.set('x-payment-signature', message.signature);
    return req.send(message.rawBody);
  };
  const paymentsOn = async (billId: string) =>
    platform.db
      .selectFrom('payments')
      .select(['method', 'amount_paise', 'reference'])
      .where('bill_id', '=', billId)
      .execute();
  const listFor = async (billId: string) =>
    (await as(cashier).get(`/bills/${billId}/online-payments`)).body.data;
  /** A bill paid online in full. */
  const paidOnline = async (quantity = 1) => {
    const bill = await newBill(quantity);
    const started = await start(bill.id);
    expect(started.status).toBe(200);
    const page = await http()
      .post(`${API}/pay/${tokenOf(started.body.payUrl)}/pretend`)
      .send({ outcome: 'succeeded' });
    expect(page.body.status).toBe('succeeded');
    return {
      bill,
      payment: started.body as { id: string; amountPaise: number },
    };
  };
  const later = (minutes: number) => new Date(Date.now() + minutes * MINUTE);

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
    gateway = app.get(CUSTOMER_GATEWAY);
    // Refunds stay on their way until a test says what the bank did.
    gateway.finishRefundsWhenAsked = false;
    service = app.get(OnlinePaymentsService);
    spice = await signup('Spice');
    tandoor = await signup('Tandoor');
    manager = await staff(spice.cookie, 'manager');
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
  });

  afterAll(async () => {
    const ids = [spice?.tenantId, tandoor?.tenantId].filter(Boolean);
    if (ids.length > 0)
      await platform.db.deleteFrom('tenants').where('id', 'in', ids).execute();
    await app.close();
  });

  describe('before the gateway keys are saved', () => {
    it('says so in plain words and starts nothing', async () => {
      const state = await as(cashier).get('/online-payments/availability');
      expect(state.body.available).toBe(false);
      expect(state.body.reason).toContain('Settings → Connections');
      const bill = await newBill();
      const res = await start(bill.id);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('ONLINE_PAYMENT_NOT_SET_UP');
      // The bill was not even issued.
      expect((await billOf(bill.id)).status).toBe('draft');
    });
  });

  describe('starting a payment', () => {
    let bill: { id: string; totalPaise: number };
    let first: any;

    beforeAll(async () => {
      const saved = await as(spice.cookie).put('/integrations/credentials', {
        provider: 'payment_gateway',
        values: {
          keyId: `rzp_${RUN}`,
          keySecret: KEY_SECRET,
          webhookSecret: WEBHOOK,
        },
      });
      expect(saved.status).toBe(200);
      expect(
        (await as(cashier).get('/online-payments/availability')).body,
      ).toMatchObject({ available: true, reason: null });
      bill = await newBill(2);
    });

    it('makes one pending payment for what the bill owes, whatever amount the browser sends', async () => {
      const before = gateway.ordersMade;
      const res = await start(bill.id, randomUUID(), { amountPaise: 1 });
      expect(res.status).toBe(200);
      first = res.body;
      const issued = await billOf(bill.id);
      expect(issued.invoiceNumber).toBeTruthy();
      expect(issued.status).not.toBe('paid');
      expect(first).toMatchObject({
        billId: bill.id,
        status: 'pending',
        amountPaise: issued.totalPaise,
        needsReview: false,
        refunds: [],
      });
      expect(first.amountPaise).toBeGreaterThan(1);
      expect(first.payUrl).toMatch(/\/pay\?token=[A-Za-z0-9_-]{20,}$/);
      expect(gateway.ordersMade).toBe(before + 1);
      const row = await platform.db
        .selectFrom('online_payments')
        .select(['tenant_id', 'outlet_id', 'bill_id'])
        .where('id', '=', first.id)
        .executeTakeFirstOrThrow();
      expect(row).toEqual({
        tenant_id: spice.tenantId,
        outlet_id: spice.outletId,
        bill_id: bill.id,
      });
      expect(JSON.stringify(res.body)).not.toContain('do-not-leak');
    });

    it('gives the same payment when asked again, and makes nothing new at the gateway', async () => {
      const before = gateway.ordersMade;
      const key = randomUUID();
      const again = await Promise.all([
        start(bill.id, key),
        start(bill.id, key),
        start(bill.id),
        start(bill.id),
      ]);
      for (const res of again) {
        expect(res.status).toBe(200);
        expect(res.body.id).toBe(first.id);
      }
      expect(gateway.ordersMade).toBe(before);
      expect(await listFor(bill.id)).toHaveLength(1);
    });

    it('shows the customer the bill and what the browser needs, and no secret', async () => {
      const page = await http().get(`${API}/pay/${tokenOf(first.payUrl)}`);
      expect(page.status).toBe(200);
      expect(page.body).toMatchObject({
        status: 'pending',
        amountPaise: first.amountPaise,
        restaurantName: `Pay Spice ${RUN}`,
        canRetry: false,
        pretend: true,
        checkout: { keyId: `rzp_${RUN}`, amountPaise: first.amountPaise },
      });
      expect(page.body.billNumber).toBeTruthy();
      expect(JSON.stringify(page.body)).not.toContain('do-not-leak');
      const wrong = await http().get(`${API}/pay/${'x'.repeat(32)}`);
      expect(wrong.status).toBe(404);
    });

    it('rejects a message with a wrong or missing signature, changes nothing and logs it', async () => {
      const order = await orderOf(first.id);
      const real = gateway.customerPays(order, 'not-the-secret', 'succeeded');
      expect((await deliver(real)).status).toBe(401);
      expect((await deliver({ rawBody: real.rawBody })).status).toBe(401);
      expect((await listFor(bill.id))[0].status).toBe('pending');
      expect(await paymentsOn(bill.id)).toHaveLength(0);
      const logged = await platform.db
        .selectFrom('integration_messages')
        .select(['status', 'summary'])
        .where('tenant_id', '=', spice.tenantId)
        .where('kind', '=', 'payment.message')
        .execute();
      expect(logged.length).toBeGreaterThanOrEqual(2);
      expect(['failed', 'gave_up']).toContain(logged[0].status);
      // The pretend gateway thinks it was paid; put it back for the next test.
      await service.run(new Date(0), spice.tenantId);
    });

    it('answers a message about a payment it does not know without an error', async () => {
      const stray = gateway.message(WEBHOOK, {
        about: 'payment',
        orderId: 'test_order_unknown',
        paymentId: 'test_pay_unknown',
        refundId: null,
        amountPaise: 100,
        outcome: 'succeeded',
        method: 'upi',
        failureReason: null,
      });
      const res = await deliver(stray);
      expect(res.status).toBe(200);
      expect(res.body.outcome).toBe('unknown');
    });

    it('marks the bill paid on a signed message, once, however often it arrives', async () => {
      const order = await orderOf(first.id);
      const message = gateway.customerPays(order, WEBHOOK, 'succeeded');
      const results = await Promise.all([
        deliver(message),
        deliver(message),
        deliver(message),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
      expect(
        results
          .map((r) => r.body.outcome as string)
          .sort((a, b) => a.localeCompare(b)),
      ).toEqual(['applied', 'duplicate', 'duplicate']);
      const paid = await billOf(bill.id);
      expect(paid.status).toBe('paid');
      expect(paid.paidPaise).toBe(paid.totalPaise);
      expect(paid.payments).toHaveLength(1);
      expect(paid.payments[0]).toMatchObject({
        method: 'online',
        amountPaise: first.amountPaise,
      });
      expect(paid.payments[0].reference).toMatch(/^test_pay_/);
      const [seen] = await listFor(bill.id);
      expect(seen).toMatchObject({
        status: 'succeeded',
        method: 'upi',
        refundablePaise: first.amountPaise,
      });
      // The same news as a new message, and then a late "failed": nothing changes.
      const second = gateway.customerPays(order, WEBHOOK, 'succeeded');
      expect((await deliver(second)).body.outcome).toBe('ignored');
      const late = gateway.customerPays(order, WEBHOOK, 'failed');
      expect((await deliver(late)).body.outcome).toBe('ignored');
      expect((await listFor(bill.id))[0].status).toBe('succeeded');
      expect(await paymentsOn(bill.id)).toHaveLength(1);
      expect((await billOf(bill.id)).paidPaise).toBe(paid.totalPaise);
    });

    it('refuses a bill that is paid or cancelled', async () => {
      const paid = await start(bill.id);
      expect(paid.status).toBe(409);
      expect(paid.body.error.code).toBe('BILL_PAID');
      const other = await newBill();
      await as(cashier).post(`/bills/${other.id}/cancel`, {
        reason: 'Guest left',
      });
      const cancelled = await start(other.id);
      expect(cancelled.status).toBe(409);
      expect(cancelled.body.error.code).toBe('BILL_CANCELLED');
    });

    it('is for people who bill at this restaurant only', async () => {
      expect(
        (await as(tandoor.cookie).get(`/bills/${bill.id}/online-payments`))
          .status,
      ).toBe(404);
      expect(
        (await as(tandoor.cookie).post(`/online-payments/${first.id}/check`))
          .status,
      ).toBe(404);
      expect(
        (
          await as(tandoor.cookie).post(
            `/online-payments/${first.id}/refunds`,
            {
              idempotencyKey: randomUUID(),
              reason: 'Not mine',
            },
          )
        ).status,
      ).toBe(404);
      expect(
        (await http().get(`${API}/bills/${bill.id}/online-payments`)).status,
      ).toBe(401);
    });

    it('tells the cashier clearly when the gateway is down, and starts nothing', async () => {
      const other = await newBill();
      gateway.down = true;
      const res = await start(other.id);
      gateway.down = false;
      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe('GATEWAY_UNAVAILABLE');
      expect(await listFor(other.id)).toHaveLength(0);
    });
  });

  describe('when a payment does not go through', () => {
    it('does not mark the bill paid when the amount is wrong, and flags it', async () => {
      const bill = await newBill();
      const started = await start(bill.id);
      const message = gateway.customerPays(
        await orderOf(started.body.id),
        WEBHOOK,
        'succeeded',
        { amountPaise: started.body.amountPaise - 100 },
      );
      expect((await deliver(message)).body.outcome).toBe('flagged');
      expect((await billOf(bill.id)).paidPaise).toBe(0);
      const [seen] = await listFor(bill.id);
      expect(seen).toMatchObject({ status: 'failed', needsReview: true });
      expect(seen.reviewNote).toContain('The bill was not marked paid');
    });

    it('keeps the bill unpaid after a failure and lets the customer try again on the same bill', async () => {
      const bill = await newBill();
      const started = await start(bill.id);
      const token = tokenOf(started.body.payUrl);
      const failed = await http()
        .post(`${API}/pay/${token}/pretend`)
        .send({ outcome: 'failed' });
      expect(failed.body).toMatchObject({
        status: 'failed',
        canRetry: true,
        checkout: null,
      });
      expect(failed.body.failureReason).toContain('did not go through');
      expect((await billOf(bill.id)).paidPaise).toBe(0);
      const [seen] = await listFor(bill.id);
      expect(seen).toMatchObject({
        status: 'failed',
        failureReason: 'The bank declined the payment.',
      });

      const again = await http().post(`${API}/pay/${token}/retry`);
      expect(again.status).toBe(200);
      expect(again.body.token).not.toBe(token);
      // Pressing "try again" twice gives the same new payment.
      const twice = await http().post(`${API}/pay/${token}/retry`);
      expect(twice.body.token).toBe(again.body.token);
      const paid = await http()
        .post(`${API}/pay/${again.body.token}/pretend`)
        .send({ outcome: 'succeeded' });
      expect(paid.body).toMatchObject({ status: 'succeeded', canRetry: false });
      expect((await billOf(bill.id)).status).toBe('paid');
      expect(await listFor(bill.id)).toHaveLength(2);
      expect(await paymentsOn(bill.id)).toHaveLength(1);
      const done = await http().post(`${API}/pay/${token}/retry`);
      expect(done.status).toBe(409);
    });

    it('lets the customer give up, and the cashier close a link', async () => {
      const bill = await newBill();
      const started = await start(bill.id);
      const gone = await http().post(
        `${API}/pay/${tokenOf(started.body.payUrl)}/cancel`,
      );
      expect(gone.body).toMatchObject({ status: 'cancelled', canRetry: true });
      const next = await start(bill.id);
      expect(next.body.id).not.toBe(started.body.id);
      const closed = await as(cashier).post(
        `/online-payments/${next.body.id}/cancel`,
      );
      expect(closed.body.status).toBe('cancelled');
      expect((await billOf(bill.id)).paidPaise).toBe(0);
    });

    it('finds out by itself when the money was taken but the message was lost', async () => {
      const bill = await newBill();
      const started = await start(bill.id);
      const order = await orderOf(started.body.id);
      // The customer paid; the message never reached us.
      const lost = gateway.customerPays(order, WEBHOOK, 'succeeded');
      expect((await listFor(bill.id))[0].status).toBe('pending');
      // Not yet old enough to be asked about.
      await service.run(new Date(), spice.tenantId);
      expect((await listFor(bill.id))[0].status).toBe('pending');
      // The gateway is down: it stays open rather than being guessed at.
      gateway.down = true;
      await service.run(later(3), spice.tenantId);
      gateway.down = false;
      expect((await listFor(bill.id))[0].status).toBe('pending');

      // The check and the late message at the same moment: one payment.
      const [, message] = await Promise.all([
        service.run(later(6), spice.tenantId),
        deliver(lost),
      ]);
      expect(message.status).toBe(200);
      expect((await listFor(bill.id))[0].status).toBe('succeeded');
      expect((await billOf(bill.id)).status).toBe('paid');
      expect(await paymentsOn(bill.id)).toHaveLength(1);
    });

    it('closes a payment nobody finished, and still takes money that turns up late', async () => {
      const bill = await newBill();
      const started = await start(bill.id);
      const token = tokenOf(started.body.payUrl);
      await service.run(later(16), spice.tenantId);
      const page = await http().get(`${API}/pay/${token}`);
      expect(page.body).toMatchObject({ status: 'expired', canRetry: true });
      expect((await billOf(bill.id)).paidPaise).toBe(0);
      const late = gateway.customerPays(
        await orderOf(started.body.id),
        WEBHOOK,
        'succeeded',
      );
      expect((await deliver(late)).body.outcome).toBe('applied');
      expect((await billOf(bill.id)).status).toBe('paid');
    });

    it('never puts more on a bill than it owes: money for a bill paid another way is flagged', async () => {
      const bill = await newBill();
      const started = await start(bill.id);
      const counter = await as(cashier).post(`/bills/${bill.id}/payments`, {
        idempotencyKey: randomUUID(),
        method: 'upi',
        amountPaise: started.body.amountPaise,
        reference: `UPI${RUN}`,
      });
      expect(counter.status).toBe(200);
      const message = gateway.customerPays(
        await orderOf(started.body.id),
        WEBHOOK,
        'succeeded',
      );
      expect((await deliver(message)).body.outcome).toBe('flagged');
      const paid = await billOf(bill.id);
      expect(paid.paidPaise).toBe(paid.totalPaise);
      expect(paid.payments).toHaveLength(1);
      const [seen] = await listFor(bill.id);
      expect(seen).toMatchObject({
        status: 'succeeded',
        needsReview: true,
        refundablePaise: started.body.amountPaise,
      });
      expect(seen.reviewNote).toContain('Refund it to the customer');
      // Sending it back does not touch the bill, which never had it.
      gateway.refundsEnd = 'succeeded';
      const back = await as(manager).post(
        `/online-payments/${seen.id}/refunds`,
        { idempotencyKey: randomUUID(), reason: 'Paid twice' },
      );
      gateway.refundsEnd = 'pending';
      expect(back.body.refunds[0].status).toBe('succeeded');
      expect((await billOf(bill.id)).refundedPaise).toBe(0);
    });
  });

  describe('refunds', () => {
    let bill: { id: string; totalPaise: number };
    let payment: { id: string; amountPaise: number };
    const refund = (body: object, cookie = manager, id = payment.id) =>
      as(cookie).post(`/online-payments/${id}/refunds`, {
        idempotencyKey: randomUUID(),
        reason: 'Cold food',
        ...body,
      });

    beforeAll(async () => {
      ({ bill, payment } = await paidOnline(2));
    });

    it('need a manager or owner', async () => {
      const res = await refund({ amountPaise: 500 }, cashier);
      expect(res.status).toBe(403);
      expect((await refund({ reason: '' })).status).toBe(400);
    });

    it('show as refunded only when the gateway confirms, and ask the gateway once', async () => {
      const before = gateway.refundsMade;
      const key = randomUUID();
      const [one, two] = await Promise.all([
        refund({ idempotencyKey: key, amountPaise: 500 }),
        refund({ idempotencyKey: key, amountPaise: 500 }),
      ]);
      expect(one.status).toBe(200);
      expect(two.status).toBe(200);
      const again = await refund({ idempotencyKey: key, amountPaise: 500 });
      expect(again.body.refunds).toHaveLength(1);
      expect(again.body.refunds[0]).toMatchObject({
        status: 'pending',
        amountPaise: 500,
        reason: 'Cold food',
      });
      expect(gateway.refundsMade).toBe(before + 1);
      // On its way back, so it cannot be refunded again; but the bill does not show it yet.
      expect(again.body.refundablePaise).toBe(payment.amountPaise - 500);
      expect((await billOf(bill.id)).refundedPaise).toBe(0);

      const row = await platform.db
        .selectFrom('online_refunds')
        .select(['id', 'gateway_refund_id'])
        .where('online_payment_id', '=', payment.id)
        .executeTakeFirstOrThrow();
      const confirmed = gateway.bankRefunds(
        row.gateway_refund_id!,
        WEBHOOK,
        'succeeded',
      );
      const results = await Promise.all([
        deliver(confirmed),
        deliver(confirmed),
      ]);
      expect(
        results
          .map((r) => r.body.outcome as string)
          .sort((a, b) => a.localeCompare(b)),
      ).toEqual(['applied', 'duplicate']);
      const after = await billOf(bill.id);
      expect(after.refundedPaise).toBe(500);
      expect(after.refunds).toHaveLength(1);
      expect(after.refunds[0]).toMatchObject({
        method: 'online',
        amountPaise: 500,
        reason: 'Cold food',
      });
      expect(after.refundable.online).toBe(payment.amountPaise - 500);
      const audit = (
        await platform.db
          .selectFrom('audit_logs')
          .select(['user_id', 'metadata', 'created_at'])
          .where('tenant_id', '=', spice.tenantId)
          .where('action', '=', 'online_refund.requested')
          .execute()
      ).filter(
        (entry) => (entry.metadata as { billId: string }).billId === bill.id,
      );
      expect(audit).toHaveLength(1);
      expect(audit[0].user_id).toBeTruthy();
      expect(audit[0].metadata).toMatchObject({
        amountPaise: 500,
        reason: 'Cold food',
        billId: bill.id,
      });
    });

    it('can never add up to more than was paid', async () => {
      const left = payment.amountPaise - 500;
      const over = await refund({ amountPaise: left + 1 });
      expect(over.status).toBe(400);
      expect(over.body.error.details[0].message).toContain('At most');
      gateway.refundsEnd = 'succeeded';
      const rest = await refund({});
      gateway.refundsEnd = 'pending';
      expect(rest.status).toBe(200);
      expect(rest.body.refundablePaise).toBe(0);
      expect(rest.body.refundedPaise).toBe(payment.amountPaise);
      const after = await billOf(bill.id);
      expect(after.refundedPaise).toBe(payment.amountPaise);
      const none = await refund({ amountPaise: 100 });
      expect(none.status).toBe(409);
      expect(none.body.error.code).toBe('NOTHING_TO_REFUND');
      // Online money cannot be "refunded" by hand at the counter either.
      const byHand = await as(manager).post(`/bills/${bill.id}/refunds`, {
        idempotencyKey: randomUUID(),
        method: 'online',
        amountPaise: 100,
        reason: 'By hand',
      });
      expect(byHand.status).toBe(400);
    });

    it('free the money again when the bank declines, and wait when the gateway is down', async () => {
      const other = await paidOnline();
      gateway.refundsEnd = 'failed';
      const declined = await refund(
        { amountPaise: 300 },
        manager,
        other.payment.id,
      );
      gateway.refundsEnd = 'pending';
      expect(declined.body.refunds[0]).toMatchObject({
        status: 'failed',
        failureReason: 'The bank declined the refund.',
      });
      expect(declined.body.refundablePaise).toBe(other.payment.amountPaise);
      expect((await billOf(other.bill.id)).refundedPaise).toBe(0);

      const before = gateway.refundsMade;
      gateway.down = true;
      const waiting = await refund(
        { amountPaise: 300 },
        manager,
        other.payment.id,
      );
      expect(waiting.status).toBe(200);
      expect(waiting.body.refunds[1].status).toBe('pending');
      expect(gateway.refundsMade).toBe(before);
      gateway.down = false;
      gateway.refundsEnd = 'succeeded';
      await service.run(later(3), spice.tenantId);
      gateway.refundsEnd = 'pending';
      expect(gateway.refundsMade).toBe(before + 1);
      const [seen] = await listFor(other.bill.id);
      expect(seen.refunds[1].status).toBe('succeeded');
      expect((await billOf(other.bill.id)).refundedPaise).toBe(300);
    });

    it('are refused for a payment that did not go through', async () => {
      const unpaid = await newBill();
      const started = await start(unpaid.id);
      const res = await refund({}, manager, started.body.id);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('NOTHING_TO_REFUND');
      await as(cashier).post(`/online-payments/${started.body.id}/cancel`);
    });
  });
});
