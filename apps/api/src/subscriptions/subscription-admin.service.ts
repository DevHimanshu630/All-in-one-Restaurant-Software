import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { ApiException } from '../common/api-error.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import type { BillingCycle, SubscriptionStatus } from '../database/types.js';
import {
  csvCell,
  PlatformAuditService,
} from '../platform/platform-audit.service.js';
import type { PlatformAuth } from '../platform/platform.types.js';
import { EntitlementsService } from './entitlements.service.js';
import { InvoicingService } from './invoicing.service.js';
import { PaymentsService } from './payments.service.js';
import { priceAt } from './plans.service.js';
import { periodEnd } from './subscription-calc.js';
import {
  type Actor,
  SubscriptionLifecycleService,
  type SubscriptionRow,
} from './subscription-lifecycle.service.js';

const DAY_MS = 86_400_000;
const INDIA = '+05:30';
const startOf = (day: string) => new Date(`${day}T00:00:00${INDIA}`);
const endOf = (day: string) => new Date(startOf(day).getTime() + DAY_MS);

export interface RestaurantSubscription {
  status: SubscriptionStatus;
  plan: { code: string; name: string };
  cycle: BillingCycle;
  pricePaise: number;
  trialEndsAt: string | null;
  periodEnd: string | null;
  graceEndsAt: string | null;
  endsAtPeriodEnd: boolean;
  changeAtRenewal: string | null;
  invoices: {
    id: string;
    number: string;
    date: string;
    kind: string;
    plan: string;
    totalPaise: number;
    status: string;
    payment: string | null;
  }[];
  history: { type: string; who: string; at: string }[];
}

export interface SubscriptionStats {
  from: string;
  to: string;
  /** Where every restaurant stands today. */
  byStatus: Record<SubscriptionStatus, number>;
  byPlan: { code: string; name: string; restaurants: number; paying: number }[];
  /** What happened in the period. */
  period: {
    trialsStarted: number;
    trialsConverted: number;
    /** Of the trials that started in the period, the share that paid, 0 to 100. Null when none started. */
    trialConversionPercent: number | null;
    newPaying: number;
    upgrades: number;
    downgrades: number;
    cancellations: number;
    /** Cancellations as a share of the restaurants that were paying at the start, 0 to 100. */
    churnPercent: number | null;
  };
  daily: {
    day: string;
    trialsStarted: number;
    newPaying: number;
    cancellations: number;
  }[];
}

export interface RevenueReport {
  from: string;
  to: string;
  totals: Money & { invoices: number };
  byPlan: (Money & { plan: string; invoices: number })[];
  byMonth: (Money & { month: string; invoices: number })[];
  byRestaurant: (Money & { id: string; name: string; invoices: number })[];
  unpaid: {
    id: string;
    number: string;
    restaurant: string;
    totalPaise: number;
    dueAt: string;
  }[];
  failedPayments: {
    restaurant: string;
    invoice: string;
    reason: string | null;
    at: string;
  }[];
  needsReview: {
    restaurant: string;
    invoice: string;
    reason: string | null;
    at: string;
  }[];
}
interface Money {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
}
const money = (row: {
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
}): Money => ({
  taxablePaise: row.taxable,
  cgstPaise: row.cgst,
  sgstPaise: row.sgst,
  igstPaise: row.igst,
  totalPaise: row.total,
});
const SUMS = sql`
  coalesce(sum(i.taxable_paise), 0)::int as taxable,
  coalesce(sum(i.cgst_paise), 0)::int as cgst,
  coalesce(sum(i.sgst_paise), 0)::int as sgst,
  coalesce(sum(i.igst_paise), 0)::int as igst,
  coalesce(sum(i.total_paise), 0)::int as total,
  count(*)::int as invoices
`;

/**
 * What the platform team does with subscriptions: record a payment made
 * outside the gateway, give a restaurant more time, and read the numbers.
 * Every action needs a reason and is written to the platform audit log.
 */
@Injectable()
export class SubscriptionAdminService {
  constructor(
    private readonly platform: PlatformDbService,
    private readonly audit: PlatformAuditService,
    private readonly lifecycle: SubscriptionLifecycleService,
    private readonly invoicing: InvoicingService,
    private readonly payments: PaymentsService,
    private readonly entitlements: EntitlementsService,
  ) {}

