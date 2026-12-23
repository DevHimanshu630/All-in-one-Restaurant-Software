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
import { MonitoringService } from '../src/platform/monitoring.service.js';
import { PlatformSettingsService } from '../src/platform/platform-settings.service.js';
import { SETTING_SHAPES } from '../src/platform/platform.schemas.js';
import { UsageService } from '../src/platform/usage.service.js';

const RUN = randomUUID().slice(0, 8);
const STARTED = new Date();
const P = '/api/v1/platform';
const PASSWORD = 'blue kettle forty';
const teamEmail = (name: string) => `${name}-${RUN}@platform-test.example`;
const ownerEmail = (name: string) => `${name}-${RUN}@platform-rest.example`;
const mobile = () => `9${String(randomInt(100_000_000, 999_999_999))}`;

describe('Platform administrator area (e2e)', () => {
  let app: INestApplication<App>;
  let platform: PlatformDbService;
  let mail: MailService;
  let owner: Kysely<unknown>;
  const http = () => request(app.getHttpServer());
  const cookieOf = (res: request.Response) =>
    (res.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
  const as = (cookie: string) => ({
    get: (path: string) =>
      http()
        .get(P + path)
        .set('Cookie', cookie),
    post: (path: string, body: object = {}) =>
      http()
        .post(P + path)
        .set('Cookie', cookie)
        .send(body),
    put: (path: string, body: object) =>
      http()
        .put(P + path)
        .set('Cookie', cookie)
        .send(body),
    patch: (path: string, body: object) =>
      http()
        .patch(P + path)
        .set('Cookie', cookie)
        .send(body),
    delete: (path: string) =>
      http()
        .delete(P + path)
        .set('Cookie', cookie),
  });
  /** The newest email to an address, once it has been handed to the mail service. */
  const emailTo = async (to: string, after = 0) => {
    for (let i = 0; i < 50; i += 1) {
      const found = mail.outbox
        .slice(after)
        .reverse()
        .find((m) => m.to === to);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`No email to ${to}`);
  };
  const addMember = async (name: string, role: PlatformRole) => {
    const row = await platform.db
      .insertInto('platform_users')
      .values({
        name: `${name} ${RUN}`,
        email: teamEmail(name),
        role,
        status: 'active',
        password_hash: await hashPassword(PASSWORD),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  };
  const signIn = async (name: string, password = PASSWORD) => {
    const sent = mail.outbox.length;
    const first = await http()
      .post(`${P}/auth/login`)
      .send({ email: teamEmail(name), password });
    expect(first.status).toBe(200);
    expect(first.headers['set-cookie']).toBeUndefined();
    const message = await emailTo(teamEmail(name), sent);
    const code = /\b(\d{6})\b/.exec(message.subject)![1];
    const second = await http()
      .post(`${P}/auth/verify`)
      .send({ challengeId: first.body.challengeId, code });
    expect(second.status).toBe(200);
    return cookieOf(second);
  };
  const signupRestaurant = async (name: string) => {
    const number = mobile();
    const res = await http()
      .post('/api/v1/auth/signup')
      .send({
        restaurantName: `Zaika ${name} ${RUN}`,
        name: `Owner ${name}`,
        email: ownerEmail(name),
        mobile: number,
        password: PASSWORD,
      });
    expect(res.status).toBe(201);
    return {
      cookie: cookieOf(res),
      tenantId: res.body.tenant.id as string,
      name: `Zaika ${name} ${RUN}`,
      mobile: number,
    };
  };
  const auditOf = async (action: string) =>
    (
      await platform.db
        .selectFrom('platform_audit_logs')
        .selectAll()
        .where('action', '=', action)
        .orderBy('created_at', 'desc')
        .limit(20)
        .execute()
    ).filter(
      (row) =>
        JSON.stringify(row).includes(RUN) ||
        [asha.id, sunil.id, farah.id].includes(row.actor_id ?? ''),
    );

  const asha = { id: '', cookie: '' }; // owner
  const sunil = { id: '', cookie: '' }; // support
  const farah = { id: '', cookie: '' }; // finance
  let spice: Awaited<ReturnType<typeof signupRestaurant>>;
  let tandoor: Awaited<ReturnType<typeof signupRestaurant>>;
  const settingsBefore = new Map<string, unknown>();
  const templatesBefore: { key: string; subject: string; body: string }[] = [];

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
    owner = new Kysely<unknown>({
      dialect: new PostgresDialect({
        pool: new pg.Pool({
          connectionString: process.env.DATABASE_MIGRATION_URL,
          max: 1,
        }),
      }),
    });
    // A developer's own settings and wording are put back at the end.
    for (const row of await platform.db
      .selectFrom('platform_settings')
      .select(['key', 'value'])
      .execute())
      settingsBefore.set(row.key, row.value);
    templatesBefore.push(
      ...(await platform.db
        .selectFrom('platform_templates')
        .select(['key', 'subject', 'body'])
        .execute()),
    );

    asha.id = await addMember('asha', 'owner');
    sunil.id = await addMember('sunil', 'support');
    farah.id = await addMember('farah', 'finance');
    asha.cookie = await signIn('asha');
    sunil.cookie = await signIn('sunil');
    farah.cookie = await signIn('farah');
    spice = await signupRestaurant('Spice');
    tandoor = await signupRestaurant('Tandoor');
  });

  afterAll(async () => {
    const tenants = [spice?.tenantId, tandoor?.tenantId].filter(Boolean);
    const team = (
      await platform.db
        .selectFrom('platform_users')
        .select('id')
        .where('email', 'like', `%-${RUN}@platform-test.example`)
        .execute()
    ).map((row) => row.id);
    await platform.db
      .deleteFrom('announcements')
      .where('title', 'like', `%${RUN}%`)
      .execute();
    await platform.db.deleteFrom('platform_settings').execute();
    for (const [key, value] of settingsBefore)
      await platform.db
        .insertInto('platform_settings')
        .values({ key, value: JSON.stringify(value) })
        .execute();
    await platform.db.deleteFrom('platform_templates').execute();
    if (templatesBefore.length > 0)
      await platform.db
        .insertInto('platform_templates')
        .values(templatesBefore)
        .execute();
    await platform.db
      .deleteFrom('integration_events')
      .where('error', 'like', `%${RUN}%`)
      .execute();
    // Only the table's owner may remove audit entries; the API accounts cannot.
    await sql`
      delete from platform_audit_logs
      where actor_id = any(${team}::uuid[]) or restaurant_id = any(${tenants}::uuid[])
        -- The sign-in tried with an email nobody has.
        or (actor_id is null and action = 'auth.sign_in_failed' and created_at >= ${STARTED})
    `.execute(owner);
    if (team.length > 0)
      await platform.db
        .deleteFrom('platform_users')
        .where('id', 'in', team)
        .execute();
    if (tenants.length > 0)
      await platform.db
        .deleteFrom('tenants')
        .where('id', 'in', tenants)
        .execute();
    await owner.destroy();
    await app.close();
  });

  describe('who gets in', () => {
    const GETS = [
      '/auth/me',
      '/dashboard',
      '/usage',
      '/health',
      '/integrations',
      '/restaurants',
      `/restaurants/${randomUUID()}`,
      '/team',
      '/settings',
      '/templates',
      '/announcements',
      '/audit-logs',
      '/audit-logs/export',
      `/audit-logs/${randomUUID()}`,
    ];
    const WRITES: ['post' | 'put' | 'patch' | 'delete', string][] = [
      ['post', '/auth/logout'],
      ['post', '/usage/refresh'],
      ['post', `/restaurants/${randomUUID()}/activate`],
      ['post', `/restaurants/${randomUUID()}/suspend`],
      ['post', '/team'],
      ['patch', `/team/${randomUUID()}`],
      ['post', `/team/${randomUUID()}/deactivate`],
      ['post', `/team/${randomUUID()}/reactivate`],
      ['post', `/team/${randomUUID()}/send-link`],
      ['put', '/settings/support'],
      ['put', '/templates/account_suspended'],
      ['delete', '/templates/account_suspended'],
      ['post', '/announcements'],
      ['put', `/announcements/${randomUUID()}`],
      ['post', `/announcements/${randomUUID()}/cancel`],
    ];

    it('asks everyone who is not signed in to sign in', async () => {
      for (const path of GETS)
        expect([path, (await http().get(P + path)).status]).toEqual([
          path,
          401,
        ]);
      for (const [method, path] of WRITES)
        expect([
          path,
          (
            await http()
              [method](P + path)
              .send({})
          ).status,
        ]).toEqual([path, 401]);
    });

    it('refuses a restaurant owner on every platform endpoint', async () => {
      for (const path of GETS) {
        const res = await http()
          .get(P + path)
          .set('Cookie', spice.cookie);
        expect([path, res.status, res.body.error?.code]).toEqual([
          path,
          403,
          'FORBIDDEN',
        ]);
      }
      for (const [method, path] of WRITES) {
        const res = await http()
          [method](P + path)
          .set('Cookie', spice.cookie)
          .send({ reason: 'Trying my luck', name: 'X Y', role: 'owner' });
        expect([path, res.status]).toEqual([path, 403]);
      }
    });

    it('does not let a platform session stand in for a restaurant one', async () => {
      expect(
        (await http().get('/api/v1/auth/me').set('Cookie', asha.cookie)).status,
      ).toBe(401);
      // Nor the restaurant cookie's value under the platform cookie's name.
      const forged = `rms_platform_session=${spice.cookie.split('=')[1]}`;
      expect(
        (await http().get(`${P}/dashboard`).set('Cookie', forged)).status,
      ).toBe(401);
    });

    it('tells a platform user who they are and what they may do', async () => {
      const res = await as(sunil.cookie).get('/auth/me');
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        role: 'support',
        email: teamEmail('sunil'),
      });
      expect(res.body.permissions).toContain('restaurants.suspend');
      expect(res.body.permissions).not.toContain('team.manage');
    });
  });

  describe('sign-in in two steps', () => {
    it('gives the same answer for an unknown email and a wrong password', async () => {
      const unknown = await http()
        .post(`${P}/auth/login`)
        .send({ email: teamEmail('nobody'), password: PASSWORD });
      const wrong = await http()
        .post(`${P}/auth/login`)
        .send({ email: teamEmail('farah'), password: 'not the password' });
      expect(unknown.status).toBe(401);
      expect(wrong.status).toBe(401);
      expect(unknown.body.error.message).toBe(wrong.body.error.message);
      await platform.db
        .updateTable('platform_users')
        .set({ failed_login_count: 0 })
        .where('id', '=', farah.id)
        .execute();
    });

    it('does not sign in with the password alone, and a wrong code is refused', async () => {
      const first = await http()
        .post(`${P}/auth/login`)
        .send({ email: teamEmail('farah'), password: PASSWORD });
      expect(first.status).toBe(200);
      expect(first.headers['set-cookie']).toBeUndefined();
      const wrong = await http()
        .post(`${P}/auth/verify`)
        .send({ challengeId: first.body.challengeId, code: '000000' });
      // One in a million: the code really is 000000.
      if (wrong.status !== 200) {
        expect(wrong.status).toBe(401);
        expect(wrong.body.error.code).toBe('WRONG_CODE');
        expect(wrong.headers['set-cookie']).toBeUndefined();
      }
    });

    it('uses a code once, and cancels it after five wrong guesses', async () => {
      const sent = mail.outbox.length;
      const first = await http()
        .post(`${P}/auth/login`)
        .send({ email: teamEmail('farah'), password: PASSWORD });
      const code = /\b(\d{6})\b/.exec(
        (await emailTo(teamEmail('farah'), sent)).subject,
      )![1];
      const verify = (value: string) =>
        http()
          .post(`${P}/auth/verify`)
          .send({ challengeId: first.body.challengeId, code: value });
      expect((await verify(code)).status).toBe(200);
      expect((await verify(code)).body.error.code).toBe('CODE_EXPIRED');

      const again = await http()
        .post(`${P}/auth/login`)
        .send({ email: teamEmail('farah'), password: PASSWORD });
      const right = /\b(\d{6})\b/.exec(
        (await emailTo(teamEmail('farah'), sent + 1)).subject,
      )![1];
      const guess = right === '111111' ? '222222' : '111111';
      const codes = [];
      for (let i = 0; i < 5; i += 1)
        codes.push(
          (
            await http()
              .post(`${P}/auth/verify`)
              .send({ challengeId: again.body.challengeId, code: guess })
          ).body.error.code,
        );
      expect(codes).toEqual([
        'WRONG_CODE',
        'WRONG_CODE',
        'WRONG_CODE',
        'WRONG_CODE',
        'CODE_EXPIRED',
      ]);
      const late = await http()
        .post(`${P}/auth/verify`)
        .send({ challengeId: again.body.challengeId, code: right });
      expect(late.body.error.code).toBe('CODE_EXPIRED');
    });

    it('signs out', async () => {
      const cookie = await signIn('farah');
      expect((await as(cookie).post('/auth/logout')).status).toBe(204);
      expect((await as(cookie).get('/auth/me')).status).toBe(401);
    });
  });

  describe('roles', () => {
    it('lets each role do only what it is for', async () => {
      const cases: [string, string, 'get' | 'post' | 'put', string, number][] =
        [
          ['support', sunil.cookie, 'get', '/team', 403],
          ['support', sunil.cookie, 'get', '/audit-logs', 403],
          ['support', sunil.cookie, 'put', '/settings/support', 403],
          ['support', sunil.cookie, 'get', '/settings', 200],
          ['support', sunil.cookie, 'get', '/restaurants', 200],
          ['support', sunil.cookie, 'get', '/announcements', 200],
          ['support', sunil.cookie, 'get', '/health', 200],
          ['finance', farah.cookie, 'get', '/restaurants', 200],
          ['finance', farah.cookie, 'get', '/usage', 200],
          ['finance', farah.cookie, 'get', '/dashboard', 200],
          ['finance', farah.cookie, 'get', '/health', 403],
          ['finance', farah.cookie, 'get', '/announcements', 403],
          [
            'finance',
            farah.cookie,
            'post',
            `/restaurants/${spice.tenantId}/suspend`,
            403,
          ],
          [
            'finance',
            farah.cookie,
            'post',
            `/restaurants/${spice.tenantId}/activate`,
            403,
          ],
          ['owner', asha.cookie, 'get', '/team', 200],
          ['owner', asha.cookie, 'get', '/audit-logs', 200],
        ];
      farah.cookie = await signIn('farah');
      for (const [role, cookie, method, path, status] of cases) {
        const sent = role === 'finance' ? farah.cookie : cookie;
        const res = await as(sent)[method](path, { reason: 'Not allowed to' });
        expect([role, path, res.status]).toEqual([role, path, status]);
      }
    });
  });

  describe('the team', () => {
    let meera = '';

    it('invites someone, who chooses a password from the emailed link and signs in', async () => {
      const sent = mail.outbox.length;
      const invited = await as(asha.cookie).post('/team', {
        name: `Meera ${RUN}`,
        email: teamEmail('MEERA').toUpperCase(),
        role: 'support',
      });
      expect(invited.status).toBe(201);
      expect(invited.body).toMatchObject({
        status: 'invited',
        role: 'support',
        email: teamEmail('meera'),
      });
      meera = invited.body.id;

      const message = await emailTo(teamEmail('meera'), sent);
      const token = /set-password\?token=([\w-]+)/.exec(message.text)![1];
      const check = await http()
        .post(`${P}/auth/set-password/check`)
        .send({ token });
      expect(check.body).toEqual({
        name: `Meera ${RUN}`,
        email: teamEmail('meera'),
      });

      const weak = await http()
        .post(`${P}/auth/set-password`)
        .send({ token, password: 'password' });
      expect(weak.status).toBe(400);
      expect(
        (
          await http()
            .post(`${P}/auth/set-password`)
            .send({ token, password: PASSWORD })
        ).status,
      ).toBe(204);
      // The link works once.
      expect(
        (
          await http()
            .post(`${P}/auth/set-password`)
            .send({ token, password: PASSWORD })
        ).status,
      ).toBe(400);

      const cookie = await signIn('meera');
      expect((await as(cookie).get('/auth/me')).body.role).toBe('support');
      expect((await auditOf('team.invited'))[0]).toMatchObject({
        actor_id: asha.id,
        new_values: { email: teamEmail('meera'), role: 'support' },
      });
      expect((await auditOf('team.invitation_accepted')).length).toBe(1);
    });

    it('refuses a second account with the same email', async () => {
      const res = await as(asha.cookie).post('/team', {
        name: 'Meera Again',
        email: teamEmail('meera'),
        role: 'finance',
      });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('EMAIL_TAKEN');
    });

    it('changes a role and writes down the old and the new one', async () => {
      const res = await as(asha.cookie).patch(`/team/${meera}`, {
        role: 'finance',
      });
      expect(res.status).toBe(200);
      expect(res.body.role).toBe('finance');
      expect((await auditOf('team.role_changed'))[0]).toMatchObject({
        old_values: { role: 'support' },
        new_values: { role: 'finance' },
      });
    });

    it('stops a deactivated person at once, also in a session they had open', async () => {
      const cookie = await signIn('meera');
      expect((await as(cookie).get('/dashboard')).status).toBe(200);
      const res = await as(asha.cookie).post(`/team/${meera}/deactivate`);
      expect(res.body.status).toBe('deactivated');
      expect((await as(cookie).get('/dashboard')).status).toBe(401);
      const login = await http()
        .post(`${P}/auth/login`)
        .send({ email: teamEmail('meera'), password: PASSWORD });
      expect(login.status).toBe(403);
      expect(login.body.error.code).toBe('ACCOUNT_DISABLED');
      expect((await auditOf('team.deactivated')).length).toBe(1);

      expect(
        (await as(asha.cookie).post(`/team/${meera}/reactivate`)).body.status,
      ).toBe('active');
      await signIn('meera');
    });

    it('always keeps an owner who can sign in', async () => {
      // Make Asha the only active owner for the length of this test.
      const others = await platform.db
        .updateTable('platform_users')
        .set({ status: 'deactivated' })
        .where('role', '=', 'owner')
        .where('status', '=', 'active')
        .where('id', '!=', asha.id)
        .returning('id')
        .execute();
      try {
        const self = await as(asha.cookie).post(`/team/${asha.id}/deactivate`);
        expect(self.body.error.code).toBe('CANNOT_DEACTIVATE_SELF');
        const demote = await as(asha.cookie).patch(`/team/${asha.id}`, {
          role: 'support',
        });
        expect(demote.status).toBe(409);
        expect(demote.body.error.code).toBe('LAST_OWNER');

        // With a second owner, the first can be deactivated by the second.
        await as(asha.cookie).patch(`/team/${meera}`, { role: 'owner' });
        const meeraCookie = await signIn('meera');
        expect(
          (await as(meeraCookie).post(`/team/${asha.id}/deactivate`)).body
            .status,
        ).toBe('deactivated');
        const last = await as(meeraCookie).patch(`/team/${meera}`, {
          role: 'finance',
        });
        expect(last.body.error.code).toBe('LAST_OWNER');
        await as(meeraCookie).post(`/team/${asha.id}/reactivate`);
        asha.cookie = await signIn('asha');
        await as(asha.cookie).patch(`/team/${meera}`, { role: 'finance' });
      } finally {
        if (others.length > 0)
          await platform.db
            .updateTable('platform_users')
            .set({ status: 'active' })
            .where(
              'id',
              'in',
              others.map((o) => o.id),
            )
            .execute();
      }
    });
  });

  describe('restaurants', () => {
    it('lists them with pages, and finds one by name, owner email or owner mobile', async () => {
      const all = await as(farah.cookie).get('/restaurants?pageSize=1');
      expect(all.status).toBe(200);
      expect(all.body.meta.total).toBeGreaterThanOrEqual(2);
      expect(all.body.data).toHaveLength(1);

      for (const q of [`spice ${RUN}`, ownerEmail('spice'), spice.mobile]) {
        const res = await as(farah.cookie).get('/restaurants').query({ q });
        expect([q, res.body.data.map((r: { id: string }) => r.id)]).toEqual([
          q,
          [spice.tenantId],
        ]);
      }
      const row = (await as(farah.cookie).get('/restaurants').query({ q: RUN }))
        .body.data[0];
      expect(Object.keys(row).sort()).toEqual([
        'city',
        'id',
        'name',
        'outlets',
        'owner',
        'plan',
        'setupFinished',
        'signedUpAt',
        'status',
        'subscription',
      ]);
      const sorted = await as(farah.cookie)
        .get('/restaurants')
        .query({ q: RUN, sort: 'name:asc' });
      expect(sorted.body.data.map((r: { name: string }) => r.name)).toEqual([
        spice.name,
        tandoor.name,
      ]);
      expect(
        (await as(farah.cookie).get('/restaurants?sort=secret:asc')).status,
      ).toBe(400);
    });

    it('opens one restaurant, writes that down, and shows no business data', async () => {
      const before = (await auditOf('restaurant.viewed')).length;
      const res = await as(sunil.cookie).get(`/restaurants/${spice.tenantId}`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        name: spice.name,
        status: 'active',
        owner: { email: ownerEmail('spice') },
        usage: { activeStaff: 1 },
      });
      const text = JSON.stringify(res.body);
      for (const word of ['password', 'bill_', 'customer', 'order_', 'amount'])
        expect(text).not.toContain(word);
      const entries = await auditOf('restaurant.viewed');
      expect(entries.length).toBe(before + 1);
      expect(entries[0]).toMatchObject({
        actor_id: sunil.id,
        restaurant_id: spice.tenantId,
        restaurant_name: spice.name,
      });
      expect(
        (await as(sunil.cookie).get(`/restaurants/${randomUUID()}`)).status,
      ).toBe(404);
    });

    it('needs a reason to suspend', async () => {
      const res = await as(sunil.cookie).post(
        `/restaurants/${spice.tenantId}/suspend`,
        { reason: ' ' },
      );
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].field).toBe('reason');
    });

    it('suspends: blocks the restaurant at once, keeps its data, leaves others alone', async () => {
      await as(asha.cookie).put('/settings/support', {
        email: `help-${RUN}@rms.example`,
        phone: '',
      });
      const rowsBefore = await platform.db
        .selectFrom('users')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('tenant_id', '=', spice.tenantId)
        .executeTakeFirstOrThrow();
      const sent = mail.outbox.length;
      const reason = `Payment dispute ${RUN}`;
      const res = await as(sunil.cookie).post(
        `/restaurants/${spice.tenantId}/suspend`,
        { reason },
      );
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ changed: true, status: 'suspended' });

      // A session from before the suspension no longer works…
      expect(
        (await http().get('/api/v1/auth/me').set('Cookie', spice.cookie))
          .status,
      ).toBe(401);
      // …and a new sign-in is refused with a clear message.
      const login = await http()
        .post('/api/v1/auth/login')
        .send({ identifier: ownerEmail('spice'), password: PASSWORD });
      expect(login.status).toBe(403);
      expect(login.body.error.code).toBe('RESTAURANT_SUSPENDED');
      expect(login.body.error.message).toContain(`help-${RUN}@rms.example`);
      // Someone who does not know the password learns nothing.
      const guess = await http()
        .post('/api/v1/auth/login')
        .send({ identifier: ownerEmail('spice'), password: 'wrong password' });
      expect(guess.body.error.code).toBe('INVALID_CREDENTIALS');

      expect(
        (await http().get('/api/v1/auth/me').set('Cookie', tandoor.cookie))
          .status,
      ).toBe(200);
      const rowsAfter = await platform.db
        .selectFrom('users')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('tenant_id', '=', spice.tenantId)
        .executeTakeFirstOrThrow();
      expect(rowsAfter.n).toBe(rowsBefore.n);

      const message = await emailTo(ownerEmail('spice'), sent);
      expect(message.subject).toContain(spice.name);
      expect(message.text).toContain(reason);
      expect(message.text).toContain(`help-${RUN}@rms.example`);

      expect((await auditOf('restaurant.suspended'))[0]).toMatchObject({
        actor_id: sunil.id,
        restaurant_id: spice.tenantId,
        note: reason,
      });
      const detail = await as(sunil.cookie).get(
        `/restaurants/${spice.tenantId}`,
      );
      expect(detail.body).toMatchObject({
        status: 'suspended',
        suspensionReason: reason,
      });
    });

    it('says so, and changes nothing, when it is already suspended', async () => {
      const before = (await auditOf('restaurant.suspended')).length;
      const res = await as(sunil.cookie).post(
        `/restaurants/${spice.tenantId}/suspend`,
        { reason: 'Second time' },
      );
      expect(res.body).toMatchObject({
        changed: false,
        message: 'This restaurant is already suspended.',
      });
      expect((await auditOf('restaurant.suspended')).length).toBe(before);
    });

    it('the dashboard and the list count the same restaurants', async () => {
      const dashboard = (await as(farah.cookie).get('/dashboard')).body;
      const count = async (query: object) =>
        (
          await as(farah.cookie)
            .get('/restaurants')
            .query({ pageSize: 1, ...query })
        ).body.meta.total;
      expect(dashboard.restaurants.total).toBe(await count({}));
      expect(dashboard.restaurants.suspended).toBe(
        await count({ status: 'suspended' }),
      );
      expect(dashboard.restaurants.active).toBe(
        await count({ status: 'active' }),
      );
      expect(dashboard.restaurants.newLast7Days).toBe(
        await count({ newWithinDays: 7 }),
      );
      expect(dashboard.restaurants.inactive).toBe(
        await count({ inactive: 'yes' }),
      );
      expect(dashboard.suspended.map((s: { id: string }) => s.id)).toContain(
        spice.tenantId,
      );
      expect(JSON.stringify(dashboard)).not.toMatch(/amount|customer|paise/i);
    });

    it('activates: the restaurant works again with everything in place', async () => {
      const sent = mail.outbox.length;
      const res = await as(sunil.cookie).post(
        `/restaurants/${spice.tenantId}/activate`,
        { note: `Dispute settled ${RUN}` },
      );
      expect(res.body).toMatchObject({ changed: true, status: 'active' });
      const login = await http()
        .post('/api/v1/auth/login')
        .send({ identifier: ownerEmail('spice'), password: PASSWORD });
      expect(login.status).toBe(200);
      spice.cookie = cookieOf(login);
      const me = await http()
        .get('/api/v1/auth/me')
        .set('Cookie', spice.cookie);
      expect(me.body.tenant.name).toBe(spice.name);
      expect((await emailTo(ownerEmail('spice'), sent)).subject).toContain(
        'active again',
      );
      expect((await auditOf('restaurant.activated'))[0]).toMatchObject({
        actor_id: sunil.id,
        note: `Dispute settled ${RUN}`,
        old_values: { status: 'suspended' },
      });

      const again = await as(sunil.cookie).post(
        `/restaurants/${spice.tenantId}/activate`,
      );
      expect(again.body).toEqual({
        changed: false,
        message: 'This restaurant is already active.',
        status: 'active',
      });
    });
  });

  describe('settings', () => {
    it('refuses values that cannot be right', async () => {
      const cases: [string, object, string][] = [
        ['subscription', { trialDays: -1, graceDays: 7 }, 'trialDays'],
        ['subscription', { trialDays: 14, graceDays: 2.5 }, 'graceDays'],
        ['billing', { gstin: '27ABCDE1234F1Z9' }, 'gstin'],
        ['support', { email: 'not-an-email' }, 'email'],
      ];
      for (const [key, body, field] of cases) {
        const res = await as(asha.cookie).put(`/settings/${key}`, body);
        expect([key, res.status, res.body.error?.details?.[0]?.field]).toEqual([
          key,
          400,
          field,
        ]);
      }
      expect((await as(asha.cookie).put('/settings/secrets', {})).status).toBe(
        400,
      );
    });

    it('uses a change without a restart and writes down the old and new value', async () => {
      const before = (await as(asha.cookie).get('/settings')).body.subscription;
      const res = await as(asha.cookie).put('/settings/subscription', {
        trialDays: 21,
        graceDays: 5,
      });
      expect(res.body).toMatchObject({ trialDays: 21, graceDays: 5 });
      expect(
        (await as(sunil.cookie).get('/settings')).body.subscription,
      ).toMatchObject({ trialDays: 21, graceDays: 5 });
      const status = await http().get('/api/v1/platform-status');
      expect(status.body.support.email).toBe(`help-${RUN}@rms.example`);
      const entry = (await auditOf('settings.changed')).find(
        (row) => row.target === 'subscription',
      );
      expect(entry).toMatchObject({
        actor_id: asha.id,
        old_values: before,
        new_values: expect.objectContaining({ trialDays: 21, graceDays: 5 }),
      });
    });
  });

  describe('maintenance mode', () => {
    it('closes the restaurant side with the message, and leaves health and the platform area open', async () => {
      // A second API with the switch on in memory only, so a developer's own
      // server on the same database is not put into maintenance.
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PlatformSettingsService)
        .useValue({
          get: (key: keyof typeof SETTING_SHAPES) =>
            Promise.resolve(
              key === 'maintenance'
                ? { on: true, message: 'Back at 3 am.' }
                : SETTING_SHAPES[key].parse({}),
            ),
          all: () =>
            Promise.resolve({
              maintenance: { on: true, message: 'Back at 3 am.' },
              support: { email: '', phone: '' },
            }),
        })
        .compile();
      const closed = moduleRef.createNestApplication<INestApplication<App>>({
        logger: new JsonLogger({ write: () => undefined }),
      });
      configureApp(closed);
      await initApp(closed);
      const call = () => request(closed.getHttpServer());
      try {
        const me = await call()
          .get('/api/v1/auth/me')
          .set('Cookie', tandoor.cookie);
        expect(me.status).toBe(503);
        expect(me.body.error).toMatchObject({
          code: 'MAINTENANCE',
          message: 'Back at 3 am.',
        });
        const login = await call()
          .post('/api/v1/auth/login')
          .send({ identifier: ownerEmail('tandoor'), password: PASSWORD });
        expect(login.status).toBe(503);
        expect((await call().get('/api/v1/health')).status).toBe(200);
        expect((await call().get('/api/v1/health/live')).status).toBe(200);
        expect(
          (await call().get('/api/v1/platform-status')).body.maintenance,
        ).toEqual({
          on: true,
          message: 'Back at 3 am.',
        });
        expect(
          (await call().get(`${P}/dashboard`).set('Cookie', asha.cookie))
            .status,
        ).toBe(200);
      } finally {
        await closed.close();
      }
    });
  });

  describe('automatic messages', () => {
    it('refuses unknown, unclosed and missing placeholders', async () => {
      const save = (subject: string, body: string) =>
        as(sunil.cookie).put('/templates/account_suspended', { subject, body });
      const unknown = await save(
        'Hello',
        'Dear {{ownerName}}, {{restaurantName}} {{reason}} {{planName}}',
      );
      expect(unknown.status).toBe(400);
      expect(unknown.body.error.details[0].message).toContain('{{planName}}');
      const open = await save(
        'Hello',
        '{{restaurantName}} is suspended: {{reason}} {{ownerName',
      );
      expect(open.status).toBe(400);
      const missing = await save('Hello', '{{restaurantName}} is suspended.');
      expect(missing.status).toBe(400);
      expect(missing.body.error.details[0].message).toContain('{{reason}}');
    });

    it('sends the changed wording, and can go back to the built-in one', async () => {
      const saved = await as(sunil.cookie).put('/templates/account_suspended', {
        subject: `Account paused ${RUN}: {{restaurantName}}`,
        body: 'Namaste {{ownerName}},\n\n{{restaurantName}} is paused because: {{reason}}',
      });
      expect(saved.status).toBe(200);
      expect(saved.body.customised).toBe(true);
      const sent = mail.outbox.length;
      await as(sunil.cookie).post(`/restaurants/${tandoor.tenantId}/suspend`, {
        reason: 'Testing wording',
      });
      const message = await emailTo(ownerEmail('tandoor'), sent);
      expect(message.subject).toBe(`Account paused ${RUN}: ${tandoor.name}`);
      expect(message.text).toContain('Namaste Owner Tandoor,');
      expect(message.text).toContain('is paused because: Testing wording');
      await as(sunil.cookie).post(`/restaurants/${tandoor.tenantId}/activate`);
      tandoor.cookie = cookieOf(
        await http()
          .post('/api/v1/auth/login')
          .send({ identifier: ownerEmail('tandoor'), password: PASSWORD }),
      );

      const reset = await as(sunil.cookie).delete(
        '/templates/account_suspended',
      );
      expect(reset.body.customised).toBe(false);
      expect(reset.body.subject).toContain('is suspended');
      expect((await auditOf('template.changed')).length).toBe(1);
      expect((await auditOf('template.reset')).length).toBe(1);
    });
  });

  describe('announcements', () => {
    const soon = (minutes: number) =>
      new Date(Date.now() + minutes * 60_000).toISOString();
    const seenBy = async (cookie: string) =>
      (
        (await http().get('/api/v1/announcements').set('Cookie', cookie)).body
          .data as {
          title: string;
        }[]
      )
        .map((a) => a.title)
        .filter((title) => title.includes(RUN));
    let toAll = '';
    let toSpice = '';

    it('shows an announcement only to its audience and only in its time', async () => {
      const all = await as(sunil.cookie).post('/announcements', {
        title: `Maintenance tonight ${RUN}`,
        body: 'RMS will be unavailable from 2 am to 3 am.',
        level: 'warning',
        startsAt: soon(-5),
        endsAt: soon(60),
      });
      expect(all.status).toBe(201);
      expect(all.body.state).toBe('live');
      toAll = all.body.id;
      const one = await as(sunil.cookie).post('/announcements', {
        title: `Only for Spice ${RUN}`,
        body: 'Your new outlet is ready.',
        audience: 'selected',
        restaurantIds: [spice.tenantId],
        startsAt: soon(-5),
        endsAt: soon(60),
      });
      expect(one.body.restaurants).toEqual([
        { id: spice.tenantId, name: spice.name },
      ]);
      toSpice = one.body.id;
      const later = await as(sunil.cookie).post('/announcements', {
        title: `Next week ${RUN}`,
        body: 'A new report is coming.',
        startsAt: soon(60),
        endsAt: soon(120),
      });
      expect(later.body.state).toBe('scheduled');

      expect((await seenBy(spice.cookie)).sort()).toEqual([
        `Maintenance tonight ${RUN}`,
        `Only for Spice ${RUN}`,
      ]);
      expect(await seenBy(tandoor.cookie)).toEqual([
        `Maintenance tonight ${RUN}`,
      ]);
      expect((await http().get('/api/v1/announcements')).status).toBe(401);
    });

    it('checks what is written', async () => {
      const backwards = await as(sunil.cookie).post('/announcements', {
        title: `Backwards ${RUN}`,
        body: 'Ends before it starts.',
        startsAt: soon(60),
        endsAt: soon(30),
      });
      expect(backwards.status).toBe(400);
      const nobody = await as(sunil.cookie).post('/announcements', {
        title: `Nobody ${RUN}`,
        body: 'Selected, but no one chosen.',
        audience: 'selected',
        startsAt: soon(0),
        endsAt: soon(30),
      });
      expect(nobody.status).toBe(400);
    });

    it('changes one that is running, and takes one down', async () => {
      const changed = await as(sunil.cookie).put(`/announcements/${toSpice}`, {
        title: `For both ${RUN}`,
        body: 'Your new outlet is ready.',
        audience: 'selected',
        restaurantIds: [spice.tenantId, tandoor.tenantId],
        startsAt: soon(-5),
        endsAt: soon(60),
      });
      expect(changed.status).toBe(200);
      expect(await seenBy(tandoor.cookie)).toContain(`For both ${RUN}`);

      const cancelled = await as(sunil.cookie).post(
        `/announcements/${toAll}/cancel`,
      );
      expect(cancelled.body.state).toBe('cancelled');
      expect(await seenBy(spice.cookie)).toEqual([`For both ${RUN}`]);
      const again = await as(sunil.cookie).post(
        `/announcements/${toAll}/cancel`,
      );
      expect(again.status).toBe(409);
      expect((await auditOf('announcement.created')).length).toBe(3);
      expect((await auditOf('announcement.changed')).length).toBe(1);
      expect((await auditOf('announcement.cancelled')).length).toBe(1);
    });

    it('cannot be written or changed by a restaurant through the database either', async () => {
      const appDb = new Kysely<unknown>({
        dialect: new PostgresDialect({
          pool: new pg.Pool({
            connectionString: process.env.DATABASE_URL,
            max: 1,
          }),
        }),
      });
      try {
        await expect(
          sql`update announcements set title = 'Mine now' where id = ${toSpice}`.execute(
            appDb,
          ),
        ).rejects.toThrow(/permission denied/);
        await expect(
          sql`select * from platform_users`.execute(appDb),
        ).rejects.toThrow(/permission denied/);
        await expect(
          sql`select * from platform_audit_logs`.execute(appDb),
        ).rejects.toThrow(/permission denied/);
      } finally {
        await appDb.destroy();
      }
    });
  });

  describe('usage', () => {
    it('counts match the restaurant’s real data, and working it out twice doubles nothing', async () => {
      const usage = app.get(UsageService);
      const first = await as(farah.cookie).post('/usage/refresh');
      expect(first.status).toBe(200);
      await usage.refresh();
      const report = (await as(farah.cookie).get('/usage?days=7')).body;
      const row = report.restaurants.find(
        (r: { id: string }) => r.id === spice.tenantId,
      );
      const real = await sql<{
        outlets: number;
        bills: number;
        orders: number;
      }>`
        select
          (select count(*)::int from outlets where tenant_id = ${spice.tenantId} and status = 'active') as outlets,
          (select count(*)::int from bills where tenant_id = ${spice.tenantId}) as bills,
          (select count(*)::int from orders where tenant_id = ${spice.tenantId}) as orders
      `.execute(platform.db);
      expect(row).toMatchObject({
        name: spice.name,
        outlets: real.rows[0].outlets,
        bills: real.rows[0].bills,
        orders: real.rows[0].orders,
        peakUsers: 1,
        inactive: false,
      });
      expect(row.lastActiveOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Object.keys(row).sort()).toEqual([
        'bills',
        'id',
        'inactive',
        'lastActiveOn',
        'name',
        'orders',
        'outlets',
        'peakUsers',
        'status',
      ]);
      const days = await platform.db
        .selectFrom('tenant_usage_daily')
        .select(['day', 'active_users'])
        .where('tenant_id', '=', spice.tenantId)
        .execute();
      expect(days.length).toBeLessThanOrEqual(2);
      expect(report.totals.at(-1).activeRestaurants).toBeGreaterThanOrEqual(2);
    });

    it('a restaurant cannot read another’s usage rows', async () => {
      const appDb = new Kysely<unknown>({
        dialect: new PostgresDialect({
          pool: new pg.Pool({
            connectionString: process.env.DATABASE_URL,
            max: 1,
          }),
        }),
      });
      try {
        const rows = await appDb.transaction().execute(async (trx) => {
          await sql`select set_config('app.tenant_id', ${tandoor.tenantId}, true)`.execute(
            trx,
          );
          return sql<{
            tenant_id: string;
          }>`select tenant_id from tenant_usage_daily`.execute(trx);
        });
        expect(new Set(rows.rows.map((r) => r.tenant_id))).toEqual(
          new Set([tandoor.tenantId]),
        );
      } finally {
        await appDb.destroy();
      }
    });
  });

  describe('audit log', () => {
    it('finds entries by action, person, restaurant and day', async () => {
      const byAction = await as(asha.cookie).get('/audit-logs').query({
        action: 'restaurant.suspended',
        restaurantId: spice.tenantId,
      });
      expect(byAction.status).toBe(200);
      expect(byAction.body.data).toHaveLength(1);
      expect(byAction.body.data[0]).toMatchObject({
        action: 'restaurant.suspended',
        actor: { id: sunil.id },
        restaurant: { id: spice.tenantId, name: spice.name },
        note: `Payment dispute ${RUN}`,
      });
      const one = await as(asha.cookie).get(
        `/audit-logs/${byAction.body.data[0].id}`,
      );
      expect(one.body.after).toMatchObject({ status: 'suspended' });

      const byPerson = await as(asha.cookie)
        .get('/audit-logs')
        .query({ actorId: sunil.id, area: 'restaurant', pageSize: 100 });
      expect(
        byPerson.body.data.every(
          (e: { action: string; actor: { id: string } }) =>
            e.actor.id === sunil.id && e.action.startsWith('restaurant.'),
        ),
      ).toBe(true);
      const future = await as(asha.cookie)
        .get('/audit-logs')
        .query({ actorId: sunil.id, from: '2099-01-01' });
      expect(future.body.meta.total).toBe(0);
    });

    it('cannot be changed or removed, through the API or with the API’s database accounts', async () => {
      const id = (await auditOf('restaurant.suspended'))[0].id;
      for (const method of ['put', 'patch', 'delete'] as const)
        expect(
          (await as(asha.cookie)[method](`/audit-logs/${id}`, {})).status,
        ).toBe(404);
      await expect(
        sql`update platform_audit_logs set note = 'Nothing happened' where id = ${id}`.execute(
          platform.db,
        ),
      ).rejects.toThrow(/permission denied/);
      await expect(
        sql`delete from platform_audit_logs where id = ${id}`.execute(
          platform.db,
        ),
      ).rejects.toThrow(/permission denied/);
    });

    it('never holds a password, a code or a token', async () => {
      const rows = await platform.db
        .selectFrom('platform_audit_logs')
        .selectAll()
        .where('actor_id', 'in', [asha.id, sunil.id, farah.id])
        .execute();
      expect(rows.length).toBeGreaterThan(20);
      const text = JSON.stringify(rows);
      expect(text).not.toContain(PASSWORD);
      expect(text).not.toMatch(/password_hash|token_hash|"code"/);
    });

    it('exports as CSV, and the export is itself written down', async () => {
      const res = await as(asha.cookie)
        .get('/audit-logs/export')
        .query({ restaurantId: spice.tenantId });
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('text/csv');
      expect(res.headers['content-disposition']).toContain('attachment');
      const lines = res.text.trim().split('\r\n');
      expect(lines[0]).toContain('Time (UTC),Who,Action');
      expect(res.text).toContain('restaurant.suspended');
      expect(res.text).toContain(spice.name);
      expect((await auditOf('audit.exported'))[0]).toMatchObject({
        actor_id: asha.id,
        new_values: { rows: lines.length - 1 },
      });
    });
  });

  describe('health', () => {
    it('answers liveness and readiness without sign-in, with nothing internal in the reply', async () => {
      const live = await http().get('/api/v1/health/live');
      expect(live.status).toBe(200);
      expect(live.body).toEqual({ status: 'ok' });
      const ready = await http().get('/api/v1/health/ready');
      expect(ready.status).toBe(200);
      expect(ready.body.checks).toEqual({ database: 'up', redis: 'up' });
      expect(JSON.stringify(ready.body)).not.toMatch(
        /postgres|redis:\/\/|version/i,
      );
    });

    it('shows the application, the jobs and a job that just failed', async () => {
      const monitoring = app.get(MonitoringService);
      const before = await platform.db
        .selectFrom('job_status')
        .selectAll()
        .where('name', '=', 'usage')
        .executeTakeFirst();
      try {
        await monitoring.job(
          'usage',
          false,
          new Error(`Could not count ${RUN}`),
        );
        const res = await as(sunil.cookie).get('/health');
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
          status: 'problem',
          api: { state: 'up', environment: 'test' },
          database: { state: 'up' },
          redis: { state: 'up' },
        });
        expect(
          res.body.jobs.find((j: { name: string }) => j.name === 'usage'),
        ).toMatchObject({
          state: 'failed',
          lastError: `Could not count ${RUN}`,
        });
        expect(res.body.queues.map((q: { name: string }) => q.name)).toEqual([
          'stock_deductions',
          'recipe_costs',
        ]);
        await monitoring.job('usage', true);
        const after = await as(sunil.cookie).get('/health');
        expect(
          after.body.jobs.find((j: { name: string }) => j.name === 'usage')
            .state,
        ).toBe('ok');
      } finally {
        if (before)
          await platform.db
            .updateTable('job_status')
            .set({
              last_ok_at: before.last_ok_at,
              last_failed_at: before.last_failed_at,
              last_error: before.last_error,
            })
            .where('name', '=', 'usage')
            .execute();
        else
          await platform.db
            .deleteFrom('job_status')
            .where('name', '=', 'usage')
            .execute();
      }
    });

    it('lists each outside service, shows a failed call, and hides addresses and secrets', async () => {
      const monitoring = app.get(MonitoringService);
      await monitoring.integration('storage', false, {
        error: new Error(
          `${RUN} upload to https://key:hunter2@bucket.example/x refused for asha@example.com password=hunter2`,
        ),
        durationMs: 120,
      });
      const res = await as(sunil.cookie).get('/integrations');
      expect(res.status).toBe(200);
      expect(res.body.data.map((i: { key: string }) => i.key)).toEqual([
        'email',
        'payments',
        'storage',
      ]);
      expect(res.body.data[0].state).toBe('not_set_up');
      const storage = res.body.data[2];
      expect(storage.state).toBe('failing');
      expect(storage.recentFailures[0].error).toContain(RUN);
      const text = JSON.stringify(res.body);
      expect(text).not.toContain('hunter2');
      expect(text).not.toContain('asha@example.com');
      expect(text).not.toContain('bucket.example');
      // Put it right again, so a developer's own screen does not show a failure.
      await monitoring.integration('storage', true, { durationMs: 5 });
    });
  });
});
