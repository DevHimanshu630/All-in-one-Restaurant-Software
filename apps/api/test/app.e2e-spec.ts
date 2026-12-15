import { Body, Controller, type INestApplication, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { z } from 'zod';
import { CacheModule } from '../src/cache/cache.module.js';
import { ConfigModule } from '../src/config/config.module.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { configureApp, initApp } from '../src/configure-app.js';
import { HealthModule } from '../src/health/health.module.js';

const createSchema = z.object({
  name: z.string().min(1),
  seats: z.number().int().positive(),
});

@Controller('samples')
class SampleController {
  @Post()
  create(@Body({ schema: createSchema }) body: z.infer<typeof createSchema>) {
    return body;
  }

  @Post('crash')
  crash() {
    throw new Error('database password is hunter2');
  }
}

describe('API base behaviour (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule, DatabaseModule, CacheModule, HealthModule],
      controllers: [SampleController],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await initApp(app);
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /api/v1/health returns 200', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.checks).toEqual({ database: 'up', redis: 'up' });
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('accepts valid data', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/samples')
      .send({ name: 'Table 1', seats: 4 });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ name: 'Table 1', seats: 4 });
  });

  it('returns 400 in the standard format for invalid data', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/samples')
      .send({ name: '', seats: -1 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
    const fields = res.body.error.details.map(
      (d: { field: string }) => d.field,
    );
    expect(fields).toEqual(expect.arrayContaining(['name', 'seats']));
  });

  it('returns 404 in the standard format for an unknown route', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.body.error.requestId).toBeTruthy();
  });

  it('returns 404 in the standard format outside the /api/v1 prefix too', async () => {
    const res = await request(app.getHttpServer()).get('/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('hides internal error text on unexpected failures', async () => {
    const res = await request(app.getHttpServer()).post(
      '/api/v1/samples/crash',
    );
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
  });

  it('allows browser calls from the configured web address only', async () => {
    const allowed = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('Origin', 'http://localhost:3000');
    expect(allowed.headers['access-control-allow-origin']).toBe(
      'http://localhost:3000',
    );
    expect(allowed.headers['access-control-expose-headers']).toContain(
      'x-request-id',
    );

    const other = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('Origin', 'https://evil.example');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('reuses a request id sent by the caller', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('x-request-id', 'abc12345-test');
    expect(res.headers['x-request-id']).toBe('abc12345-test');
  });
});
