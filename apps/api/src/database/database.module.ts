import {
  Global,
  Inject,
  Logger,
  Module,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import { ENV, type Env } from '../config/env.js';
import { APP_DB, PLATFORM_DB } from './database.constants.js';
import { PlatformDbService } from './platform-db.service.js';
import { TenantDbService } from './tenant-db.service.js';
import type { Database } from './types.js';

// A DATE column is a calendar day, not a moment in time. Returned as a
// JavaScript Date it would shift by the server's timezone, so keep the text.
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

function createDb(connectionString: string, max: number): Kysely<Database> {
  const pool = new pg.Pool({ connectionString, max });
  // An idle connection dropping must not crash the process; the next query reconnects.
  pool.on('error', (error) =>
    new Logger('Database').warn(`Idle connection error: ${error.message}`),
  );
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}

@Global()
@Module({
  providers: [
    {
      provide: APP_DB,
      inject: [ENV],
      useFactory: (env: Env) =>
        createDb(env.DATABASE_URL, env.DATABASE_POOL_MAX),
    },
    {
      provide: PLATFORM_DB,
      inject: [ENV],
      useFactory: (env: Env) => createDb(env.DATABASE_PLATFORM_URL, 3),
    },
    TenantDbService,
    PlatformDbService,
  ],
  exports: [APP_DB, TenantDbService, PlatformDbService],
})
export class DatabaseModule implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('Database');

  constructor(
    @Inject(APP_DB) private readonly appDb: Kysely<Database>,
    @Inject(PLATFORM_DB) private readonly platformDb: Kysely<Database>,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await sql`select 1`.execute(this.appDb);
      this.logger.log('Connected to PostgreSQL');
    } catch (error) {
      const code = (error as { code?: string }).code;
      const reason =
        (error instanceof Error && error.message) || code || String(error);
      this.logger.error(
        `Cannot connect to PostgreSQL (${reason}). ` +
          'Start it with "pnpm infra:up", run "pnpm db:migrate", and check DATABASE_URL in .env.',
      );
      throw error;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([this.appDb.destroy(), this.platformDb.destroy()]);
  }
}
