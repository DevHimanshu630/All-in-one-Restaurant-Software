import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import type { Transaction } from 'kysely';
import { ApiException } from '../common/api-error.js';
import { formatInr } from '../common/money.js';
import { ENV, type Env } from '../config/env.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import type {
  BillingCycle,
  Database,
  SubscriptionsTable,
  SubscriptionStatus,
} from '../database/types.js';
import { MailService } from '../mail/mail.service.js';
import { noticeEmail } from '../mail/templates.js';
import { MonitoringService } from '../platform/monitoring.service.js';
import { PlatformSettingsService } from '../platform/platform-settings.service.js';
import { canChange } from './entitlements.js';
import { EntitlementsService } from './entitlements.service.js';
import { InvoicingService, showDate } from './invoicing.service.js';
import { priceAt } from './plans.service.js';
import { daysUntil, periodEnd } from './subscription-calc.js';

type Trx = Transaction<Database>;
type Db = PlatformDbService['db'] | Trx;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export interface Actor {
  kind: 'owner' | 'platform' | 'system';
  id?: string | null;
  name?: string | null;
}
export const SYSTEM: Actor = { kind: 'system' };
/** An id no restaurant has. */
const NOBODY = '00000000-0000-0000-0000-000000000000';

/** Days before the end of a trial on which the owner is reminded. */
export const TRIAL_REMINDER_DAYS = [3, 1];
/** Days before a renewal on which the owner is reminded. */
export const RENEWAL_REMINDER_DAYS = [7, 3, 1];
/** Days into the grace period on which the owner is reminded. */
export const GRACE_REMINDER_DAYS = [1, 3, 5];
/** How long before a renewal its invoice is made. */
export const RENEWAL_INVOICE_DAYS = 7;

/**
 * Moves subscriptions through their life: trial, paid, grace, restricted,
 * cancelled. Two things drive it: a confirmed payment (`applyPaidInvoice`)
 * and the clock (`run`, every hour).
 *
 * Every step can be repeated safely. A status only changes when the row is
 * still in the status the step expects, an invoice for a period is made at
 * most once, and each reminder is sent at most once. Nothing here ever
 * deletes a restaurant's data.
 */