  private actor(user: PlatformAuth): Actor {
    return { kind: 'platform', id: user.userId, name: user.name };
  }

  private async tenant(id: string) {
    const tenant = await this.platform.db
      .selectFrom('tenants')
      .select(['id', 'name'])
      .where('id', '=', id)
      .executeTakeFirst();
    if (!tenant)
      throw new ApiException(404, 'NOT_FOUND', 'Restaurant not found.');
    return tenant;
  }

  /** A restaurant's subscription as the platform team sees it. */
  async forRestaurant(
    tenantId: string,
  ): Promise<RestaurantSubscription | null> {
    const db = this.platform.db;
    const s = await db
      .selectFrom('subscriptions')
      .innerJoin(
        'subscription_plans as plan',
        'plan.id',
        'subscriptions.plan_id',
      )
      .leftJoin(
        'subscription_plans as next',
        'next.id',
        'subscriptions.next_plan_id',
      )
      .selectAll('subscriptions')
      .select(['plan.code', 'plan.name', 'next.name as next_name'])
      .where('subscriptions.tenant_id', '=', tenantId)
      .executeTakeFirst();
    if (!s) return null;
    const [invoices, events] = await Promise.all([
      sql<{
        id: string;
        number: string;
        issued_at: Date;
        kind: string;
        plan_name: string;
        total_paise: number;
        status: string;
        payment: string | null;
      }>`
        select i.id, i.number, i.issued_at, i.kind, i.plan_name, i.total_paise, i.status,
          (select concat_ws(', ', p.provider, p.method) from subscription_payments p
            where p.invoice_id = i.id and p.status = 'succeeded' limit 1) as payment
        from subscription_invoices i where i.tenant_id = ${tenantId}
        order by i.issued_at desc limit 12
      `.execute(db),
      db
        .selectFrom('subscription_events')
        .select(['type', 'actor_kind', 'actor_name', 'created_at'])
        .where('tenant_id', '=', tenantId)
        .where('type', 'not in', [
          'checkout_started',
          'billing_details_changed',
        ])
        .orderBy('created_at', 'desc')
        .limit(12)
        .execute(),
    ]);
    return {
      status: s.status,
      plan: { code: s.code, name: s.name },
      cycle: s.cycle,
      pricePaise: s.price_paise,
      trialEndsAt:
        s.status === 'trial' ? (s.trial_ends_at?.toISOString() ?? null) : null,
      periodEnd: s.current_period_end?.toISOString() ?? null,
      graceEndsAt:
        s.status === 'grace' ? (s.grace_ends_at?.toISOString() ?? null) : null,
      endsAtPeriodEnd: s.cancel_at_period_end,
      changeAtRenewal:
        s.next_name ?? (s.next_cycle ? `${s.name}, ${s.next_cycle}` : null),
      invoices: invoices.rows.map((row) => ({
        id: row.id,
        number: row.number,
        date: row.issued_at.toISOString(),
        kind: row.kind,
        plan: row.plan_name,
        totalPaise: row.total_paise,
        status: row.status,
        payment: row.payment,
      })),
      history: events.map((event) => ({
        type: event.type,
        who:
          event.actor_kind === 'system'
            ? 'RMS'
            : event.actor_kind === 'owner'
              ? 'The restaurant'
              : (event.actor_name ?? 'Platform team'),
        at: event.created_at.toISOString(),
      })),
    };
  }

