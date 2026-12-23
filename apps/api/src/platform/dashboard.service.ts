import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { shiftDate } from '../common/business-time.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import { INACTIVE_AFTER_DAYS, indiaDay } from './usage.service.js';

export interface Dashboard {
  restaurants: {
    total: number;
    active: number;
    suspended: number;
    cancelled: number;
    newLast7Days: number;
    newLast30Days: number;
    setupNotFinished: number;
    inactive: number;
  };
  /** Where subscriptions stand today. */
  subscriptions: {
    trial: number;
    paying: number;
    grace: number;
    readOnly: number;
    cancelled: number;
    /** Trials that end within three days. */
    trialsEndingSoon: number;
  };
  inactiveAfterDays: number;
  latestSignUps: {
    id: string;
    name: string;
    city: string | null;
    signedUpAt: string;
  }[];
  suspended: {
    id: string;
    name: string;
    suspendedAt: string | null;
    reason: string | null;
  }[];
  recentActions: {
    id: string;
    action: string;
    who: string;
    restaurant: string | null;
    at: string;
  }[];
}

/**
 * The numbers on the platform home screen. Totals about accounts only. Each
 * number is counted with the same rule as the list it links to, so the card
 * and the list always agree.
 */
@Injectable()
export class DashboardService {
  constructor(private readonly platform: PlatformDbService) {}

  async summary(): Promise<Dashboard> {
    const db = this.platform.db;
    const quietSince = shiftDate(indiaDay(), -(INACTIVE_AFTER_DAYS - 1));
    const subscriptions = await sql<{
      trial: number;
      paying: number;
      grace: number;
      read_only: number;
      cancelled: number;
      ending: number;
    }>`
      select
        count(*) filter (where status = 'trial')::int as trial,
        count(*) filter (where status = 'active')::int as paying,
        count(*) filter (where status = 'grace')::int as grace,
        count(*) filter (where status in ('restricted', 'pending'))::int as read_only,
        count(*) filter (where status = 'cancelled')::int as cancelled,
        count(*) filter (where status = 'trial' and trial_ends_at <= now() + interval '3 days')::int as ending
      from subscriptions
    `.execute(db);
    const sub = subscriptions.rows[0];
    const [counts, latest, suspended, actions] = await Promise.all([
      sql<{
        total: number;
        active: number;
        suspended: number;
        cancelled: number;
        new7: number;
        new30: number;
        setup: number;
        inactive: number;
      }>`
        select
          count(*)::int as total,
          count(*) filter (where status = 'active')::int as active,
          count(*) filter (where status = 'suspended')::int as suspended,
          count(*) filter (where status = 'cancelled')::int as cancelled,
          count(*) filter (where created_at >= now() - interval '7 days')::int as new7,
          count(*) filter (where created_at >= now() - interval '30 days')::int as new30,
          count(*) filter (where onboarding_completed_at is null and status <> 'cancelled')::int as setup,
          count(*) filter (where status <> 'cancelled'
            and created_at < now() - make_interval(days => ${INACTIVE_AFTER_DAYS})
            and not exists (
              select 1 from tenant_usage_daily u
              where u.tenant_id = tenants.id and u.day >= ${quietSince}::date
                and (u.active_users > 0 or u.bills > 0 or u.orders > 0)))::int as inactive
        from tenants
      `.execute(db),
      db
        .selectFrom('tenants')
        .select(['id', 'name', 'city', 'created_at'])
        .orderBy('created_at', 'desc')
        .limit(5)
        .execute(),
      db
        .selectFrom('tenants')
        .select(['id', 'name', 'suspended_at', 'suspension_reason'])
        .where('status', '=', 'suspended')
        .orderBy('suspended_at', 'desc')
        .limit(5)
        .execute(),
      db
        .selectFrom('platform_audit_logs')
        .select(['id', 'action', 'actor_name', 'restaurant_name', 'created_at'])
        // Looking at a restaurant and signing in are not "actions" worth a place here.
        .where('action', 'not in', [
          'restaurant.viewed',
          'auth.signed_in',
          'auth.signed_out',
          'auth.sign_in_failed',
        ])
        .orderBy('created_at', 'desc')
        .limit(8)
        .execute(),
    ]);
    const c = counts.rows[0];
    return {
      restaurants: {
        total: c.total,
        active: c.active,
        suspended: c.suspended,
        cancelled: c.cancelled,
        newLast7Days: c.new7,
        newLast30Days: c.new30,
        setupNotFinished: c.setup,
        inactive: c.inactive,
      },
      subscriptions: {
        trial: sub.trial,
        paying: sub.paying,
        grace: sub.grace,
        readOnly: sub.read_only,
        cancelled: sub.cancelled,
        trialsEndingSoon: sub.ending,
      },
      inactiveAfterDays: INACTIVE_AFTER_DAYS,
      latestSignUps: latest.map((row) => ({
        id: row.id,
        name: row.name,
        city: row.city,
        signedUpAt: row.created_at.toISOString(),
      })),
      suspended: suspended.map((row) => ({
        id: row.id,
        name: row.name,
        suspendedAt: row.suspended_at?.toISOString() ?? null,
        reason: row.suspension_reason,
      })),
      recentActions: actions.map((row) => ({
        id: row.id,
        action: row.action,
        who: row.actor_name,
        restaurant: row.restaurant_name,
        at: row.created_at.toISOString(),
      })),
    };
  }
}
