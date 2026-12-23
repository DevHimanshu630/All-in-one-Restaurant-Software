import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { ApiException } from '../common/api-error.js';
import { shiftDate } from '../common/business-time.js';
import { stateName } from '../common/india.js';
import {
  type Paginated,
  paginated,
  toLimitOffset,
} from '../common/pagination.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import type { SubscriptionStatus, TenantStatus } from '../database/types.js';
import { MailService } from '../mail/mail.service.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { PlatformSettingsService } from './platform-settings.service.js';
import type {
  ListRestaurantsQuery,
  RestaurantDetail,
  RestaurantRow,
  StatusChange,
} from './platform.schemas.js';
import type { PlatformAuth } from './platform.types.js';
import { type TemplateKey, TemplatesService } from './templates.service.js';
import { INACTIVE_AFTER_DAYS, indiaDay } from './usage.service.js';

interface ListRow {
  id: string;
  name: string;
  city: string | null;
  status: TenantStatus;
  onboarding_completed_at: Date | null;
  created_at: Date;
  outlets: number;
  owner_name: string | null;
  owner_email: string | null;
  owner_mobile: string | null;
  plan_name?: string | null;
  plan_code?: string | null;
  subscription_status?: SubscriptionStatus | null;
  total: string;
}

const notFound = () =>
  new ApiException(404, 'NOT_FOUND', 'Restaurant not found.');

/**
 * The platform team's view of the restaurants: who they are, whether their
 * account is active, how much they use the product. It reads across
 * restaurants on purpose, through the platform database account, and shows
 * account facts and counts only: never orders, customers, sales or staff.
 */
@Injectable()
export class RestaurantsService {
  constructor(
    private readonly platform: PlatformDbService,
    private readonly audit: PlatformAuditService,
    private readonly settings: PlatformSettingsService,
    private readonly templates: TemplatesService,
    private readonly mail: MailService,
  ) {}

  async list(query: ListRestaurantsQuery): Promise<Paginated<RestaurantRow>> {
    const { limit, offset } = toLimitOffset(query);
    const like = query.q ? `%${query.q.replace(/[\\%_]/g, '\\$&')}%` : null;
    const quietSince = shiftDate(indiaDay(), -(INACTIVE_AFTER_DAYS - 1));
    const order = {
      name: sql`lower(t.name)`,
      createdAt: sql`t.created_at`,
      outlets: sql`outlets`,
    }[query.sort.field];
    const direction = sql.raw(query.sort.direction);

    const rows = await sql<ListRow>`
      select t.id, t.name, t.city, t.status, t.onboarding_completed_at, t.created_at,
        (select count(*)::int from outlets o where o.tenant_id = t.id) as outlets,
        owner.name as owner_name, owner.email as owner_email, owner.mobile as owner_mobile,
        plan.name as plan_name, plan.code as plan_code, sub.status as subscription_status,
        count(*) over () as total
      from tenants t
      left join subscriptions sub on sub.tenant_id = t.id
      left join subscription_plans plan on plan.id = sub.plan_id
      left join lateral (
        select u.name, u.email, u.mobile from users u
        where u.tenant_id = t.id and u.role = 'owner'
        order by u.created_at limit 1
      ) owner on true
      where true
        ${query.status ? sql`and t.status = ${query.status}` : sql``}
        ${
          like
            ? sql`and (t.name ilike ${like} or exists (
                select 1 from users u where u.tenant_id = t.id and u.role = 'owner'
                  and (u.email ilike ${like} or u.mobile ilike ${like})))`
            : sql``
        }
        ${query.plan ? sql`and plan.code = ${query.plan}` : sql``}
        ${query.subscription ? sql`and sub.status = ${query.subscription}` : sql``}
        ${
          query.newWithinDays
            ? sql`and t.created_at >= now() - make_interval(days => ${query.newWithinDays})`
            : sql``
        }
        ${
          query.inactive
            ? sql`and t.status <> 'cancelled'
                and t.created_at < now() - make_interval(days => ${INACTIVE_AFTER_DAYS})
                and not exists (
                  select 1 from tenant_usage_daily u
                  where u.tenant_id = t.id and u.day >= ${quietSince}::date
                    and (u.active_users > 0 or u.bills > 0 or u.orders > 0))`
            : sql``
        }
      order by ${order} ${direction}, t.id
      limit ${limit} offset ${offset}
    `.execute(this.platform.db);

    let total = Number(rows.rows[0]?.total ?? 0);
    // Past the last page there are no rows to carry the count.
    if (rows.rows.length === 0 && offset > 0)
      total = (await this.list({ ...query, page: 1, pageSize: 1 })).meta.total;
    return paginated(rows.rows.map(toRow), total, query);
  }