  /**
   * Activates a subscription for money that arrived outside the gateway. It
   * makes the invoice for the plan and cycle, records the payment against it
   * and gives the restaurant the plan, in one step.
   */
  async activateManually(
    user: PlatformAuth,
    tenantId: string,
    input: {
      planCode: string;
      cycle: BillingCycle;
      method: string;
      reference: string | null;
      reason: string;
    },
    now = new Date(),
  ): Promise<void> {
    const tenant = await this.tenant(tenantId);
    const invoiceId = await this.platform.db
      .transaction()
      .execute(async (trx) => {
        const s = (await trx
          .selectFrom('subscriptions')
          .selectAll()
          .where('tenant_id', '=', tenantId)
          .forUpdate()
          .executeTakeFirst()) as SubscriptionRow | undefined;
        if (!s)
          throw new ApiException(
            404,
            'NO_SUBSCRIPTION',
            'This restaurant has no subscription.',
          );
        const plan = await trx
          .selectFrom('subscription_plans')
          .select(['id', 'name', 'status'])
          .where('code', '=', input.planCode)
          .executeTakeFirst();
        if (!plan || plan.status === 'draft')
          throw new ApiException(404, 'PLAN_NOT_FOUND', 'Plan not found.', [
            { field: 'planCode', message: 'Choose a plan.' },
          ]);
        const price = await priceAt(trx, plan.id, input.cycle, now);
        if (price === null)
          throw new ApiException(
            409,
            'PLAN_HAS_NO_PRICE',
            `The ${plan.name} plan has no ${input.cycle} price.`,
          );
        // A period that is still running is extended from its end; otherwise it starts now.
        const running =
          (s.status === 'active' || s.status === 'grace') &&
          s.current_period_end
            ? s.current_period_end
            : null;
        const start = running ?? now;
        await trx
          .updateTable('subscription_invoices')
          .set({
            status: 'void',
            voided_at: now,
            void_reason: 'Replaced by a payment recorded by the platform team',
          })
          .where('tenant_id', '=', tenantId)
          .where('status', '=', 'issued')
          .execute();
        const invoice = await this.invoicing.issue(trx, {
          tenantId,
          kind: running ? 'renewal' : 'first',
          plan,
          cycle: input.cycle,
          pricePaise: price,
          chargePaise: price,
          period: { start, end: periodEnd(start, input.cycle) },
          description: `RMS ${plan.name} plan, ${input.cycle} subscription`,
          dueAt: now,
          now,
        });
        await this.audit.record(trx, {
          actor: user,
          action: 'subscription.activated_manually',
          restaurant: tenant,
          note: input.reason,
          newValues: {
            plan: plan.name,
            cycle: input.cycle,
            invoice: invoice.number,
            method: input.method,
            reference: input.reference,
          },
        });
        return invoice.id;
      });
    await this.payments.recordManual(this.actor(user), {
      tenantId,
      invoiceId,
      method: input.method,
      reference: input.reference,
      note: input.reason,
      recordedBy: user.userId,
    });
  }

  /** Settles an invoice that is waiting, for money that arrived outside the gateway. */
  async recordPayment(
    user: PlatformAuth,
    tenantId: string,
    input: {
      invoiceId: string;
      method: string;
      reference: string | null;
      reason: string;
    },
  ): Promise<void> {
    const tenant = await this.tenant(tenantId);
    const invoice = await this.platform.db
      .selectFrom('subscription_invoices')
      .select(['number', 'total_paise'])
      .where('id', '=', input.invoiceId)
      .where('tenant_id', '=', tenantId)
      .executeTakeFirst();
    if (!invoice)
      throw new ApiException(404, 'NOT_FOUND', 'Invoice not found.');
    await this.payments.recordManual(this.actor(user), {
      tenantId,
      invoiceId: input.invoiceId,
      method: input.method,
      reference: input.reference,
      note: input.reason,
      recordedBy: user.userId,
    });
    await this.audit.record(this.platform.db, {
      actor: user,
      action: 'subscription.payment_recorded',
      restaurant: tenant,
      note: input.reason,
      newValues: {
        invoice: invoice.number,
        amountPaise: invoice.total_paise,
        method: input.method,
        reference: input.reference,
      },
    });
  }

  /** Gives a restaurant more trial days. One whose trial already ended goes back to trial. */
  async extendTrial(
    user: PlatformAuth,
    tenantId: string,
    days: number,
    reason: string,
    now = new Date(),
  ): Promise<string> {
    const tenant = await this.tenant(tenantId);
    const until = await this.platform.db.transaction().execute(async (trx) => {
      const s = (await trx
        .selectFrom('subscriptions')
        .selectAll()
        .where('tenant_id', '=', tenantId)
        .forUpdate()
        .executeTakeFirst()) as SubscriptionRow | undefined;
      const afterTrial = s?.status === 'restricted' && !s.current_period_end;
      if (!s || !(s.status === 'trial' || afterTrial))
        throw new ApiException(
          409,
          'NOT_IN_TRIAL',
          'Only a restaurant in its trial, or whose trial has just ended, can be given more trial days.',
        );
      const from =
        s.trial_ends_at && s.trial_ends_at > now ? s.trial_ends_at : now;
      const ends = new Date(from.getTime() + days * DAY_MS);
      await this.lifecycle.setStatus(trx, s, 'trial', {
        type: 'trial_extended',
        actor: this.actor(user),
        set: { trial_ends_at: ends },
        detail: { days, reason },
      });
      await this.audit.record(trx, {
        actor: user,
        action: 'subscription.trial_extended',
        restaurant: tenant,
        note: reason,
        oldValues: { trialEnds: s.trial_ends_at?.toISOString() ?? null },
        newValues: { trialEnds: ends.toISOString(), days },
      });
      return ends;
    });
    await this.entitlements.forget(tenantId);
    return until.toISOString();
  }

