import { Controller, Get, Inject, Res } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { type Kysely, sql } from 'kysely';
import { Public } from '../auth/auth.decorators.js';
import { AllowedDuringMaintenance } from '../platform/platform.decorators.js';
import { CacheService } from '../cache/cache.service.js';
import { ENV, type Env } from '../config/env.js';
import { APP_DB } from '../database/database.constants.js';
import type { Database } from '../database/types.js';

const checkStatus = z.enum(['up', 'down']);
type CheckStatus = z.infer<typeof checkStatus>;

export const healthResponseSchema = z.object({
  status: z.enum(['ok', 'error']),
  environment: z.enum(['development', 'test', 'staging', 'production']),
  uptimeSeconds: z.number().int(),
  timestamp: z.iso.datetime(),
  checks: z.object({ database: checkStatus, redis: checkStatus }),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

const HEALTHY_EXAMPLE: HealthResponse = {
  status: 'ok',
  environment: 'production',
  uptimeSeconds: 3600,
  timestamp: '2026-12-15T08:30:00.000Z',
  checks: { database: 'up', redis: 'up' },
};

@ApiTags('Health')
@Public()
@AllowedDuringMaintenance()
@Controller('health')
export class HealthController {
  constructor(
    @Inject(APP_DB) private readonly db: Kysely<Database>,
    private readonly cache: CacheService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get('live')
  @ApiOperation({
    summary: 'Check that the API process is running',
    description:
      'Liveness: answers without touching the database or Redis. A restart is the remedy when this fails.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: z.object({ status: z.literal('ok') }),
    example: { status: 'ok' },
  })
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get(['', 'ready'])
  @ApiOperation({
    summary: 'Check that the API, database and Redis are working',
    description:
      'Readiness, also at /health/ready: fails when the database or Redis cannot be reached. Needs no sign-in. Used by uptime monitors and load balancers.',
  })
  @ApiResponse({
    status: 200,
    description: 'Everything is up.',
    standardSchema: healthResponseSchema,
    example: HEALTHY_EXAMPLE,
  })
  @ApiResponse({
    status: 503,
    description: 'The database or Redis is down.',
    standardSchema: healthResponseSchema,
    example: {
      ...HEALTHY_EXAMPLE,
      status: 'error',
      checks: { database: 'up', redis: 'down' },
    },
  })
  async check(
    @Res({ passthrough: true }) res: Response,
  ): Promise<HealthResponse> {
    const [database, redisUp] = await Promise.all([
      this.checkDatabase(),
      this.cache.isUp(),
    ]);
    const redis: CheckStatus = redisUp ? 'up' : 'down';
    const healthy = database === 'up' && redisUp;
    if (!healthy) res.status(503);
    return {
      status: healthy ? 'ok' : 'error',
      environment: this.env.NODE_ENV,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      checks: { database, redis },
    };
  }

  private async checkDatabase(): Promise<CheckStatus> {
    try {
      await sql`select 1`.execute(this.db);
      return 'up';
    } catch {
      return 'down';
    }
  }
}
