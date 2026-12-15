import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { CacheModule } from '../src/cache/cache.module.js';
import {
  type ErrorReportContext,
  setErrorReporter,
} from '../src/common/error-reporter.js';
import { ConfigModule } from '../src/config/config.module.js';
import { configureApp, initApp } from '../src/configure-app.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { TenantContext } from '../src/database/tenant-context.js';
import { HealthModule } from '../src/health/health.module.js';
import { JsonLogger, type LogEntry } from '../src/logging/json-logger.js';
import { Logger } from '@nestjs/common';

const TENANT = '3f0c2a1e-9b7d-4c6a-8e5f-1a2b3c4d5e6f';

@Controller('log-samples')
class LogSampleController {
  private readonly logger = new Logger('Sample');

  @Get('tenant')
  tenant() {
    // Stands in for the auth layer, which will set the tenant of the user.
    return TenantContext.run(TENANT, () => {
      this.logger.log('working for a tenant');
      return { ok: true };
    });
  }

  @Get('crash')
  crash() {
    throw new Error('exploded with password=hunter2');
  }
}

describe('Logging (e2e)', () => {
  let app: INestApplication<App>;
  const lines: string[] = [];
  const reported: { error: unknown; context: ErrorReportContext }[] = [];
  const entries = () => lines.map((l) => JSON.parse(l) as LogEntry);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule, DatabaseModule, CacheModule, HealthModule],
      controllers: [LogSampleController],
    }).compile();
    app = moduleRef.createNestApplication({
      logger: new JsonLogger({ level: 'debug', write: (l) => lines.push(l) }),
    });
    configureApp(app);
    setErrorReporter({
      captureException: (error, context) => reported.push({ error, context }),
    });
    await initApp(app);
  });

  afterAll(async () => {
    setErrorReporter({ captureException: () => undefined });
    await app.close();
  });

  beforeEach(() => {
    lines.length = 0;
    reported.length = 0;
  });

  it('every line is valid JSON with time, level and message', async () => {
    await request(app.getHttpServer()).get('/api/v1/log-samples/tenant');
    expect(lines.length).toBeGreaterThan(0);
    for (const entry of entries()) {
      expect(typeof entry.time).toBe('string');
      expect(typeof entry.level).toBe('string');
      expect(typeof entry.message).toBe('string');
    }
  });

  it('writes one request line with method, path, status, duration and request id', async () => {
    const res = await request(app.getHttpServer()).get(
      '/api/v1/log-samples/tenant?token=secret-in-query',
    );
    const line = entries().find((e) => e.context === 'HTTP');
    expect(line).toMatchObject({
      method: 'GET',
      path: '/api/v1/log-samples/tenant',
      status: 200,
      requestId: res.headers['x-request-id'],
    });
    expect(typeof line?.durationMs).toBe('number');
    expect(lines.join('\n')).not.toContain('secret-in-query');
  });

  it('a line written while working for a tenant carries the tenant id and request id', async () => {
    const res = await request(app.getHttpServer()).get(
      '/api/v1/log-samples/tenant',
    );
    const line = entries().find((e) => e.message === 'working for a tenant');
    expect(line).toMatchObject({
      tenantId: TENANT,
      requestId: res.headers['x-request-id'],
      context: 'Sample',
    });
  });

  it('logs an unhandled error with its request id and without secrets', async () => {
    const res = await request(app.getHttpServer()).get(
      '/api/v1/log-samples/crash',
    );
    expect(res.status).toBe(500);
    const line = entries().find((e) => e.message === 'Unhandled error');
    expect(line).toMatchObject({
      level: 'error',
      requestId: res.body.error.requestId,
      path: '/api/v1/log-samples/crash',
    });
    expect(line?.stack).toContain('exploded');
    expect(lines.join('\n')).not.toContain('hunter2');
  });

  it('sends an unhandled error to the error reporter with its request id', async () => {
    const res = await request(app.getHttpServer()).get(
      '/api/v1/log-samples/crash',
    );
    expect(reported).toHaveLength(1);
    expect(reported[0].error).toBeInstanceOf(Error);
    expect(reported[0].context).toMatchObject({
      requestId: res.headers['x-request-id'],
      method: 'GET',
      path: '/api/v1/log-samples/crash',
    });
  });

  it('does not report expected errors such as 404', async () => {
    await request(app.getHttpServer()).get('/api/v1/nope');
    expect(reported).toHaveLength(0);
    // The full path is logged, including the /api/v1 prefix.
    expect(entries().find((e) => e.context === 'HTTP')?.path).toBe(
      '/api/v1/nope',
    );
  });

  it('health shows which environment is running', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health');
    expect(res.body.environment).toBe('test');
  });
});