  /** Gives a restaurant more time to pay a renewal. One that was just restricted works again. */
  async extendGrace(
    user: PlatformAuth,
    tenantId: string,
    days: number,
    reason: string,
    now = new Date(),
  ): Promise<string> {
    const tenant = await this.tenant(tenantId);
    const until = await this.platform.db.transaction().execute(async (trx) => {
      const s = (await trx
        .selectFrom('subscriptions')
        .selectAll()
        .where('tenant_id', '=', tenantId)
        .forUpdate()
        .executeTakeFirst()) as SubscriptionRow | undefined;
      const afterGrace =
        s?.status === 'restricted' && Boolean(s.current_period_end);
      if (!s || !(s.status === 'grace' || afterGrace))
        throw new ApiException(
          409,
          'NOT_IN_GRACE',
          'Only a restaurant with an unpaid renewal can be given more time to pay.',
        );
      const from =
        s.grace_ends_at && s.grace_ends_at > now ? s.grace_ends_at : now;
      const ends = new Date(from.getTime() + days * DAY_MS);
      await this.lifecycle.setStatus(trx, s, 'grace', {
        type: 'grace_extended',
        actor: this.actor(user),
        set: { grace_ends_at: ends },
        detail: { days, reason },
      });
      // The renewal invoice was given up when the grace period ran out: make it again.
      await this.lifecycle.renewalInvoice(trx, { ...s, status: 'grace' }, now);
      await this.audit.record(trx, {
        actor: user,
        action: 'subscription.grace_extended',
        restaurant: tenant,
        note: reason,
        oldValues: { graceEnds: s.grace_ends_at?.toISOString() ?? null },
        newValues: { graceEnds: ends.toISOString(), days },
      });
      return ends;
    });
    await this.entitlements.forget(tenantId);
    return until.toISOString();
  }

  // ── Lists for the team ───────────────────────────────────────────────────

  /** Renewals coming up, soonest first. */
  async upcomingRenewals(days: number, now = new Date()) {
    const rows = await sql<{
      id: string;
      name: string;
      plan: string;
      cycle: BillingCycle;
      price_paise: number;
      current_period_end: Date;
      invoice: string | null;
    }>`
      select t.id, t.name, p.name as plan, s.cycle, s.price_paise, s.current_period_end,
        (select i.number from subscription_invoices i
          where i.tenant_id = s.tenant_id and i.kind = 'renewal' and i.status = 'issued' limit 1) as invoice
      from subscriptions s
      join tenants t on t.id = s.tenant_id
      join subscription_plans p on p.id = coalesce(s.next_plan_id, s.plan_id)
      where s.status = 'active' and not s.cancel_at_period_end
        and s.current_period_end > ${now} and s.current_period_end <= ${new Date(now.getTime() + days * DAY_MS)}
      order by s.current_period_end limit 200
    `.execute(this.platform.db);
    return rows.rows.map((row) => ({
      id: row.id,
      name: row.name,
      plan: row.plan,
      cycle: row.cycle,
      pricePaise: row.price_paise,
      renewsOn: row.current_period_end.toISOString(),
      invoice: row.invoice,
    }));
  }

