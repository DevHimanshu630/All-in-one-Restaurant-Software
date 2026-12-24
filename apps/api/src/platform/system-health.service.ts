import { Inject, Injectable } from '@nestjs/common';
import { type Kysely, sql } from 'kysely';
import { CacheService } from '../cache/cache.service.js';
import { ENV, type Env } from '../config/env.js';
import { APP_DB } from '../database/database.constants.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import type { Database } from '../database/types.js';

type State = 'up' | 'down';

/** The background jobs, and how often each should be heard from. */
const JOBS = [
  {
    name: 'stock_deductions',
    label: 'Stock deduction after sales',
    every: 'Every 5 seconds',
    lateAfterMs: 5 * 60_000,
  },
  {
    name: 'recipe_costs',
    label: 'Recipe cost updates',
    every: 'Every few seconds',
    lateAfterMs: 5 * 60_000,
  },
  {
    name: 'integration_messages',
    label: 'Messages to outside services',
    every: 'Every 5 seconds',
    lateAfterMs: 5 * 60_000,
  },
  {
    name: 'online_payments',
    label: 'Checks on open online payments',
    every: 'Every minute',
    lateAfterMs: 10 * 60_000,
  },
  {
    name: 'subscriptions',
    label: 'Trials, renewals and grace periods',
    every: 'Every hour',
    lateAfterMs: 2.5 * 3_600_000,
  },
  {
    name: 'usage',
    label: 'Daily usage counts',
    every: 'Every hour',
    lateAfterMs: 2.5 * 3_600_000,
  },
] as const;

export interface SystemHealth {
  status: 'ok' | 'problem';
  api: { state: 'up'; environment: string; version: string; startedAt: string };
  database: { state: State; responseMs: number | null };
  redis: { state: State };
  jobs: {
    name: string;
    label: string;
    every: string;
    /** `waiting`: not heard from since this API started. */
    state: 'ok' | 'failed' | 'late' | 'waiting';
    lastOkAt: string | null;
    lastFailedAt: string | null;
    lastError: string | null;
  }[];
  queues: { name: string; label: string; waiting: number; failed: number }[];
  checkedAt: string;
}

export interface IntegrationHealth {
  key: string;
  name: string;
  /** How it is set up, in words. Never an address, a key or a password. */
  setup: string;
  state: 'ok' | 'failing' | 'not_used_yet' | 'not_set_up';
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  /** Share of calls that failed in the last 24 hours, 0 to 100. */
  errorRatePercent: number | null;
  callsLast24Hours: number;
  recentFailures: { at: string; error: string }[];
}

