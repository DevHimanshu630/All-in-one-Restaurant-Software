import { createHmac, randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp, initApp } from '../src/configure-app.js';
import { PlatformDbService } from '../src/database/platform-db.service.js';
import { IntegrationMessagesService } from '../src/integrations/messages.service.js';
import { JsonLogger } from '../src/logging/json-logger.js';
import { MailService } from '../src/mail/mail.service.js';
import {
  SMS_PROVIDER,
  type TestSmsProvider,
  type TestWhatsAppProvider,
  WHATSAPP_PROVIDER,
} from '../src/notifications/channels.js';

const RUN = randomUUID().slice(0, 8);
const API = '/api/v1';
const PASSWORD = 'blue kettle forty';
const email = (name: string) => `${name}-${RUN}@notify-test.example`;
const mobile = () => `9${String(randomInt(100_000_000, 999_999_999))}`;
// The values of "order ready" come in this order: customer, restaurant, order number.
const READY_TEMPLATE =
  'Dear {#var#}, {#var#} says order {#var#} is ready. Thank you.';

describe('Messages to customers (e2e)', () => {
  let app: INestApplication<App>;
  let platform: PlatformDbService;
  let queue: IntegrationMessagesService;
  let mail: MailService;
  let sms: TestSmsProvider;
  let whatsapp: TestWhatsAppProvider;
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
        restaurantName: `Notify ${key} ${RUN}`,
        name: `Owner ${key}`,
        email: email(key),
        password: PASSWORD,
      });
    expect(res.status).toBe(201);
    return {
      cookie: cookieOf(res),
      tenantId: res.body.tenant.id as string,
      outletId: res.body.outlets[0].id as string,
      name: `Notify ${key} ${RUN}`,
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
  /** Everything queued for the restaurant so far, oldest first. */
  const sentTo = async (tenantId: string) =>
    platform.db
      .selectFrom('integration_messages')
      .select([
        'id',
        'provider',
        'kind',
        'status',
        'summary',
        'error',
        'external_id',
        'delivery',
        'subject_id',
      ])
      .where('tenant_id', '=', tenantId)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
  const of = async (tenantId: string, subjectId: string) =>
    (await sentTo(tenantId))
      .filter((m) => m.subject_id === subjectId)
      .map((m) => `${m.provider}:${m.kind}:${m.status}`)
      .sort();
  /** Lets the background sender run, and waits for what was queued just now. */
  const drain = async () => {
    // What a request queues is queued just after it answers: give it a moment, a few times over.
    for (let i = 0; i < 6; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      await queue.work();
    }
  };

  let spice: Awaited<ReturnType<typeof signup>>;
  let tandoor: Awaited<ReturnType<typeof signup>>;
  let manager = '';
  let cashier = '';
  let tea = '';
  const meera = {
    name: 'Meera Nair',
    phone: mobile(),
    email: `meera-${RUN}@customer.example`,
  };
  const takeaway = async (
    customer: { name: string; phone: string } = meera,
    orderType = 'takeaway',
  ) => {
    const res = await as(cashier).post(`/outlets/${spice.outletId}/orders`, {
      orderType,
      customerName: customer.name,
      customerPhone: customer.phone,
      items: [{ itemId: tea }],
    });
    expect(res.status).toBe(201);
    const row = await platform.db
      .selectFrom('orders')
      .select(['id', 'seq'])
      .where('id', '=', res.body.id)
      .executeTakeFirstOrThrow();
    return row;
  };
  const toKitchen = (id: string) => as(cashier).post(`/orders/${id}/send`);
  const ready = (id: string) =>
    as(cashier).post(`/orders/${id}/status`, { status: 'ready' });
  const allOn = {
    order_confirmation: { on: true },
    order_ready: { on: true },
    payment_receipt: { on: true },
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
    queue = app.get(IntegrationMessagesService);
    mail = app.get(MailService);
    sms = app.get(SMS_PROVIDER);
    whatsapp = app.get(WHATSAPP_PROVIDER);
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
        pricePaise: 2000,
      })
    ).body.id;
    const saved = await as(cashier).post('/customers', meera);
    expect(saved.body).toMatchObject({ email: meera.email });
  });

  afterAll(async () => {
    const ids = [spice?.tenantId, tandoor?.tenantId].filter(Boolean);
    if (ids.length > 0)
      await platform.db.deleteFrom('tenants').where('id', 'in', ids).execute();
    await app.close();
  });

  describe('settings', () => {
    it('start with everything off, and say which channels are ready', async () => {
      const res = await as(manager).get('/notifications/settings');
      expect(res.status).toBe(200);
      expect(res.body.senderName).toBe(spice.name);
      expect(res.body.rules.email.order_ready).toEqual({ on: false });
      expect(res.body.rules.sms.payment_receipt).toEqual({ on: false });
      expect(res.body.channels).toMatchObject({
        email: { ready: true },
        sms: {
          ready: false,
          note: 'Add your SMS keys under Connections first.',
        },
        whatsapp: { ready: false },
      });
      expect(res.body.types.map((t: { key: string }) => t.key)).toEqual([
        'order_confirmation',
        'order_ready',
        'payment_receipt',
      ]);
    });

    it('are for owners and managers', async () => {
      expect((await as(cashier).get('/notifications/settings')).status).toBe(
        403,
      );
      expect(
        (await as(cashier).put('/notifications/settings', { rules: {} }))
          .status,
      ).toBe(403);
      expect(
        (
          await as(cashier).post('/notifications/test-email', {
            to: 'x@example.com',
          })
        ).status,
      ).toBe(403);
      expect((await http().get(`${API}/notifications/settings`)).status).toBe(
        401,
      );
    });

    it('refuse an SMS without its DLT template, a template with the wrong number of values, and a bad WhatsApp template name', async () => {
      const save = (rules: object) =>
        as(manager).put('/notifications/settings', { rules });
      const none = await save({ sms: { order_ready: { on: true } } });
      expect(none.status).toBe(400);
      expect(none.body.error.details[0]).toMatchObject({
        field: 'rules.sms.order_ready',
      });
      expect(none.body.error.details[0].message).toContain('DLT template ID');
      const few = await save({
        sms: {
          order_ready: {
            on: true,
            templateId: '1107161234567890123',
            text: 'Dear {#var#}, your order is ready.',
          },
        },
      });
      expect(few.body.error.details[0].message).toContain(
        'needs {#var#} 3 times. It has 1.',
      );
      const name = await save({
        whatsapp: { order_ready: { on: true, template: 'Order Ready!' } },
      });
      expect(name.body.error.details[0].field).toBe(
        'rules.whatsapp.order_ready',
      );
      // Switched off, nothing about it is checked.
      expect((await save({ sms: { order_ready: { on: false } } })).status).toBe(
        200,
      );
      expect(
        (
          await as(manager).put('/notifications/settings', {
            replyTo: 'not-an-email',
            rules: {},
          })
        ).status,
      ).toBe(400);
    });

    it('are saved, and the change is in the activity log', async () => {
      const res = await as(manager).put('/notifications/settings', {
        senderName: 'Spice Garden',
        replyTo: `hello-${RUN}@spice.example`,
        rules: {
          email: allOn,
          sms: {
            order_ready: {
              on: true,
              templateId: '1107161234567890123',
              text: READY_TEMPLATE,
            },
          },
          whatsapp: {
            order_ready: {
              on: true,
              template: 'order_ready_v1',
              language: 'en',
            },
          },
        },
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        senderName: 'Spice Garden',
        replyTo: `hello-${RUN}@spice.example`,
      });
      expect(res.body.rules.sms.order_ready).toMatchObject({
        on: true,
        templateId: '1107161234567890123',
      });
      const log = await platform.db
        .selectFrom('audit_logs')
        .select('metadata')
        .where('tenant_id', '=', spice.tenantId)
        .where('action', '=', 'notifications.settings_changed')
        .orderBy('created_at', 'desc')
        .executeTakeFirstOrThrow();
      expect((log.metadata as { switched: string[] }).switched).toEqual(
        expect.arrayContaining([
          'email.order_ready: on',
          'sms.order_ready: on',
          'whatsapp.order_ready: on',
        ]),
      );
      // The other restaurant's settings are untouched.
      expect(
        (await as(tandoor.cookie).get('/notifications/settings')).body.rules
          .email.order_ready,
      ).toEqual({ on: false });
    });
  });

  describe('order and payment messages', () => {
    let first: { id: string; seq: number };

    it('confirm a takeaway order by email, from the restaurant’s name, without slowing the order', async () => {
      const before = mail.outbox.length;
      first = await takeaway();
      expect(await of(spice.tenantId, first.id)).toEqual([]);
      expect((await toKitchen(first.id)).status).toBe(200);
      await drain();
      expect(await of(spice.tenantId, first.id)).toEqual([
        'email:order_confirmation:succeeded',
      ]);
      const sent = mail.outbox.slice(before).find((m) => m.to === meera.email)!;
      expect(sent).toMatchObject({
        subject: `Your order #${first.seq} at Spice Garden`,
        fromName: 'Spice Garden',
        replyTo: `hello-${RUN}@spice.example`,
      });
      expect(sent.text).toContain('Hello Meera Nair,');
      // The log says who it went to without spelling the address out.
      const logged = (await sentTo(spice.tenantId)).find(
        (m) => m.subject_id === first.id,
      )!;
      expect(logged.summary).toBe(
        `Order confirmation sent to me•••@customer.example`,
      );
    });

    it('say "not connected" for SMS and WhatsApp until their keys are added, and that blocks nothing', async () => {
      expect((await ready(first.id)).status).toBe(200);
      await drain();
      const all = (await sentTo(spice.tenantId)).filter(
        (m) => m.subject_id === first.id && m.kind === 'order_ready',
      );
      expect(all.map((m) => `${m.provider}:${m.status}`).sort()).toEqual([
        'email:succeeded',
        'sms:blocked',
        'whatsapp:blocked',
      ]);
      expect(all.find((m) => m.provider === 'sms')!.error).toBe(
        'SMS is not connected. Add your SMS keys under Connections.',
      );
      expect(sms.sent.filter((s) => s.to === meera.phone)).toEqual([]);
    });

    it('send the SMS exactly as the registered template, and the WhatsApp message as its approved template', async () => {
      await as(spice.cookie).put('/integrations/credentials', {
        provider: 'sms',
        values: {
          senderId: 'SPICEG',
          entityId: '1101234567890',
          apiKey: `sms-key-${RUN}-secret`,
        },
      });
      await as(spice.cookie).put('/integrations/credentials', {
        provider: 'whatsapp',
        values: {
          phoneNumberId: `PN${RUN}`,
          businessNumber: '+919876543210',
          accessToken: `wa-token-${RUN}-secret`,
          webhookSecret: `wa-hook-${RUN}`,
        },
      });
      expect(
        (await as(manager).get('/notifications/settings')).body.channels,
      ).toMatchObject({ sms: { ready: true }, whatsapp: { ready: true } });
      const order = await takeaway();
      await toKitchen(order.id);
      await ready(order.id);
      await drain();
      expect(await of(spice.tenantId, order.id)).toEqual([
        'email:order_confirmation:succeeded',
        'email:order_ready:succeeded',
        'sms:order_ready:succeeded',
        'whatsapp:order_ready:succeeded',
      ]);
      const text = sms.sent.find((s) => s.to === meera.phone)!;
      expect(text).toMatchObject({
        text: `Dear Meera Nair, Spice Garden says order #${order.seq} is ready. Thank you.`,
        senderId: 'SPICEG',
        entityId: '1101234567890',
        templateId: '1107161234567890123',
        apiKey: '[hidden]',
      });
      const wa = whatsapp.sent.find((s) => s.to === meera.phone)!;
      expect(wa).toMatchObject({
        template: 'order_ready_v1',
        language: 'en',
        parameters: ['Meera Nair', 'Spice Garden', `#${order.seq}`],
        phoneNumberId: `PN${RUN}`,
      });
      // Nothing secret in the record of what was sent.
      expect(JSON.stringify(await sentTo(spice.tenantId))).not.toMatch(
        /sms-key|wa-token|wa-hook/,
      );
    });

    it('send each message once, however often the order is touched', async () => {
      const order = await takeaway();
      await toKitchen(order.id);
      await ready(order.id);
      await drain();
      const before = sms.sent.length;
      // Served and back in the list: "ready" is not announced a second time.
      await as(cashier).post(`/orders/${order.id}/status`, {
        status: 'served',
      });
      await drain();
      expect(sms.sent.length).toBe(before);
      expect(
        (await of(spice.tenantId, order.id)).filter((m) =>
          m.startsWith('sms:'),
        ),
      ).toEqual(['sms:order_ready:succeeded']);
    });

    it('tell nobody about a dine-in order, and send nothing for a customer with no email', async () => {
      const dineIn = await takeaway(meera, 'dine_in');
      await toKitchen(dineIn.id);
      await ready(dineIn.id);
      const walkIn = await takeaway({ name: 'Walk In', phone: mobile() });
      await toKitchen(walkIn.id);
      await drain();
      expect(await of(spice.tenantId, dineIn.id)).toEqual([]);
      // Confirmation is on for email only, and this customer gave no email.
      expect(await of(spice.tenantId, walkIn.id)).toEqual([]);
    });

    it('do not fail the order when the SMS provider is down, and get through on a later try', async () => {
      const order = await takeaway();
      await toKitchen(order.id);
      sms.failNext = 1;
      const res = await ready(order.id);
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ready');
      await drain();
      const failed = (await sentTo(spice.tenantId)).find(
        (m) => m.subject_id === order.id && m.provider === 'sms',
      )!;
      expect(failed).toMatchObject({
        status: 'failed',
        error: 'The SMS provider did not answer',
      });
      await queue.work(50, new Date(Date.now() + 2 * 60_000));
      const later = (await sentTo(spice.tenantId)).find(
        (m) => m.id === failed.id,
      )!;
      expect(later.status).toBe('succeeded');
      expect(
        sms.sent.filter((s) => s.idempotencyKey === failed.id),
      ).toHaveLength(1);
    });

    it('stop as soon as a message is switched off', async () => {
      await as(manager).put('/notifications/settings', {
        senderName: 'Spice Garden',
        replyTo: `hello-${RUN}@spice.example`,
        rules: {
          email: allOn,
          sms: {
            order_ready: {
              on: false,
              templateId: '1107161234567890123',
              text: READY_TEMPLATE,
            },
          },
        },
      });
      const order = await takeaway();
      await toKitchen(order.id);
      await ready(order.id);
      await drain();
      expect(await of(spice.tenantId, order.id)).toEqual([
        'email:order_confirmation:succeeded',
        'email:order_ready:succeeded',
      ]);
    });

    it('send a receipt when a bill is paid in full', async () => {
      const before = mail.outbox.length;
      const bill = await as(cashier).post(`/outlets/${spice.outletId}/bills`, {
        orderType: 'takeaway',
      });
      expect(bill.status).toBe(201);
      const named = await http()
        .patch(`${API}/bills/${bill.body.id}`)
        .set('Cookie', cashier)
        .send({ customerName: meera.name, customerPhone: meera.phone });
      expect(named.status).toBe(200);
      const withLine = await as(cashier).post(`/bills/${bill.body.id}/lines`, {
        itemId: tea,
        quantity: 2,
      });
      const due = withLine.body.amounts.duePaise as number;
      // Half paid: no receipt yet.
      await as(cashier).post(`/bills/${bill.body.id}/payments`, {
        method: 'upi',
        amountPaise: Math.floor(due / 2),
        reference: `UTR${RUN}A`,
        idempotencyKey: randomUUID(),
      });
      await drain();
      expect(await of(spice.tenantId, bill.body.id)).toEqual([]);
      const paid = await as(cashier).post(`/bills/${bill.body.id}/payments`, {
        method: 'upi',
        amountPaise: due - Math.floor(due / 2),
        reference: `UTR${RUN}B`,
        idempotencyKey: randomUUID(),
      });
      expect(paid.body.status).toBe('paid');
      await drain();
      expect(await of(spice.tenantId, bill.body.id)).toEqual([
        'email:payment_receipt:succeeded',
      ]);
      const receipt = mail.outbox
        .slice(before)
        .find((m) => m.to === meera.email)!;
      expect(receipt.subject).toContain('Receipt');
      expect(receipt.text).toContain(
        `We received ₹${Math.floor(due / 100)}.${String(due % 100).padStart(2, '0')} for bill ${paid.body.invoiceNumber}.`,
      );
    });

    it('send a test email with the sender name', async () => {
      const before = mail.outbox.length;
      const res = await as(manager).post('/notifications/test-email', {
        to: `owner-${RUN}@spice.example`,
      });
      expect(res.status).toBe(202);
      await drain();
      const test = mail.outbox
        .slice(before)
        .find((m) => m.to === `owner-${RUN}@spice.example`)!;
      expect(test).toMatchObject({
        subject: 'Test email from Spice Garden',
        fromName: 'Spice Garden',
      });
      expect(
        (await as(manager).post('/notifications/test-email', { to: 'nope' }))
          .status,
      ).toBe(400);
    });

    it('are listed under the restaurant’s own messages only', async () => {
      const mine = await as(manager).get('/integrations/messages?pageSize=100');
      expect(mine.body.meta.total).toBeGreaterThanOrEqual(10);
      expect(
        mine.body.data.some(
          (m: { providerName: string }) =>
            m.providerName === 'WhatsApp Business',
        ),
      ).toBe(true);
      const theirs = await as(tandoor.cookie).get('/integrations/messages');
      expect(theirs.body.meta.total).toBe(0);
    });
  });

  describe('WhatsApp delivery reports', () => {
    const report = (body: object, secret: string | null) => {
      const raw = JSON.stringify(body);
      const req = http()
        .post(`${API}/whatsapp/webhook`)
        .set('Content-Type', 'application/json');
      if (secret !== null)
        void req.set(
          'x-hub-signature-256',
          `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`,
        );
      return req.send(raw);
    };
    const delivery = async (id: string) =>
      (
        await platform.db
          .selectFrom('integration_messages')
          .select('delivery')
          .where('id', '=', id)
          .executeTakeFirstOrThrow()
      ).delivery;

    it('are trusted only with the right signature, and a repeat changes nothing', async () => {
      const message = (await sentTo(spice.tenantId)).find(
        (m) => m.provider === 'whatsapp' && m.status === 'succeeded',
      )!;
      expect(message.delivery).toBe('sent');
      const body = (status: string) => ({
        phoneNumberId: `PN${RUN}`,
        messageId: message.external_id,
        status,
      });

      expect((await report(body('delivered'), null)).status).toBe(401);
      expect((await report(body('delivered'), 'wrong-secret')).status).toBe(
        401,
      );
      expect(await delivery(message.id)).toBe('sent');

      const ok = await report(body('delivered'), `wa-hook-${RUN}`);
      expect(ok.status).toBe(200);
      expect(ok.body.outcome).toBe('updated');
      expect(await delivery(message.id)).toBe('delivered');
      expect(
        (await report(body('delivered'), `wa-hook-${RUN}`)).body.outcome,
      ).toBe('ignored');
      expect((await report(body('read'), `wa-hook-${RUN}`)).body.outcome).toBe(
        'updated',
      );
      // An older report arriving late does not undo a newer one.
      expect((await report(body('sent'), `wa-hook-${RUN}`)).body.outcome).toBe(
        'ignored',
      );
      expect(await delivery(message.id)).toBe('read');
      expect(
        (
          await report(
            {
              phoneNumberId: `PN${RUN}`,
              messageId: 'wamid.unknown',
              status: 'read',
            },
            `wa-hook-${RUN}`,
          )
        ).body.outcome,
      ).toBe('unknown');
    });

    it('cannot be used by one restaurant to change another’s messages', async () => {
      await as(tandoor.cookie).put('/integrations/credentials', {
        provider: 'whatsapp',
        values: {
          phoneNumberId: `PN${RUN}T`,
          businessNumber: '+919812345678',
          accessToken: `wa-token-${RUN}-t`,
          webhookSecret: `wa-hook-${RUN}-t`,
        },
      });
      const message = (await sentTo(spice.tenantId)).find(
        (m) =>
          m.provider === 'whatsapp' &&
          m.status === 'succeeded' &&
          m.delivery === 'sent',
      );
      if (!message) return;
      // Signed correctly with Tandoor's secret, for Tandoor's number, naming Spice's message.
      const res = await report(
        {
          phoneNumberId: `PN${RUN}T`,
          messageId: message.external_id,
          status: 'failed',
        },
        `wa-hook-${RUN}-t`,
      );
      expect(res.body.outcome).toBe('unknown');
      expect(await delivery(message.id)).toBe('sent');
      // And Spice's number with Tandoor's secret is refused outright.
      expect(
        (
          await report(
            {
              phoneNumberId: `PN${RUN}`,
              messageId: message.external_id,
              status: 'failed',
            },
            `wa-hook-${RUN}-t`,
          )
        ).status,
      ).toBe(401);
    });
  });
});
