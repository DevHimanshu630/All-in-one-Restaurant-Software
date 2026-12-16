import { randomUUID } from 'node:crypto';
import { Controller, Get, type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { CurrentAuth } from '../src/auth/auth.decorators.js';
import { AuthModule } from '../src/auth/auth.module.js';
import { MailModule } from '../src/mail/mail.module.js';
import type { AuthContext } from '../src/auth/auth.types.js';
import { CacheModule } from '../src/cache/cache.module.js';
import { ConfigModule } from '../src/config/config.module.js';
import { configureApp, initApp } from '../src/configure-app.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { PlatformDbService } from '../src/database/platform-db.service.js';
import { TenantDbService } from '../src/database/tenant-db.service.js';
import { HealthModule } from '../src/health/health.module.js';
import { JsonLogger } from '../src/logging/json-logger.js';

const RUN = randomUUID().slice(0, 8);
const email = (name: string) => `${name}-${RUN}@auth-test.example`;
const PASSWORD = 'blue kettle forty';

// A protected endpoint that reads tenant data, to prove a session reaches
// only its own tenant.
@Controller('whoami')
class WhoAmIController {
  private readonly logger = new Logger('WhoAmI');
  constructor(private readonly tenantDb: TenantDbService) {}

  @Get()
  async whoami(@CurrentAuth() auth: AuthContext) {
    this.logger.log('reading tenant');
    const tenants = await this.tenantDb.run((trx) =>
      trx.selectFrom('tenants').select(['id', 'name']).execute(),
    );
    const users = await this.tenantDb.run((trx) =>
      trx.selectFrom('users').select('email').execute(),
    );
    return { auth, tenants, users };
  }
}

describe('Authentication (e2e)', () => {
  let app: INestApplication<App>;
  let platform: PlatformDbService;
  const logLines: string[] = [];

  const signup = (overrides: Record<string, unknown> = {}) =>
    request(app.getHttpServer())
      .post('/api/v1/auth/signup')
      .send({
        restaurantName: 'Spice Garden',
        name: 'Asha Verma',
        email: email('asha'),
        password: PASSWORD,
        ...overrides,
      });
  const login = (identifier: string, password = PASSWORD) =>
    request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier, password });
  const cookieOf = (res: request.Response) =>
    (res.headers['set-cookie'] as unknown as string[])[0].split(';')[0];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule,
        DatabaseModule,
        CacheModule,
        MailModule,
        AuthModule,
        HealthModule,
      ],
      controllers: [WhoAmIController],
    }).compile();
    app = moduleRef.createNestApplication({
      logger: new JsonLogger({ write: (l) => logLines.push(l) }),
    });
    configureApp(app);
    await initApp(app);
    platform = app.get(PlatformDbService);
  });

  afterAll(async () => {
    const users = await platform.db
      .selectFrom('users')
      .select('tenant_id')
      .where('email', 'like', `%-${RUN}@auth-test.example`)
      .execute();
    const tenantIds = [...new Set(users.map((u) => u.tenant_id))];
    if (tenantIds.length > 0) {
      await platform.db
        .deleteFrom('tenants')
        .where('id', 'in', tenantIds)
        .execute();
    }
    await platform.db
      .deleteFrom('audit_logs')
      .where('tenant_id', 'is', null)
      .where('created_at', '>', new Date(Date.now() - 3600_000))
      .execute();
    await app.close();
  });

  describe('sign-up', () => {
    let res: request.Response;
    beforeAll(async () => {
      res = await signup({
        mobile: '98765 0' + RUN.replace(/\D/g, '').padEnd(4, '1').slice(0, 4),
      });
    });

    it('creates the restaurant and its owner, and signs the owner in', () => {
      expect(res.status).toBe(201);
      expect(res.body.user).toMatchObject({
        name: 'Asha Verma',
        email: email('asha'),
        role: 'owner',
      });
      expect(res.body.tenant.name).toBe('Spice Garden');
      expect(res.body.permissions).toContain('staff.manage');
    });

    it('never returns the password or its hash', () => {
      const text = JSON.stringify(res.body);
      expect(text).not.toContain(PASSWORD);
      expect(text).not.toMatch(/password_?hash|scrypt/i);
    });

    it('stores only a hash of the password', async () => {
      const row = await platform.db
        .selectFrom('users')
        .select(['password_hash', 'tenant_id', 'role'])
        .where('email', '=', email('asha'))
        .executeTakeFirstOrThrow();
      expect(row.password_hash).toMatch(/^scrypt\$/);
      expect(row.password_hash).not.toContain(PASSWORD);
      expect(row.tenant_id).toBe(res.body.tenant.id);
    });

    it('sets a session cookie that page scripts cannot read', () => {
      const cookie = (res.headers['set-cookie'] as unknown as string[])[0];
      expect(cookie).toMatch(/^rms_session=/);
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Lax/i);
    });

    it('records the sign-up in the audit log', async () => {
      const rows = await platform.db
        .selectFrom('audit_logs')
        .select('action')
        .where('tenant_id', '=', res.body.tenant.id)
        .execute();
      expect(rows.map((r) => r.action)).toEqual(
        expect.arrayContaining(['tenant.created', 'user.registered']),
      );
    });

    it('rejects an email that is already registered, even in a different case', async () => {
      const again = await signup({ email: email('asha').toUpperCase() });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('EMAIL_TAKEN');
      expect(again.body.error.details[0].field).toBe('email');
    });

    it('rejects a weak password and an invalid email with field errors', async () => {
      const weak = await signup({ email: email('weak'), password: '12345678' });
      expect(weak.status).toBe(400);
      expect(weak.body.error.details).toEqual([
        expect.objectContaining({ field: 'password' }),
      ]);

      const bad = await signup({
        email: 'not-an-email',
        mobile: '12345',
        name: '',
      });
      expect(bad.status).toBe(400);
      const fields = bad.body.error.details.map(
        (d: { field: string }) => d.field,
      );
      expect(fields).toEqual(
        expect.arrayContaining(['email', 'mobile', 'name']),
      );
    });

    it('does not create a restaurant when sign-up fails', async () => {
      const before = await platform.db
        .selectFrom('tenants')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .executeTakeFirstOrThrow();
      await signup({ email: email('asha') });
      const after = await platform.db
        .selectFrom('tenants')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .executeTakeFirstOrThrow();
      expect(after.n).toBe(before.n);
    });
  });

  describe('sign-in', () => {
    it('signs in with email in any case, and with the mobile number', async () => {
      const byEmail = await login(email('asha').toUpperCase());
      expect(byEmail.status).toBe(200);
      expect(byEmail.body.user.email).toBe(email('asha'));

      const mobile = byEmail.body.user.mobile as string;
      const byMobile = await login(mobile.replace('+91', '0'));
      expect(byMobile.status).toBe(200);
    });

    it('gives the same error for a wrong password and an unknown account', async () => {
      const wrong = await login(email('asha'), 'wrong password here');
      const unknown = await login(email('nobody'), PASSWORD);
      const garbage = await login('not-an-account', PASSWORD);
      for (const res of [wrong, unknown, garbage]) {
        expect(res.status).toBe(401);
        expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
        expect(res.headers['set-cookie']).toBeUndefined();
      }
      expect(wrong.body.error.message).toBe(unknown.body.error.message);
    });

    it('records successful and failed sign-ins', async () => {
      const user = await platform.db
        .selectFrom('users')
        .select(['id', 'tenant_id'])
        .where('email', '=', email('asha'))
        .executeTakeFirstOrThrow();
      const rows = await platform.db
        .selectFrom('audit_logs')
        .select('action')
        .where('user_id', '=', user.id)
        .execute();
      const actions = rows.map((r) => r.action);
      expect(actions).toContain('auth.login');
      expect(actions).toContain('auth.login_failed');
    });

    it('pauses sign-in after 5 wrong passwords, even for the right password', async () => {
      await signup({ email: email('lock'), restaurantName: 'Lock Test' });
      for (let i = 0; i < 5; i++) {
        expect((await login(email('lock'), 'wrong password here')).status).toBe(
          401,
        );
      }
      const locked = await login(email('lock'));
      expect(locked.status).toBe(429);
      expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');

      // When the pause has passed, the right password works again.
      await platform.db
        .updateTable('users')
        .set({ locked_until: new Date(Date.now() - 1000) })
        .where('email', '=', email('lock'))
        .execute();
      expect((await login(email('lock'))).status).toBe(200);
    });

    it('refuses a deactivated user and a suspended restaurant', async () => {
      const off = await signup({
        email: email('off'),
        restaurantName: 'Off Test',
      });
      await platform.db
        .updateTable('users')
        .set({ status: 'deactivated' })
        .where('email', '=', email('off'))
        .execute();
      const deactivated = await login(email('off'));
      expect(deactivated.status).toBe(403);
      expect(deactivated.body.error.code).toBe('ACCOUNT_DISABLED');

      // The session from before deactivation stops working too.
      const me = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Cookie', cookieOf(off));
      expect(me.status).toBe(401);

      await platform.db
        .updateTable('users')
        .set({ status: 'active' })
        .where('email', '=', email('off'))
        .execute();
      await platform.db
        .updateTable('tenants')
        .set({ status: 'suspended' })
        .where('id', '=', off.body.tenant.id)
        .execute();
      expect((await login(email('off'))).status).toBe(403);
    });
  });

  describe('sessions and access', () => {
    it('rejects a protected endpoint without a session, in the standard format', async () => {
      const res = await request(app.getHttpServer()).get('/api/v1/auth/me');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    });

    it('rejects a made-up session cookie', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Cookie', 'rms_session=made-up-value');
      expect(res.status).toBe(401);
    });

    it('keeps public endpoints open', async () => {
      expect(
        (await request(app.getHttpServer()).get('/api/v1/health')).status,
      ).toBe(200);
    });

    it('returns the signed-in user from /auth/me', async () => {
      const cookie = cookieOf(await login(email('asha')));
      const me = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Cookie', cookie);
      expect(me.status).toBe(200);
      expect(me.body.user.email).toBe(email('asha'));
    });

    it('a session reaches only its own restaurant', async () => {
      const a = await login(email('asha'));
      const b = await signup({
        email: email('bela'),
        restaurantName: 'Bela Bistro',
        name: 'Bela Rao',
      });

      const asA = await request(app.getHttpServer())
        .get('/api/v1/whoami')
        .set('Cookie', cookieOf(a));
      const asB = await request(app.getHttpServer())
        .get('/api/v1/whoami')
        .set('Cookie', cookieOf(b));

      expect(asA.body.tenants).toEqual([
        { id: a.body.tenant.id, name: 'Spice Garden' },
      ]);
      expect(asA.body.users).toEqual([{ email: email('asha') }]);
      expect(asB.body.tenants).toEqual([
        { id: b.body.tenant.id, name: 'Bela Bistro' },
      ]);
      expect(asB.body.users).toEqual([{ email: email('bela') }]);
    });

    it('writes the tenant id and user id on log lines of a signed-in request', async () => {
      const a = await login(email('asha'));
      logLines.length = 0;
      await request(app.getHttpServer())
        .get('/api/v1/whoami')
        .set('Cookie', cookieOf(a));
      const line = logLines
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .find((l) => l.message === 'reading tenant');
      expect(line).toMatchObject({
        tenantId: a.body.tenant.id,
        userId: a.body.user.id,
      });
    });

    it('never writes passwords or session tokens to the log', async () => {
      logLines.length = 0;
      const res = await login(email('asha'));
      const token = cookieOf(res).split('=')[1];
      await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Cookie', cookieOf(res));
      const output = logLines.join('\n');
      expect(output).not.toContain(PASSWORD);
      expect(output).not.toContain(token);
    });
  });

  describe('sign-out', () => {
    it('ends this session only', async () => {
      const first = cookieOf(await login(email('asha')));
      const second = cookieOf(await login(email('asha')));

      const out = await request(app.getHttpServer())
        .post('/api/v1/auth/logout')
        .set('Cookie', first);
      expect(out.status).toBe(204);
      expect((out.headers['set-cookie'] as unknown as string[])[0]).toMatch(
        /^rms_session=;/,
      );

      const oldSession = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Cookie', first);
      const otherDevice = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Cookie', second);
      expect(oldSession.status).toBe(401);
      expect(otherDevice.status).toBe(200);
    });

    it('records the sign-out', async () => {
      const user = await platform.db
        .selectFrom('users')
        .select('id')
        .where('email', '=', email('asha'))
        .executeTakeFirstOrThrow();
      const rows = await platform.db
        .selectFrom('audit_logs')
        .select('action')
        .where('user_id', '=', user.id)
        .execute();
      expect(rows.map((r) => r.action)).toContain('auth.logout');
    });

    it('requires a session', async () => {
      expect(
        (await request(app.getHttpServer()).post('/api/v1/auth/logout')).status,
      ).toBe(401);
    });
  });

  it('ends a session that has not been used for longer than the idle limit', async () => {
    const res = await login(email('asha'));
    await platform.db
      .updateTable('sessions')
      .set({ last_seen_at: new Date(Date.now() - 8 * 24 * 3600_000) })
      .where('user_id', '=', res.body.user.id)
      .execute();
    const me = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', cookieOf(res));
    expect(me.status).toBe(401);
  });
});