/** The state of the application itself and of the outside services it calls. */
@Injectable()
export class SystemHealthService {
  constructor(
    @Inject(APP_DB) private readonly appDb: Kysely<Database>,
    private readonly platform: PlatformDbService,
    private readonly cache: CacheService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async system(): Promise<SystemHealth> {
    const started = process.hrtime.bigint();
    const database: SystemHealth['database'] = await sql`select 1`
      .execute(this.appDb)
      .then(() => ({
        state: 'up' as const,
        responseMs:
          Math.round(Number(process.hrtime.bigint() - started) / 1e5) / 10,
      }))
      .catch(() => ({ state: 'down' as const, responseMs: null }));
    const redisUp = await this.cache.isUp();

    // Each part is read on its own, so one failing part still leaves a screen.
    const [jobRows, queues] = await Promise.all([
      this.platform.db
        .selectFrom('job_status')
        .selectAll()
        .execute()
        .catch(() => []),
      this.queues().catch(() => []),
    ]);
    const now = Date.now();
    const jobs = JOBS.map((job): SystemHealth['jobs'][number] => {
      const row = jobRows.find((r) => r.name === job.name);
      const ok = row?.last_ok_at?.getTime() ?? 0;
      const failed = row?.last_failed_at?.getTime() ?? 0;
      const last = Math.max(ok, failed);
      const state =
        last === 0
          ? 'waiting'
          : failed > ok
            ? 'failed'
            : now - last > job.lateAfterMs
              ? 'late'
              : 'ok';
      return {
        name: job.name,
        label: job.label,
        every: job.every,
        state,
        lastOkAt: row?.last_ok_at?.toISOString() ?? null,
        lastFailedAt: row?.last_failed_at?.toISOString() ?? null,
        lastError: failed > ok ? (row?.last_error ?? null) : null,
      };
    });
    const healthy =
      database.state === 'up' &&
      redisUp &&
      jobs.every((job) => job.state === 'ok' || job.state === 'waiting');
    return {
      status: healthy ? 'ok' : 'problem',
      api: {
        state: 'up',
        environment: this.env.NODE_ENV,
        version: process.env.APP_VERSION || 'not set',
        startedAt: new Date(now - process.uptime() * 1000).toISOString(),
      },
      database,
      redis: { state: redisUp ? 'up' : 'down' },
      jobs,
      queues,
      checkedAt: new Date(now).toISOString(),
    };
  }

  /** Work that is waiting for a background job, across all restaurants. Counts only. */
  private async queues(): Promise<SystemHealth['queues']> {
    const db = this.platform.db;
    const [deductions, costs] = await Promise.all([
      sql<{ waiting: number; failed: number }>`
        select count(*) filter (where status = 'pending')::int as waiting,
               count(*) filter (where status = 'failed')::int as failed
        from stock_deductions where status in ('pending', 'failed')
      `.execute(db),
      sql<{ waiting: number; failed: number }>`
        select count(*) filter (where attempts < 5)::int as waiting,
               count(*) filter (where attempts >= 5)::int as failed
        from recipe_cost_queue
      `.execute(db),
    ]);
    return [
      {
        name: 'stock_deductions',
        label: 'Sales waiting for stock deduction',
        ...deductions.rows[0],
      },
      {
        name: 'recipe_costs',
        label: 'Recipes waiting for a new cost',
        ...costs.rows[0],
      },
    ];
  }

  /** Which gateway is in use, by the same rule as the subscriptions module. */
  private get paymentProvider(): string {
    return (
      this.env.PAYMENT_PROVIDER ??
      (this.env.NODE_ENV === 'production' ? 'none' : 'test')
    );
  }

  async integrations(): Promise<IntegrationHealth[]> {
    const known = [
      {
        key: 'email',
        name: 'Email',
        setup: this.env.SMTP_URL
          ? 'Sent through the mail server'
          : 'No mail server is set: emails are not sent',
        configured: Boolean(this.env.SMTP_URL),
      },
      {
        key: 'payments',
        name: 'Subscription payments',
        setup:
          this.paymentProvider === 'test'
            ? 'The test gateway: no real money is taken'
            : 'No gateway is connected: payments are recorded by the platform team',
        configured: this.paymentProvider === 'test',
      },
      {
        key: 'storage',
        name: 'File storage',
        setup:
          this.env.STORAGE_DRIVER === 's3'
            ? 'S3-compatible storage'
            : 'A folder on the server',
        configured: true,
      },
    ];
    const since = new Date(Date.now() - 24 * 3_600_000);
    return Promise.all(
      known.map(async (integration): Promise<IntegrationHealth> => {
        try {
          const db = this.platform.db;
          const [stats, failures] = await Promise.all([
            sql<{
              last_ok: Date | null;
              last_failed: Date | null;
              calls: number;
              failed: number;
            }>`
              select max(created_at) filter (where ok) as last_ok,
                     max(created_at) filter (where not ok) as last_failed,
                     count(*) filter (where created_at >= ${since})::int as calls,
                     count(*) filter (where created_at >= ${since} and not ok)::int as failed
              from integration_events where integration = ${integration.key}
            `.execute(db),
            db
              .selectFrom('integration_events')
              .select(['created_at', 'error'])
              .where('integration', '=', integration.key)
              .where('ok', '=', false)
              .orderBy('created_at', 'desc')
              .limit(10)
              .execute(),
          ]);
          const s = stats.rows[0];
          const ok = s.last_ok?.getTime() ?? 0;
          const failed = s.last_failed?.getTime() ?? 0;
          return {
            key: integration.key,
            name: integration.name,
            setup: integration.setup,
            state: !integration.configured
              ? 'not_set_up'
              : ok === 0 && failed === 0
                ? 'not_used_yet'
                : failed > ok
                  ? 'failing'
                  : 'ok',
            lastSuccessAt: s.last_ok?.toISOString() ?? null,
            lastFailureAt: s.last_failed?.toISOString() ?? null,
            errorRatePercent:
              s.calls > 0 ? Math.round((s.failed / s.calls) * 100) : null,
            callsLast24Hours: s.calls,
            recentFailures: failures.map((f) => ({
              at: f.created_at.toISOString(),
              error: f.error ?? 'Failed',
            })),
          };
        } catch {
          // The screen must still open when the record itself cannot be read.
          return {
            key: integration.key,
            name: integration.name,
            setup: integration.setup,
            state: integration.configured ? 'not_used_yet' : 'not_set_up',
            lastSuccessAt: null,
            lastFailureAt: null,
            errorRatePercent: null,
            callsLast24Hours: 0,
            recentFailures: [],
          };
        }
      }),
    );
  }
}
