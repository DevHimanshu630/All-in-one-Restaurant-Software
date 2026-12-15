import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import { type Kysely, sql } from 'kysely';
import { APP_DB } from '../database/database.constants.js';
import type { Database } from '../database/types.js';

type CheckStatus = 'up' | 'down';

export interface HealthResponse {
  status: 'ok' | 'error';
  uptimeSeconds: number;
  timestamp: string;
  checks: { database: CheckStatus };
}

@Controller('health')
export class HealthController {
  constructor(@Inject(APP_DB) private readonly db: Kysely<Database>) {}

  @Get()
  async check(
    @Res({ passthrough: true }) res: Response,
  ): Promise<HealthResponse> {
    const database = await this.checkDatabase();
    const healthy = database === 'up';
    if (!healthy) res.status(503);
    return {
      status: healthy ? 'ok' : 'error',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      checks: { database },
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