@Injectable()
export class SubscriptionLifecycleService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger('Subscriptions');
  private timer?: NodeJS.Timeout;
  private first?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly platform: PlatformDbService,
    private readonly settings: PlatformSettingsService,
    private readonly entitlements: EntitlementsService,
    private readonly invoicing: InvoicingService,
    private readonly mail: MailService,
    @Inject(ENV) private readonly env: Env,
    @Optional() private readonly monitoring?: MonitoringService,
  ) {}

  onModuleInit(): void {
    // Tests drive the clock themselves.
    if (this.env.NODE_ENV === 'test') return;
    this.first = setTimeout(() => void this.tick(), 90_000);
    this.first.unref();
    this.timer = setInterval(() => void this.tick(), HOUR_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.first) clearTimeout(this.first);
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const done = await this.run();
      this.logger.log({ message: 'Subscriptions checked', ...done });
      await this.monitoring?.job('subscriptions', true);
    } catch (error) {
      this.logger.error(
        'Subscriptions could not be checked',
        error instanceof Error ? error.stack : String(error),
      );
      await this.monitoring?.job('subscriptions', false, error);
    } finally {
      this.running = false;
    }
  }

  // ── History ──────────────────────────────────────────────────────────────

  async record(
    db: Db,
    event: {
      tenantId: string;
      type: string;
      actor: Actor;
      fromStatus?: SubscriptionStatus | null;
      toStatus?: SubscriptionStatus | null;
      fromPlanId?: string | null;
      toPlanId?: string | null;
      detail?: Record<string, unknown>;
    },
  ): Promise<void> {
    await db
      .insertInto('subscription_events')
      .values({
        tenant_id: event.tenantId,
        type: event.type,
        from_status: event.fromStatus ?? null,
        to_status: event.toStatus ?? null,
        from_plan_id: event.fromPlanId ?? null,
        to_plan_id: event.toPlanId ?? null,
        actor_kind: event.actor.kind,
        actor_id: event.actor.id ?? null,
        actor_name: event.actor.name ?? null,
        detail: JSON.stringify(event.detail ?? {}),
      })
      .execute();
  }

  /** Changes the status, refusing a change that makes no sense. Returns false when nothing changed. */
  async setStatus(
    trx: Trx,
    current: Pick<SubscriptionsTable, 'tenant_id' | 'plan_id'> & {
      status: SubscriptionStatus;
    },
    to: SubscriptionStatus,
    change: {
      type: string;
      actor: Actor;
      set?: Record<string, unknown>;
      detail?: Record<string, unknown>;
    },
  ): Promise<void> {
    if (!canChange(current.status, to))
      throw new ApiException(
        409,
        'INVALID_STATUS_CHANGE',
        `A subscription that is ${current.status} cannot become ${to}.`,
      );
    await trx
      .updateTable('subscriptions')
      .set({ status: to, ...change.set })
      .where('tenant_id', '=', current.tenant_id)
      .execute();
    await this.record(trx, {
      tenantId: current.tenant_id,
      type: change.type,
      actor: change.actor,
      fromStatus: current.status,
      toStatus: to,
      fromPlanId: current.plan_id,
      toPlanId: (change.set?.plan_id as string | undefined) ?? current.plan_id,
      detail: change.detail,
    });
  }

  // ── A confirmed payment ──────────────────────────────────────────────────

  /**
   * Gives the restaurant what a paid invoice bought. Call it in the
   * transaction that marks the invoice paid, exactly once per invoice (the
   * caller makes sure of that by changing the invoice from "issued" to
   * "paid" first and stopping when it was already paid).
   */
  async applyPaidInvoice(
    trx: Trx,
    invoice: {
      id: string;
      tenant_id: string;
      number: string;
      kind: 'first' | 'renewal' | 'upgrade';
      plan_id: string;
      plan_name: string;
      cycle: BillingCycle;
      price_paise: number;
      period_start: Date;
      period_end: Date;
      total_paise: number;
    },
    actor: Actor,
  ): Promise<void> {
    const subscription = await trx
      .selectFrom('subscriptions')
      .selectAll()
      .where('tenant_id', '=', invoice.tenant_id)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const detail = {
      invoice: invoice.number,
      plan: invoice.plan_name,
      cycle: invoice.cycle,
    };

    if (invoice.kind === 'upgrade') {
      // The period stays as it is: only the plan and what it costs change.
      await trx
        .updateTable('subscriptions')
        .set({
          plan_id: invoice.plan_id,
          price_paise: invoice.price_paise,
          next_plan_id: null,
          next_cycle: null,
        })
        .where('tenant_id', '=', invoice.tenant_id)
        .execute();
      await this.record(trx, {
        tenantId: invoice.tenant_id,
        type: 'upgraded',
        actor,
        fromStatus: subscription.status,
        toStatus: subscription.status,
        fromPlanId: subscription.plan_id,
        toPlanId: invoice.plan_id,
        detail,
      });
      return;
    }

    const renewal = invoice.kind === 'renewal';
    await this.setStatus(trx, subscription, 'active', {
      type: renewal
        ? subscription.plan_id === invoice.plan_id
          ? 'renewed'
          : 'renewed_on_new_plan'
        : subscription.status === 'trial'
          ? 'trial_converted'
          : subscription.status === 'cancelled'
            ? 'resubscribed'
            : 'activated',
      actor,
      set: {
        plan_id: invoice.plan_id,
        cycle: invoice.cycle,
        price_paise: invoice.price_paise,
        current_period_start: invoice.period_start,
        current_period_end: invoice.period_end,
        grace_ends_at: null,
        cancel_at_period_end: false,
        cancelled_at: null,
        cancel_reason: null,
        next_plan_id: null,
        next_cycle: null,
        // A trial that was running is over: the paid period has begun.
        ...(subscription.status === 'trial'
          ? { trial_ends_at: new Date() }
          : {}),
      },
      detail,
    });
  }

  /** After the transaction: the new plan applies at once, and the owner is told. */
  async afterPayment(invoice: {
    tenant_id: string;
    number: string;
    plan_name: string;
    kind: string;
    total_paise: number;
    period_end: Date;
  }): Promise<void> {
    await this.entitlements.forget(invoice.tenant_id);
    await this.tellOwner(invoice.tenant_id, {
      subject:
        invoice.kind === 'upgrade'
          ? `You are now on the ${invoice.plan_name} plan`
          : `Payment received: your RMS subscription is active`,
      heading:
        invoice.kind === 'upgrade'
          ? 'Your plan is upgraded'
          : 'Your subscription is active',
      paragraphs: [
        `We received ${formatInr(invoice.total_paise)} for invoice ${invoice.number}.`,
        invoice.kind === 'upgrade'
          ? `The ${invoice.plan_name} plan applies from now.`
          : `Your ${invoice.plan_name} plan is active until ${showDate(invoice.period_end)}.`,
        'The invoice is under Settings → Subscription → Billing history.',
      ],
    });
  }

  // ── The clock ────────────────────────────────────────────────────────────

  /**
   * Does everything that is due at `now`. Safe to run any number of times.
   *
   * `only` keeps it to the given restaurants. Tests that move the clock
   * forward use it, so they never touch a restaurant they did not create.
   */
  async run(
    now = new Date(),
    only?: string[],
  ): Promise<Record<string, number>> {
    this.only = only;
    try {
      return {
        trialsEnded: await this.endTrials(now),
        renewalInvoices: await this.prepareRenewals(now),
        periodsEnded: await this.endPeriods(now),
        graceEnded: await this.endGrace(now),
        reminders: await this.remind(now),
      };
    } finally {
      this.only = undefined;
    }
  }

  private only?: string[];

  private async due(
    status: SubscriptionStatus,
    column: 'trial_ends_at' | 'current_period_end' | 'grace_ends_at',
    before: Date,
  ) {
    return this.platform.db
      .selectFrom('subscriptions')
      .select('tenant_id')
      .where('status', '=', status)
      .where(column, '<=', before)
      .$if(this.only !== undefined, (qb) =>
        qb.where('tenant_id', 'in', this.only!.length ? this.only! : [NOBODY]),
      )
      .orderBy(column)
      .limit(500)
      .execute();
  }

  /** One restaurant at a time, each in its own transaction, so one failure does not stop the rest. */
  private async each(
    rows: { tenant_id: string }[],
    step: (
      trx: Trx,
      subscription: SubscriptionsTable & { tenant_id: string } & Record<
          string,
          unknown
        >,
    ) => Promise<boolean>,
  ): Promise<number> {
    let count = 0;
    for (const { tenant_id } of rows) {
      try {
        const changed = await this.platform.db
          .transaction()
          .execute(async (trx) => {
            const subscription = await trx
              .selectFrom('subscriptions')
              .selectAll()
              .where('tenant_id', '=', tenant_id)
              .forUpdate()
              .executeTakeFirst();
            return subscription ? step(trx, subscription as never) : false;
          });
        if (changed) {
          count += 1;
          await this.entitlements.forget(tenant_id);
        }
      } catch (error) {
        this.logger.error(
          { message: 'A subscription step failed', tenantId: tenant_id },
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return count;
  }

  /** A trial that ran out without a payment: the restaurant becomes read-only. */
  private async endTrials(now: Date): Promise<number> {
    const ended: string[] = [];
    const count = await this.each(
      await this.due('trial', 'trial_ends_at', now),
      async (trx, s) => {
        const current = s as unknown as SubscriptionRow;
        if (
          current.status !== 'trial' ||
          !current.trial_ends_at ||
          current.trial_ends_at > now
        )
          return false;
        await this.setStatus(trx, current, 'restricted', {
          type: 'trial_ended',
          actor: SYSTEM,
        });
        ended.push(current.tenant_id);
        return true;
      },
    );
    for (const tenantId of ended)
      await this.tellOwner(tenantId, {
        subject: 'Your RMS trial has ended',
        heading: 'Your trial has ended',
        paragraphs: [
          'Your free trial is over. You can still sign in and see everything you entered: nothing has been deleted.',
          'To carry on billing and taking orders, choose a plan under Settings → Subscription.',
        ],
        button: {
          label: 'Choose a plan',
          url: `${this.env.WEB_URL}/settings/subscription`,
        },
      });
    return count;
  }

  /**
   * Makes the invoice for the next period a week before it starts. A
   * restaurant that has cancelled gets none. A downgrade that is waiting is
   * what the invoice is for. The price stays the one the restaurant has,
   * unless the plan changes.
   */
  private async prepareRenewals(now: Date): Promise<number> {
    const soon = new Date(now.getTime() + RENEWAL_INVOICE_DAYS * DAY_MS);
    return this.each(
      await this.due('active', 'current_period_end', soon),
      async (trx, s) => {
        const current = s as unknown as SubscriptionRow;
        if (
          current.status !== 'active' ||
          current.cancel_at_period_end ||
          !current.current_period_end
        )
          return false;
        return (await this.renewalInvoice(trx, current, now)) === 'made';
      },
    );
  }

  /** Makes the renewal invoice for the period after the current one, unless it exists. */
  async renewalInvoice(
    trx: Trx,
    current: SubscriptionRow,
    now: Date,
  ): Promise<'made' | 'exists' | 'not_possible'> {
    const start = current.current_period_end!;
    const exists = await trx
      .selectFrom('subscription_invoices')
      .select('id')
      .where('tenant_id', '=', current.tenant_id)
      .where('kind', '=', 'renewal')
      .where('period_start', '=', start)
      .where('status', '!=', 'void')
      .executeTakeFirst();
    if (exists) return 'exists';
    const planId = current.next_plan_id ?? current.plan_id;
    const cycle = current.next_cycle ?? current.cycle;
    const plan = await trx
      .selectFrom('subscription_plans')
      .select(['id', 'name'])
      .where('id', '=', planId)
      .executeTakeFirstOrThrow();
    const unchanged = planId === current.plan_id && cycle === current.cycle;
    const price = unchanged
      ? current.price_paise
      : await priceAt(trx, planId, cycle, now);
    if (price === null) return 'not_possible';
    try {
      await this.invoicing.issue(trx, {
        tenantId: current.tenant_id,
        kind: 'renewal',
        plan,
        cycle,
        pricePaise: price,
        chargePaise: price,
        period: { start, end: periodEnd(start, cycle) },
        description: `RMS ${plan.name} plan, ${cycle} subscription`,
        dueAt: start,
        now,
      });
    } catch (error) {
      // Without billing details there can be no invoice yet. The owner is
      // asked for them when they pay; the period still ends on time.
      if (error instanceof ApiException) return 'not_possible';
      throw error;
    }
    return 'made';
  }

  /**
   * The paid period is over. A restaurant that cancelled is now cancelled.
   * One that has not paid for the next period gets the grace period: it
   * keeps working, and is asked to pay.
   */
  private async endPeriods(now: Date): Promise<number> {
    const graceDays = (await this.settings.get('subscription')).graceDays;
    const told: { tenantId: string; cancelled: boolean; graceEnds: Date }[] =
      [];
    const count = await this.each(
      await this.due('active', 'current_period_end', now),
      async (trx, s) => {
        const current = s as unknown as SubscriptionRow;
        if (
          current.status !== 'active' ||
          !current.current_period_end ||
          current.current_period_end > now
        )
          return false;
        if (current.cancel_at_period_end) {
          await this.setStatus(trx, current, 'cancelled', {
            type: 'cancelled',
            actor: SYSTEM,
            set: { cancelled_at: now },
            detail: { reason: current.cancel_reason },
          });
          told.push({
            tenantId: current.tenant_id,
            cancelled: true,
            graceEnds: now,
          });
          return true;
        }
        await this.renewalInvoice(trx, current, now);
        const graceEnds = new Date(
          current.current_period_end.getTime() + graceDays * DAY_MS,
        );
        await this.setStatus(trx, current, 'grace', {
          type: 'renewal_missed',
          actor: SYSTEM,
          set: { grace_ends_at: graceEnds },
          detail: { graceEnds: graceEnds.toISOString() },
        });
        told.push({ tenantId: current.tenant_id, cancelled: false, graceEnds });
        return true;
      },
    );
    for (const item of told)
      await this.tellOwner(
        item.tenantId,
        item.cancelled
          ? {
              subject: 'Your RMS subscription has ended',
              heading: 'Your subscription has ended',
              paragraphs: [
                'As you asked, your subscription was not renewed. You can still sign in and see and export your data: nothing has been deleted.',
                'You can subscribe again at any time under Settings → Subscription.',
              ],
            }
          : {
              subject: 'Your RMS renewal is due',
              heading: 'Your renewal payment is due',
              paragraphs: [
                `Your subscription period has ended and the renewal is not paid yet. RMS keeps working as usual until ${showDate(item.graceEnds)}.`,
                'After that date you will be able to see your data but not make bills or take orders, until the renewal is paid.',
              ],
              button: {
                label: 'Pay now',
                url: `${this.env.WEB_URL}/settings/subscription`,
              },
            },
      );
    return count;
  }

  /** The grace period ran out without a payment: read-only until it is paid. */
  private async endGrace(now: Date): Promise<number> {
    const ended: string[] = [];
    const count = await this.each(
      await this.due('grace', 'grace_ends_at', now),
      async (trx, s) => {
        const current = s as unknown as SubscriptionRow;
        if (
          current.status !== 'grace' ||
          !current.grace_ends_at ||
          current.grace_ends_at > now
        )
          return false;
        await this.setStatus(trx, current, 'restricted', {
          type: 'restricted',
          actor: SYSTEM,
          detail: { reason: 'The grace period ended without a payment' },
        });
        // The unpaid renewal is given up: it would charge for days the
        // restaurant could not work. Paying now starts a fresh period.
        await trx
          .updateTable('subscription_invoices')
          .set({
            status: 'void',
            voided_at: now,
            void_reason: 'Not paid by the end of the grace period',
          })
          .where('tenant_id', '=', current.tenant_id)
          .where('status', '=', 'issued')
          .execute();
        ended.push(current.tenant_id);
        return true;
      },
    );
    for (const tenantId of ended)
      await this.tellOwner(tenantId, {
        subject: 'RMS is now read-only for your restaurant',
        heading: 'Your subscription needs a payment',
        paragraphs: [
          'The renewal was not paid in the grace period, so RMS is now read-only: you can see and export everything, but not make bills or take orders.',
          'Nothing has been deleted. Everything works again as soon as the renewal is paid.',
        ],
        button: {
          label: 'Pay now',
          url: `${this.env.WEB_URL}/settings/subscription`,
        },
      });
    return count;
  }

  /** Sends the reminders that are due today, each one only once. */
  private async remind(now: Date): Promise<number> {
    const db = this.platform.db;
    const horizon = new Date(now.getTime() + 8 * DAY_MS);
    const rows = await db
      .selectFrom('subscriptions')
      .select([
        'tenant_id',
        'status',
        'trial_ends_at',
        'current_period_end',
        'current_period_start',
        'grace_ends_at',
        'cancel_at_period_end',
        'price_paise',
      ])
      .where((eb) =>
        eb.or([
          eb.and([
            eb('status', '=', 'trial'),
            eb('trial_ends_at', '<=', horizon),
          ]),
          eb.and([
            eb('status', '=', 'active'),
            eb('current_period_end', '<=', horizon),
          ]),
          eb('status', '=', 'grace'),
        ]),
      )
      .$if(this.only !== undefined, (qb) =>
        qb.where('tenant_id', 'in', this.only!.length ? this.only! : [NOBODY]),
      )
      .limit(2000)
      .execute();
    let sent = 0;
    const pay = {
      label: 'Open subscription',
      url: `${this.env.WEB_URL}/settings/subscription`,
    };
    for (const row of rows) {
      let reminder:
        { key: string; email: Parameters<typeof noticeEmail>[1] } | undefined;
      if (
        row.status === 'trial' &&
        row.trial_ends_at &&
        row.trial_ends_at > now
      ) {
        const left = daysUntil(row.trial_ends_at, now);
        if (TRIAL_REMINDER_DAYS.includes(left))
          reminder = {
            key: `trial:${row.trial_ends_at.toISOString()}:${left}`,
            email: {
              subject: `Your RMS trial ends in ${left} ${left === 1 ? 'day' : 'days'}`,
              heading: `Your trial ends on ${showDate(row.trial_ends_at)}`,
              paragraphs: [
                'To carry on without a break, choose a plan before then.',
                'If you do nothing, RMS becomes read-only when the trial ends. Your data stays.',
              ],
              button: { ...pay, label: 'Choose a plan' },
            },
          };
      } else if (
        row.status === 'active' &&
        !row.cancel_at_period_end &&
        row.current_period_end &&
        row.current_period_end > now
      ) {
        const left = daysUntil(row.current_period_end, now);
        if (RENEWAL_REMINDER_DAYS.includes(left))
          reminder = {
            key: `renewal:${row.current_period_end.toISOString()}:${left}`,
            email: {
              subject: `Your RMS subscription renews in ${left} ${left === 1 ? 'day' : 'days'}`,
              heading: `Renewal due on ${showDate(row.current_period_end)}`,
              paragraphs: [
                'Your renewal invoice is ready. Pay it any time before the due date to carry on without a break.',
              ],
              button: { ...pay, label: 'Pay renewal' },
            },
          };
      } else if (
        row.status === 'grace' &&
        row.grace_ends_at &&
        row.current_period_end
      ) {
        const into = Math.floor(
          (now.getTime() - row.current_period_end.getTime()) / DAY_MS,
        );
        if (GRACE_REMINDER_DAYS.includes(into))
          reminder = {
            key: `grace:${row.current_period_end.toISOString()}:${into}`,
            email: {
              subject: 'Reminder: your RMS renewal is not paid',
              heading: 'Your renewal is still due',
              paragraphs: [
                `RMS keeps working until ${showDate(row.grace_ends_at)}. After that it becomes read-only until the renewal is paid.`,
              ],
              button: { ...pay, label: 'Pay now' },
            },
          };
      }
      if (!reminder) continue;
      const fresh = await db
        .insertInto('subscription_reminders')
        .values({ tenant_id: row.tenant_id, key: reminder.key })
        .onConflict((oc) => oc.doNothing())
        .returning('key')
        .executeTakeFirst();
      if (!fresh) continue;
      await this.tellOwner(row.tenant_id, reminder.email);
      sent += 1;
    }
    return sent;
  }

  /** Emails the restaurant's owner. A restaurant with no owner email gets none. */
  async tellOwner(
    tenantId: string,
    message: Parameters<typeof noticeEmail>[1],
  ): Promise<void> {
    const owner = await this.platform.db
      .selectFrom('users')
      .select(['name', 'email'])
      .where('tenant_id', '=', tenantId)
      .where('role', '=', 'owner')
      .where('status', '=', 'active')
      .where('email', 'is not', null)
      .orderBy('created_at')
      .limit(1)
      .executeTakeFirst();
    if (!owner?.email) return;
    this.mail.sendLater(
      noticeEmail(owner.email, {
        ...message,
        paragraphs: [`Hello ${owner.name},`, ...message.paragraphs],
      }),
    );
  }
}

/** A subscription row as it is read from the database. */
export interface SubscriptionRow {
  id: string;
  tenant_id: string;
  plan_id: string;
  cycle: BillingCycle;
  price_paise: number;
  status: SubscriptionStatus;
  trial_started_at: Date | null;
  trial_ends_at: Date | null;
  current_period_start: Date | null;
  current_period_end: Date | null;
  grace_ends_at: Date | null;
  cancel_at_period_end: boolean;
  cancelled_at: Date | null;
  cancel_reason: string | null;
  next_plan_id: string | null;
  next_cycle: BillingCycle | null;
  billing_legal_name: string | null;
  billing_address_line1: string | null;
  billing_address_line2: string | null;
  billing_city: string | null;
  billing_state_code: string | null;
  billing_pin_code: string | null;
  billing_gstin: string | null;
  created_at: Date;
  updated_at: Date;
}
