import {
  Global,
  Inject,
  Logger,
  Module,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env.js';
import { REDIS } from './cache.constants.js';
import { CacheService } from './cache.service.js';

export function createRedis(url: string): Redis {
  const logger = new Logger('Redis');
  const redis = new Redis(url, {
    lazyConnect: true,
    // Fail a command quickly when Redis is down, so a request falls back to
    // the database instead of waiting.
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 2000,
    // Keep trying to reconnect in the background, at most every 5 seconds.
    retryStrategy: (attempt) => Math.min(attempt * 500, 5000),
  });
  let lastLogged = 0;
  redis.on('error', (error: Error) => {
    // One line per 30 seconds is enough while Redis is down.
    if (Date.now() - lastLogged > 30_000) {
      lastLogged = Date.now();
      logger.error(
        `Cannot reach Redis (${error.message || 'connection refused'}). ` +
          'Caching is off until it returns. Start it with "pnpm infra:up" and check REDIS_URL in .env.',
      );
    }
  });
  redis.on('ready', () => logger.log('Connected to Redis'));
  return redis;
}

@Global()
@Module({
  providers: [
    {
      provide: REDIS,
      inject: [ENV],
      useFactory: (env: Env) => createRedis(env.REDIS_URL),
    },
    CacheService,
  ],
  exports: [CacheService, REDIS],
})
export class CacheModule implements OnModuleInit, OnApplicationShutdown {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async onModuleInit(): Promise<void> {
    // Unlike the database, a missing cache must not stop the API from starting.
    await this.redis.connect().catch(() => undefined);
  }

  onApplicationShutdown(): void {
    this.redis.disconnect();
  }
}