  /** One restaurant. Opening it is written to the audit log every time. */
  async detail(actor: PlatformAuth, id: string): Promise<RestaurantDetail> {
    const db = this.platform.db;
    const tenant = await db
      .selectFrom('tenants')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    if (!tenant) throw notFound();
    const since = shiftDate(indiaDay(), -29);
    const subscription = await db
      .selectFrom('subscriptions')
      .innerJoin(
        'subscription_plans',
        'subscription_plans.id',
        'subscriptions.plan_id',
      )
      .select([
        'subscriptions.status',
        'subscription_plans.code',
        'subscription_plans.name',
      ])
      .where('subscriptions.tenant_id', '=', id)
      .executeTakeFirst();
    const [history, owner, outlets, staff, usage] = await Promise.all([
      db
        .selectFrom('platform_audit_logs')
        .select(['id', 'action', 'actor_name', 'note', 'created_at'])
        .where('restaurant_id', '=', id)
        // Someone looking is recorded, but is not part of the account's story.
        .where('action', '!=', 'restaurant.viewed')
        .orderBy('created_at', 'desc')
        .limit(10)
        .execute(),
      db
        .selectFrom('users')
        .select(['name', 'email', 'mobile'])
        .where('tenant_id', '=', id)
        .where('role', '=', 'owner')
        .orderBy('created_at')
        .limit(1)
        .executeTakeFirst(),
      db
        .selectFrom('outlets')
        .select(['id', 'name', 'city', 'status'])
        .where('tenant_id', '=', id)
        .orderBy('created_at')
        .execute(),
      db
        .selectFrom('users')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('tenant_id', '=', id)
        .where('status', '=', 'active')
        .executeTakeFirstOrThrow(),
      sql<{ bills: number; orders: number; last_active_on: string | null }>`
        select
          coalesce(sum(bills) filter (where day >= ${since}::date), 0)::int as bills,
          coalesce(sum(orders) filter (where day >= ${since}::date), 0)::int as orders,
          (max(day) filter (where active_users > 0 or bills > 0 or orders > 0))::text as last_active_on
        from tenant_usage_daily where tenant_id = ${id}
      `.execute(db),
    ]);
    await this.audit.record(db, {
      actor,
      action: 'restaurant.viewed',
      restaurant: { id: tenant.id, name: tenant.name },
    });
    const address = [
      tenant.address_line1,
      tenant.address_line2,
      tenant.area,
      tenant.city,
      tenant.pin_code,
    ]
      .filter(Boolean)
      .join(', ');
    return {
      ...toRow({
        ...tenant,
        outlets: outlets.length,
        owner_name: owner?.name ?? null,
        owner_email: owner?.email ?? null,
        owner_mobile: owner?.mobile ?? null,
        plan_name: subscription?.name ?? null,
        plan_code: subscription?.code ?? null,
        subscription_status: subscription?.status ?? null,
      }),
      legalName: tenant.legal_name,
      phone: tenant.phone,
      email: tenant.email,
      address: address || null,
      state: stateName(tenant.state_code) ?? null,
      suspendedAt: tenant.suspended_at?.toISOString() ?? null,
      suspensionReason: tenant.suspension_reason,
      outletList: outlets,
      usage: {
        activeStaff: Number(staff.n),
        activeOutlets: outlets.filter((o) => o.status === 'active').length,
        billsLast30Days: usage.rows[0]?.bills ?? 0,
        ordersLast30Days: usage.rows[0]?.orders ?? 0,
        lastActiveOn: usage.rows[0]?.last_active_on ?? null,
      },
      history: history.map((row) => ({
        id: row.id,
        action: row.action,
        who: row.actor_name,
        note: row.note,
        at: row.created_at.toISOString(),
      })),
    };
  }