  /** Restaurants whose renewal is not paid: in the grace period, or read-only after it. */
  async failedRenewals() {
    const rows = await sql<{
      id: string;
      name: string;
      plan: string;
      status: SubscriptionStatus;
      current_period_end: Date;
      grace_ends_at: Date | null;
      invoice: string | null;
      total: number | null;
      last_failure: string | null;
    }>`
      select t.id, t.name, p.name as plan, s.status, s.current_period_end, s.grace_ends_at,
        i.number as invoice, i.total_paise as total,
        (select pay.failure_reason from subscription_payments pay
          where pay.tenant_id = s.tenant_id and pay.status = 'failed'
          order by pay.created_at desc limit 1) as last_failure
      from subscriptions s
      join tenants t on t.id = s.tenant_id
      join subscription_plans p on p.id = s.plan_id
      left join subscription_invoices i on i.tenant_id = s.tenant_id and i.kind = 'renewal' and i.status = 'issued'
      where (s.status = 'grace' or (s.status = 'restricted' and s.current_period_end is not null))
      order by s.current_period_end limit 200
    `.execute(this.platform.db);
    return rows.rows.map((row) => ({
      id: row.id,
      name: row.name,
      plan: row.plan,
      status: row.status,
      dueSince: row.current_period_end.toISOString(),
      graceEndsAt: row.grace_ends_at?.toISOString() ?? null,
      invoice: row.invoice,
      totalPaise: row.total,
      lastFailure: row.last_failure,
    }));
  }

  // ── Numbers ──────────────────────────────────────────────────────────────

  async stats(from: string, to: string): Promise<SubscriptionStats> {
    const db = this.platform.db;
    const start = startOf(from);
    const end = endOf(to);
    const [statuses, plans, events, daily, payingAtStart] = await Promise.all([
      db
        .selectFrom('subscriptions')
        .select('status')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .groupBy('status')
        .execute(),
      sql<{ code: string; name: string; restaurants: number; paying: number }>`
        select p.code, p.name,
          count(s.id)::int as restaurants,
          count(s.id) filter (where s.status in ('active', 'grace'))::int as paying
        from subscription_plans p left join subscriptions s on s.plan_id = p.id
        where p.status <> 'draft' or s.id is not null
        group by p.id order by p.display_order, p.name
      `.execute(db),
      db
        .selectFrom('subscription_events')
        .select('type')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('created_at', '>=', start)
        .where('created_at', '<', end)
        .groupBy('type')
        .execute(),
      sql<{ day: string; trials: number; paying: number; cancelled: number }>`
        select (created_at at time zone 'Asia/Kolkata')::date::text as day,
          count(*) filter (where type = 'trial_started')::int as trials,
          count(*) filter (where type in ('trial_converted', 'activated', 'resubscribed'))::int as paying,
          count(*) filter (where type in ('cancelled', 'cancellation_requested'))::int as cancelled
        from subscription_events
        where created_at >= ${start} and created_at < ${end}
        group by 1 order by 1
      `.execute(db),
      // Restaurants that had paid at least once before the period began and had not ended by then.
      sql<{ n: number }>`
        select count(distinct e.tenant_id)::int as n
        from subscription_events e
        where e.type in ('trial_converted', 'activated', 'resubscribed') and e.created_at < ${start}
          and not exists (
            select 1 from subscription_events c
            where c.tenant_id = e.tenant_id and c.type = 'cancelled'
              and c.created_at > e.created_at and c.created_at < ${start})
      `.execute(db),
    ]);
    const count = (...types: string[]) =>
      events
        .filter((e) => types.includes(e.type))
        .reduce((sum, e) => sum + Number(e.n), 0);
    // Of the trials that began in the period, how many have paid since (whenever that was).
    const converted = await sql<{ started: number; paid: number }>`
      select count(*)::int as started,
        count(*) filter (where exists (
          select 1 from subscription_events c
          where c.tenant_id = e.tenant_id and c.type = 'trial_converted'))::int as paid
      from subscription_events e
      where e.type = 'trial_started' and e.created_at >= ${start} and e.created_at < ${end}
    `.execute(db);
    const { started, paid } = converted.rows[0];
    const cancellations = count('cancelled', 'cancellation_requested');
    const base = payingAtStart.rows[0].n;
    const byStatus = Object.fromEntries(
      (
        [
          'trial',
          'pending',
          'active',
          'grace',
          'restricted',
          'cancelled',
        ] as const
      ).map((status) => [
        status,
        Number(statuses.find((row) => row.status === status)?.n ?? 0),
      ]),
    ) as Record<SubscriptionStatus, number>;
    return {
      from,
      to,
      byStatus,
      byPlan: plans.rows,
      period: {
        trialsStarted: started,
        trialsConverted: count('trial_converted'),
        trialConversionPercent:
          started > 0 ? Math.round((paid / started) * 100) : null,
        newPaying: count('trial_converted', 'activated', 'resubscribed'),
        upgrades: count('upgraded'),
        downgrades: count('renewed_on_new_plan'),
        cancellations,
        churnPercent:
          base > 0 ? Math.round((cancellations / base) * 1000) / 10 : null,
      },
      daily: daily.rows.map((row) => ({
        day: row.day,
        trialsStarted: row.trials,
        newPaying: row.paying,
        cancellations: row.cancelled,
      })),
    };
  }

