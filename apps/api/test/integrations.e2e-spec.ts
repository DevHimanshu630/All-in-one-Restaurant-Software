import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp, initApp } from '../src/configure-app.js';
import { PlatformDbService } from '../src/database/platform-db.service.js';
import { CredentialsService } from '../src/integrations/credentials.service.js';
import {
  ALERT_FAILURES,
  Blocked,
  IntegrationMessagesService,
  MAX_ATTEMPTS,
  PermanentFailure,
  RETRY_DELAYS_MS,
} from '../src/integrations/messages.service.js';
import { JsonLogger } from '../src/logging/json-logger.js';

const RUN = randomUUID().slice(0, 8);
const API = '/api/v1';
const PASSWORD = 'blue kettle forty';
const email = (name: string) => `${name}-${RUN}@integrations-test.example`;
const mobile = () => `9${String(randomInt(100_000_000, 999_999_999))}`;
const SECRET = `sk_live_${RUN}_Zx9Qw7Lm2Pa4`;
const WEBHOOK = `whsec_${RUN}_Hn5Tr8Bv1Kc3`;

describe('Connections to outside services (e2e)', () => {
  let app: INestApplication<App>;
  let platform: PlatformDbService;
  let vault: CredentialsService;
  let messages: IntegrationMessagesService;
  const lines: string[] = [];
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
    delete: (path: string) =>
      http()
        .delete(API + path)
        .set('Cookie', cookie),
  });
  const signup = async (key: string) => {
    const res = await http()
      .post(`${API}/auth/signup`)
      .send({
        restaurantName: `Vault ${key} ${RUN}`,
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
  const row = (id: string) =>
    platform.db
      .selectFrom('integration_messages')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirstOrThrow();

  let spice: Awaited<ReturnType<typeof signup>>;
  let tandoor: Awaited<ReturnType<typeof signup>>;
  let manager = '';
  let cashier = '';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    // Every log line is kept, to check that no secret is ever written to one.
    app = moduleRef.createNestApplication({
      logger: new JsonLogger({
        level: 'debug',
        write: (line: string) => lines.push(line),
      }),
    });
    configureApp(app);
    await initApp(app);
    platform = app.get(PlatformDbService);
    vault = app.get(CredentialsService);
    messages = app.get(IntegrationMessagesService);
    spice = await signup('Spice');
    tandoor = await signup('Tandoor');
    manager = await staff(spice.cookie, 'manager');
    cashier = await staff(spice.cookie, 'cashier');
  });

  afterAll(async () => {
    const ids = [spice?.tenantId, tandoor?.tenantId].filter(Boolean);
    if (ids.length > 0)
      await platform.db.deleteFrom('tenants').where('id', 'in', ids).execute();
    await platform.db
      .deleteFrom('integration_events')
      .where('integration', 'like', `%${RUN}%`)
      .execute();
    await app.close();
  });

  describe('keys', () => {
    let id = '';

    it('are stored encrypted and shown again only by their last four characters', async () => {
      const res = await as(spice.cookie).put('/integrations/credentials', {
        provider: 'payment_gateway',
        values: {
          keyId: `rzp_${RUN}`,
          keySecret: SECRET,
          webhookSecret: WEBHOOK,
        },
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        provider: 'payment_gateway',
        status: 'active',
        settings: { keyId: `rzp_${RUN}` },
        hints: {
          keySecret: `••••${SECRET.slice(-4)}`,
          webhookSecret: `••••${WEBHOOK.slice(-4)}`,
        },
      });
      id = res.body.id;
      expect(JSON.stringify(res.body)).not.toContain(SECRET);

      const stored = await platform.db
        .selectFrom('integration_credentials')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
      const text = JSON.stringify(stored);
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(WEBHOOK);
      expect(stored.secret.startsWith('v1:')).toBe(true);

      const list = await as(spice.cookie).get('/integrations/providers');
      expect(JSON.stringify(list.body)).not.toContain(SECRET);
      const gateway = list.body.data.find(
        (p: { key: string }) => p.key === 'payment_gateway',
      );
      expect(gateway.connections).toHaveLength(1);
      expect(
        list.body.data.find((p: { key: string }) => p.key === 'swiggy'),
      ).toMatchObject({ available: false });
    });

    it('reach the adapters whole, and nobody else', async () => {
      const used = await vault.use(spice.tenantId, 'payment_gateway');
      expect(used).toMatchObject({
        settings: { keyId: `rzp_${RUN}` },
        secrets: { keySecret: SECRET, webhookSecret: WEBHOOK },
      });
      expect(
        await vault.use(tandoor.tenantId, 'payment_gateway'),
      ).toBeUndefined();
      const theirs = await as(tandoor.cookie).get('/integrations/providers');
      expect(
        theirs.body.data.every(
          (p: { connections: unknown[] }) => p.connections.length === 0,
        ),
      ).toBe(true);
      expect(
        (
          await as(tandoor.cookie).post(
            `/integrations/credentials/${id}/disable`,
          )
        ).status,
      ).toBe(404);
      expect(
        (await as(tandoor.cookie).delete(`/integrations/credentials/${id}`))
          .status,
      ).toBe(404);
      expect(
        (await vault.use(spice.tenantId, 'payment_gateway'))?.secrets.keySecret,
      ).toBe(SECRET);
    });

    it('are the owner’s alone', async () => {
      for (const cookie of [manager, cashier]) {
        expect((await as(cookie).get('/integrations/providers')).status).toBe(
          403,
        );
        expect(
          (
            await as(cookie).put('/integrations/credentials', {
              provider: 'sms',
              values: {
                senderId: 'SPICEG',
                entityId: '1',
                apiKey: 'x'.repeat(12),
              },
            })
          ).status,
        ).toBe(403);
        expect(
          (await as(cookie).delete(`/integrations/credentials/${id}`)).status,
        ).toBe(403);
      }
      expect((await http().get(`${API}/integrations/providers`)).status).toBe(
        401,
      );
    });

    it('when replaced are used by the next call, and an empty secret keeps the old one', async () => {
      const next = `sk_live_${RUN}_NEWnew987654`;
      const res = await as(spice.cookie).put('/integrations/credentials', {
        provider: 'payment_gateway',
        values: { keyId: `rzp_${RUN}_2`, keySecret: next, webhookSecret: '' },
      });
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(id);
      expect(res.body.hints).toEqual({
        keySecret: `••••${next.slice(-4)}`,
        webhookSecret: `••••${WEBHOOK.slice(-4)}`,
      });
      const used = await vault.use(spice.tenantId, 'payment_gateway');
      expect(used?.secrets).toEqual({
        keySecret: next,
        webhookSecret: WEBHOOK,
      });
      expect(used?.settings.keyId).toBe(`rzp_${RUN}_2`);
    });

    it('are checked: every field, a known service, and one that can be connected', async () => {
      const missing = await as(spice.cookie).put('/integrations/credentials', {
        provider: 'sms',
        values: { senderId: 'SPICEG' },
      });
      expect(missing.status).toBe(400);
      expect(
        missing.body.error.details
          .map((d: { field: string }) => d.field)
          .sort(),
      ).toEqual(['apiKey', 'entityId']);
      const extra = await as(spice.cookie).put('/integrations/credentials', {
        provider: 'sms',
        values: {
          senderId: 'SPICEG',
          entityId: '1',
          apiKey: 'k'.repeat(12),
          password: 'x',
        },
      });
      expect(extra.body.error.details[0].field).toBe('password');
      expect(
        (
          await as(spice.cookie).put('/integrations/credentials', {
            provider: 'telegram',
            values: {},
          })
        ).status,
      ).toBe(404);
      const waiting = await as(spice.cookie).put('/integrations/credentials', {
        provider: 'swiggy',
        values: {},
      });
      expect(waiting.status).toBe(409);
      expect(waiting.body.error.code).toBe('PROVIDER_NOT_AVAILABLE');
      const whole = await as(spice.cookie).put('/integrations/credentials', {
        provider: 'sms',
        outletId: spice.outletId,
        values: { senderId: 'SPICEG', entityId: '1', apiKey: 'k'.repeat(12) },
      });
      expect(whole.body.error.details[0].field).toBe('outletId');
      const foreign = await as(spice.cookie).put('/integrations/credentials', {
        provider: 'demo_delivery',
        outletId: tandoor.outletId,
        values: { restaurantId: 'R1', webhookSecret: 'w'.repeat(12) },
      });
      expect(foreign.body.error.details[0].field).toBe('outletId');
    });

    it('can belong to one outlet, which then wins over the restaurant’s', async () => {
      const own = await as(spice.cookie).put('/integrations/credentials', {
        provider: 'demo_delivery',
        outletId: spice.outletId,
        values: {
          restaurantId: `OUT-${RUN}`,
          webhookSecret: `outlet-secret-${RUN}`,
        },
      });
      expect(own.status).toBe(200);
      expect(
        (await vault.use(spice.tenantId, 'demo_delivery', spice.outletId))
          ?.settings.restaurantId,
      ).toBe(`OUT-${RUN}`);
      expect(await vault.use(spice.tenantId, 'demo_delivery')).toBeUndefined();
      const found = await vault.findBySetting(
        'demo_delivery',
        'restaurantId',
        `OUT-${RUN}`,
      );
      expect(found).toMatchObject({
        tenantId: spice.tenantId,
        outletId: spice.outletId,
      });
      expect(
        await vault.findBySetting('demo_delivery', 'restaurantId', 'nobody'),
      ).toBeUndefined();
    });

    it('can be switched off, on again and removed, and every step is in the activity log without the secret', async () => {
      const off = await as(spice.cookie).post(
        `/integrations/credentials/${id}/disable`,
      );
      expect(off.body.status).toBe('disabled');
      expect(
        await vault.use(spice.tenantId, 'payment_gateway'),
      ).toBeUndefined();
      await as(spice.cookie).post(`/integrations/credentials/${id}/enable`);
      expect(await vault.use(spice.tenantId, 'payment_gateway')).toBeDefined();
      expect(
        (await as(spice.cookie).delete(`/integrations/credentials/${id}`))
          .status,
      ).toBe(204);
      expect(
        await vault.use(spice.tenantId, 'payment_gateway'),
      ).toBeUndefined();

      const log = await platform.db
        .selectFrom('audit_logs')
        .select(['action', 'metadata', 'user_id'])
        .where('tenant_id', '=', spice.tenantId)
        .where('action', 'like', 'integration.%')
        .orderBy('created_at')
        .execute();
      expect(log.map((l) => l.action)).toEqual([
        'integration.keys_added',
        'integration.keys_replaced',
        'integration.keys_added',
        'integration.keys_disabled',
        'integration.keys_enabled',
        'integration.keys_removed',
      ]);
      expect(log[1].metadata).toMatchObject({
        provider: 'payment_gateway',
        secretsChanged: ['keySecret'],
      });
      expect(log.every((l) => l.user_id !== null)).toBe(true);
      expect(JSON.stringify(log)).not.toMatch(/sk_live|whsec_|outlet-secret/);
    });

    it('never appear in a log line or an error', () => {
      const everything = lines.join('\n');
      expect(everything).not.toContain(SECRET);
      expect(everything).not.toContain(WEBHOOK);
      expect(everything).not.toContain(`sk_live_${RUN}_NEWnew987654`);
    });
  });

  describe('messages going out', () => {
    const provider = `test_${RUN}`;
    /** How the pretend service answers each try, in order. */
    let answers: ('ok' | 'down' | 'rejected' | 'off')[] = [];
    const seen: { key: string | null; attempt: number }[] = [];
    const queue = (tenantId: string, key?: string) =>
      messages.send({
        tenantId,
        provider,
        kind: 'note.send',
        summary: `Note ${key ?? ''}`,
        payload: { text: 'Hello' },
        idempotencyKey: key,
      });
    /** Works the queue as if `minutes` had passed. */
    const later = (minutes: number) =>
      messages.work(50, new Date(Date.now() + minutes * 60_000));

    beforeAll(() => {
      messages.register(provider, 'note.send', (message) => {
        seen.push({ key: message.idempotencyKey, attempt: message.attempt });
        const answer = answers.shift() ?? 'ok';
        if (answer === 'down')
          return Promise.reject(
            new Error(
              'connect ETIMEDOUT to https://user:pw@sms.example/send token=abc123',
            ),
          );
        if (answer === 'rejected')
          return Promise.reject(
            new PermanentFailure('The number is not valid'),
          );
        if (answer === 'off')
          return Promise.reject(
            new Blocked('This message type is switched off'),
          );
        return Promise.resolve('Delivered to the service');
      });
    });

    it('are sent in the background, once, however often they are asked for', async () => {
      answers = ['ok'];
      const first = await queue(spice.tenantId, `order-1-${RUN}`);
      const again = await queue(spice.tenantId, `order-1-${RUN}`);
      expect(first.fresh).toBe(true);
      expect(again).toEqual({ id: first.id, fresh: false });
      expect((await row(first.id)).status).toBe('queued');
      await later(0);
      const sent = await row(first.id);
      expect(sent).toMatchObject({
        status: 'succeeded',
        attempts: 1,
        summary: 'Delivered to the service',
        error: null,
      });
      expect(seen.filter((s) => s.key === `order-1-${RUN}`)).toHaveLength(1);
      // The same key for another restaurant is another message.
      answers = ['ok'];
      expect((await queue(tandoor.tenantId, `order-1-${RUN}`)).fresh).toBe(
        true,
      );
      await later(0);
    });

    it('are tried again with a longer wait each time, always with the same key', async () => {
      answers = ['down', 'down', 'ok'];
      const { id } = await queue(spice.tenantId, `retry-${RUN}`);
      await later(0);
      let r = await row(id);
      expect(r).toMatchObject({ status: 'failed', attempts: 1 });
      expect(r.error).toBe('connect ETIMEDOUT to [address] token=[hidden]');
      expect(
        Math.round((r.next_attempt_at!.getTime() - Date.now()) / 1000),
      ).toBeGreaterThan(50);
      // Not due yet: nothing happens.
      await later(0);
      expect((await row(id)).attempts).toBe(1);
      await later(2);
      r = await row(id);
      expect(r).toMatchObject({ status: 'failed', attempts: 2 });
      await later(2 + 6);
      r = await row(id);
      expect(r).toMatchObject({
        status: 'succeeded',
        attempts: 3,
        error: null,
      });
      expect(r.finished_at).not.toBeNull();
      expect(
        seen.filter((s) => s.key === `retry-${RUN}`).map((s) => s.attempt),
      ).toEqual([1, 2, 3]);
    });

    it('give up after the last try, at once when trying again cannot help, and are not sent when switched off', async () => {
      answers = Array.from({ length: MAX_ATTEMPTS }, () => 'down' as const);
      const stubborn = await queue(spice.tenantId, `stubborn-${RUN}`);
      let minutes = 0;
      for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
        await later(minutes);
        minutes += (RETRY_DELAYS_MS[i] ?? 0) / 60_000 + 1;
      }
      expect(await row(stubborn.id)).toMatchObject({
        status: 'gave_up',
        attempts: MAX_ATTEMPTS,
        next_attempt_at: null,
      });

      answers = ['rejected'];
      const wrong = await queue(spice.tenantId, `wrong-${RUN}`);
      await later(0);
      expect(await row(wrong.id)).toMatchObject({
        status: 'gave_up',
        attempts: 1,
        error: 'The number is not valid',
      });

      answers = ['off'];
      const off = await queue(spice.tenantId, `off-${RUN}`);
      await later(0);
      expect(await row(off.id)).toMatchObject({
        status: 'blocked',
        error: 'This message type is switched off',
      });
    });

    it('raise an alert when a service keeps failing, and close it when it works again', async () => {
      const failures = (
        await as(manager)
          .get('/integrations/messages')
          .query({ provider, pageSize: 100 })
      ).body.data.filter(
        (m: { status: string }) =>
          m.status === 'failed' || m.status === 'gave_up',
      ).length;
      expect(failures).toBeGreaterThanOrEqual(2);
      let alerts = await as(manager).get('/integrations/alerts');
      // The stubborn message alone failed more often than the limit.
      expect(alerts.body.data).toHaveLength(1);
      expect(alerts.body.data[0]).toMatchObject({ provider });
      expect(alerts.body.data[0].failures).toBeGreaterThanOrEqual(
        ALERT_FAILURES,
      );
      expect(
        (await as(tandoor.cookie).get('/integrations/alerts')).body.data,
      ).toEqual([]);

      answers = ['ok'];
      await queue(spice.tenantId, `fine-${RUN}`);
      await later(0);
      alerts = await as(manager).get('/integrations/alerts');
      expect(alerts.body.data).toEqual([]);
    });

    it('are listed for the restaurant’s own owner and manager, filtered, without anything secret', async () => {
      const all = await as(manager)
        .get('/integrations/messages')
        .query({ provider, pageSize: 100 });
      expect(all.status).toBe(200);
      expect(all.body.meta.total).toBe(6);
      const gaveUp = await as(spice.cookie)
        .get('/integrations/messages')
        .query({ provider, status: 'gave_up' });
      expect(gaveUp.body.data.map((m: { status: string }) => m.status)).toEqual(
        ['gave_up', 'gave_up'],
      );
      expect(gaveUp.body.data[0]).toMatchObject({
        direction: 'out',
        canRetry: true,
      });
      const future = await as(manager)
        .get('/integrations/messages')
        .query({ provider, from: '2099-01-01' });
      expect(future.body.meta.total).toBe(0);
      expect(JSON.stringify(all.body)).not.toMatch(
        /user:pw|abc123|sms\.example/,
      );
      // Another restaurant sees only its own one message.
      const theirs = await as(tandoor.cookie)
        .get('/integrations/messages')
        .query({ provider });
      expect(theirs.body.meta.total).toBe(1);
      expect((await as(cashier).get('/integrations/messages')).status).toBe(
        403,
      );
      expect((await as(cashier).get('/integrations/alerts')).status).toBe(403);
    });

    it('can be sent again by a person, without ever being sent twice', async () => {
      const gaveUp = (
        await as(manager)
          .get('/integrations/messages')
          .query({ provider, status: 'gave_up' })
      ).body.data;
      const stubborn = gaveUp.find((m: { summary: string }) =>
        m.summary.includes('stubborn'),
      );
      const sent = (
        await as(manager)
          .get('/integrations/messages')
          .query({ provider, status: 'succeeded' })
      ).body.data[0];
      const blocked = (
        await as(manager)
          .get('/integrations/messages')
          .query({ provider, status: 'blocked' })
      ).body.data[0];

      expect(
        (await as(cashier).post(`/integrations/messages/${stubborn.id}/retry`))
          .status,
      ).toBe(403);
      expect(
        (
          await as(tandoor.cookie).post(
            `/integrations/messages/${stubborn.id}/retry`,
          )
        ).status,
      ).toBe(404);
      const already = await as(manager).post(
        `/integrations/messages/${sent.id}/retry`,
      );
      expect(already.status).toBe(409);
      expect(already.body.error.message).toBe('This was already sent.');
      expect(
        (await as(manager).post(`/integrations/messages/${blocked.id}/retry`))
          .status,
      ).toBe(409);

      const before = seen.filter((s) => s.key === `stubborn-${RUN}`).length;
      answers = ['ok'];
      const retried = await as(manager).post(
        `/integrations/messages/${stubborn.id}/retry`,
      );
      expect(retried.status).toBe(200);
      expect(retried.body).toMatchObject({ status: 'queued', canRetry: false });
      // Pressing the button twice queues it once.
      expect(
        (await as(manager).post(`/integrations/messages/${stubborn.id}/retry`))
          .status,
      ).toBe(409);
      await later(0);
      expect(await row(stubborn.id)).toMatchObject({
        status: 'succeeded',
        attempts: 1,
      });
      const tries = seen.filter((s) => s.key === `stubborn-${RUN}`);
      expect(tries).toHaveLength(before + 1);
      // The same key as on every earlier try.
      expect(new Set(tries.map((t) => t.key)).size).toBe(1);

      const log = await platform.db
        .selectFrom('audit_logs')
        .select(['metadata'])
        .where('tenant_id', '=', spice.tenantId)
        .where('action', '=', 'integration.message_retried')
        .execute();
      expect(log).toHaveLength(1);
      expect(log[0].metadata).toMatchObject({ provider, kind: 'note.send' });
    });
  });

  describe('messages coming in', () => {
    it('are written down, and a failed one counts towards the alert', async () => {
      const provider = `inbound_${RUN}`;
      await messages.received({
        tenantId: tandoor.tenantId,
        provider,
        kind: 'order.received',
        status: 'succeeded',
        summary: 'Order 1',
      });
      await messages.received({
        tenantId: tandoor.tenantId,
        provider,
        kind: 'order.received',
        status: 'ignored',
        summary: 'Order 1 again',
      });
      for (let i = 0; i < ALERT_FAILURES; i += 1)
        await messages.received({
          tenantId: tandoor.tenantId,
          provider,
          kind: 'order.received',
          status: 'failed',
          summary: `Order ${i + 2}`,
          error: new Error('Unknown item for customer asha@example.com'),
        });
      const list = await as(tandoor.cookie)
        .get('/integrations/messages')
        .query({ provider, pageSize: 50 });
      expect(list.body.meta.total).toBe(ALERT_FAILURES + 2);
      const failed = list.body.data.find(
        (m: { status: string }) => m.status === 'gave_up',
      );
      // Something that came in cannot be "sent again" by us.
      expect(failed).toMatchObject({
        direction: 'in',
        canRetry: false,
        error: 'Unknown item for customer [email]',
      });
      expect(
        (
          await as(tandoor.cookie).post(
            `/integrations/messages/${failed.id}/retry`,
          )
        ).status,
      ).toBe(409);
      const alerts = await as(tandoor.cookie).get('/integrations/alerts');
      expect(
        alerts.body.data.map((a: { provider: string }) => a.provider),
      ).toEqual([provider]);
    });
  });
});
