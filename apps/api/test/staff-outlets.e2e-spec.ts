import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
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
import { OutletsModule } from '../src/outlets/outlets.module.js';
import { RestaurantModule } from '../src/restaurant/restaurant.module.js';
import { StaffModule } from '../src/staff/staff.module.js';

const RUN = randomUUID().slice(0, 8);
const email = (name: string) => `${name}-${RUN}@assign-test.example`;
const PASSWORD = 'blue kettle forty';
const NEW_PASSWORD = 'green ladder sixty';
const outlet = (name: string, code: string) => ({
  name,
  code,
  addressLine1: '5 Veera Desai Road',
  city: 'Mumbai',
  state: '27',
  pinCode: '400053',
  gstType: 'unregistered',
});

describe('Staff and outlets (e2e)', () => {
  let app: INestApplication<App>;
  let platform: PlatformDbService;
  const http = () => request(app.getHttpServer());
  const cookieOf = (res: request.Response) =>
    (res.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
  const get = (path: string, cookie: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (
    method: 'post' | 'patch' | 'put',
    path: string,
    cookie: string,
    body?: object,
  ) => http()[method](`/api/v1${path}`).set('Cookie', cookie).send(body);

  const signupOwner = async (name: string) => {
    const res = await http()
      .post('/api/v1/auth/signup')
      .send({
        restaurantName: 'Spice Garden',
        name: 'Owner ' + name,
        email: email(name),
        password: PASSWORD,
      });
    expect(res.status).toBe(201);
    return {
      cookie: cookieOf(res),
      tenantId: res.body.tenant.id as string,
      userId: res.body.user.id as string,
      mainId: res.body.outlets[0].id as string,
    };
  };
  /** Adds a staff member and signs them in with their own password. */
  const addStaff = async (
    by: string,
    role: string,
    outletIds?: string[],
  ): Promise<{ id: string; cookie: string; number: string }> => {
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
    return { id: created.body.staff.id as string, cookie, number };
  };
  const auditOf = async (tenantId: string, action: string) =>
    (
      await platform.db
        .selectFrom('audit_logs')
        .select('metadata')
        .where('tenant_id', '=', tenantId)
        .where('action', '=', action)
        .orderBy('created_at')
        .execute()
    ).map((r) => r.metadata as Record<string, any>);
  const myOutlets = async (cookie: string) =>
    ((await get('/auth/me', cookie)).body.outlets as { code: string }[])
      .map((o) => o.code)
      .sort((a, b) => a.localeCompare(b));

  let owner: Awaited<ReturnType<typeof signupOwner>>;
  let other: Awaited<ReturnType<typeof signupOwner>>;
  let andheri: string;
  let bandra: string;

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
        RestaurantModule,
        OutletsModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication({
      logger: new JsonLogger({ write: () => undefined }),
    });
    configureApp(app);
    await initApp(app);
    platform = app.get(PlatformDbService);
    owner = await signupOwner('asha');
    other = await signupOwner('ravi');
  });

  afterAll(async () => {
    const users = await platform.db
      .selectFrom('users')
      .select('tenant_id')
      .where('email', 'like', `%-${RUN}@assign-test.example`)
      .execute();
    const ids = [...new Set(users.map((u) => u.tenant_id))];
    if (ids.length > 0)
      await platform.db.deleteFrom('tenants').where('id', 'in', ids).execute();
    await app.close();
  });

  describe('a restaurant with one outlet', () => {
    it('tells the owner their outlet at sign-up and in /auth/me', async () => {
      expect(await myOutlets(owner.cookie)).toEqual(['MAIN']);
    });

    it('puts new staff at the only outlet without being asked', async () => {
      const waiter = await addStaff(owner.cookie, 'waiter');
      const list = await get('/staff?pageSize=100', owner.cookie);
      const row = list.body.data.find(
        (s: { id: string }) => s.id === waiter.id,
      );
      expect(row.outletIds).toEqual([owner.mainId]);
      expect(await myOutlets(waiter.cookie)).toEqual(['MAIN']);
      const [entry] = await auditOf(owner.tenantId, 'staff.created');
      expect(entry.outletIds).toEqual([owner.mainId]);
    });

    it('lists an owner with no assignments, because an owner has every outlet', async () => {
      const list = await get('/staff?pageSize=100', owner.cookie);
      const self = list.body.data.find(
        (s: { id: string }) => s.id === owner.userId,
      );
      expect(self.outletIds).toEqual([]);
    });
  });

  describe('a restaurant with several outlets', () => {
    let managerA: Awaited<ReturnType<typeof addStaff>>;
    let cashier: Awaited<ReturnType<typeof addStaff>>;

    beforeAll(async () => {
      const a = await send(
        'post',
        '/outlets',
        owner.cookie,
        outlet('Spice Garden Andheri', 'AND'),
      );
      const b = await send(
        'post',
        '/outlets',
        owner.cookie,
        outlet('Spice Garden Bandra', 'BAN'),
      );
      andheri = a.body.id;
      bandra = b.body.id;
      managerA = await addStaff(owner.cookie, 'manager', [andheri]);
      cashier = await addStaff(owner.cookie, 'cashier', [andheri, bandra]);
    });

    it('gives the owner every outlet', async () => {
      expect(await myOutlets(owner.cookie)).toEqual(['AND', 'BAN', 'MAIN']);
    });

    it('asks which outlets a new staff member works at', async () => {
      const res = await send('post', '/staff', owner.cookie, {
        name: 'No Outlet',
        role: 'waiter',
        mobile: `9${String(randomInt(100_000_000, 999_999_999))}`,
      });
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].field).toBe('outletIds');
    });

    it('does not ask for outlets when adding another owner', async () => {
      const res = await send('post', '/staff', owner.cookie, {
        name: 'Second Owner',
        role: 'owner',
        mobile: `9${String(randomInt(100_000_000, 999_999_999))}`,
      });
      expect(res.status).toBe(201);
      expect(res.body.staff.outletIds).toEqual([]);
      await send('put', `/staff/${res.body.staff.id}/outlets`, owner.cookie, {
        outletIds: [andheri],
      }).expect(409);
    });

    it('shows staff only the outlets they are assigned to', async () => {
      expect(await myOutlets(managerA.cookie)).toEqual(['AND']);
      expect(await myOutlets(cashier.cookie)).toEqual(['AND', 'BAN']);
      const list = await get('/outlets', managerA.cookie);
      expect(list.body.data.map((o: { code: string }) => o.code)).toEqual([
        'AND',
      ]);
    });

    it('lets a manager change their own outlet and returns 403 on another', async () => {
      await send('patch', `/outlets/${andheri}`, managerA.cookie, {
        phone: '98765 43210',
      }).expect(200);
      await send('patch', `/outlets/${andheri}/settings`, managerA.cookie, {
        rounding: 'none',
      }).expect(200);

      const attempts = await Promise.all([
        get(`/outlets/${bandra}`, managerA.cookie),
        send('patch', `/outlets/${bandra}`, managerA.cookie, { phone: '' }),
        send('patch', `/outlets/${bandra}/settings`, managerA.cookie, {
          rounding: 'none',
        }),
        send('put', `/outlets/${bandra}/hours`, managerA.cookie, {
          weekly: null,
        }),
        get(`/outlets/${bandra}/settings`, managerA.cookie),
        get(`/outlets/${bandra}/open-status`, managerA.cookie),
      ]);
      for (const res of attempts) {
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('OUTLET_FORBIDDEN');
      }
      const untouched = await get(`/outlets/${bandra}/settings`, owner.cookie);
      expect(untouched.body.overridden).toEqual([]);
    });

    it('lets a cashier read settings only at their own outlets', async () => {
      await get(`/outlets/${bandra}/settings`, cashier.cookie).expect(200);
      await get(`/outlets/${owner.mainId}/settings`, cashier.cookie).expect(
        403,
      );
    });

    it('changes assignments, records them, and applies them at once', async () => {
      const res = await send(
        'put',
        `/staff/${cashier.id}/outlets`,
        owner.cookie,
        { outletIds: [bandra, owner.mainId, bandra] },
      );
      expect(res.status).toBe(200);
      expect(new Set(res.body.outletIds)).toEqual(
        new Set([bandra, owner.mainId]),
      );
      const entries = await auditOf(owner.tenantId, 'staff.outlets_changed');
      expect(entries.at(-1)).toMatchObject({
        staffId: cashier.id,
        added: [owner.mainId],
        removed: [andheri],
      });
      // Same session, no new sign-in.
      expect(await myOutlets(cashier.cookie)).toEqual(['BAN', 'MAIN']);
      await get(`/outlets/${andheri}/settings`, cashier.cookie).expect(403);
      await get(`/outlets/${owner.mainId}/settings`, cashier.cookie).expect(
        200,
      );
    });

    it('does not record a save that changes nothing', async () => {
      const before = await auditOf(owner.tenantId, 'staff.outlets_changed');
      await send('put', `/staff/${cashier.id}/outlets`, owner.cookie, {
        outletIds: [owner.mainId, bandra],
      }).expect(200);
      const after = await auditOf(owner.tenantId, 'staff.outlets_changed');
      expect(after).toHaveLength(before.length);
    });

    it('lets a person be left with no outlet, who then sees none', async () => {
      const waiter = await addStaff(owner.cookie, 'waiter', [andheri]);
      await send('put', `/staff/${waiter.id}/outlets`, owner.cookie, {
        outletIds: [],
      }).expect(200);
      expect(await myOutlets(waiter.cookie)).toEqual([]);
      await get(`/outlets/${andheri}/open-status`, waiter.cookie).expect(403);
    });

    it('puts staff added by a one-outlet manager at that outlet without asking', async () => {
      // The restaurant has several outlets, but this manager has one: there
      // is nothing for them to choose.
      const res = await send('post', '/staff', managerA.cookie, {
        name: 'Counter Hand',
        role: 'cashier',
        mobile: `9${String(randomInt(100_000_000, 999_999_999))}`,
      });
      expect(res.status).toBe(201);
      expect(res.body.staff.outletIds).toEqual([andheri]);
    });

    it('asks a manager with several outlets which ones, and refuses one with none', async () => {
      const two = await addStaff(owner.cookie, 'manager', [andheri, bandra]);
      const ask = await send('post', '/staff', two.cookie, {
        name: 'Which Outlet',
        role: 'waiter',
        mobile: `9${String(randomInt(100_000_000, 999_999_999))}`,
      });
      expect(ask.status).toBe(400);
      expect(ask.body.error.details[0].field).toBe('outletIds');

      await send('put', `/staff/${two.id}/outlets`, owner.cookie, {
        outletIds: [],
      }).expect(200);
      const none = await send('post', '/staff', two.cookie, {
        name: 'No Outlet',
        role: 'waiter',
        mobile: `9${String(randomInt(100_000_000, 999_999_999))}`,
      });
      expect(none.status).toBe(403);
      expect(none.body.error.message).toMatch(/not assigned to an outlet/);
    });

    describe('what a manager sees of the staff', () => {
      let bandraWaiter: Awaited<ReturnType<typeof addStaff>>;
      let andheriWaiter: Awaited<ReturnType<typeof addStaff>>;
      let both: Awaited<ReturnType<typeof addStaff>>;
      const names = async (cookie: string, query = '') =>
        (
          (await get(`/staff?pageSize=100${query}`, cookie)).body.data as {
            id: string;
          }[]
        ).map((s) => s.id);

      beforeAll(async () => {
        bandraWaiter = await addStaff(owner.cookie, 'waiter', [bandra]);
        andheriWaiter = await addStaff(owner.cookie, 'waiter', [andheri]);
        both = await addStaff(owner.cookie, 'kitchen', [andheri, bandra]);
      });

      it('lists colleagues of the same outlet, the owners and themselves only', async () => {
        const seen = await names(managerA.cookie);
        expect(seen).toContain(andheriWaiter.id);
        expect(seen).toContain(both.id);
        expect(seen).toContain(managerA.id);
        expect(seen).toContain(owner.userId);
        expect(seen).not.toContain(bandraWaiter.id);
        // The total counts only what is listed, so nothing leaks through it.
        const page = await get('/staff?pageSize=100', managerA.cookie);
        expect(page.body.meta.total).toBe(seen.length);
        // The owner still sees everyone.
        expect(await names(owner.cookie)).toContain(bandraWaiter.id);
      });

      it('does not find staff of another outlet by search', async () => {
        const found = await names(
          managerA.cookie,
          `&q=${bandraWaiter.number.slice(-6)}`,
        );
        expect(found).toEqual([]);
      });

      it('answers 404 for every action on staff of another outlet', async () => {
        const id = bandraWaiter.id;
        const attempts = await Promise.all([
          send('patch', `/staff/${id}/role`, managerA.cookie, {
            role: 'cashier',
          }),
          send('post', `/staff/${id}/deactivate`, managerA.cookie, {
            reason: 'not mine',
          }),
          send('post', `/staff/${id}/reactivate`, managerA.cookie),
          send('post', `/staff/${id}/reset-password`, managerA.cookie),
          send('post', `/staff/${id}/sign-out`, managerA.cookie),
          send('put', `/staff/${id}/outlets`, managerA.cookie, {
            outletIds: [andheri],
          }),
        ]);
        for (const res of attempts) expect(res.status).toBe(404);
        // Nothing happened to that person: their session still works.
        await get('/auth/me', bandraWaiter.cookie).expect(200);
      });

      it('still lets the manager manage staff of their own outlet', async () => {
        await send(
          'patch',
          `/staff/${andheriWaiter.id}/role`,
          managerA.cookie,
          {
            role: 'cashier',
          },
        ).expect(200);
        await send(
          'post',
          `/staff/${both.id}/sign-out`,
          managerA.cookie,
        ).expect(200);
      });

      it('follows the assignments at once', async () => {
        await send('put', `/staff/${bandraWaiter.id}/outlets`, owner.cookie, {
          outletIds: [bandra, andheri],
        }).expect(200);
        expect(await names(managerA.cookie)).toContain(bandraWaiter.id);
        await send('put', `/staff/${bandraWaiter.id}/outlets`, owner.cookie, {
          outletIds: [bandra],
        }).expect(200);
        expect(await names(managerA.cookie)).not.toContain(bandraWaiter.id);
      });
    });

    it('lets a manager assign people only to outlets the manager works at', async () => {
      const ok = await addStaff(managerA.cookie, 'waiter', [andheri]);
      const refused = await send('post', '/staff', managerA.cookie, {
        name: 'Wrong Outlet',
        role: 'waiter',
        mobile: `9${String(randomInt(100_000_000, 999_999_999))}`,
        outletIds: [bandra],
      });
      expect(refused.status).toBe(403);
      await send('put', `/staff/${ok.id}/outlets`, managerA.cookie, {
        outletIds: [andheri, bandra],
      }).expect(403);
      // The cashier works only at outlets the manager does not have, so the
      // manager cannot reach them at all.
      await send('put', `/staff/${cashier.id}/outlets`, managerA.cookie, {
        outletIds: [],
      }).expect(404);
      await send('put', `/staff/${managerA.id}/outlets`, managerA.cookie, {
        outletIds: [andheri, bandra],
      }).expect(403);
    });

    it('keeps adding, closing and reopening outlets for owners', async () => {
      const attempts = await Promise.all([
        send(
          'post',
          '/outlets',
          managerA.cookie,
          outlet('Spice Garden Colaba', 'COL'),
        ),
        // Even at the manager's own outlet.
        send('post', `/outlets/${andheri}/deactivate`, managerA.cookie, {
          reason: 'Closing early',
        }),
        send('post', `/outlets/${andheri}/activate`, managerA.cookie),
        send('post', `/outlets/${bandra}/deactivate`, managerA.cookie, {
          reason: 'not mine',
        }),
      ]);
      for (const res of attempts) {
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
      }
      const list = await get('/outlets?pageSize=100', owner.cookie);
      expect(list.body.data.map((o: { code: string }) => o.code)).not.toContain(
        'COL',
      );
      expect(await myOutlets(managerA.cookie)).toEqual(['AND']);
    });

    it("keeps an outlet's code and GST details for owners", async () => {
      for (const body of [
        { code: 'ANX' },
        { gstType: 'composition', gstin: '27AAPFU0939F1ZV' },
        { phone: '91234 56789', code: 'ANX' },
      ]) {
        const res = await send(
          'patch',
          `/outlets/${andheri}`,
          managerA.cookie,
          body,
        );
        expect(res.status).toBe(403);
        expect(res.body.error.details[0].message).toBe(
          'Only an owner can change this.',
        );
      }
      // Nothing from the refused requests was saved, not even the phone.
      const after = await get(`/outlets/${andheri}`, owner.cookie);
      expect(after.body).toMatchObject({
        code: 'AND',
        gstType: 'unregistered',
        phone: '+919876543210',
      });
      // Sending the same code back with other changes is not a change to it.
      await send('patch', `/outlets/${andheri}`, managerA.cookie, {
        code: 'AND',
        area: 'Andheri West',
      }).expect(200);
      await send('patch', `/outlets/${andheri}`, owner.cookie, {
        code: 'ANH',
      }).expect(200);
    });

    it('keeps the business profile, the defaults and setup for owners', async () => {
      // A manager can read them, to see what applies.
      await get('/restaurant', managerA.cookie).expect(200);
      await get('/restaurant/outlet-defaults', managerA.cookie).expect(200);
      const attempts = await Promise.all([
        send('patch', '/restaurant', managerA.cookie, { name: 'Taken Over' }),
        send('patch', '/restaurant/outlet-defaults', managerA.cookie, {
          rounding: 'none',
        }),
        send('put', '/restaurant/onboarding', managerA.cookie, { step: 3 }),
        send('post', '/restaurant/onboarding/complete', managerA.cookie),
      ]);
      for (const res of attempts) expect(res.status).toBe(403);
      const me = await get('/auth/me', managerA.cookie);
      expect(me.body.permissions).toContain('restaurant.manage');
      expect(me.body.permissions).not.toContain('business.manage');
      expect((await get('/auth/me', owner.cookie)).body.permissions).toContain(
        'business.manage',
      );
    });

    it('leaves an inactive outlet out of the outlets to work at', async () => {
      await send('post', `/outlets/${bandra}/deactivate`, owner.cookie, {
        reason: 'Renovation',
      }).expect(200);
      expect(await myOutlets(owner.cookie)).not.toContain('BAN');
      expect(await myOutlets(cashier.cookie)).toEqual(['MAIN']);
      await send('post', `/outlets/${bandra}/activate`, owner.cookie).expect(
        200,
      );
    });

    it('rejects outlets that do not exist or belong to another restaurant', async () => {
      for (const id of [randomUUID(), other.mainId]) {
        const res = await send(
          'put',
          `/staff/${cashier.id}/outlets`,
          owner.cookie,
          { outletIds: [id] },
        );
        expect(res.status).toBe(400);
        expect(res.body.error.details[0].field).toBe('outletIds');
      }
      await send('put', `/staff/${cashier.id}/outlets`, owner.cookie, {
        outletIds: ['not-a-uuid'],
      }).expect(400);
      // Another restaurant cannot touch this staff member at all.
      await send('put', `/staff/${cashier.id}/outlets`, other.cookie, {
        outletIds: [other.mainId],
      }).expect(404);
      await send('put', `/staff/${cashier.id}/outlets`, cashier.cookie, {
        outletIds: [],
      }).expect(403);
    });
  });
});
