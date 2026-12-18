import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import sharp from 'sharp';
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
import { MenuModule } from '../src/menu/menu.module.js';
import { OutletsModule } from '../src/outlets/outlets.module.js';
import { StaffModule } from '../src/staff/staff.module.js';

const RUN = randomUUID().slice(0, 8);
const email = (name: string) => `${name}-${RUN}@images-test.example`;
const PASSWORD = 'blue kettle forty';
const NEW_PASSWORD = 'green ladder sixty';

describe('Menu: item photos (e2e)', () => {
  let app: INestApplication<App>;
  let platform: PlatformDbService;
  const http = () => request(app.getHttpServer());
  const cookieOf = (res: request.Response) =>
    (res.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
  const get = (path: string, cookie: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (
    method: 'post' | 'patch' | 'put' | 'delete',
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
      mainId: res.body.outlets[0].id as string,
    };
  };
  const addStaff = async (by: string, role: string, outletIds?: string[]) => {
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
    return cookie;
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

  let owner: Awaited<ReturnType<typeof signupOwner>>;
  let other: Awaited<ReturnType<typeof signupOwner>>;
  let manager: string;
  let cashier: string;
  const category = async (name: string, extra: object = {}) => {
    const res = await send('post', '/menu/categories', owner.cookie, {
      name,
      ...extra,
    });
    expect(res.status).toBe(201);
    return res.body as { id: string; position: number };
  };
  const item = (categoryId: string, name: string, extra: object = {}) =>
    send('post', '/menu/items', owner.cookie, {
      name,
      categoryId,
      foodType: 'veg',
      pricePaise: 24900,
      ...extra,
    });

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
        MenuModule,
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
    manager = await addStaff(owner.cookie, 'manager');
    cashier = await addStaff(owner.cookie, 'cashier');
  });

  afterAll(async () => {
    const users = await platform.db
      .selectFrom('users')
      .select('tenant_id')
      .where('email', 'like', `%-${RUN}@images-test.example`)
      .execute();
    const ids = [...new Set(users.map((u) => u.tenant_id))];
    if (ids.length > 0)
      await platform.db.deleteFrom('tenants').where('id', 'in', ids).execute();
    await app.close();
  });

  let mains: string;
  let pbm: string;
  let branchManager: string;
  let andheri: string;

  const photo = (
    width = 1600,
    height = 1200,
    format: 'jpeg' | 'png' | 'webp' | 'gif' = 'jpeg',
  ) =>
    sharp({
      create: {
        width,
        height,
        channels: 3,
        background: { r: 200, g: 90, b: 40 },
      },
    })
      [format]()
      .toBuffer();
  const upload = (
    itemId: string,
    cookie: string,
    file: Buffer,
    filename = 'dish.jpg',
  ) =>
    http()
      .put(`/api/v1/menu/items/${itemId}/image`)
      .set('Cookie', cookie)
      .attach('image', file, filename);
  const fetchFile = (path: string) =>
    http()
      .get(path)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });

  beforeAll(async () => {
    mains = (await category('Main Course')).id;
    pbm = (await item(mains, 'Paneer Butter Masala', { code: 'PBM' })).body.id;
    const second = await send('post', '/outlets', owner.cookie, {
      name: 'Spice Garden Andheri',
      code: 'AND',
      addressLine1: '5 Veera Desai Road',
      city: 'Mumbai',
      state: '27',
      pinCode: '400053',
      gstType: 'unregistered',
    });
    andheri = second.body.id;
    branchManager = await addStaff(owner.cookie, 'manager', [andheri]);
  });

  describe('uploading', () => {
    let first: { url: string; thumbUrl: string };

    it('starts without a photo', async () => {
      expect(
        (await get(`/menu/items/${pbm}`, owner.cookie)).body.image,
      ).toBeNull();
    });

    it('stores a photo in two sizes and serves both without sign-in', async () => {
      const res = await upload(pbm, owner.cookie, await photo());
      expect(res.status).toBe(200);
      first = res.body.image;
      expect(first.url).toMatch(
        /^\/api\/v1\/files\/tenants\/[0-9a-f-]{36}\/menu\/[0-9a-f-]{36}\/[0-9a-f]{24}-lg\.webp$/,
      );
      expect(first.thumbUrl).toMatch(/-sm\.webp$/);
      expect(first.url).toContain(owner.tenantId);

      const large = await fetchFile(first.url);
      expect(large.status).toBe(200);
      expect(large.headers['content-type']).toBe('image/webp');
      expect(large.headers['cache-control']).toContain('immutable');
      expect(large.headers['x-content-type-options']).toBe('nosniff');
      const largeMeta = await sharp(large.body as Buffer).metadata();
      expect([largeMeta.format, largeMeta.width, largeMeta.height]).toEqual([
        'webp',
        1200,
        900,
      ]);

      const small = await fetchFile(first.thumbUrl);
      const smallMeta = await sharp(small.body as Buffer).metadata();
      expect([smallMeta.width, smallMeta.height]).toEqual([320, 320]);
      const [entry] = await auditOf(owner.tenantId, 'menu.item_image_added');
      expect(entry.name).toBe('Paneer Butter Masala');
    });

    it('does not enlarge a small photo', async () => {
      const res = await upload(
        pbm,
        owner.cookie,
        await photo(400, 300, 'png'),
        'dish.png',
      );
      expect(res.status).toBe(200);
      const meta = await sharp(
        (await fetchFile(res.body.image.url)).body as Buffer,
      ).metadata();
      expect([meta.width, meta.height]).toEqual([400, 300]);
    });

    it('replaces the photo, and the old addresses stop working', async () => {
      const res = await upload(
        pbm,
        owner.cookie,
        await photo(900, 900, 'webp'),
        'dish.webp',
      );
      expect(res.status).toBe(200);
      expect(res.body.image.url).not.toBe(first.url);
      expect((await http().get(first.url)).status).toBe(404);
      expect((await http().get(first.thumbUrl)).status).toBe(404);
      expect((await http().get(res.body.image.thumbUrl)).status).toBe(200);
      expect(
        (await auditOf(owner.tenantId, 'menu.item_image_replaced')).length,
      ).toBeGreaterThanOrEqual(1);
    });

    it('shows the photo in the item list and in the outlet menu', async () => {
      const list = await get('/menu/items?q=pbm', owner.cookie);
      expect(list.body.data[0].image.thumbUrl).toMatch(/-sm\.webp$/);
      const menu = await get(`/outlets/${andheri}/menu`, owner.cookie);
      expect(menu.body.categories[0].items[0].image.url).toMatch(/-lg\.webp$/);
    });

    it('removes the photo and its files', async () => {
      const before = (await get(`/menu/items/${pbm}`, owner.cookie)).body.image;
      const res = await send(
        'delete',
        `/menu/items/${pbm}/image`,
        owner.cookie,
      );
      expect(res.status).toBe(200);
      expect(res.body.image).toBeNull();
      expect((await http().get(before.url)).status).toBe(404);
      // Removing again is fine and records nothing more.
      await send('delete', `/menu/items/${pbm}/image`, owner.cookie).expect(
        200,
      );
      expect(
        await auditOf(owner.tenantId, 'menu.item_image_removed'),
      ).toHaveLength(1);
    });
  });

  describe('what is refused', () => {
    const refused = async (file: Buffer, filename: string) => {
      const res = await upload(pbm, owner.cookie, file, filename);
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].field).toBe('image');
      return res.body.error.details[0].message as string;
    };

    it('a file that is not an image, whatever its name says', async () => {
      expect(
        await refused(Buffer.from('<?php echo "hello"; ?>'), 'dish.jpg'),
      ).toMatch(/not a photo we can read/);
      expect(
        await refused(Buffer.from('%PDF-1.7 not really'), 'menu.png'),
      ).toMatch(/not a photo we can read/);
    });

    it('an image type we do not keep', async () => {
      expect(await refused(await photo(400, 400, 'gif'), 'dish.gif')).toMatch(
        /JPG, PNG or WebP/,
      );
      const svg = Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><script>alert(1)</script><rect width="400" height="400"/></svg>',
      );
      expect(await refused(svg, 'dish.svg')).toMatch(
        /JPG, PNG or WebP|not a photo/,
      );
    });

    it('a photo that is too small or too large', async () => {
      expect(await refused(await photo(120, 120), 'tiny.jpg')).toMatch(
        /too small/,
      );
      const big = Buffer.concat([
        await photo(400, 400),
        Buffer.alloc(5 * 1024 * 1024),
      ]);
      expect(await refused(big, 'huge.jpg')).toMatch(/larger than 5 MB/);
      // Far too large is cut off before it is read in full.
      const enormous = await upload(
        pbm,
        owner.cookie,
        Buffer.alloc(11 * 1024 * 1024),
        'enormous.jpg',
      );
      expect(enormous.status).toBe(413);
      expect(enormous.body.error.code).toBeDefined();
    });

    it('no file at all', async () => {
      const res = await http()
        .put(`/api/v1/menu/items/${pbm}/image`)
        .set('Cookie', owner.cookie);
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].field).toBe('image');
    });

    it('nothing is kept from a refused upload', async () => {
      expect(
        (await get(`/menu/items/${pbm}`, owner.cookie)).body.image,
      ).toBeNull();
    });
  });

  describe('who may do it, and what the files route gives out', () => {
    it('is for those who may change the shared menu, in their own restaurant', async () => {
      const file = await photo();
      expect((await upload(pbm, cashier, file)).status).toBe(403);
      expect((await upload(pbm, branchManager, file)).status).toBe(403);
      expect((await upload(pbm, other.cookie, file)).status).toBe(404);
      expect((await upload(randomUUID(), owner.cookie, file)).status).toBe(404);
      expect(
        (
          await http()
            .put(`/api/v1/menu/items/${pbm}/image`)
            .attach('image', file, 'a.jpg')
        ).status,
      ).toBe(401);
      await send('delete', `/menu/items/${pbm}/image`, cashier).expect(403);
      await send('delete', `/menu/items/${pbm}/image`, other.cookie).expect(
        404,
      );
      // The manager of the first outlet works at one of two outlets, so cannot either.
      expect((await upload(pbm, manager, file)).status).toBe(403);
    });

    it('serves only stored files', async () => {
      for (const path of [
        '/api/v1/files/tenants/not-a-tenant/x.webp',
        `/api/v1/files/tenants/${owner.tenantId}/menu/missing-lg.webp`,
        '/api/v1/files/..%2F..%2F.env',
        `/api/v1/files/tenants/${owner.tenantId}/..%2F..%2F..%2Fpackage.json`,
        '/api/v1/files/package.json',
      ]) {
        const res = await http().get(path);
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe('NOT_FOUND');
      }
    });
  });
});
