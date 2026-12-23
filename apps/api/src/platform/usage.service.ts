import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { sql } from 'kysely';
import { shiftDate } from '../common/business-time.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import { MonitoringService } from './monitoring.service.js';

const HOUR_MS = 3_600_000;
/** A restaurant with no sign-in, bill or order for this many days is "inactive". */
export const INACTIVE_AFTER_DAYS = 14;

/** Today's date in India, `YYYY-MM-DD`. */
export function indiaDay(now = new Date()): string {
  return new Date(now.getTime() + 5.5 * HOUR_MS).toISOString().slice(0, 10);
}

export interface UsageReport {
  days: number;
  inactiveAfterDays: number;
  /** When the counts were last worked out. */
  updatedAt: string | null;
  totals: {
    day: string;
    activeRestaurants: number;
    activeUsers: number;
    bills: number;
    orders: number;
  }[];
  restaurants: {
    id: string;
    name: string;
    status: string;
    outlets: number;
    /** The most people signed in on one day of the period. */
    peakUsers: number;
    bills: number;
    orders: number;
    lastActiveOn: string | null;
    inactive: boolean;
  }[];
}

/**
 * Daily usage counts for each restaurant: how many people used it, how many
 * bills and orders it made, how many outlets it has. Counts only: this never
 * reads what was sold, to whom or for how much.
 *
 * The counts are worked out every hour for today and yesterday (India time),
 * reading across restaurants through the platform database account. Working
 * a day out again replaces its row, so running twice never doubles anything.
 */
@Injectable()
export class UsageService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(UsageService.name);
  private timer?: NodeJS.Timeout;
  private first?: NodeJS.Timeout;

  constructor(
    private readonly platform: PlatformDbService,
    private readonly monitoring: MonitoringService,
  ) {}

  onModuleInit(): void {
    this.first = setTimeout(() => void this.tick(), 60_000);
    this.first.unref();
    this.timer = setInterval(() => void this.tick(), HOUR_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.first) clearTimeout(this.first);
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    try {
      const rows = await this.refresh();
      await this.monitoring.prune();
      this.logger.log({ message: 'Daily usage worked out', rows });
      await this.monitoring.job('usage', true);
    } catch (error) {
      this.logger.error(
        'Daily usage could not be worked out',
        error instanceof Error ? error.stack : String(error),
      );
      await this.monitoring.job('usage', false, error);
    }
  }

  /** Works out today and yesterday. Returns the number of rows written. */
  async refresh(now = new Date()): Promise<number> {
    const today = indiaDay(now);
    let rows = 0;
    for (const day of [shiftDate(today, -1), today])
      rows += await this.day(day);
    return rows;
  }

  /** Works out one India day for every restaurant. */
  async day(day: string): Promise<number> {
    const from = new Date(`${day}T00:00:00+05:30`);
    const to = new Date(from.getTime() + 24 * HOUR_MS);
    const result = await sql`
      insert into tenant_usage_daily (tenant_id, day, active_users, outlets, bills, orders)
      select
        t.id,
        ${day}::date,
        (select count(distinct s.user_id)::int from sessions s
          where s.tenant_id = t.id and s.created_at < ${to} and s.last_seen_at >= ${from}),
        (select count(*)::int from outlets o
          where o.tenant_id = t.id and o.status = 'active'),
        (select count(*)::int from bills b
          where b.tenant_id = t.id and b.created_at >= ${from} and b.created_at < ${to}),
        (select count(*)::int from orders r
          where r.tenant_id = t.id and r.created_at >= ${from} and r.created_at < ${to})
      from tenants t
      where t.created_at < ${to}
      on conflict (tenant_id, day) do update set
        -- A session's "last seen" moves on, so a later run can see fewer
        -- people for a past day than an earlier run did. Keep the higher count.
        active_users = greatest(tenant_usage_daily.active_users, excluded.active_users),
        outlets = excluded.outlets,
        bills = excluded.bills,
        orders = excluded.orders,
        updated_at = now()
    `.execute(this.platform.db);
    return Number(result.numAffectedRows ?? 0);
  }

  async report(days: number): Promise<UsageReport> {
    const db = this.platform.db;
    const today = indiaDay();
    const since = shiftDate(today, -(days - 1));
    const quietSince = shiftDate(today, -(INACTIVE_AFTER_DAYS - 1));
    const [totals, restaurants, updated] = await Promise.all([
      sql<{
        day: string;
        active_restaurants: number;
        active_users: number;
        bills: number;
        orders: number;
      }>`
        select day::text,
          count(*) filter (where active_users > 0 or bills > 0 or orders > 0)::int as active_restaurants,
          coalesce(sum(active_users), 0)::int as active_users,
          coalesce(sum(bills), 0)::int as bills,
          coalesce(sum(orders), 0)::int as orders
        from tenant_usage_daily
        where day >= ${since}::date and day <= ${today}::date
        group by day order by day
      `.execute(db),
      sql<{
        id: string;
        name: string;
        status: string;
        created_at: Date;
        outlets: number;
        peak_users: number;
        bills: number;
        orders: number;
        last_active_on: string | null;
        recent: boolean;
      }>`
        select t.id, t.name, t.status, t.created_at,
          (select count(*)::int from outlets o where o.tenant_id = t.id and o.status = 'active') as outlets,
          coalesce(max(u.active_users) filter (where u.day >= ${since}::date), 0)::int as peak_users,
          coalesce(sum(u.bills) filter (where u.day >= ${since}::date), 0)::int as bills,
          coalesce(sum(u.orders) filter (where u.day >= ${since}::date), 0)::int as orders,
          (max(u.day) filter (where u.active_users > 0 or u.bills > 0 or u.orders > 0))::text as last_active_on,
          coalesce(bool_or(u.day >= ${quietSince}::date and (u.active_users > 0 or u.bills > 0 or u.orders > 0)), false) as recent
        from tenants t
        left join tenant_usage_daily u on u.tenant_id = t.id
        where t.status <> 'cancelled'
        group by t.id
        order by bills desc, t.name
      `.execute(db),
      db
        .selectFrom('tenant_usage_daily')
        .select((eb) => eb.fn.max('updated_at').as('at'))
        .executeTakeFirst(),
    ]);
    const signedUpBefore = new Date(
      Date.now() - INACTIVE_AFTER_DAYS * 24 * HOUR_MS,
    );
    return {
      days,
      inactiveAfterDays: INACTIVE_AFTER_DAYS,
      updatedAt: updated?.at ? new Date(updated.at).toISOString() : null,
      totals: totals.rows.map((row) => ({
        day: row.day,
        activeRestaurants: row.active_restaurants,
        activeUsers: row.active_users,
        bills: row.bills,
        orders: row.orders,
      })),
      restaurants: restaurants.rows.map((row) => ({
        id: row.id,
        name: row.name,
        status: row.status,
        outlets: row.outlets,
        peakUsers: row.peak_users,
        bills: row.bills,
        orders: row.orders,
        lastActiveOn: row.last_active_on,
        // A restaurant that signed up a few days ago is new, not inactive.
        inactive: !row.recent && row.created_at < signedUpBefore,
      })),
    };
  }
}
