import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AuthModule } from '../src/auth/auth.module.js';
import { CacheModule } from '../src/cache/cache.module.js';
import { ConfigModule } from '../src/config/config.module.js';
import { configureApp, initApp } from '../src/configure-app.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { PlatformDbService } from '../src/database/platform-db.service.js';
import { JsonLogger } from '../src/logging/json-logger.js';
import { MailModule } from '../src/mail/mail.module.js';
import { type Email, MailService } from '../src/mail/mail.service.js';

const RUN = randomUUID().slice(0, 8);
const email = (name: string) => `${name}-${RUN}@recovery-test.example`;
const PASSWORD = 'blue kettle forty';
const NEW_PASSWORD = 'green ladder sixty';

describe('Password reset and email verification (e2e)', () => {
  let app: INestApplication<App>;
  let platform: PlatformDbService;
  let mail: MailService;
  const http = () => request(app.getHttpServer());
  const cookieOf = (res: request.Response) =>
    (res.headers['set-cookie'] as unknown as string[])[0].split(';')[0];

  const signup = async (name: string) => {
    const res = await http()
      .post('/api/v1/auth/signup')
      .send({
        restaurantName: 'Recovery ' + name,
        name: 'Owner ' + name,
        email: email(name),
        password: PASSWORD,
      });
    expect(res.status).toBe(201);
    return {
      cookie: cookieOf(res),
      userId: res.body.user.id as string,
      tenantId: res.body.tenant.id as string,
    };
  };
  const login = (address: string, password: string) =>
    http().post('/api/v1/auth/login').send({ identifier: address, password });
  const emailsTo = (address: string, subject?: RegExp): Email[] =>
    mail.outbox.filter(
      (m) => m.to === address && (!subject || subject.test(m.subject)),
    );
  const tokenIn = (message: Email): string =>
    /token=([\w-]+)/.exec(message.text)![1];
  const forgot = (address: string) =>
    http().post('/api/v1/auth/forgot-password').send({ email: address });
  const actions = async (userId: string) =>
    (
      await platform.db
        .selectFrom('audit_logs')
        .select('action')
        .where('user_id', '=', userId)
        .execute()
    ).map((r) => r.action);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule,
        DatabaseModule,
        CacheModule,
        MailModule,
        AuthModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication({
      logger: new JsonLogger({ write: () => undefined }),
    });
    configureApp(app);
    await initApp(app);
    platform = app.get(PlatformDbService);
    mail = app.get(MailService);
  });

  afterAll(async () => {
    const users = await platform.db
      .selectFrom('users')
      .select('tenant_id')
      .where('email', 'like', `%-${RUN}@recovery-test.example`)
      .execute();
    const ids = [...new Set(users.map((u) => u.tenant_id))];
    if (ids.length > 0)
      await platform.db.deleteFrom('tenants').where('id', 'in', ids).execute();
    await platform.db
      .deleteFrom('audit_logs')
      .where('tenant_id', 'is', null)
      .where('created_at', '>', new Date(Date.now() - 3600_000))
      .execute();
    await app.close();
  });

  describe('email verification', () => {
    let owner: Awaited<ReturnType<typeof signup>>;
    let token: string;

    beforeAll(async () => {
      owner = await signup('verify');
    });

    it('sends a confirmation email after sign-up, with a link to the web app', () => {
      const [message] = emailsTo(email('verify'), /Confirm your email/);
      expect(message).toBeDefined();
      expect(message.text).toMatch(
        /http:\/\/localhost:3000\/verify-email\?token=[\w-]{40,}/,
      );
      expect(message.html).toContain('Confirm email');
      token = tokenIn(message);
    });

    it('reports the email as not confirmed until the link is opened', async () => {
      const me = await http()
        .get('/api/v1/auth/me')
        .set('Cookie', owner.cookie);
      expect(me.body.emailVerified).toBe(false);
    });

    it('stores only a hash of the link', async () => {
      const rows = await platform.db
        .selectFrom('auth_tokens')
        .select('token_hash')
        .where('user_id', '=', owner.userId)
        .execute();
      expect(rows).toHaveLength(1);
      expect(rows[0].token_hash).not.toBe(token);
      expect(rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('confirms the email with a valid link, without signing in', async () => {
      expect(
        (await http().post('/api/v1/auth/verify-email').send({ token })).status,
      ).toBe(204);
      const me = await http()
        .get('/api/v1/auth/me')
        .set('Cookie', owner.cookie);
      expect(me.body.emailVerified).toBe(true);
      expect(await actions(owner.userId)).toContain('auth.email_verified');
    });

    it('rejects a link that was already used, and a made-up one', async () => {
      const used = await http()
        .post('/api/v1/auth/verify-email')
        .send({ token });
      expect(used.status).toBe(400);
      expect(used.body.error.code).toBe('VERIFICATION_LINK_INVALID');
      const madeUp = await http()
        .post('/api/v1/auth/verify-email')
        .send({ token: 'x'.repeat(43) });
      expect(madeUp.body.error.code).toBe('VERIFICATION_LINK_INVALID');
    });

    it('refuses to send again once confirmed', async () => {
      const res = await http()
        .post('/api/v1/auth/resend-verification')
        .set('Cookie', owner.cookie);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('ALREADY_VERIFIED');
    });

    it('sends again on request; the older link stops working; too many requests are blocked', async () => {
      const other = await signup('resend');
      const first = tokenIn(emailsTo(email('resend'), /Confirm/)[0]);

      expect(
        (
          await http()
            .post('/api/v1/auth/resend-verification')
            .set('Cookie', other.cookie)
        ).status,
      ).toBe(202);
      expect(emailsTo(email('resend'), /Confirm/)).toHaveLength(2);
      expect(
        (await http().post('/api/v1/auth/verify-email').send({ token: first }))
          .status,
      ).toBe(400);

      expect(
        (
          await http()
            .post('/api/v1/auth/resend-verification')
            .set('Cookie', other.cookie)
        ).status,
      ).toBe(202);
      const blocked = await http()
        .post('/api/v1/auth/resend-verification')
        .set('Cookie', other.cookie);
      expect(blocked.status).toBe(429);
      expect(emailsTo(email('resend'), /Confirm/)).toHaveLength(3);

      const latest = tokenIn(emailsTo(email('resend'), /Confirm/)[2]);
      expect(
        (await http().post('/api/v1/auth/verify-email').send({ token: latest }))
          .status,
      ).toBe(204);
    });

    it('requires sign-in to ask for another email', async () => {
      expect(
        (await http().post('/api/v1/auth/resend-verification')).status,
      ).toBe(401);
    });

    it('rejects a link past its expiry time', async () => {
      const other = await signup('expired');
      const link = tokenIn(emailsTo(email('expired'), /Confirm/)[0]);
      await platform.db
        .updateTable('auth_tokens')
        .set({ expires_at: new Date(Date.now() - 1000) })
        .where('user_id', '=', other.userId)
        .execute();
      expect(
        (await http().post('/api/v1/auth/verify-email').send({ token: link }))
          .status,
      ).toBe(400);
    });
  });

  describe('forgot password', () => {
    let owner: Awaited<ReturnType<typeof signup>>;

    beforeAll(async () => {
      owner = await signup('forgot');
    });

    it('answers the same for a registered and an unregistered email', async () => {
      const known = await forgot(email('forgot').toUpperCase());
      const unknown = await forgot(email('nobody'));
      expect(known.status).toBe(202);
      expect(unknown.status).toBe(202);
      expect(known.text).toBe(unknown.text);
      expect(emailsTo(email('forgot'), /Reset your/)).toHaveLength(1);
      expect(emailsTo(email('nobody'))).toHaveLength(0);
    });

    it('emails a link that works for 60 minutes', () => {
      const [message] = emailsTo(email('forgot'), /Reset your/);
      expect(message.text).toMatch(
        /http:\/\/localhost:3000\/reset-password\?token=[\w-]{40,}/,
      );
      expect(message.text).toContain('60 minutes');
    });

    it('rejects an invalid email address with a field error', async () => {
      const res = await forgot('not-an-email');
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].field).toBe('email');
    });

    it('a new request makes the older link invalid', async () => {
      const first = tokenIn(emailsTo(email('forgot'), /Reset your/)[0]);
      await forgot(email('forgot'));
      const second = tokenIn(emailsTo(email('forgot'), /Reset your/)[1]);
      const check = (token: string) =>
        http().post('/api/v1/auth/reset-password/check').send({ token });
      expect((await check(first)).status).toBe(400);
      expect((await check(second)).status).toBe(204);
    });

    it('stops sending after 3 requests in 15 minutes, while still answering 202', async () => {
      await forgot(email('forgot'));
      expect(emailsTo(email('forgot'), /Reset your/)).toHaveLength(3);
      const fourth = await forgot(email('forgot'));
      expect(fourth.status).toBe(202);
      expect(emailsTo(email('forgot'), /Reset your/)).toHaveLength(3);
    });

    it('records every request', async () => {
      const rows = await platform.db
        .selectFrom('audit_logs')
        .select('metadata')
        .where('user_id', '=', owner.userId)
        .where('action', '=', 'auth.password_reset_requested')
        .execute();
      expect(rows).toHaveLength(4);
      expect(rows.map((r) => r.metadata)).toContainEqual({
        sent: false,
        reason: 'too_many_requests',
      });
    });

    it('sends nothing for a deactivated account', async () => {
      const off = await signup('off');
      await platform.db
        .updateTable('users')
        .set({ status: 'deactivated' })
        .where('id', '=', off.userId)
        .execute();
      expect((await forgot(email('off'))).status).toBe(202);
      expect(emailsTo(email('off'), /Reset your/)).toHaveLength(0);
    });
  });

  describe('reset password', () => {
    let owner: Awaited<ReturnType<typeof signup>>;
    let token: string;

    beforeAll(async () => {
      owner = await signup('reset');
      await forgot(email('reset'));
      token = tokenIn(emailsTo(email('reset'), /Reset your/)[0]);
    });

    const reset = (body: Record<string, string>) =>
      http().post('/api/v1/auth/reset-password').send(body);

    it('rejects a weak password and keeps the link usable', async () => {
      const weak = await reset({ token, newPassword: '12345678' });
      expect(weak.status).toBe(400);
      expect(weak.body.error.details[0].field).toBe('newPassword');
      expect(
        (await http().post('/api/v1/auth/reset-password/check').send({ token }))
          .status,
      ).toBe(204);
    });

    it('does not accept an email confirmation link as a reset link', async () => {
      const confirmation = tokenIn(emailsTo(email('reset'), /Confirm/)[0]);
      const res = await reset({
        token: confirmation,
        newPassword: NEW_PASSWORD,
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('RESET_LINK_INVALID');
      expect((await login(email('reset'), PASSWORD)).status).toBe(200);
    });

    it('sets the new password; the old one stops working', async () => {
      // Lock the account first: a reset must also lift the pause.
      await platform.db
        .updateTable('users')
        .set({ locked_until: new Date(Date.now() + 600_000) })
        .where('id', '=', owner.userId)
        .execute();
      expect((await reset({ token, newPassword: NEW_PASSWORD })).status).toBe(
        204,
      );
      expect((await login(email('reset'), PASSWORD)).status).toBe(401);
      const fresh = await login(email('reset'), NEW_PASSWORD);
      expect(fresh.status).toBe(200);
      expect(fresh.body.emailVerified).toBe(true);
    });

    it('signs the user out of every earlier session', async () => {
      expect(
        (await http().get('/api/v1/auth/me').set('Cookie', owner.cookie))
          .status,
      ).toBe(401);
    });

    it('works only once', async () => {
      const again = await reset({
        token,
        newPassword: 'another long password',
      });
      expect(again.status).toBe(400);
      expect(again.body.error.code).toBe('RESET_LINK_INVALID');
      expect((await login(email('reset'), NEW_PASSWORD)).status).toBe(200);
    });

    it('emails a notice that the password was changed', () => {
      expect(emailsTo(email('reset'), /password was changed/)).toHaveLength(1);
    });

    it('records the change without the password', async () => {
      const rows = await platform.db
        .selectFrom('audit_logs')
        .selectAll()
        .where('user_id', '=', owner.userId)
        .where('action', '=', 'auth.password_reset_completed')
        .execute();
      expect(rows).toHaveLength(1);
      expect(JSON.stringify(rows)).not.toContain(NEW_PASSWORD);
    });

    it('rejects an expired link and an incomplete one', async () => {
      const other = await signup('late');
      await forgot(email('late'));
      const link = tokenIn(emailsTo(email('late'), /Reset your/)[0]);
      await platform.db
        .updateTable('auth_tokens')
        .set({ expires_at: new Date(Date.now() - 1000) })
        .where('user_id', '=', other.userId)
        .where('purpose', '=', 'password_reset')
        .execute();
      expect(
        (await reset({ token: link, newPassword: NEW_PASSWORD })).body.error
          .code,
      ).toBe('RESET_LINK_INVALID');
      expect(
        (await reset({ token: 'short', newPassword: NEW_PASSWORD })).status,
      ).toBe(400);
      expect((await login(email('late'), PASSWORD)).status).toBe(200);
    });

    it('only one of two simultaneous uses of a link succeeds', async () => {
      await signup('race');
      await forgot(email('race'));
      const link = tokenIn(emailsTo(email('race'), /Reset your/)[0]);
      const [a, b] = await Promise.all([
        reset({ token: link, newPassword: 'first racing password' }),
        reset({ token: link, newPassword: 'second racing password' }),
      ]);
      expect([a.status, b.status].sort((x, y) => x - y)).toEqual([204, 400]);
    });
  });
});
