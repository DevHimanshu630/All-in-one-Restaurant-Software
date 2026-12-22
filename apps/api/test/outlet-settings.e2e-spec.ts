import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AuditModule } from '../src/audit/audit.module.js';
import { AuthModule } from '../src/auth/auth.module.js';
import { CacheModule } from '../src/cache/cache.module.js';
import { DAYS, localTime, shiftDate } from '../src/common/business-time.js';
import { ConfigModule } from '../src/config/config.module.js';
import { configureApp, initApp } from '../src/configure-app.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { PlatformDbService } from '../src/database/platform-db.service.js';
import { JsonLogger } from '../src/logging/json-logger.js';
import { MailModule } from '../src/mail/mail.module.js';
import { OutletSettingsService } from '../src/outlets/outlet-settings.service.js';
import { OutletsModule } from '../src/outlets/outlets.module.js';
import { StaffModule } from '../src/staff/staff.module.js';
import { TenantContext } from '../src/database/tenant-context.js';

const RUN = randomUUID().slice(0, 8);
const email = (name: string) => `${name}-${RUN}@settings-test.example`;
const PASSWORD = 'blue kettle forty';
const NEW_PASSWORD = 'green ladder sixty';

type Slots = { opens: string; closes: string }[];
const week = (slots: Slots): Record<string, Slots> =>
  Object.fromEntries(DAYS.map((day) => [day, slots]));
const LUNCH_DINNER = [
  { opens: '11:00', closes: '15:00' },
  { opens: '18:00', closes: '01:00' },
];
const SECOND_OUTLET = {
  name: 'Spice Garden Andheri',
  code: 'AND',
  addressLine1: '5 Veera Desai Road',
  city: 'Mumbai',
  state: '27',
  pinCode: '400053',
  gstType: 'unregistered',
};

