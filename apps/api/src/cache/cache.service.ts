import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { TenantContext } from '../database/tenant-context.js';
import { MissingTenantContextError } from '../database/tenant-db.service.js';
import { platformKey, tenantKey } from './cache-keys.js';
import { REDIS } from './cache.constants.js';

/**
 * A cache limited to one key prefix. Callers pass key parts, never a full
 * key, so code holding a tenant's cache cannot reach another tenant's entries.
 *
 * The cache is an optimisation, not a store: when Redis is down every read is
 * a miss and every write is skipped, and the caller carries on with the database.
 */
export class ScopedCache {
  constructor(
    private readonly redis: Redis,
    private readonly logger: Logger,
    private readonly toKey: (...parts: string[]) => string,
  ) {}

  /** Returns the cached value, or undefined on a miss or when Redis is down. */
  async get<T>(...parts: string[]): Promise<T | undefined> {
    const key = this.toKey(...parts);
    try {
      const raw = await this.redis.get(key);
      return raw === null ? undefined : (JSON.parse(raw) as T);
    } catch (error) {
      this.warn('read', key, error);
      return undefined;
    }
  }

  /** Stores a value. Every entry must expire, so `ttlSeconds` is required. */
  async set(
    parts: string | string[],
    value: unknown,
    ttlSeconds: number,
  ): Promise<void> {
    if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1) {
      throw new Error('ttlSeconds must be a whole number of at least 1.');
    }
    const key = this.toKey(...[parts].flat());
    try {
      await this.redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
    } catch (error) {
      this.warn('write', key, error);
    }
  }

  async delete(...parts: string[]): Promise<void> {
    const key = this.toKey(...parts);
    try {
      await this.redis.del(key);
    } catch (error) {
      this.warn('delete', key, error);
    }
  }

  /**
   * Returns the cached value, or runs `load` (normally a database query),
   * caches its result and returns it. If Redis is down this is just `load()`.
   */
  async wrap<T>(
    parts: string | string[],
    ttlSeconds: number,
    load: () => Promise<T>,
  ): Promise<T> {
    const keyParts = [parts].flat();
    const cached = await this.get<T>(...keyParts);
    if (cached !== undefined) return cached;
    const fresh = await load();
    if (fresh !== undefined) await this.set(keyParts, fresh, ttlSeconds);
    return fresh;
  }

  private warn(action: string, key: string, error: unknown): void {
    const reason = error instanceof Error ? error.message : String(error);
    this.logger.warn(`Cache ${action} skipped for "${key}": ${reason}`);
  }
}

@Injectable()
export class CacheService {
  private readonly logger = new Logger('Cache');

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Cache for the tenant of the current request. */
  tenant(): ScopedCache {
    const tenantId = TenantContext.get();
    if (!tenantId) throw new MissingTenantContextError();
    return this.forTenant(tenantId);
  }

  /** Cache for the given tenant. Keys are `tenant:{tenantId}:…`. */
  forTenant(tenantId: string): ScopedCache {
    // Validate now, so a bad id fails here and not on first use.
    tenantKey(tenantId, 'check');
    return new ScopedCache(this.redis, this.logger, (...parts) =>
      tenantKey(tenantId, ...parts),
    );
  }

  /** Cache for data that is the same for every tenant. Keys are `platform:…`. */
  platform(): ScopedCache {
    return new ScopedCache(this.redis, this.logger, platformKey);
  }

  /** True when Redis answers. Used by the health endpoint. */
  async isUp(): Promise<boolean> {
    try {
      return (await this.redis.ping()) === 'PONG';
    } catch {
      return false;
    }
  }
}
