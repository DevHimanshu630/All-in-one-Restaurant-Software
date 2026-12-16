import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AuthModule } from '../src/auth/auth.module.js';
import { MailModule } from '../src/mail/mail.module.js';
import { CacheModule } from '../src/cache/cache.module.js';
import { ConfigModule } from '../src/config/config.module.js';
import { configureApp, initApp } from '../src/configure-app.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { PlatformDbService } from '../src/database/platform-db.service.js';
import { JsonLogger } from '../src/logging/json-logger.js';
import { StaffModule } from '../src/staff/staff.module.js';

const RUN = randomUUID().slice(0, 8);
const email = (name: string) => `${name}-${RUN}@staff-test.example`;
const mobile = () => `9${String(randomInt(100_000_000, 999_999_999))}`;
const PASSWORD = 'blue kettle forty';
const NEW_PASSWORD = 'green ladder sixty';

describe('Staff accounts and roles (e2e)', () => {
  let app: INestApplication<App>;
  let platform: PlatformDbService;
  const http = () => request(app.getHttpServer());
  const cookieOf = (res: request.Response) =>
    (res.headers['set-cookie'] as unknown as string[])[0].split(';')[0];

  const signupOwner = async (name: string, restaurant: string) => {
    const res = await http()
      .post('/api/v1/auth/signup')
      .send({
        restaurantName: restaurant,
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
  const login = (identifier: string, password: string) =>
    http().post('/api/v1/auth/login').send({ identifier, password });
  const addStaff = (cookie: string, body: Record<string, unknown>) =>
    http().post('/api/v1/staff').set('Cookie', cookie).send(body);
  /** Adds a staff member and takes them through the first sign-in. */
  const onboard = async (
    cookie: string,
    role: string,
    name = 'Staff ' + role,
  ) => {
    const number = mobile();
    const created = await addStaff(cookie, { name, role, mobile: number });
    expect(created.status).toBe(201);
    const first = await login(number, created.body.temporaryPassword);
    const firstCookie = cookieOf(first);
    await http()
      .post('/api/v1/auth/change-password')
      .set('Cookie', firstCookie)
      .send({
        currentPassword: created.body.temporaryPassword,
        newPassword: NEW_PASSWORD,
      })
      .expect(204);
    return {
      id: created.body.staff.id as string,
      mobile: number,
      cookie: firstCookie,
    };
  };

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
      ],
    }).compile();
    app = moduleRef.createNestApplication({
      logger: new JsonLogger({ write: () => undefined }),
    });
    configureApp(app);
    await initApp(app);
    platform = app.get(PlatformDbService);
    owner = await signupOwner('asha', 'Spice Garden');
  });

  afterAll(async () => {
    const users = await platform.db
      .selectFrom('users')
      .select('tenant_id')
      .where('email', 'like', `%-${RUN}@staff-test.example`)
      .execute();
    const ids = [...new Set(users.map((u) => u.tenant_id))];
    if (ids.length > 0)
      await platform.db.deleteFrom('tenants').where('id', 'in', ids).execute();
    await app.close();
  });

  describe('adding staff and first sign-in', () => {
    const number = mobile();
    let created: request.Response;
    let staffCookie: string;

    beforeAll(async () => {
      created = await addStaff(owner.cookie, {
        name: 'Ravi Kumar',
        role: 'cashier',
        mobile: number,
        email: '',
      });
    });

    it('creates the account with a temporary password shown once', async () => {
      expect(created.status).toBe(201);
      expect(created.body.staff).toMatchObject({
        name: 'Ravi Kumar',
        role: 'cashier',
        mobile: `+91${number}`,
        email: null,
        status: 'active',
        mustChangePassword: true,
      });
      expect(created.body.temporaryPassword).toMatch(
        /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/,
      );

      const list = await http()
        .get('/api/v1/staff')
        .set('Cookie', owner.cookie);
      expect(JSON.stringify(list.body)).not.toContain(
        created.body.temporaryPassword,
      );
      expect(JSON.stringify(list.body)).not.toMatch(/password_hash|scrypt/);
    });

    it('lets the staff member sign in, but blocks everything until they choose a password', async () => {
      const res = await login(number, created.body.temporaryPassword);
      expect(res.status).toBe(200);
      expect(res.body.mustChangePassword).toBe(true);
      expect(res.body.tenant.id).toBe(owner.tenantId);
      staffCookie = cookieOf(res);

      const blocked = await http()
        .get('/api/v1/staff')
        .set('Cookie', staffCookie);
      expect(blocked.status).toBe(403);
      expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
      expect(
        (await http().get('/api/v1/auth/me').set('Cookie', staffCookie)).status,
      ).toBe(200);
    });

    it('rejects a wrong current password and a weak or unchanged new one', async () => {
      const change = (body: Record<string, string>) =>
        http()
          .post('/api/v1/auth/change-password')
          .set('Cookie', staffCookie)
          .send(body);
      const wrong = await change({
        currentPassword: 'not the one',
        newPassword: NEW_PASSWORD,
      });
      expect(wrong.status).toBe(400);
      expect(wrong.body.error.details[0].field).toBe('currentPassword');

      const temp = created.body.temporaryPassword as string;
      for (const newPassword of ['12345678', 'short', temp]) {
        const res = await change({ currentPassword: temp, newPassword });
        expect(res.status).toBe(400);
        expect(res.body.error.details[0].field).toBe('newPassword');
      }
    });

    it('accepts their own password; the temporary one stops working', async () => {
      await http()
        .post('/api/v1/auth/change-password')
        .set('Cookie', staffCookie)
        .send({
          currentPassword: created.body.temporaryPassword,
          newPassword: NEW_PASSWORD,
        })
        .expect(204);
      const me = await http().get('/api/v1/auth/me').set('Cookie', staffCookie);
      expect(me.body.mustChangePassword).toBe(false);
      expect((await login(number, created.body.temporaryPassword)).status).toBe(
        401,
      );
      expect((await login(number, NEW_PASSWORD)).status).toBe(200);
    });

    it('requires a mobile number or an email, and rejects one already in use', async () => {
      const none = await addStaff(owner.cookie, {
        name: 'No Contact',
        role: 'waiter',
      });
      expect(none.status).toBe(400);
      expect(none.body.error.details[0].field).toBe('mobile');

      const duplicate = await addStaff(owner.cookie, {
        name: 'Copy',
        role: 'waiter',
        mobile: number,
      });
      expect(duplicate.status).toBe(409);
      expect(duplicate.body.error.details[0].field).toBe('mobile');

      const badRole = await addStaff(owner.cookie, {
        name: 'Bad Role',
        role: 'superuser',
        mobile: mobile(),
      });
      expect(badRole.status).toBe(400);
    });

    it('records who added the account', async () => {
      const rows = await platform.db
        .selectFrom('audit_logs')
        .select(['action', 'user_id', 'metadata'])
        .where('tenant_id', '=', owner.tenantId)
        .where('action', '=', 'staff.created')
        .execute();
      expect(rows[0].user_id).toBe(owner.userId);
      expect(rows[0].metadata).toMatchObject({
        staffId: created.body.staff.id,
        role: 'cashier',
      });
    });
  });

  describe('what each role may do', () => {
    it('a cashier, waiter or kitchen user cannot manage staff', async () => {
      for (const role of ['cashier', 'waiter', 'kitchen']) {
        const user = await onboard(owner.cookie, role);
        const list = await http()
          .get('/api/v1/staff')
          .set('Cookie', user.cookie);
        expect(list.status).toBe(403);
        expect(list.body.error.code).toBe('FORBIDDEN');
        const add = await addStaff(user.cookie, {
          name: 'Friend',
          role: 'waiter',
          mobile: mobile(),
        });
        expect(add.status).toBe(403);
      }
    });

    it('a manager can manage staff, but not owners', async () => {
      const manager = await onboard(owner.cookie, 'manager');
      expect(
        (await http().get('/api/v1/staff').set('Cookie', manager.cookie))
          .status,
      ).toBe(200);
      const waiter = await addStaff(manager.cookie, {
        name: 'New Waiter',
        role: 'waiter',
        mobile: mobile(),
      });
      expect(waiter.status).toBe(201);

      const makeOwner = await addStaff(manager.cookie, {
        name: 'Sneaky',
        role: 'owner',
        mobile: mobile(),
      });
      expect(makeOwner.status).toBe(403);
      const promote = await http()
        .patch(`/api/v1/staff/${waiter.body.staff.id}/role`)
        .set('Cookie', manager.cookie)
        .send({ role: 'owner' });
      expect(promote.status).toBe(403);
      const demoteOwner = await http()
        .patch(`/api/v1/staff/${owner.userId}/role`)
        .set('Cookie', manager.cookie)
        .send({ role: 'waiter' });
      expect(demoteOwner.status).toBe(403);
      const deactivateOwner = await http()
        .post(`/api/v1/staff/${owner.userId}/deactivate`)
        .set('Cookie', manager.cookie)
        .send({ reason: 'takeover' });
      expect(deactivateOwner.status).toBe(403);
      const resetOwner = await http()
        .post(`/api/v1/staff/${owner.userId}/reset-password`)
        .set('Cookie', manager.cookie);
      expect(resetOwner.status).toBe(403);
    });

    it('nobody can change their own role or deactivate themselves', async () => {
      const role = await http()
        .patch(`/api/v1/staff/${owner.userId}/role`)
        .set('Cookie', owner.cookie)
        .send({ role: 'waiter' });
      const off = await http()
        .post(`/api/v1/staff/${owner.userId}/deactivate`)
        .set('Cookie', owner.cookie)
        .send({ reason: 'leaving' });
      expect(role.status).toBe(403);
      expect(off.status).toBe(403);
    });

    it('a role change takes effect on the next request, in the same session', async () => {
      const user = await onboard(owner.cookie, 'cashier');
      expect(
        (await http().get('/api/v1/staff').set('Cookie', user.cookie)).status,
      ).toBe(403);
      const changed = await http()
        .patch(`/api/v1/staff/${user.id}/role`)
        .set('Cookie', owner.cookie)
        .send({ role: 'manager' });
      expect(changed.status).toBe(200);
      expect(changed.body.role).toBe('manager');
      expect(
        (await http().get('/api/v1/staff').set('Cookie', user.cookie)).status,
      ).toBe(200);

      const log = await platform.db
        .selectFrom('audit_logs')
        .select('metadata')
        .where('action', '=', 'staff.role_changed')
        .where('tenant_id', '=', owner.tenantId)
        .execute();
      expect(log.map((l) => l.metadata)).toContainEqual({
        staffId: user.id,
        from: 'cashier',
        to: 'manager',
      });
    });

    it('a restaurant always keeps one active owner, even when two owners act at once', async () => {
      const other = await signupOwner('duo', 'Duo Diner');
      const second = await onboard(other.cookie, 'owner', 'Second Owner');
      const [a, b] = await Promise.all([
        http()
          .patch(`/api/v1/staff/${second.id}/role`)
          .set('Cookie', other.cookie)
          .send({ role: 'manager' }),
        http()
          .patch(`/api/v1/staff/${other.userId}/role`)
          .set('Cookie', second.cookie)
          .send({ role: 'manager' }),
      ]);
      const statuses = [a.status, b.status].sort((x, y) => x - y);
      expect(statuses[0]).toBe(200);
      expect([403, 409]).toContain(statuses[1]);
      const owners = await platform.db
        .selectFrom('users')
        .select('id')
        .where('tenant_id', '=', other.tenantId)
        .where('role', '=', 'owner')
        .where('status', '=', 'active')
        .execute();
      expect(owners).toHaveLength(1);
    });
  });

  describe('deactivating and reactivating', () => {
    it('signs the person out at once, blocks sign-in, and keeps the reason', async () => {
      const user = await onboard(owner.cookie, 'waiter', 'Leaving Waiter');
      const noReason = await http()
        .post(`/api/v1/staff/${user.id}/deactivate`)
        .set('Cookie', owner.cookie)
        .send({});
      expect(noReason.status).toBe(400);

      const off = await http()
        .post(`/api/v1/staff/${user.id}/deactivate`)
        .set('Cookie', owner.cookie)
        .send({ reason: 'Left the job' });
      expect(off.status).toBe(200);
      expect(off.body).toMatchObject({
        status: 'deactivated',
        deactivationReason: 'Left the job',
      });

      expect(
        (await http().get('/api/v1/auth/me').set('Cookie', user.cookie)).status,
      ).toBe(401);
      const signIn = await login(user.mobile, NEW_PASSWORD);
      expect(signIn.status).toBe(403);
      expect(signIn.body.error.code).toBe('ACCOUNT_DISABLED');

      const log = await platform.db
        .selectFrom('audit_logs')
        .select('metadata')
        .where('action', '=', 'staff.deactivated')
        .where('tenant_id', '=', owner.tenantId)
        .execute();
      expect(log.map((l) => l.metadata)).toContainEqual({
        staffId: user.id,
        reason: 'Left the job',
      });

      // Still listed, with their name, so old records stay readable.
      const list = await http()
        .get('/api/v1/staff')
        .query({ status: 'deactivated' })
        .set('Cookie', owner.cookie);
      expect(list.body.data.map((s: { id: string }) => s.id)).toContain(
        user.id,
      );

      const on = await http()
        .post(`/api/v1/staff/${user.id}/reactivate`)
        .set('Cookie', owner.cookie);
      expect(on.body).toMatchObject({
        status: 'active',
        role: 'waiter',
        deactivationReason: null,
      });
      expect((await login(user.mobile, NEW_PASSWORD)).status).toBe(200);
    });

    it('a new temporary password signs the person out and must be replaced again', async () => {
      const user = await onboard(owner.cookie, 'cashier', 'Forgetful Cashier');
      const reset = await http()
        .post(`/api/v1/staff/${user.id}/reset-password`)
        .set('Cookie', owner.cookie);
      expect(reset.status).toBe(200);
      expect(
        (await http().get('/api/v1/auth/me').set('Cookie', user.cookie)).status,
      ).toBe(401);
      expect((await login(user.mobile, NEW_PASSWORD)).status).toBe(401);
      const again = await login(user.mobile, reset.body.temporaryPassword);
      expect(again.body.mustChangePassword).toBe(true);
    });
  });

  describe('listing', () => {
    it('pages, sorts, filters and searches', async () => {
      const page = await http()
        .get('/api/v1/staff')
        .query({ pageSize: 2, sort: 'name:asc' })
        .set('Cookie', owner.cookie);
      expect(page.status).toBe(200);
      expect(page.body.data).toHaveLength(2);
      expect(page.body.meta.total).toBeGreaterThan(2);
      const names = page.body.data.map((s: { name: string }) => s.name);
      expect([...names].sort((x, y) => x.localeCompare(y))).toEqual(names);

      const search = await http()
        .get('/api/v1/staff')
        .query({ q: 'ravi' })
        .set('Cookie', owner.cookie);
      expect(search.body.data.map((s: { name: string }) => s.name)).toEqual([
        'Ravi Kumar',
      ]);

      const bad = await http()
        .get('/api/v1/staff')
        .query({ sort: 'password_hash:asc' })
        .set('Cookie', owner.cookie);
      expect(bad.status).toBe(400);
    });
  });

  describe('between restaurants', () => {
    it("one restaurant cannot see or change another's staff", async () => {
      const victim = await onboard(owner.cookie, 'cashier', 'Victim Cashier');
      const other = await signupOwner('bela', 'Bela Bistro');

      const list = await http()
        .get('/api/v1/staff')
        .set('Cookie', other.cookie);
      expect(list.body.meta.total).toBe(1);
      expect(list.body.data[0].id).toBe(other.userId);

      const attempts = await Promise.all([
        http()
          .patch(`/api/v1/staff/${victim.id}/role`)
          .set('Cookie', other.cookie)
          .send({ role: 'kitchen' }),
        http()
          .post(`/api/v1/staff/${victim.id}/deactivate`)
          .set('Cookie', other.cookie)
          .send({ reason: 'sabotage' }),
        http()
          .post(`/api/v1/staff/${victim.id}/reset-password`)
          .set('Cookie', other.cookie),
        http()
          .post(`/api/v1/staff/${victim.id}/reactivate`)
          .set('Cookie', other.cookie),
      ]);
      for (const res of attempts) {
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe('NOT_FOUND');
      }
      const still = await platform.db
        .selectFrom('users')
        .select(['role', 'status'])
        .where('id', '=', victim.id)
        .executeTakeFirstOrThrow();
      expect(still).toEqual({ role: 'cashier', status: 'active' });
    });

    it('rejects an id that is not a UUID and requires a session', async () => {
      expect(
        (
          await http()
            .patch('/api/v1/staff/not-a-uuid/role')
            .set('Cookie', owner.cookie)
            .send({ role: 'waiter' })
        ).status,
      ).toBe(400);
      expect((await http().get('/api/v1/staff')).status).toBe(401);
    });
  });
});
