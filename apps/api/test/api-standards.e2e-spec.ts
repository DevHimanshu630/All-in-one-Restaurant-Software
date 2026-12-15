import { Controller, Get, type INestApplication, Query } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { z } from 'zod';
import { setupApiDocs } from '../src/api-docs.js';
import { CacheModule } from '../src/cache/cache.module.js';
import {
  paginated,
  paginationQuery,
  toLimitOffset,
} from '../src/common/pagination.js';
import { ConfigModule } from '../src/config/config.module.js';
import { ENV, type Env } from '../src/config/env.js';
import { configureApp, initApp } from '../src/configure-app.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { HealthModule } from '../src/health/health.module.js';

const DISHES = Array.from({ length: 45 }, (_, i) => ({
  id: i + 1,
  name: `Dish ${String(i + 1).padStart(2, '0')}`,
}));

const listQuery = paginationQuery(['id', 'name'], {
  field: 'id',
  direction: 'asc',
});

// Stands in for a real list endpoint until the first one exists (menu, outlets).
@Controller('sample-dishes')
class SampleListController {
  @Get()
  list(@Query({ schema: listQuery }) query: z.infer<typeof listQuery>) {
    const { field, direction } = query.sort;
    const sorted = [...DISHES].sort((a, b) =>
      direction === 'asc'
        ? String(a[field]).localeCompare(String(b[field]), 'en', {
            numeric: true,
          })
        : String(b[field]).localeCompare(String(a[field]), 'en', {
            numeric: true,
          }),
    );
    const { limit, offset } = toLimitOffset(query);
    return paginated(
      sorted.slice(offset, offset + limit),
      DISHES.length,
      query,
    );
  }
}

async function createApp(nodeEnv: Env['NODE_ENV']) {
  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule, DatabaseModule, CacheModule, HealthModule],
    controllers: [SampleListController],
  }).compile();
  const app: INestApplication<App> = moduleRef.createNestApplication();
  configureApp(app);
  setupApiDocs(app, { ...app.get<Env>(ENV), NODE_ENV: nodeEnv });
  await initApp(app);
  return app;
}

describe('API standards (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createApp('development');
  });

  afterAll(async () => {
    await app.close();
  });

  describe('list endpoints', () => {
    it('returns the first page with defaults and the total count', async () => {
      const res = await request(app.getHttpServer()).get(
        '/api/v1/sample-dishes',
      );
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(20);
      expect(res.body.data[0].id).toBe(1);
      expect(res.body.meta).toEqual({
        page: 1,
        pageSize: 20,
        total: 45,
        totalPages: 3,
      });
    });

    it('supports page, page size and sorting', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/sample-dishes')
        .query({ page: 2, pageSize: 10, sort: 'name:desc' });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(10);
      expect(res.body.data[0].name).toBe('Dish 35');
      expect(res.body.meta).toMatchObject({
        page: 2,
        pageSize: 10,
        totalPages: 5,
      });
    });

    it('returns an empty page past the end, not an error', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/sample-dishes')
        .query({ page: 99 });
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([]);
      expect(res.body.meta.total).toBe(45);
    });

    it('rejects a page size above the maximum in the standard error format', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/sample-dishes')
        .query({ pageSize: 500 });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.details[0].field).toBe('pageSize');
    });

    it('rejects sorting by a field that is not allowed', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/sample-dishes')
        .query({ sort: 'password:asc' });
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].field).toBe('sort');
    });
  });

  describe('documentation', () => {
    it('serves the docs page at /api/docs', async () => {
      const res = await request(app.getHttpServer()).get('/api/docs');
      expect(res.status).toBe(200);
      expect(res.text).toContain('swagger');
    });

    it('lists the health endpoint with response examples', async () => {
      const res = await request(app.getHttpServer()).get('/api/docs-json');
      expect(res.status).toBe(200);
      const health = res.body.paths['/api/v1/health'].get;
      expect(health.summary).toMatch(/Check/);
      expect(Object.keys(health.responses)).toEqual(
        expect.arrayContaining(['200', '503']),
      );
      expect(JSON.stringify(health.responses['200'])).toContain('"database"');
      expect(JSON.stringify(health.responses['200'])).toContain(
        'uptimeSeconds',
      );
    });

    it('is not served in production', async () => {
      const prod = await createApp('production');
      try {
        const page = await request(prod.getHttpServer()).get('/api/docs');
        const json = await request(prod.getHttpServer()).get('/api/docs-json');
        expect(page.status).toBe(404);
        expect(json.status).toBe(404);
        expect(page.body.error.code).toBe('NOT_FOUND');
      } finally {
        await prod.close();
      }
    });
  });
});
