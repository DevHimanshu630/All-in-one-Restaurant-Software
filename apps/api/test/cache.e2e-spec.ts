import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Redis } from 'ioredis';
import { REDIS } from '../src/cache/cache.constants.js';
import { CacheModule, createRedis } from '../src/cache/cache.module.js';
import { CacheService } from '../src/cache/cache.service.js';
import { ConfigModule } from '../src/config/config.module.js';
import { TenantContext } from '../src/database/tenant-context.js';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('Cache', () => {
  let moduleRef: TestingModule;
  let cache: CacheService;
  let redis: Redis;
  const tenantA = randomUUID();
  const tenantB = randomUUID();

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [ConfigModule, CacheModule],
    }).compile();
    await moduleRef.init();
    cache = moduleRef.get(CacheService);
    redis = moduleRef.get(REDIS);
  });

  afterAll(async () => {
    const keys = await redis.keys(`tenant:${tenantA}:*`);
    keys.push(...(await redis.keys(`tenant:${tenantB}:*`)));
    if (keys.length > 0) await redis.del(...keys);
    await moduleRef.close();
  });

  it('stores, reads and deletes a value', async () => {
    const a = cache.forTenant(tenantA);
    await a.set('menu', { items: 3 }, 60);
    expect(await a.get('menu')).toEqual({ items: 3 });
    await a.delete('menu');
    expect(await a.get('menu')).toBeUndefined();
  });

  it('removes a value after its TTL ends', async () => {
    const a = cache.forTenant(tenantA);
    await a.set('short', 'x', 1);
    expect(await a.get('short')).toBe('x');
    await wait(1200);
    expect(await a.get('short')).toBeUndefined();
  });

  it('refuses to store a value without an expiry', async () => {
    await expect(cache.forTenant(tenantA).set('menu', 1, 0)).rejects.toThrow(
      /ttlSeconds/,
    );
  });

  it('tenant A cannot read tenant B cache under the same name', async () => {
    await cache.forTenant(tenantB).set('menu', 'B secret', 60);
    expect(await cache.forTenant(tenantA).get('menu')).toBeUndefined();
    expect(await cache.forTenant(tenantB).get('menu')).toBe('B secret');
  });

  it('writes keys that contain the tenant id', async () => {
    await cache.forTenant(tenantA).set(['menu', 'outlet-1'], 1, 60);
    expect(await redis.exists(`tenant:${tenantA}:menu:outlet-1`)).toBe(1);
  });

  it('tenant() uses the tenant of the current request', async () => {
    await TenantContext.run(tenantA, () => cache.tenant().set('ctx', 'a', 60));
    expect(await cache.forTenant(tenantA).get('ctx')).toBe('a');
    expect(() => cache.tenant()).toThrow(/No tenant/);
  });

  it('wrap() loads once, then serves from cache', async () => {
    const load = vi.fn(() => Promise.resolve({ n: 1 }));
    const a = cache.forTenant(tenantA);
    expect(await a.wrap('wrapped', 60, load)).toEqual({ n: 1 });
    expect(await a.wrap('wrapped', 60, load)).toEqual({ n: 1 });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('reports Redis as up', async () => {
    expect(await cache.isUp()).toBe(true);
  });

  describe('when Redis is down', () => {
    let deadRedis: Redis;
    let deadCache: CacheService;

    beforeAll(async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      // Nothing listens on this port.
      deadRedis = createRedis('redis://127.0.0.1:6399');
      await deadRedis.connect().catch(() => undefined);
      deadCache = new CacheService(deadRedis);
    });

    afterAll(() => {
      deadRedis.disconnect();
      vi.restoreAllMocks();
    });

    it('reads are misses and writes are skipped, without throwing', async () => {
      const a = deadCache.forTenant(tenantA);
      await expect(a.set('menu', 1, 60)).resolves.toBeUndefined();
      await expect(a.get('menu')).resolves.toBeUndefined();
      await expect(a.delete('menu')).resolves.toBeUndefined();
    });

    it('wrap() falls back to the loader every time', async () => {
      const load = vi.fn(() => Promise.resolve('from database'));
      const a = deadCache.forTenant(tenantA);
      expect(await a.wrap('menu', 60, load)).toBe('from database');
      expect(await a.wrap('menu', 60, load)).toBe('from database');
      expect(load).toHaveBeenCalledTimes(2);
    });

    it('reports Redis as down', async () => {
      expect(await deadCache.isUp()).toBe(false);
    });
  });
});
