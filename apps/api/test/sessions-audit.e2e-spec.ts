import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AuditModule } from '../src/audit/audit.module.js';
import { AuthModule } from '../src/auth/auth.module.js';
import { CacheModule } from '../src/cache/cache.module.js';
import { ConfigModule } from '../src/config/config.module.js';
import { configureApp, initApp } from '../src/configure-app.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { PlatformDbService } from '../src/database/platform-db.service.js';
import { JsonLogger } from '../src/logging/json-logger.js';
import { MailModule } from '../src/mail/mail.module.js';
import { StaffModule } from '../src/staff/staff.module.js';

const RUN = randomUUID().slice(0, 8);
const email = (name: string) => `${name}-${RUN}@sessions-test.example`;
const mobile = () => `9${String(randomInt(100_000_000, 999_999_999))}`;
const PASSWORD = 'blue kettle forty';
const NEW_PASSWORD = 'green ladder sixty';
const CHROME_WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SAFARI_IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

describe('Signed-in devices and activity log (e2e)', () => {
  let app: INestApplication<App>;
  let platform: PlatformDbService;
  const http = () => request(app.getHttpServer());
  const cookieOf = (res: request.Response) =>
    (res.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
  const login = (id: string, password: string, userAgent = CHROME_WINDOWS) =>
    http()
      .post('/api/v1/auth/login')
      .set('User-Agent', userAgent)
      .send({ identifier: id, password });
  const signupOwner = async (name: string) => {
    const res = await http()
      .post('/api/v1/auth/signup')
      .set('User-Agent', CHROME_WINDOWS)
      .send({
        restaurantName: 'Sessions ' + name,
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
  const onboard = async (ownerCookie: string, role: string) => {
    const number = mobile();
    const created = await http()
      .post('/api/v1/staff')
      .set('Cookie', ownerCookie)
      .send({ name: 'Staff ' + role, role, mobile: number });
    const first = await login(number, created.body.temporaryPassword);
    const cookie = cookieOf(first);
    await http()
      .post('/api/v1/auth/change-password')
      .set('Cookie', cookie)
      .send({
        currentPassword: created.body.temporaryPassword,
        newPassword: NEW_PASSWORD,
      })
      .expect(204);
    return {
      id: created.body.staff.id as string,
      mobile: number,
      cookie,
      temporaryPassword: created.body.temporaryPassword as string,
    };
  };
  const sessionsOf = (cookie: string) =>
    http().get('/api/v1/auth/sessions').set('Cookie', cookie);
  const audit = (cookie: string, query: Record<string, string | number> = {}) =>
    http().get('/api/v1/audit-logs').query(query).set('Cookie', cookie);

  let owner: Awaited<ReturnType<typeof signupOwner>>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule,
        DatabaseModule,
        CacheModule,
        MailModule,
        AuthModule,
        StaffModule,
        AuditModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication({
      logger: new JsonLogger({ write: () => undefined }),
    });
    configureApp(app);
    await initApp(app);
    platform = app.get(PlatformDbService);
    owner = await signupOwner('asha');
  });

  afterAll(async () => {
    const users = await platform.db
      .selectFrom('users')
      .select('tenant_id')
      .where('email', 'like', `%-${RUN}@sessions-test.example`)
      .execute();
    const ids = [...new Set(users.map((u) => u.tenant_id))];
    if (ids.length > 0)
      await platform.db.deleteFrom('tenants').where('id', 'in', ids).execute();
    await app.close();
  });

  describe('signed-in devices', () => {
    let phone: string;

    it('lists your own sessions with a readable device name, current one first', async () => {
      phone = cookieOf(await login(email('asha'), PASSWORD, SAFARI_IPHONE));
      const res = await sessionsOf(owner.cookie);
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.data[0]).toMatchObject({
        current: true,
        device: 'Chrome on Windows',
      });
      expect(res.body.data[1]).toMatchObject({
        current: false,
        device: 'Safari on iPhone',
      });
      expect(JSON.stringify(res.body)).not.toMatch(/token/i);

      const fromPhone = await sessionsOf(phone);
      expect(fromPhone.body.data[0]).toMatchObject({
        current: true,
        device: 'Safari on iPhone',
      });
    });

    it('signing out one device stops it on its next request, and leaves the others', async () => {
      const list = await sessionsOf(owner.cookie);
      const phoneSession = list.body.data.find(
        (s: { current: boolean }) => !s.current,
      ).id as string;
      expect(
        (
          await http()
            .delete(`/api/v1/auth/sessions/${phoneSession}`)
            .set('Cookie', owner.cookie)
        ).status,
      ).toBe(204);
      expect((await sessionsOf(phone)).status).toBe(401);
      expect((await sessionsOf(owner.cookie)).body.data).toHaveLength(1);
      // Ending it again is "not found", not an error page.
      expect(
        (
          await http()
            .delete(`/api/v1/auth/sessions/${phoneSession}`)
            .set('Cookie', owner.cookie)
        ).status,
      ).toBe(404);
    });

    it('"sign out all other devices" keeps only this one', async () => {
      const a = cookieOf(await login(email('asha'), PASSWORD, SAFARI_IPHONE));
      const b = cookieOf(await login(email('asha'), PASSWORD));
      const res = await http()
        .post('/api/v1/auth/sessions/end-others')
        .set('Cookie', owner.cookie);
      expect(res.body).toEqual({ ended: 2 });
      expect((await sessionsOf(a)).status).toBe(401);
      expect((await sessionsOf(b)).status).toBe(401);
      expect((await sessionsOf(owner.cookie)).body.data).toHaveLength(1);
    });

    it("nobody can see or end another person's session, in the same restaurant or another", async () => {
      const cashier = await onboard(owner.cookie, 'cashier');
      const other = await signupOwner('bela');
      const ownerSession = (await sessionsOf(owner.cookie)).body.data[0]
        .id as string;

      expect(
        (await sessionsOf(cashier.cookie)).body.data.map(
          (s: { id: string }) => s.id,
        ),
      ).not.toContain(ownerSession);
      for (const cookie of [cashier.cookie, other.cookie]) {
        const res = await http()
          .delete(`/api/v1/auth/sessions/${ownerSession}`)
          .set('Cookie', cookie);
        expect(res.status).toBe(404);
      }
      expect((await sessionsOf(owner.cookie)).status).toBe(200);
    });

    it('an owner can sign a staff member out everywhere, but only in their own restaurant', async () => {
      const waiter = await onboard(owner.cookie, 'waiter');
      const second = cookieOf(
        await login(waiter.mobile, NEW_PASSWORD, SAFARI_IPHONE),
      );
      const other = await signupOwner('carl');

      expect(
        (
          await http()
            .post(`/api/v1/staff/${waiter.id}/sign-out`)
            .set('Cookie', other.cookie)
        ).status,
      ).toBe(404);
      expect((await sessionsOf(waiter.cookie)).status).toBe(200);

      const res = await http()
        .post(`/api/v1/staff/${waiter.id}/sign-out`)
        .set('Cookie', owner.cookie);
      expect(res.body).toEqual({ ended: 2 });
      expect((await sessionsOf(waiter.cookie)).status).toBe(401);
      expect((await sessionsOf(second)).status).toBe(401);
      // They can still sign in again: this is not a deactivation.
      expect((await login(waiter.mobile, NEW_PASSWORD)).status).toBe(200);
    });

    it('rejects an id that is not a UUID and requires sign-in', async () => {
      expect(
        (
          await http()
            .delete('/api/v1/auth/sessions/not-a-uuid')
            .set('Cookie', owner.cookie)
        ).status,
      ).toBe(400);
      expect((await http().get('/api/v1/auth/sessions')).status).toBe(401);
    });
  });

  describe('activity log', () => {
    it('shows sign-ins, failed sign-ins and sign-outs with person, device and IP', async () => {
      await login(email('asha'), 'wrong password here');
      const res = await audit(owner.cookie, { type: 'sign_in', pageSize: 100 });
      expect(res.status).toBe(200);
      const actions = res.body.data.map((e: { action: string }) => e.action);
      expect(actions).toEqual(
        expect.arrayContaining(['auth.login', 'auth.login_failed']),
      );
      expect(new Set(actions).size).toBeLessThanOrEqual(3);

      const failed = res.body.data.find(
        (e: { action: string }) => e.action === 'auth.login_failed',
      );
      expect(failed).toMatchObject({
        user: { id: owner.userId, name: 'Owner asha' },
        details: { reason: 'wrong_password' },
        device: 'Chrome on Windows',
      });
      expect(failed.ip).toBeTruthy();
    });

    it('shows role changes, password resets, deactivations and session actions as changes', async () => {
      const cashier = await onboard(owner.cookie, 'cashier');
      await http()
        .patch(`/api/v1/staff/${cashier.id}/role`)
        .set('Cookie', owner.cookie)
        .send({ role: 'waiter' });
      await http()
        .post(`/api/v1/staff/${cashier.id}/reset-password`)
        .set('Cookie', owner.cookie);
      await http()
        .post(`/api/v1/staff/${cashier.id}/deactivate`)
        .set('Cookie', owner.cookie)
        .send({ reason: 'Left the job' });

      const res = await audit(owner.cookie, { type: 'changes', pageSize: 100 });
      const entries = res.body.data as {
        action: string;
        details: Record<string, unknown>;
      }[];
      const actions = entries.map((e) => e.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'tenant.created',
          'staff.created',
          'staff.role_changed',
          'staff.password_reset',
          'staff.deactivated',
          'staff.signed_out',
          'auth.session_ended',
          'auth.other_sessions_ended',
          'auth.password_changed',
        ]),
      );
      expect(actions).not.toContain('auth.login');
      expect(
        entries.find((e) => e.action === 'staff.role_changed')?.details,
      ).toMatchObject({ from: 'cashier', to: 'waiter' });
      expect(
        entries.find((e) => e.action === 'staff.deactivated')?.details,
      ).toMatchObject({ reason: 'Left the job' });
    });

    it('is newest first and paged', async () => {
      const res = await audit(owner.cookie, { pageSize: 5 });
      expect(res.body.data).toHaveLength(5);
      expect(res.body.meta.total).toBeGreaterThan(5);
      const times = res.body.data.map(
        (e: { createdAt: string }) => e.createdAt,
      );
      expect([...times].sort((a, b) => b.localeCompare(a))).toEqual(times);
    });

    it('filters by person', async () => {
      const cashier = await onboard(owner.cookie, 'cashier');
      const res = await audit(owner.cookie, {
        userId: cashier.id,
        pageSize: 100,
      });
      expect(res.body.data.length).toBeGreaterThan(0);
      for (const entry of res.body.data) expect(entry.user.id).toBe(cashier.id);
    });

    it('filters by day in India time', async () => {
      const today = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
      }).format(new Date());
      const all = await audit(owner.cookie, { pageSize: 1 });
      expect(
        (await audit(owner.cookie, { from: today, to: today, pageSize: 1 }))
          .body.meta.total,
      ).toBe(all.body.meta.total);
      expect(
        (await audit(owner.cookie, { to: '2020-01-01' })).body.meta.total,
      ).toBe(0);
      expect(
        (await audit(owner.cookie, { from: '2999-01-01' })).body.meta.total,
      ).toBe(0);

      // An entry at 23:30 on 1 Jan in India is still 1 Jan there, though it is 18:00 UTC.
      await platform.db
        .insertInto('audit_logs')
        .values({
          tenant_id: owner.tenantId,
          user_id: owner.userId,
          action: 'test.late_evening',
        })
        .execute();
      // Only the table owner may change a timestamp; the API accounts cannot.
      const ownerDb = new Kysely<unknown>({
        dialect: new PostgresDialect({
          pool: new pg.Pool({
            connectionString: process.env.DATABASE_MIGRATION_URL,
            max: 1,
          }),
        }),
      });
      try {
        await sql`update audit_logs set created_at = '2021-01-01T18:00:00Z' where action = 'test.late_evening' and tenant_id = ${owner.tenantId}`.execute(
          ownerDb,
        );
      } finally {
        await ownerDb.destroy();
      }
      expect(
        (await audit(owner.cookie, { from: '2021-01-01', to: '2021-01-01' }))
          .body.meta.total,
      ).toBe(1);
      expect(
        (await audit(owner.cookie, { from: '2021-01-02', to: '2021-01-02' }))
          .body.meta.total,
      ).toBe(0);
    });

    it('rejects a bad date or filter with a field error', async () => {
      const res = await audit(owner.cookie, { from: '16-12-2026' });
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].field).toBe('from');
      expect((await audit(owner.cookie, { type: 'everything' })).status).toBe(
        400,
      );
    });

    it('only the owner can open it', async () => {
      for (const role of ['manager', 'cashier']) {
        const user = await onboard(owner.cookie, role);
        const res = await audit(user.cookie);
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
      }
      expect((await http().get('/api/v1/audit-logs')).status).toBe(401);
    });

    it('a restaurant sees only its own entries', async () => {
      const other = await signupOwner('dina');
      const res = await audit(other.cookie, { pageSize: 100 });
      expect(res.body.meta.total).toBeGreaterThan(0);
      for (const entry of res.body.data)
        expect(entry.user?.id ?? other.userId).toBe(other.userId);
      expect(
        (await audit(other.cookie, { userId: owner.userId })).body.meta.total,
      ).toBe(0);
    });

    it('never contains passwords, temporary passwords or session tokens', async () => {
      const cashier = await onboard(owner.cookie, 'cashier');
      const token = cookieOf(await login(cashier.mobile, NEW_PASSWORD)).split(
        '=',
      )[1];
      const rows = await platform.db
        .selectFrom('audit_logs')
        .selectAll()
        .where('tenant_id', '=', owner.tenantId)
        .execute();
      const text = JSON.stringify(rows);
      for (const secret of [
        PASSWORD,
        NEW_PASSWORD,
        cashier.temporaryPassword,
        token,
      ]) {
        expect(text).not.toContain(secret);
      }
    });

    it('offers no way to change or delete an entry', async () => {
      const id = (await audit(owner.cookie, { pageSize: 1 })).body.data[0]
        .id as string;
      for (const method of ['put', 'patch', 'delete', 'post'] as const) {
        const one = await http()
          [method](`/api/v1/audit-logs/${id}`)
          .set('Cookie', owner.cookie)
          .send({});
        const all = await http()
          [method]('/api/v1/audit-logs')
          .set('Cookie', owner.cookie)
          .send({});
        expect(one.status).toBe(404);
        expect(all.status).toBe(404);
      }
    });

    it('the database refuses edits and deletes from both API accounts', async () => {
      for (const url of [
        process.env.DATABASE_URL,
        process.env.DATABASE_PLATFORM_URL,
      ]) {
        const db = new Kysely<unknown>({
          dialect: new PostgresDialect({
            pool: new pg.Pool({ connectionString: url, max: 1 }),
          }),
        });
        try {
          await expect(
            sql`update audit_logs set action = 'tampered'`.execute(db),
          ).rejects.toThrow(/permission denied/);
          await expect(sql`delete from audit_logs`.execute(db)).rejects.toThrow(
            /permission denied/,
          );
          await expect(sql`truncate audit_logs`.execute(db)).rejects.toThrow(
            /permission denied/,
          );
        } finally {
          await db.destroy();
        }
      }
    });
  });
});