describe('Outlet settings and opening hours (e2e)', () => {
  let app: INestApplication<App>;
  let platform: PlatformDbService;
  const http = () => request(app.getHttpServer());
  const cookieOf = (res: request.Response) =>
    (res.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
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
    const outlets = await http()
      .get('/api/v1/outlets')
      .set('Cookie', cookieOf(res));
    return {
      cookie: cookieOf(res),
      tenantId: res.body.tenant.id as string,
      outletId: outlets.body.data[0].id as string,
    };
  };
  const staffCookie = async (ownerCookie: string, role: string) => {
    const number = `9${String(randomInt(100_000_000, 999_999_999))}`;
    const created = await http()
      .post('/api/v1/staff')
      .set('Cookie', ownerCookie)
      .send({ name: 'Staff ' + role, role, mobile: number });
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
    ).map((r) => r.metadata as Record<string, any>);

  let owner: Awaited<ReturnType<typeof signupOwner>>;
  let other: Awaited<ReturnType<typeof signupOwner>>;
  let cashier: string;
  let secondId: string;
  const get = (path: string, cookie = owner.cookie) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (
    method: 'patch' | 'put' | 'delete',
    path: string,
    body?: object,
    cookie = owner.cookie,
  ) => http()[method](`/api/v1${path}`).set('Cookie', cookie).send(body);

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
    cashier = await staffCookie(owner.cookie, 'cashier');
  });

  afterAll(async () => {
    const users = await platform.db
      .selectFrom('users')
      .select('tenant_id')
      .where('email', 'like', `%-${RUN}@settings-test.example`)
      .execute();
    const ids = [...new Set(users.map((u) => u.tenant_id))];
    if (ids.length > 0)
      await platform.db.deleteFrom('tenants').where('id', 'in', ids).execute();
    await app.close();
  });

  describe('timezone, currency and business day', () => {
    it('gives a new outlet India time, rupees and a day that starts at midnight', async () => {
      const res = await get(`/outlets/${owner.outletId}`);
      expect(res.body).toMatchObject({
        timezone: 'Asia/Kolkata',
        currency: 'INR',
        businessDayStart: '00:00',
      });
    });

    it('saves a later business day start and records the change', async () => {
      const res = await send('patch', `/outlets/${owner.outletId}`, {
        businessDayStart: '04:00',
      });
      expect(res.status).toBe(200);
      expect(res.body.businessDayStart).toBe('04:00');
      const [entry] = await auditOf(owner.tenantId, 'outlet.updated');
      expect(entry.changes.businessDayStart).toEqual({
        from: '00:00',
        to: '04:00',
      });
    });

    it.each([
      [{ businessDayStart: '4am' }, 'businessDayStart'],
      [{ businessDayStart: '18:00' }, 'businessDayStart'],
      [{ timezone: 'Mars/Olympus' }, 'timezone'],
      [{ currency: 'USD' }, 'currency'],
    ])('rejects %j', async (body, field) => {
      const res = await send('patch', `/outlets/${owner.outletId}`, body);
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].field).toBe(field);
    });

    it('counts a bill after midnight for the previous business day', async () => {
      const service = app.get(OutletSettingsService);
      const at = (utc: string) =>
        TenantContext.run(owner.tenantId, () =>
          service.openStatus(owner.outletId, new Date(utc)),
        );
      // 01:45 on 17 December in India.
      expect(await at('2026-12-16T20:15:00Z')).toMatchObject({
        localDate: '2026-12-17',
        localTime: '01:45',
        businessDate: '2026-12-16',
      });
      // 04:30 the same morning.
      expect((await at('2026-12-16T23:00:00Z')).businessDate).toBe(
        '2026-12-17',
      );
    });
  });

  describe('opening hours', () => {
    it('counts an outlet with no hours as open', async () => {
      const hours = await get(`/outlets/${owner.outletId}/hours`);
      expect(hours.body).toMatchObject({ weekly: null, specialDays: [] });
      const status = await get(`/outlets/${owner.outletId}/open-status`);
      expect(status.body).toMatchObject({ hoursSet: false, open: true });
    });

    it('saves two slots a day, one ending after midnight', async () => {
      const weekly: Record<string, Slots> = {
        ...week(LUNCH_DINNER),
        monday: [],
      };
      // Slots sent out of order come back in order.
      weekly.tuesday = [...LUNCH_DINNER].reverse();
      const res = await send('put', `/outlets/${owner.outletId}/hours`, {
        weekly,
      });
      expect(res.status).toBe(200);
      expect(res.body.weekly.monday).toEqual([]);
      expect(res.body.weekly.tuesday).toEqual(LUNCH_DINNER);
      expect(res.body.weekly.sunday[1]).toEqual({
        opens: '18:00',
        closes: '01:00',
      });
      const [entry] = await auditOf(owner.tenantId, 'outlet.hours_updated');
      expect(entry.changes.weekly.from).toBeNull();
    });

    it('rejects overlapping slots and names the day', async () => {
      const weekly = {
        ...week(LUNCH_DINNER),
        friday: [
          { opens: '11:00', closes: '15:00' },
          { opens: '14:00', closes: '18:00' },
        ],
      };
      const res = await send('put', `/outlets/${owner.outletId}/hours`, {
        weekly,
      });
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].field).toBe('weekly.friday');
      // Nothing was saved.
      const after = await get(`/outlets/${owner.outletId}/hours`);
      expect(after.body.weekly.friday).toEqual(LUNCH_DINNER);
    });

    it('rejects a time that is not a time, and a missing day', async () => {
      const bad = await send('put', `/outlets/${owner.outletId}/hours`, {
        weekly: {
          ...week(LUNCH_DINNER),
          sunday: [{ opens: '25:00', closes: '9' }],
        },
      });
      expect(bad.status).toBe(400);
      const { sunday: _sunday, ...sixDays } = week(LUNCH_DINNER);
      const missing = await send('put', `/outlets/${owner.outletId}/hours`, {
        weekly: sixDays,
      });
      expect(missing.status).toBe(400);
    });

    it('reports open and closed from the saved hours', async () => {
      const service = app.get(OutletSettingsService);
      const at = (utc: string) =>
        TenantContext.run(owner.tenantId, () =>
          service.openStatus(owner.outletId, new Date(utc)),
        );
      // Thursday 17 December 2026, 12:30 in India.
      expect(await at('2026-12-17T07:00:00Z')).toMatchObject({
        open: true,
        closesAt: '15:00',
      });
      // 16:00: between lunch and dinner.
      expect(await at('2026-12-17T10:30:00Z')).toMatchObject({
        open: false,
        opensAt: { date: '2026-12-17', time: '18:00' },
      });
      // Monday 21 December is closed all day; the next opening is Tuesday.
      expect(await at('2026-12-21T07:00:00Z')).toMatchObject({
        open: false,
        opensAt: { date: '2026-12-22', time: '11:00' },
      });
    });

    it('lets a special day replace the weekly hours for its date', async () => {
      const today = localTime(new Date(), 'Asia/Kolkata').date;
      const date = shiftDate(today, 10);
      const closed = await send(
        'put',
        `/outlets/${owner.outletId}/special-days/${date}`,
        { slots: [], note: ' Staff outing ' },
      );
      expect(closed.status).toBe(200);
      expect(closed.body).toEqual({ date, slots: [], note: 'Staff outing' });

      // Saving the same date again replaces it.
      const short = await send(
        'put',
        `/outlets/${owner.outletId}/special-days/${date}`,
        { slots: [{ opens: '12:00', closes: '16:00' }] },
      );
      expect(short.body).toEqual({
        date,
        slots: [{ opens: '12:00', closes: '16:00' }],
        note: null,
      });
      const hours = await get(`/outlets/${owner.outletId}/hours`);
      expect(hours.body.specialDays).toEqual([short.body]);

      const service = app.get(OutletSettingsService);
      // 17:00 in India on that date: open by the weekly hours only on days
      // with a dinner slot from 18:00, so closed either way; 13:00 is the test.
      const status = await TenantContext.run(owner.tenantId, () =>
        service.openStatus(owner.outletId, new Date(`${date}T10:00:00Z`)),
      );
      // 15:30 in India: inside the special slot, outside the weekly lunch slot.
      expect(status).toMatchObject({ open: true, closesAt: '16:00' });

      await send(
        'delete',
        `/outlets/${owner.outletId}/special-days/${date}`,
      ).expect(204);
      const after = await get(`/outlets/${owner.outletId}/hours`);
      expect(after.body.specialDays).toEqual([]);
      expect(
        await auditOf(owner.tenantId, 'outlet.special_day_set'),
      ).toHaveLength(2);
      expect(
        await auditOf(owner.tenantId, 'outlet.special_day_removed'),
      ).toHaveLength(1);
    });

    it('rejects a past date, an unreal date and overlapping special slots', async () => {
      const path = (date: string) =>
        `/outlets/${owner.outletId}/special-days/${date}`;
      expect(
        (await send('put', path('2020-01-01'), { slots: [] })).status,
      ).toBe(400);
      expect(
        (await send('put', path('2027-02-30'), { slots: [] })).status,
      ).toBe(400);
      const today = localTime(new Date(), 'Asia/Kolkata').date;
      const overlap = await send('put', path(shiftDate(today, 3)), {
        slots: [
          { opens: '10:00', closes: '14:00' },
          { opens: '13:00', closes: '15:00' },
        ],
      });
      expect(overlap.status).toBe(400);
    });

    it('starts a new outlet with the hours and business day of the first', async () => {
      const created = await http()
        .post('/api/v1/outlets')
        .set('Cookie', owner.cookie)
        .send(SECOND_OUTLET);
      expect(created.status).toBe(201);
      secondId = created.body.id;
      expect(created.body.businessDayStart).toBe('04:00');
      const hours = await get(`/outlets/${secondId}/hours`);
      expect(hours.body.weekly.tuesday).toEqual(LUNCH_DINNER);
      expect(hours.body.weekly.monday).toEqual([]);
    });
  });

  describe('outlet settings', () => {
    it('starts every outlet from the built-in settings, with its code as bill prefix', async () => {
      const res = await get(`/outlets/${secondId}/settings`);
      expect(res.status).toBe(200);
      expect(res.body.overridden).toEqual([]);
      expect(res.body.settings).toEqual({
        orderTypes: ['dine_in', 'takeaway'],
        paymentMethods: ['cash', 'card', 'upi'],
        billHeader: '',
        billFooter: 'Thank you. Please visit again.',
        rounding: 'nearest_rupee',
        serviceChargePercent: 0,
        serviceChargeOrderTypes: ['dine_in'],
        printAfterPayment: false,
        packagingChargePaise: 0,
        deliveryChargePaise: 0,
        kitchenAcceptStep: false,
        kitchenTargetMinutes: 15,
        kotPrinting: false,
        expiryWarningDays: 7,
        foodCostTargetPercent: 35,
        purchaseApprovalLimitPaise: 5000000,
        billPrefix: 'AND',
      });
    });

    it('changes one outlet without changing another', async () => {
      const res = await send('patch', `/outlets/${secondId}/settings`, {
        orderTypes: ['delivery', 'dine_in', 'delivery'],
        billPrefix: 'and25',
        serviceChargePercent: 7.5,
      });
      expect(res.status).toBe(200);
      expect(res.body.settings).toMatchObject({
        orderTypes: ['dine_in', 'delivery'],
        billPrefix: 'AND25',
        serviceChargePercent: 7.5,
      });
      expect(res.body.overridden.sort()).toEqual([
        'billPrefix',
        'orderTypes',
        'serviceChargePercent',
      ]);
      const main = await get(`/outlets/${owner.outletId}/settings`);
      expect(main.body.settings).toMatchObject({
        orderTypes: ['dine_in', 'takeaway'],
        billPrefix: 'MAIN',
        serviceChargePercent: 0,
      });
      const [entry] = await auditOf(owner.tenantId, 'outlet.settings_updated');
      expect(entry.changes.serviceChargePercent).toEqual({ from: 0, to: 7.5 });
      expect(entry.changes.billPrefix).toEqual({ from: 'AND', to: 'AND25' });
    });

    it('uses the restaurant default where an outlet has no value of its own', async () => {
      const res = await send('patch', '/restaurant/outlet-defaults', {
        billFooter: 'Thank you for dining with us.',
        orderTypes: ['takeaway'],
        paymentMethods: ['upi', 'cash'],
      });
      expect(res.status).toBe(200);
      expect(res.body.settings.paymentMethods).toEqual(['cash', 'upi']);
      expect(res.body.changed.sort()).toEqual([
        'billFooter',
        'orderTypes',
        'paymentMethods',
      ]);

      const main = await get(`/outlets/${owner.outletId}/settings`);
      expect(main.body.settings).toMatchObject({
        billFooter: 'Thank you for dining with us.',
        orderTypes: ['takeaway'],
        paymentMethods: ['cash', 'upi'],
      });
      // The outlet that chose its own order types keeps them.
      const second = await get(`/outlets/${secondId}/settings`);
      expect(second.body.settings.orderTypes).toEqual(['dine_in', 'delivery']);
      expect(second.body.settings.billFooter).toBe(
        'Thank you for dining with us.',
      );
      expect(second.body.defaults.orderTypes).toEqual(['takeaway']);
      expect(
        await auditOf(owner.tenantId, 'restaurant.outlet_defaults_updated'),
      ).toHaveLength(1);
    });

    it('resets a setting to the restaurant default with null', async () => {
      const res = await send('patch', `/outlets/${secondId}/settings`, {
        orderTypes: null,
        billPrefix: null,
      });
      expect(res.status).toBe(200);
      expect(res.body.settings.orderTypes).toEqual(['takeaway']);
      expect(res.body.settings.billPrefix).toBe('AND');
      expect(res.body.overridden).toEqual(['serviceChargePercent']);
    });

    it('does not record a save that changes nothing', async () => {
      const before = await auditOf(owner.tenantId, 'outlet.settings_updated');
      await send('patch', `/outlets/${secondId}/settings`, {
        serviceChargePercent: 7.5,
      }).expect(200);
      const after = await auditOf(owner.tenantId, 'outlet.settings_updated');
      expect(after).toHaveLength(before.length);
    });

    it.each([
      [{ orderTypes: [] }, 'orderTypes'],
      [{ orderTypes: ['drive_through'] }, 'orderTypes.0'],
      [{ paymentMethods: [] }, 'paymentMethods'],
      [{ serviceChargePercent: 25 }, 'serviceChargePercent'],
      [{ serviceChargePercent: -1 }, 'serviceChargePercent'],
      [{ serviceChargePercent: 5.555 }, 'serviceChargePercent'],
      [{ rounding: 'up' }, 'rounding'],
      [{ billPrefix: 'has space' }, 'billPrefix'],
      [{ billFooter: 'x'.repeat(201) }, 'billFooter'],
    ])('rejects %j', async (body, field) => {
      const res = await send('patch', `/outlets/${secondId}/settings`, body);
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].field).toBe(field);
    });

    it('does not accept a bill prefix as a restaurant default', async () => {
      await send('patch', '/restaurant/outlet-defaults', {
        billPrefix: 'ALL',
      }).expect(200);
      const res = await get(`/outlets/${owner.outletId}/settings`);
      expect(res.body.settings.billPrefix).toBe('MAIN');
    });
  });

  describe('who may do what', () => {
    it('lets a cashier read settings, hours and open status, but not change them', async () => {
      for (const path of ['settings', 'hours', 'open-status']) {
        await get(`/outlets/${owner.outletId}/${path}`, cashier).expect(200);
      }
      const attempts = [
        send(
          'patch',
          `/outlets/${owner.outletId}/settings`,
          { rounding: 'none' },
          cashier,
        ),
        send(
          'put',
          `/outlets/${owner.outletId}/hours`,
          { weekly: null },
          cashier,
        ),
        send(
          'put',
          `/outlets/${owner.outletId}/special-days/2030-01-01`,
          { slots: [] },
          cashier,
        ),
        send(
          'delete',
          `/outlets/${owner.outletId}/special-days/2030-01-01`,
          undefined,
          cashier,
        ),
        send(
          'patch',
          '/restaurant/outlet-defaults',
          { rounding: 'none' },
          cashier,
        ),
      ];
      for (const res of await Promise.all(attempts)) {
        expect(res.status).toBe(403);
      }
      await get('/restaurant/outlet-defaults', cashier).expect(403);
    });

    it('requires sign-in', async () => {
      await http()
        .get(`/api/v1/outlets/${owner.outletId}/settings`)
        .expect(401);
    });

    it("hides another restaurant's outlet completely", async () => {
      const paths = ['settings', 'hours', 'open-status'];
      for (const path of paths) {
        await get(`/outlets/${owner.outletId}/${path}`, other.cookie).expect(
          404,
        );
      }
      await send(
        'patch',
        `/outlets/${owner.outletId}/settings`,
        { rounding: 'none' },
        other.cookie,
      ).expect(404);
      await send(
        'put',
        `/outlets/${owner.outletId}/hours`,
        { weekly: null },
        other.cookie,
      ).expect(404);
      await send(
        'put',
        `/outlets/${owner.outletId}/special-days/2030-01-01`,
        { slots: [] },
        other.cookie,
      ).expect(404);
      // The other restaurant's defaults are its own.
      const defaults = await get('/restaurant/outlet-defaults', other.cookie);
      expect(defaults.body.changed).toEqual([]);
    });
  });
});
