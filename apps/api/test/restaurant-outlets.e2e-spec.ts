import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AuditModule } from '../src/audit/audit.module.js';
import { AuthModule } from '../src/auth/auth.module.js';
import { CacheModule } from '../src/cache/cache.module.js';
import { gstinCheckCharacter } from '../src/common/india.js';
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
const email = (name: string) => `${name}-${RUN}@outlets-test.example`;
const mobile = () => `9${String(randomInt(100_000_000, 999_999_999))}`;
const PASSWORD = 'blue kettle forty';
const NEW_PASSWORD = 'green ladder sixty';
/** A GSTIN with a correct check character for the given state. */
const gstin = (state: string, pan = 'AAPFU0939F') => {
  const first14 = `${state}${pan}1Z`;
  return first14 + gstinCheckCharacter(first14);
};

const PROFILE = {
  name: 'Spice Garden',
  legalName: 'Spice Garden Foods Private Limited',
  phone: '022 2345 6789',
  email: 'Accounts@SpiceGarden.example',
  addressLine1: '14 Linking Road',
  area: 'Bandra West',
  city: 'Mumbai',
  state: '27',
  pinCode: '400050',
};
const OUTLET = {
  name: 'Spice Garden Andheri',
  code: 'and',
  phone: '98765 43210',
  addressLine1: '5 Veera Desai Road',
  city: 'Mumbai',
  state: '27',
  pinCode: '400053',
  gstType: 'regular',
  gstin: gstin('27'),
  fssaiNumber: '10012345000123',
  fssaiExpiry: '2027-03-31',
};