  /** The restaurants behind one of the numbers: who did this in the period. */
  async statsList(
    kind: 'trials' | 'new_paying' | 'upgrades' | 'downgrades' | 'cancellations',
    from: string,
    to: string,
  ) {
    const types = {
      trials: ['trial_started'],
      new_paying: ['trial_converted', 'activated', 'resubscribed'],
      upgrades: ['upgraded'],
      downgrades: ['renewed_on_new_plan'],
      cancellations: ['cancelled', 'cancellation_requested'],
    }[kind];
    const rows = await this.platform.db
      .selectFrom('subscription_events')
      .innerJoin('tenants', 'tenants.id', 'subscription_events.tenant_id')
      .leftJoin(
        'subscription_plans',
        'subscription_plans.id',
        'subscription_events.to_plan_id',
      )
      .select([
        'tenants.id',
        'tenants.name',
        'subscription_events.type',
        'subscription_events.created_at',
        'subscription_events.detail',
        'subscription_plans.name as plan',
      ])
      .where('subscription_events.type', 'in', types)
      .where('subscription_events.created_at', '>=', startOf(from))
      .where('subscription_events.created_at', '<', endOf(to))
      .orderBy('subscription_events.created_at', 'desc')
      .limit(200)
      .execute();
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      plan: row.plan,
      at: row.created_at.toISOString(),
      reason: ((row.detail ?? {}) as { reason?: string | null }).reason ?? null,
    }));
  }

  /**
   * Money earned from subscriptions. An invoice counts in the period it was
   * issued in (its date, which is also the date that matters for GST), and
   * only once it is paid. Never anything a restaurant itself sold.
   */
  async revenue(from: string, to: string): Promise<RevenueReport> {
    const db = this.platform.db;
    const start = startOf(from);
    const end = endOf(to);
    const paid = sql`i.status = 'paid' and i.issued_at >= ${start} and i.issued_at < ${end}`;
    type Row = {
      taxable: number;
      cgst: number;
      sgst: number;
      igst: number;
      total: number;
      invoices: number;
    };
    const [totals, byPlan, byMonth, byRestaurant, unpaid, failed, review] =
      await Promise.all([
        sql<Row>`select ${SUMS} from subscription_invoices i where ${paid}`.execute(
          db,
        ),
        sql<Row & { plan: string }>`
        select i.plan_name as plan, ${SUMS} from subscription_invoices i where ${paid}
        group by i.plan_name order by total desc`.execute(db),
        sql<Row & { month: string }>`
        select to_char(i.issued_at at time zone 'Asia/Kolkata', 'YYYY-MM') as month, ${SUMS}
        from subscription_invoices i where ${paid} group by 1 order by 1`.execute(
          db,
        ),
        sql<Row & { id: string; name: string }>`
        select t.id, t.name, ${SUMS} from subscription_invoices i join tenants t on t.id = i.tenant_id
        where ${paid} group by t.id order by total desc limit 100`.execute(db),
        sql<{
          id: string;
          number: string;
          restaurant: string;
          total_paise: number;
          due_at: Date;
        }>`
        select i.id, i.number, t.name as restaurant, i.total_paise, i.due_at
        from subscription_invoices i join tenants t on t.id = i.tenant_id
        where i.status = 'issued' order by i.due_at limit 200`.execute(db),
        this.paymentList('failed', start, end),
        this.paymentList('review', start, end),
      ]);
    return {
      from,
      to,
      totals: { ...money(totals.rows[0]), invoices: totals.rows[0].invoices },
      byPlan: byPlan.rows.map((row) => ({
        plan: row.plan,
        invoices: row.invoices,
        ...money(row),
      })),
      byMonth: byMonth.rows.map((row) => ({
        month: row.month,
        invoices: row.invoices,
        ...money(row),
      })),
      byRestaurant: byRestaurant.rows.map((row) => ({
        id: row.id,
        name: row.name,
        invoices: row.invoices,
        ...money(row),
      })),
      unpaid: unpaid.rows.map((row) => ({
        id: row.id,
        number: row.number,
        restaurant: row.restaurant,
        totalPaise: row.total_paise,
        dueAt: row.due_at.toISOString(),
      })),
      failedPayments: failed,
      needsReview: review,
    };
  }

  private async paymentList(
    status: 'failed' | 'review',
    start: Date,
    end: Date,
  ) {
    const rows = await this.platform.db
      .selectFrom('subscription_payments')
      .innerJoin('tenants', 'tenants.id', 'subscription_payments.tenant_id')
      .innerJoin(
        'subscription_invoices',
        'subscription_invoices.id',
        'subscription_payments.invoice_id',
      )
      .select([
        'tenants.name as restaurant',
        'subscription_invoices.number as invoice',
        'subscription_payments.failure_reason',
        'subscription_payments.created_at',
      ])
      .where('subscription_payments.status', '=', status)
      .where('subscription_payments.created_at', '>=', start)
      .where('subscription_payments.created_at', '<', end)
      .orderBy('subscription_payments.created_at', 'desc')
      .limit(200)
      .execute();
    return rows.map((row) => ({
      restaurant: row.restaurant,
      invoice: row.invoice,
      reason: row.failure_reason,
      at: row.created_at.toISOString(),
    }));
  }

  /** Every paid invoice of the period as CSV, one row each, for the accountant. The export is recorded. */
  async revenueCsv(
    user: PlatformAuth,
    from: string,
    to: string,
  ): Promise<string> {
    const rows = await sql<{
      number: string;
      issued_at: Date;
      paid_at: Date | null;
      restaurant: string;
      buyer: { gstin?: string | null; state?: string };
      plan_name: string;
      cycle: string;
      kind: string;
      sac: string;
      taxable_paise: number;
      gst_rate_bps: number;
      cgst_paise: number;
      sgst_paise: number;
      igst_paise: number;
      total_paise: number;
    }>`
      select i.number, i.issued_at, i.paid_at, t.name as restaurant, i.buyer, i.plan_name, i.cycle, i.kind, i.sac,
        i.taxable_paise, i.gst_rate_bps, i.cgst_paise, i.sgst_paise, i.igst_paise, i.total_paise
      from subscription_invoices i join tenants t on t.id = i.tenant_id
      where i.status = 'paid' and i.issued_at >= ${startOf(from)} and i.issued_at < ${endOf(to)}
      order by i.fy, i.seq limit 20000
    `.execute(this.platform.db);
    await this.audit.record(this.platform.db, {
      actor: user,
      action: 'report.revenue_exported',
      newValues: { rows: rows.rows.length, from, to },
    });
    const rupees = (paise: number) => (paise / 100).toFixed(2);
    const day = (when: Date | null) =>
      when
        ? new Date(when.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10)
        : '';
    const header = [
      'Invoice number',
      'Invoice date',
      'Paid on',
      'Restaurant',
      'GSTIN',
      'Place of supply',
      'Plan',
      'Cycle',
      'Kind',
      'SAC',
      'Taxable amount',
      'GST rate %',
      'CGST',
      'SGST',
      'IGST',
      'Total',
    ];
    const lines = rows.rows.map((row) =>
      [
        row.number,
        day(row.issued_at),
        day(row.paid_at),
        row.restaurant,
        row.buyer?.gstin ?? '',
        row.buyer?.state ?? '',
        row.plan_name,
        row.cycle,
        row.kind,
        row.sac,
        rupees(row.taxable_paise),
        String(row.gst_rate_bps / 100),
        rupees(row.cgst_paise),
        rupees(row.sgst_paise),
        rupees(row.igst_paise),
        rupees(row.total_paise),
      ]
        .map(csvCell)
        .join(','),
    );
    return [header.join(','), ...lines].join('\r\n') + '\r\n';
  }
}