  /** Lets a suspended restaurant work again. All its data is as it was. */
  async activate(
    actor: PlatformAuth,
    id: string,
    note?: string,
  ): Promise<StatusChange> {
    const result = await this.platform.db.transaction().execute(async (trx) => {
      const tenant = await trx
        .selectFrom('tenants')
        .select(['id', 'name', 'status', 'suspension_reason'])
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();
      if (!tenant) throw notFound();
      if (tenant.status === 'active') return { tenant, changed: false };
      await trx
        .updateTable('tenants')
        .set({ status: 'active', suspended_at: null, suspension_reason: null })
        .where('id', '=', id)
        .execute();
      await this.audit.record(trx, {
        actor,
        action: 'restaurant.activated',
        restaurant: tenant,
        oldValues: { status: tenant.status, reason: tenant.suspension_reason },
        newValues: { status: 'active' },
        note: note || null,
      });
      return { tenant, changed: true };
    });
    if (!result.changed)
      return {
        changed: false,
        message: 'This restaurant is already active.',
        status: 'active',
      };
    await this.tellOwner('account_activated', result.tenant, {});
    return {
      changed: true,
      message: `${result.tenant.name} is active again.`,
      status: 'active',
    };
  }

  /**
   * Blocks a restaurant. Nothing is deleted: its people are signed out and
   * cannot sign in until it is activated again. Sign-in and every request
   * check the restaurant's status, so a session from before stops at once.
   */
  async suspend(
    actor: PlatformAuth,
    id: string,
    reason: string,
  ): Promise<StatusChange> {
    const result = await this.platform.db.transaction().execute(async (trx) => {
      const tenant = await trx
        .selectFrom('tenants')
        .select(['id', 'name', 'status'])
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();
      if (!tenant) throw notFound();
      if (tenant.status === 'cancelled')
        throw new ApiException(
          409,
          'RESTAURANT_CANCELLED',
          'This restaurant has closed its account.',
        );
      if (tenant.status === 'suspended') return { tenant, changed: false };
      await trx
        .updateTable('tenants')
        .set({
          status: 'suspended',
          suspended_at: new Date(),
          suspension_reason: reason,
        })
        .where('id', '=', id)
        .execute();
      const ended = await trx
        .updateTable('sessions')
        .set({ revoked_at: new Date() })
        .where('tenant_id', '=', id)
        .where('revoked_at', 'is', null)
        .returning('id')
        .execute();
      await this.audit.record(trx, {
        actor,
        action: 'restaurant.suspended',
        restaurant: tenant,
        oldValues: { status: 'active' },
        newValues: { status: 'suspended', sessionsEnded: ended.length },
        note: reason,
      });
      return { tenant, changed: true };
    });
    if (!result.changed)
      return {
        changed: false,
        message: 'This restaurant is already suspended.',
        status: 'suspended',
      };
    await this.tellOwner('account_suspended', result.tenant, { reason });
    return {
      changed: true,
      message: `${result.tenant.name} is suspended. Its people have been signed out.`,
      status: 'suspended',
    };
  }

  private async tellOwner(
    template: TemplateKey,
    tenant: { id: string; name: string },
    values: Record<string, string>,
  ): Promise<void> {
    const owner = await this.platform.db
      .selectFrom('users')
      .select(['name', 'email'])
      .where('tenant_id', '=', tenant.id)
      .where('role', '=', 'owner')
      .where('email', 'is not', null)
      .orderBy('created_at')
      .limit(1)
      .executeTakeFirst();
    if (!owner?.email) return;
    const support = await this.settings.get('support');
    this.mail.sendLater(
      await this.templates.email(template, owner.email, {
        restaurantName: tenant.name,
        ownerName: owner.name,
        supportEmail: support.email || 'our support team',
        supportPhone: support.phone,
        ...values,
      }),
    );
  }
}

function toRow(row: Omit<ListRow, 'total'>): RestaurantRow {
  return {
    id: row.id,
    name: row.name,
    city: row.city,
    status: row.status,
    owner: row.owner_name
      ? {
          name: row.owner_name,
          email: row.owner_email,
          mobile: row.owner_mobile,
        }
      : null,
    outlets: row.outlets,
    plan: row.plan_name ? { code: row.plan_code!, name: row.plan_name } : null,
    subscription: row.subscription_status ?? null,
    setupFinished: row.onboarding_completed_at !== null,
    signedUpAt: row.created_at.toISOString(),
  };
}