describe('Restaurant profile and outlets (e2e)', () => {
  let app: INestApplication<App>;
  let platform: PlatformDbService;
  const http = () => request(app.getHttpServer());
  const cookieOf = (res: request.Response) =>
    (res.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
  const signupOwner = async (name: string, restaurant = 'Spice Garden') => {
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
  const onboard = async (
    ownerCookie: string,
    role: string,
    outletIds?: string[],
  ) => {
    const number = mobile();
    const created = await http()
      .post('/api/v1/staff')
      .set('Cookie', ownerCookie)
      .send({ name: 'Staff ' + role, role, mobile: number, outletIds });
    const first = await http()
      .post('/api/v1/auth/login')
      .send({ identifier: number, password: created.body.temporaryPassword });
    const cookie = cookieOf(first);
    await http()
      .post('/api/v1/auth/change-password')
      .set('Cookie', cookie)
      .send({
        currentPassword: created.body.temporaryPassword,
        newPassword: NEW_PASSWORD,
      })
      .expect(204);
    return cookie;
  };
  const auditOf = async (tenantId: string, action: string) =>
    (
      await platform.db
        .selectFrom('audit_logs')
        .select('metadata')
        .where('tenant_id', '=', tenantId)
        .where('action', '=', action)
        .execute()
    ).map((r) => r.metadata as Record<string, unknown>);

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
  });

  afterAll(async () => {
    const users = await platform.db
      .selectFrom('users')
      .select('tenant_id')
      .where('email', 'like', `%-${RUN}@outlets-test.example`)
      .execute();
    const ids = [...new Set(users.map((u) => u.tenant_id))];
    if (ids.length > 0)
      await platform.db.deleteFrom('tenants').where('id', 'in', ids).execute();
    await app.close();
  });

  describe('setup wizard progress', () => {
    const get = (cookie: string) =>
      http().get('/api/v1/restaurant/onboarding').set('Cookie', cookie);
    const finish = (cookie: string, step: unknown) =>
      http()
        .put('/api/v1/restaurant/onboarding')
        .set('Cookie', cookie)
        .send({ step });
    const complete = (cookie: string) =>
      http()
        .post('/api/v1/restaurant/onboarding/complete')
        .set('Cookie', cookie);
    const me = async (cookie: string) =>
      (await http().get('/api/v1/auth/me').set('Cookie', cookie)).body;
    let fresh: Awaited<ReturnType<typeof signupOwner>>;

    beforeAll(async () => {
      fresh = await signupOwner('wizard', 'Wizard Wok');
    });

    it('starts a new restaurant at step 0, not completed', async () => {
      expect((await get(fresh.cookie)).body).toEqual({
        step: 0,
        completed: false,
      });
      expect((await me(fresh.cookie)).onboardingComplete).toBe(false);
    });

    it('remembers the last finished step and never goes backwards', async () => {
      expect((await finish(fresh.cookie, 2)).body).toEqual({
        step: 2,
        completed: false,
      });
      expect((await finish(fresh.cookie, 1)).body.step).toBe(2);
      expect((await get(fresh.cookie)).body.step).toBe(2);
      for (const bad of [0, 4, 1.5, 'two']) {
        expect((await finish(fresh.cookie, bad)).status).toBe(400);
      }
    });

    it('cannot be completed before the restaurant details are filled in', async () => {
      const res = await complete(fresh.cookie);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('ONBOARDING_INCOMPLETE');
    });

    it('completes once, records it, and tells the session', async () => {
      await http()
        .patch('/api/v1/restaurant')
        .set('Cookie', fresh.cookie)
        .send(PROFILE)
        .expect(200);
      expect((await complete(fresh.cookie)).body).toEqual({
        step: 3,
        completed: true,
      });
      // A second call changes nothing.
      expect((await complete(fresh.cookie)).status).toBe(200);
      expect(
        await auditOf(fresh.tenantId, 'restaurant.onboarding_completed'),
      ).toHaveLength(1);
      expect((await me(fresh.cookie)).onboardingComplete).toBe(true);
      const login = await http()
        .post('/api/v1/auth/login')
        .send({ identifier: email('wizard'), password: PASSWORD });
      expect(login.body.onboardingComplete).toBe(true);
    });

    it('is for owners and managers of the same restaurant only', async () => {
      const waiter = await onboard(fresh.cookie, 'waiter');
      expect((await get(waiter)).status).toBe(403);
      expect((await finish(waiter, 1)).status).toBe(403);
      expect((await complete(waiter)).status).toBe(403);
      // Another restaurant has its own progress.
      expect((await get(owner.cookie)).body.completed).toBe(false);
    });
  });

  describe('restaurant profile', () => {
    const patch = (cookie: string, body: Record<string, unknown>) =>
      http().patch('/api/v1/restaurant').set('Cookie', cookie).send(body);

    it('starts with only the name from sign-up, and is not complete', async () => {
      const res = await http()
        .get('/api/v1/restaurant')
        .set('Cookie', owner.cookie);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        name: 'Spice Garden',
        legalName: null,
        city: null,
        currency: 'INR',
        country: 'IN',
        pricesIncludeTax: false,
        profileComplete: false,
      });
    });

    it('saves the profile, tidying the phone and email', async () => {
      const res = await patch(owner.cookie, PROFILE);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        legalName: 'Spice Garden Foods Private Limited',
        phone: '+912223456789',
        email: 'accounts@spicegarden.example',
        state: '27',
        pinCode: '400050',
        profileComplete: true,
      });
      expect(
        await auditOf(owner.tenantId, 'restaurant.profile_created'),
      ).toHaveLength(1);
    });

    it('rejects invalid values with one message per field, and saves nothing', async () => {
      const res = await patch(owner.cookie, {
        name: '',
        phone: '12345',
        state: 'XX',
        pinCode: '4000',
        email: 'not-an-email',
        city: 'Pune',
      });
      expect(res.status).toBe(400);
      const fields = res.body.error.details.map(
        (d: { field: string }) => d.field,
      );
      expect(fields).toEqual(
        expect.arrayContaining(['name', 'phone', 'state', 'pinCode', 'email']),
      );
      const after = await http()
        .get('/api/v1/restaurant')
        .set('Cookie', owner.cookie);
      expect(after.body.city).toBe('Mumbai');
    });

    it('updates one field and records the old and new value', async () => {
      const res = await patch(owner.cookie, {
        phone: '98200 12345',
        pricesIncludeTax: true,
      });
      expect(res.body).toMatchObject({
        phone: '+919820012345',
        pricesIncludeTax: true,
      });
      const [entry] = await auditOf(owner.tenantId, 'restaurant.updated');
      expect(entry.changes).toEqual({
        phone: { from: '+912223456789', to: '+919820012345' },
        pricesIncludeTax: { from: false, to: true },
      });
    });

    it('records nothing when nothing changed', async () => {
      await patch(owner.cookie, { phone: '9820012345' });
      expect(await auditOf(owner.tenantId, 'restaurant.updated')).toHaveLength(
        1,
      );
    });

    it('lets an optional field be cleared', async () => {
      const res = await patch(owner.cookie, { email: '', area: '' });
      expect(res.body).toMatchObject({
        email: null,
        area: null,
        profileComplete: true,
      });
    });

    it('only owners and managers may read or change it', async () => {
      const manager = await onboard(owner.cookie, 'manager');
      const cashier = await onboard(owner.cookie, 'cashier');
      expect(
        (await http().get('/api/v1/restaurant').set('Cookie', manager)).status,
      ).toBe(200);
      expect(
        (await http().get('/api/v1/restaurant').set('Cookie', cashier)).status,
      ).toBe(403);
      expect((await patch(cashier, { name: 'Hacked' })).status).toBe(403);
      expect((await http().get('/api/v1/restaurant')).status).toBe(401);
    });

    it('one restaurant cannot read or change another', async () => {
      const other = await signupOwner('bela', 'Bela Bistro');
      expect(
        (await http().get('/api/v1/restaurant').set('Cookie', other.cookie))
          .body.name,
      ).toBe('Bela Bistro');
      await patch(other.cookie, { name: 'Bela Bistro Renamed' });
      expect(
        (await http().get('/api/v1/restaurant').set('Cookie', owner.cookie))
          .body.name,
      ).toBe('Spice Garden');
    });
  });

  describe('outlets', () => {
    const list = (
      cookie: string,
      query: Record<string, string | number> = {},
    ) => http().get('/api/v1/outlets').query(query).set('Cookie', cookie);
    const create = (cookie: string, body: Record<string, unknown>) =>
      http().post('/api/v1/outlets').set('Cookie', cookie).send(body);
    let mainId: string;
    let andheriId: string;

    it('sign-up creates the first outlet, named after the restaurant', async () => {
      const res = await list(owner.cookie);
      expect(res.status).toBe(200);
      expect(res.body.meta.total).toBe(1);
      expect(res.body.data[0]).toMatchObject({
        name: 'Spice Garden',
        code: 'MAIN',
        status: 'active',
        gstType: 'unregistered',
        gstin: null,
      });
      mainId = res.body.data[0].id;
    });

    it('adds a second outlet with GST and FSSAI details', async () => {
      const res = await create(owner.cookie, OUTLET);
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        name: 'Spice Garden Andheri',
        code: 'AND',
        phone: '+919876543210',
        gstType: 'regular',
        gstin: gstin('27'),
        fssaiNumber: '10012345000123',
        fssaiExpiry: '2027-03-31',
        status: 'active',
      });
      andheriId = res.body.id;
      expect(
        (await auditOf(owner.tenantId, 'outlet.created'))[0],
      ).toMatchObject({ outletId: andheriId, code: 'AND' });
    });

    it('keeps names and codes unique inside the restaurant, ignoring case', async () => {
      const name = await create(owner.cookie, {
        ...OUTLET,
        name: 'SPICE GARDEN ANDHERI',
        code: 'AN2',
      });
      expect(name.status).toBe(409);
      expect(name.body.error.details[0].field).toBe('name');
      const code = await create(owner.cookie, {
        ...OUTLET,
        name: 'Another Name',
        code: 'AND',
      });
      expect(code.status).toBe(409);
      expect(code.body.error.details[0].field).toBe('code');
    });

    it('another restaurant can use the same name and code', async () => {
      const other = await signupOwner('carl', 'Carl Cafe');
      expect((await create(other.cookie, OUTLET)).status).toBe(201);
    });

    it('rejects invalid values with one message per field', async () => {
      const res = await create(owner.cookie, {
        name: 'X',
        code: 'has space',
        addressLine1: '',
        city: '',
        state: '99',
        pinCode: '12',
        gstType: 'vat',
        fssaiNumber: '123',
        fssaiExpiry: '31-03-2027',
        phone: 'abc',
      });
      expect(res.status).toBe(400);
      const fields = res.body.error.details.map(
        (d: { field: string }) => d.field,
      );
      expect(fields).toEqual(
        expect.arrayContaining([
          'name',
          'code',
          'addressLine1',
          'city',
          'state',
          'pinCode',
          'gstType',
          'fssaiNumber',
          'fssaiExpiry',
          'phone',
        ]),
      );
    });

    describe('GST rules', () => {
      const base = { ...OUTLET, name: 'GST Test', code: 'GST' };
      const attempt = (body: Record<string, unknown>) =>
        create(owner.cookie, { ...base, ...body });

      it('rejects a GSTIN with a typing mistake', async () => {
        const wrong =
          gstin('27').slice(0, 14) + (gstin('27')[14] === 'A' ? 'B' : 'A');
        const res = await attempt({ gstin: wrong });
        expect(res.status).toBe(400);
        expect(res.body.error.details[0]).toMatchObject({ field: 'gstin' });
        expect(res.body.error.details[0].message).toMatch(/not valid/);
      });

      it('rejects a GSTIN from a different state than the address', async () => {
        const res = await attempt({ gstin: gstin('29') });
        expect(res.status).toBe(400);
        expect(res.body.error.details[0].message).toBe(
          'This GSTIN belongs to Karnataka, but the address is in Maharashtra.',
        );
      });

      it('requires a GSTIN when registered, and none when not', async () => {
        expect(
          (await attempt({ gstin: '' })).body.error.details[0].message,
        ).toBe('Enter the GSTIN of this outlet.');
        expect(
          (await attempt({ gstType: 'unregistered' })).body.error.details[0]
            .message,
        ).toMatch(/Remove the GSTIN/);
        const ok = await attempt({ gstType: 'unregistered', gstin: '' });
        expect(ok.status).toBe(201);
        expect(ok.body).toMatchObject({ gstType: 'unregistered', gstin: null });
      });

      it('accepts the composition scheme with a matching GSTIN', async () => {
        const res = await attempt({
          name: 'Composition Test',
          code: 'CMP',
          gstType: 'composition',
        });
        expect(res.status).toBe(201);
      });

      it('checks the state again when only the address changes', async () => {
        const res = await http()
          .patch(`/api/v1/outlets/${andheriId}`)
          .set('Cookie', owner.cookie)
          .send({ state: '29', city: 'Bengaluru', pinCode: '560001' });
        expect(res.status).toBe(400);
        expect(res.body.error.details[0].field).toBe('gstin');
        expect(
          (
            await http()
              .get(`/api/v1/outlets/${andheriId}`)
              .set('Cookie', owner.cookie)
          ).body.city,
        ).toBe('Mumbai');
      });
    });

    it('updates an outlet and records old and new values', async () => {
      const res = await http()
        .patch(`/api/v1/outlets/${andheriId}`)
        .set('Cookie', owner.cookie)
        .send({ name: 'Spice Garden Andheri West', phone: '' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        name: 'Spice Garden Andheri West',
        phone: null,
        code: 'AND',
      });
      const [entry] = await auditOf(owner.tenantId, 'outlet.updated');
      expect(entry.changes).toEqual({
        name: { from: 'Spice Garden Andheri', to: 'Spice Garden Andheri West' },
        phone: { from: '+919876543210', to: null },
      });
    });

    it('searches by name or code, filters by status and city, and pages', async () => {
      expect(
        (await list(owner.cookie, { q: 'andheri' })).body.data.map(
          (o: { code: string }) => o.code,
        ),
      ).toEqual(['AND']);
      expect(
        (await list(owner.cookie, { q: 'main' })).body.data.map(
          (o: { code: string }) => o.code,
        ),
      ).toEqual(['MAIN']);
      expect(
        (await list(owner.cookie, { city: 'mumbai' })).body.meta.total,
      ).toBeGreaterThanOrEqual(3);
      expect(
        (await list(owner.cookie, { city: 'Delhi' })).body.meta.total,
      ).toBe(0);
      const page = await list(owner.cookie, { pageSize: 2, sort: 'code:asc' });
      expect(page.body.data).toHaveLength(2);
      expect(page.body.meta.totalPages).toBeGreaterThan(1);
      expect((await list(owner.cookie, { sort: 'gstin:asc' })).status).toBe(
        400,
      );
    });

    it('deactivates with a reason, keeps the outlet, and reactivates it unchanged', async () => {
      const noReason = await http()
        .post(`/api/v1/outlets/${andheriId}/deactivate`)
        .set('Cookie', owner.cookie)
        .send({});
      expect(noReason.status).toBe(400);
      const off = await http()
        .post(`/api/v1/outlets/${andheriId}/deactivate`)
        .set('Cookie', owner.cookie)
        .send({ reason: 'Closed for renovation' });
      expect(off.body).toMatchObject({
        status: 'inactive',
        deactivationReason: 'Closed for renovation',
      });
      expect(
        (await list(owner.cookie, { status: 'inactive' })).body.data.map(
          (o: { id: string }) => o.id,
        ),
      ).toEqual([andheriId]);
      expect(
        (await auditOf(owner.tenantId, 'outlet.deactivated'))[0],
      ).toMatchObject({ outletId: andheriId, reason: 'Closed for renovation' });

      const on = await http()
        .post(`/api/v1/outlets/${andheriId}/activate`)
        .set('Cookie', owner.cookie);
      expect(on.body).toMatchObject({
        status: 'active',
        deactivationReason: null,
        gstin: gstin('27'),
        fssaiNumber: '10012345000123',
      });
      expect(await auditOf(owner.tenantId, 'outlet.activated')).toHaveLength(1);
    });

    it('never lets the last active outlet be closed, even with two requests at once', async () => {
      const solo = await signupOwner('dina', 'Dina Diner');
      const only = (await list(solo.cookie)).body.data[0].id as string;
      const last = await http()
        .post(`/api/v1/outlets/${only}/deactivate`)
        .set('Cookie', solo.cookie)
        .send({ reason: 'Closing' });
      expect(last.status).toBe(409);
      expect(last.body.error.code).toBe('LAST_OUTLET');

      const second = (
        await create(solo.cookie, {
          ...OUTLET,
          gstType: 'unregistered',
          gstin: '',
        })
      ).body.id as string;
      const [a, b] = await Promise.all([
        http()
          .post(`/api/v1/outlets/${only}/deactivate`)
          .set('Cookie', solo.cookie)
          .send({ reason: 'Race A' }),
        http()
          .post(`/api/v1/outlets/${second}/deactivate`)
          .set('Cookie', solo.cookie)
          .send({ reason: 'Race B' }),
      ]);
      expect([a.status, b.status].sort((x, y) => x - y)).toEqual([200, 409]);
      expect(
        (await list(solo.cookie, { status: 'active' })).body.meta.total,
      ).toBe(1);
    });

    it('only owners and managers may manage outlets', async () => {
      const manager = await onboard(owner.cookie, 'manager', [mainId]);
      const waiter = await onboard(owner.cookie, 'waiter', [mainId]);
      expect((await list(manager)).status).toBe(200);
      expect((await list(waiter)).status).toBe(403);
      expect((await create(waiter, OUTLET)).status).toBe(403);
      expect((await http().get('/api/v1/outlets')).status).toBe(401);
    });

    it("one restaurant cannot see or change another's outlets", async () => {
      const other = await signupOwner('eli', 'Eli Eats');
      expect(
        (await list(other.cookie)).body.data.map((o: { id: string }) => o.id),
      ).not.toContain(mainId);
      const attempts = await Promise.all([
        http().get(`/api/v1/outlets/${mainId}`).set('Cookie', other.cookie),
        http()
          .patch(`/api/v1/outlets/${mainId}`)
          .set('Cookie', other.cookie)
          .send({ name: 'Taken Over' }),
        http()
          .post(`/api/v1/outlets/${mainId}/deactivate`)
          .set('Cookie', other.cookie)
          .send({ reason: 'sabotage' }),
        http()
          .post(`/api/v1/outlets/${mainId}/activate`)
          .set('Cookie', other.cookie),
      ]);
      for (const res of attempts) expect(res.status).toBe(404);
      expect(
        (
          await http()
            .get(`/api/v1/outlets/${mainId}`)
            .set('Cookie', owner.cookie)
        ).body.name,
      ).toBe('Spice Garden');
      expect(
        (
          await http()
            .get('/api/v1/outlets/not-a-uuid')
            .set('Cookie', owner.cookie)
        ).status,
      ).toBe(400);
    });
  });
});
