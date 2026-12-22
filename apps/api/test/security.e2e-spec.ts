import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp, initApp } from '../src/configure-app.js';
import { JsonLogger } from '../src/logging/json-logger.js';

/**
 * What the API does to protect itself, checked against the running server
 * and the real Redis: limits on sign-in attempts, and the headers every
 * reply carries. Jira: RMS-322.
 */
describe('Security (e2e)', () => {
  let app: INestApplication<App>;
  const before = {
    RATE_LIMIT: process.env.RATE_LIMIT,
    TRUST_PROXY: process.env.TRUST_PROXY,
  };
  const http = () => request(app.getHttpServer());
  // Each test comes from its own made-up address, so the counters of one
  // run never meet those of another, or of a developer's own server.
  const address = () =>
    `10.${randomInt(1, 250)}.${randomInt(1, 250)}.${randomInt(1, 250)}`;

  beforeAll(async () => {
    process.env.RATE_LIMIT = 'on';
    process.env.TRUST_PROXY = '1';
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({
      logger: new JsonLogger({ write: () => undefined }),
    });
    configureApp(app);
    await initApp(app);
  });

  afterAll(async () => {
    await app.close();
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('refuses the eleventh sign-in attempt in a minute from one address', async () => {
    const from = address();
    const attempt = (ip = from) =>
      http()
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', ip)
        .send({
          identifier: `nobody-${randomUUID()}@security-test.example`,
          password: 'not the password',
        });
    for (let i = 0; i < 10; i++) expect((await attempt()).status).toBe(401);
    const refused = await attempt();
    expect(refused.status).toBe(429);
    expect(refused.headers['retry-after']).toMatch(/^\d+$/);
    expect(refused.body.error).toMatchObject({
      code: 'TOO_MANY_REQUESTS',
      message: 'Too many attempts. Please wait a minute and try again.',
    });
    expect(refused.body.error.requestId).toBeTruthy();
    // Someone else, at another address, can still sign in.
    expect((await attempt(address())).status).toBe(401);
  });

  it('refuses the sixth new account in an hour from one address', async () => {
    const from = address();
    const signup = () =>
      http()
        .post('/api/v1/auth/signup')
        .set('X-Forwarded-For', from)
        // Not a valid sign-up: the attempt is counted before it is read.
        .send({ restaurantName: '' });
    for (let i = 0; i < 5; i++) expect((await signup()).status).toBe(400);
    expect((await signup()).status).toBe(429);
  });

  it('sends the protective headers on every reply, errors too', async () => {
    for (const path of ['/api/v1/health', '/api/v1/auth/me', '/nowhere']) {
      const res = await http().get(path).set('X-Forwarded-For', address());
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['content-security-policy']).toBe(
        "frame-ancestors 'none'",
      );
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      expect(res.headers['x-powered-by']).toBeUndefined();
    }
  });

  it('gives CORS headers only to the web addresses it is told to trust', async () => {
    const from = (origin: string) =>
      http()
        .options('/api/v1/auth/login')
        .set('Origin', origin)
        .set('Access-Control-Request-Method', 'POST');
    const stranger = await from('https://evil.example');
    expect(stranger.headers['access-control-allow-origin']).toBeUndefined();
    const own = await from(
      (process.env.CORS_ORIGINS ?? 'http://localhost:3000').split(',')[0],
    );
    expect(own.headers['access-control-allow-origin']).toBeTruthy();
    expect(own.headers['access-control-allow-credentials']).toBe('true');
  });

  it('never returns a session cookie that scripts can read', async () => {
    const res = await http()
      .post('/api/v1/auth/signup')
      .set('X-Forwarded-For', address())
      .send({
        restaurantName: 'Cookie Check',
        name: 'Owner',
        email: `owner-${randomUUID().slice(0, 8)}@security-test.example`,
        password: 'blue kettle forty',
      });
    expect(res.status).toBe(201);
    const cookie = (res.headers['set-cookie'] as unknown as string[])[0];
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    // The token is not also handed over in the body.
    expect(JSON.stringify(res.body)).not.toContain(
      cookie.split(';')[0].split('=')[1],
    );
  });
});
