import { Injectable } from '@nestjs/common';
import type { Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import {
  type Paginated,
  paginated,
  toLimitOffset,
} from '../common/pagination.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type {
  BillingCycle,
  Database,
  SubscriptionStatus,
} from '../database/types.js';
import { PlatformAuditService } from '../platform/platform-audit.service.js';
import {
  type Access,
  accessFor,
  FEATURE_KEYS,
  type FeatureKey,
  FEATURES,
  type Features,
  LIMIT_KEYS,
  type LimitKey,
  LIMITS,
  type Limits,
} from './entitlements.js';
import { countUsage, EntitlementsService } from './entitlements.service.js';
import { InvoicingService } from './invoicing.service.js';
import { type Checkout, PaymentsService } from './payments.service.js';
import { type Plan, PlansService, priceAt } from './plans.service.js';
import {
  daysUntil,
  gstFor,
  periodEnd,
  upgradeCharge,
} from './subscription-calc.js';
import {
  type Actor,
  SubscriptionLifecycleService,
  type SubscriptionRow,
} from './subscription-lifecycle.service.js';
import { PlatformSettingsService } from '../platform/platform-settings.service.js';

type Trx = Transaction<Database>;

export interface BillingDetails {
  legalName: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  pinCode: string;
  gstin: string;
}

export interface SubscriptionView {
  status: SubscriptionStatus;
  access: Access;
  plan: { code: string; name: string };
  cycle: BillingCycle;
  /** What the restaurant pays each cycle, before GST. */
  pricePaise: number;
  trial: { endsAt: string; daysLeft: number } | null;
  period: { start: string; end: string } | null;
  grace: { endsAt: string; daysLeft: number } | null;
  /** True when the owner has cancelled and the paid period is still running. */
  endsAtPeriodEnd: boolean;
  cancelledAt: string | null;
  /** A change of plan that waits for the next renewal. */
  changeAtRenewal: {
    plan: { code: string; name: string };
    cycle: BillingCycle;
  } | null;
  /** The next renewal: when, and what it will cost with GST when that is known. */
  renewal: { on: string; totalPaise: number | null } | null;
  /** An invoice waiting to be paid. */
  openInvoice: {
    id: string;
    number: string;
    kind: string;
    totalPaise: number;
    dueAt: string;
  } | null;
  billing: BillingDetails;
  features: Features;
  limits: Limits;
  usage: Record<LimitKey, number>;
  payment: { provider: string; online: boolean };
}

export interface ChangePreview {
  plan: { code: string; name: string };
  cycle: BillingCycle;
  /** `now`: an upgrade, paid today. `at_renewal`: applied when the paid period ends. */
  when: 'now' | 'at_renewal';
  /** For `now`: what is charged today. */
  charge: { taxablePaise: number; gstPaise: number; totalPaise: number } | null;
  appliesOn: string | null;
  /** What the restaurant has more of than the new plan allows. Nothing is deleted; adding more is blocked. */
  overLimit: { key: LimitKey; label: string; have: number; allowed: number }[];
  /** Parts of the product the new plan does not include. Their data is kept. */
  featuresLost: { key: FeatureKey; label: string }[];
}

export interface InvoiceListItem {
  id: string;
  number: string;
  date: string;
  kind: string;
  plan: string;
  cycle: BillingCycle;
  period: { start: string; end: string };
  taxablePaise: number;
  gstPaise: number;
  totalPaise: number;
  status: 'issued' | 'paid' | 'void';
  /** How the latest payment attempt went, and by which method. */
  payment: { status: string; method: string | null; at: string } | null;
}

const owner = (actor: AuthContext, name: string | null = null): Actor => ({
  kind: 'owner',
  id: actor.userId,
  name,
});

/**
 * A restaurant's own subscription: what it is on, choosing and changing a
 * plan, cancelling, and its invoices. Reading goes through the restaurant's
 * own database connection, so row-level security keeps it to its own rows.
 * Changes go through the platform connection, always for the restaurant of
 * the person who is signed in.
 */
@Injectable()
export class SubscriptionsService {
  constructor(
    private readonly platform: PlatformDbService,
    private readonly tenantDb: TenantDbService,
    private readonly plans: PlansService,
    private readonly entitlements: EntitlementsService,
    private readonly invoicing: InvoicingService,
    private readonly payments: PaymentsService,
    private readonly lifecycle: SubscriptionLifecycleService,
    private readonly settings: PlatformSettingsService,
    private readonly audit: PlatformAuditService,
  ) {}

  private async row(
    trx: Trx,
    tenantId: string,
    lock = false,
  ): Promise<SubscriptionRow> {
    let query = trx
      .selectFrom('subscriptions')
      .selectAll()
      .where('tenant_id', '=', tenantId);
    if (lock) query = query.forUpdate();
    const row = await query.executeTakeFirst();
    if (!row)
      throw new ApiException(
        404,
        'NO_SUBSCRIPTION',
        'This restaurant has no subscription yet. Please contact support.',
      );
    return row;
  }

  async view(actor: AuthContext, now = new Date()): Promise<SubscriptionView> {
    const [entitlements, tax] = await Promise.all([
      this.entitlements.for(actor.tenantId),
      this.settings.get('subscription'),
    ]);
    const billingSeller = await this.settings.get('billing');
    return this.tenantDb.run(async (trx) => {
      const s = await this.row(trx, actor.tenantId);
      const [plans, openInvoice, usage] = await Promise.all([
        trx
          .selectFrom('subscription_plans')
          .select(['id', 'code', 'name'])
          .where('id', 'in', [s.plan_id, s.next_plan_id ?? s.plan_id])
          .execute(),
        trx
          .selectFrom('subscription_invoices')
          .select(['id', 'number', 'kind', 'total_paise', 'due_at'])
          .where('status', '=', 'issued')
          .orderBy('issued_at', 'desc')
          .limit(1)
          .executeTakeFirst(),
        countUsage(trx, actor.tenantId),
      ]);
      const plan = plans.find((p) => p.id === s.plan_id)!;
      const next = s.next_plan_id
        ? plans.find((p) => p.id === s.next_plan_id)
        : undefined;
      const renews =
        s.status === 'active' &&
        !s.cancel_at_period_end &&
        s.current_period_end;
      // The renewal amount needs both states. Without them it is shown without a total.
      const renewalTotal =
        renews && s.billing_state_code && billingSeller.stateCode && !next
          ? gstFor(
              s.price_paise,
              tax.gstRateBps,
              s.billing_state_code === billingSeller.stateCode,
              tax.pricesIncludeGst,
            ).totalPaise
          : null;
      return {
        status: s.status,
        access: accessFor(s.status),
        plan: { code: plan.code, name: plan.name },
        cycle: s.cycle,
        pricePaise: s.price_paise,
        trial:
          s.status === 'trial' && s.trial_ends_at
            ? {
                endsAt: s.trial_ends_at.toISOString(),
                daysLeft: daysUntil(s.trial_ends_at, now),
              }
            : null,
        period:
          s.current_period_start && s.current_period_end && s.status !== 'trial'
            ? {
                start: s.current_period_start.toISOString(),
                end: s.current_period_end.toISOString(),
              }
            : null,
        grace:
          s.status === 'grace' && s.grace_ends_at
            ? {
                endsAt: s.grace_ends_at.toISOString(),
                daysLeft: daysUntil(s.grace_ends_at, now),
              }
            : null,
        endsAtPeriodEnd: s.status === 'active' && s.cancel_at_period_end,
        cancelledAt: s.cancelled_at?.toISOString() ?? null,
        changeAtRenewal:
          s.next_plan_id || s.next_cycle
            ? {
                plan: next
                  ? { code: next.code, name: next.name }
                  : { code: plan.code, name: plan.name },
                cycle: s.next_cycle ?? s.cycle,
              }
            : null,
        renewal: renews
          ? {
              on: s.current_period_end!.toISOString(),
              totalPaise: renewalTotal,
            }
          : null,
        openInvoice: openInvoice
          ? {
              id: openInvoice.id,
              number: openInvoice.number,
              kind: openInvoice.kind,
              totalPaise: openInvoice.total_paise,
              dueAt: openInvoice.due_at.toISOString(),
            }
          : null,
        billing: {
          legalName: s.billing_legal_name ?? '',
          addressLine1: s.billing_address_line1 ?? '',
          addressLine2: s.billing_address_line2 ?? '',
          city: s.billing_city ?? '',
          state: s.billing_state_code ?? '',
          pinCode: s.billing_pin_code ?? '',
          gstin: s.billing_gstin ?? '',
        },
        features: entitlements.features,
        limits: entitlements.limits,
        usage,
        payment: {
          provider: this.payments.providerName,
          online: this.payments.online,
        },
      };
    });
  }

  /** The plans a restaurant can choose, cheapest first. */
  choices(): Promise<Plan[]> {
    return this.plans.list('active');
  }

  async saveBilling(
    actor: AuthContext,
    input: BillingDetails,
  ): Promise<BillingDetails> {
    await this.platform.db.transaction().execute(async (trx) => {
      await this.row(trx, actor.tenantId, true);
      await trx
        .updateTable('subscriptions')
        .set({
          billing_legal_name: input.legalName,
          billing_address_line1: input.addressLine1 || null,
          billing_address_line2: input.addressLine2 || null,
          billing_city: input.city || null,
          billing_state_code: input.state,
          billing_pin_code: input.pinCode || null,
          billing_gstin: input.gstin || null,
        })
        .where('tenant_id', '=', actor.tenantId)
        .execute();
      await this.lifecycle.record(trx, {
        tenantId: actor.tenantId,
        type: 'billing_details_changed',
        actor: owner(actor),
      });
    });
    return input;
  }

  private async target(
    trx: Trx,
    planCode: string,
    cycle: BillingCycle,
    now: Date,
  ) {
    const plan = await trx
      .selectFrom('subscription_plans')
      .select(['id', 'code', 'name', 'status'])
      .where('code', '=', planCode)
      .executeTakeFirst();
    if (!plan || plan.status !== 'active')
      throw new ApiException(
        404,
        'PLAN_NOT_FOUND',
        'This plan is not on offer.',
        [{ field: 'planCode', message: 'Choose one of the plans on offer.' }],
      );
    const price = await priceAt(trx, plan.id, cycle, now);
    if (price === null)
      throw new ApiException(
        409,
        'PLAN_HAS_NO_PRICE',
        `The ${plan.name} plan cannot be paid ${cycle}.`,
        [{ field: 'cycle', message: 'Choose the other billing cycle.' }],
      );
    return { plan, price };
  }

  /**
   * What choosing this plan and cycle would mean: an upgrade paid today, or
   * a change at the next renewal, and what the restaurant has more of than
   * the plan allows.
   */
  async preview(
    actor: AuthContext,
    planCode: string,
    cycle: BillingCycle,
    now = new Date(),
  ): Promise<ChangePreview> {
    return this.platform.db.transaction().execute(async (trx) => {
      const s = await this.row(trx, actor.tenantId);
      const { plan, price } = await this.target(trx, planCode, cycle, now);
      const kind = this.kindOf(s, plan.id, cycle, price, now);
      const [rows, usage] = await Promise.all([
        trx
          .selectFrom('plan_entitlements')
          .selectAll()
          .where('plan_id', '=', plan.id)
          .execute(),
        countUsage(trx, actor.tenantId),
      ]);
      const current = await this.entitlements.for(actor.tenantId);
      const stored = new Map(rows.map((row) => [row.key, row.value]));
      const overLimit = LIMIT_KEYS.flatMap((key) => {
        const allowed = stored.get(key);
        return typeof allowed === 'number' && usage[key] > allowed
          ? [{ key, label: LIMITS[key].label, have: usage[key], allowed }]
          : [];
      });
      const featuresLost = FEATURE_KEYS.filter(
        (key) => current.features[key] && stored.get(key) !== true,
      ).map((key) => ({ key, label: FEATURES[key].label }));
      let charge: ChangePreview['charge'] = null;
      if (kind.when === 'now') {
        try {
          const quote = await this.invoicing.quote(
            trx,
            actor.tenantId,
            kind.chargePaise,
          );
          charge = {
            taxablePaise: quote.tax.taxablePaise,
            gstPaise: quote.tax.totalPaise - quote.tax.taxablePaise,
            totalPaise: quote.tax.totalPaise,
          };
        } catch (error) {
          // No billing details yet: show the amount before GST; they are asked for at checkout.
          if (!(error instanceof ApiException)) throw error;
          charge = {
            taxablePaise: kind.chargePaise,
            gstPaise: 0,
            totalPaise: kind.chargePaise,
          };
        }
      }
      return {
        plan: { code: plan.code, name: plan.name },
        cycle,
        when: kind.when,
        charge,
        appliesOn:
          kind.when === 'at_renewal'
            ? (s.current_period_end?.toISOString() ?? null)
            : null,
        overLimit,
        featuresLost,
      };
    });
  }

  /** Decides what a choice of plan is, from where the subscription stands. */
  private kindOf(
    s: SubscriptionRow,
    planId: string,
    cycle: BillingCycle,
    price: number,
    now: Date,
  ):
    | {
        when: 'now';
        kind: 'first' | 'upgrade';
        chargePaise: number;
        period: { start: Date; end: Date };
      }
    | { when: 'at_renewal' } {
    if (s.status === 'grace')
      throw new ApiException(
        409,
        'RENEWAL_NOT_PAID',
        'Pay the renewal first. You can change plan after that.',
      );
    if (
      s.status !== 'active' ||
      !s.current_period_start ||
      !s.current_period_end
    )
      return {
        when: 'now',
        kind: 'first',
        chargePaise: price,
        period: { start: now, end: periodEnd(now, cycle) },
      };
    if (
      planId === s.plan_id &&
      cycle === s.cycle &&
      !s.next_plan_id &&
      !s.next_cycle
    )
      throw new ApiException(
        409,
        'ALREADY_ON_PLAN',
        'You are already on this plan.',
      );
    // Moving up within the same billing cycle is paid today, for the days left.
    if (cycle === s.cycle && price > s.price_paise) {
      const chargePaise = upgradeCharge(
        s.price_paise,
        price,
        { start: s.current_period_start, end: s.current_period_end },
        now,
      );
      if (chargePaise > 0)
        return {
          when: 'now',
          kind: 'upgrade',
          chargePaise,
          period: { start: now, end: s.current_period_end },
        };
    }
    // Everything else (a cheaper plan, another billing cycle) waits for the renewal.
    return { when: 'at_renewal' };
  }

  /**
   * Chooses a plan and opens the payment for it. The amount is worked out
   * here, on the server, and is the amount on the invoice. Nothing changes
   * for the restaurant until the payment is confirmed.
   */
  async checkout(
    actor: AuthContext,
    planCode: string,
    cycle: BillingCycle,
    now = new Date(),
  ): Promise<Checkout> {
    const invoiceId = await this.platform.db
      .transaction()
      .execute(async (trx) => {
        const s = await this.row(trx, actor.tenantId, true);
        const { plan, price } = await this.target(trx, planCode, cycle, now);
        const kind = this.kindOf(s, plan.id, cycle, price, now);
        if (kind.when !== 'now')
          throw new ApiException(
            409,
            'CHANGE_AT_RENEWAL',
            'This change is made at your next renewal, not paid today.',
          );
        // An earlier attempt that was never paid is given up, so there is one open invoice.
        await trx
          .updateTable('subscription_invoices')
          .set({
            status: 'void',
            voided_at: now,
            void_reason: 'Replaced by a new choice of plan',
          })
          .where('tenant_id', '=', actor.tenantId)
          .where('status', '=', 'issued')
          .where('kind', 'in', ['first', 'upgrade'])
          .execute();
        const invoice = await this.invoicing.issue(trx, {
          tenantId: actor.tenantId,
          kind: kind.kind,
          plan,
          cycle,
          pricePaise: price,
          chargePaise: kind.chargePaise,
          period: kind.period,
          description:
            kind.kind === 'upgrade'
              ? `Upgrade to the RMS ${plan.name} plan, for the rest of the current period`
              : `RMS ${plan.name} plan, ${cycle} subscription`,
          dueAt: new Date(now.getTime() + 7 * 86_400_000),
          now,
        });
        await this.lifecycle.record(trx, {
          tenantId: actor.tenantId,
          type: 'checkout_started',
          actor: owner(actor),
          fromPlanId: s.plan_id,
          toPlanId: plan.id,
          detail: { invoice: invoice.number, kind: kind.kind },
        });
        return invoice.id;
      });
    return this.payments.start(actor.tenantId, invoiceId);
  }

  /** Opens the payment for an invoice that is waiting, for example a renewal. */
  pay(actor: AuthContext, invoiceId: string): Promise<Checkout> {
    return this.payments.start(actor.tenantId, invoiceId);
  }

  /** Books a cheaper plan, or another billing cycle, for the next renewal. */
  async changeAtRenewal(
    actor: AuthContext,
    planCode: string,
    cycle: BillingCycle,
    now = new Date(),
  ): Promise<void> {
    await this.platform.db.transaction().execute(async (trx) => {
      const s = await this.row(trx, actor.tenantId, true);
      if (s.status !== 'active' || s.cancel_at_period_end)
        throw new ApiException(
          409,
          'NOT_ACTIVE',
          s.cancel_at_period_end
            ? 'Your subscription is set to end. Keep it first, then change plan.'
            : 'Choose a plan and pay for it first.',
        );
      const { plan, price } = await this.target(trx, planCode, cycle, now);
      if (this.kindOf(s, plan.id, cycle, price, now).when !== 'at_renewal')
        throw new ApiException(
          409,
          'UPGRADE_IS_PAID_NOW',
          'Moving to a higher plan is paid today. Use upgrade.',
        );
      const same = plan.id === s.plan_id && cycle === s.cycle;
      await trx
        .updateTable('subscriptions')
        .set({
          next_plan_id: same ? null : plan.id,
          next_cycle: same ? null : cycle,
        })
        .where('tenant_id', '=', actor.tenantId)
        .execute();
      // A renewal invoice made for the old choice is replaced by the next run of the clock.
      await this.voidRenewal(
        trx,
        actor.tenantId,
        'The plan for the next period was changed',
        now,
      );
      await this.lifecycle.record(trx, {
        tenantId: actor.tenantId,
        type: same ? 'change_at_renewal_cancelled' : 'change_at_renewal_booked',
        actor: owner(actor),
        fromPlanId: s.plan_id,
        toPlanId: plan.id,
        detail: { cycle },
      });
    });
  }

  /** Drops a change that was waiting for the renewal. */
  async keepCurrentPlan(actor: AuthContext, now = new Date()): Promise<void> {
    await this.platform.db.transaction().execute(async (trx) => {
      const s = await this.row(trx, actor.tenantId, true);
      if (!s.next_plan_id && !s.next_cycle) return;
      await trx
        .updateTable('subscriptions')
        .set({ next_plan_id: null, next_cycle: null })
        .where('tenant_id', '=', actor.tenantId)
        .execute();
      await this.voidRenewal(
        trx,
        actor.tenantId,
        'The plan for the next period was changed',
        now,
      );
      await this.lifecycle.record(trx, {
        tenantId: actor.tenantId,
        type: 'change_at_renewal_cancelled',
        actor: owner(actor),
      });
    });
  }

  private voidRenewal(trx: Trx, tenantId: string, reason: string, now: Date) {
    return trx
      .updateTable('subscription_invoices')
      .set({ status: 'void', voided_at: now, void_reason: reason })
      .where('tenant_id', '=', tenantId)
      .where('status', '=', 'issued')
      .where('kind', '=', 'renewal')
      .execute();
  }

  /**
   * Cancels. A restaurant in a paid period keeps everything until the period
   * ends and is not charged again. Otherwise it is cancelled at once. In both
   * cases its data stays, and it can subscribe again whenever it likes.
   */
  async cancel(
    actor: AuthContext,
    reason: string | null,
    now = new Date(),
  ): Promise<void> {
    const result = await this.platform.db.transaction().execute(async (trx) => {
      const s = await this.row(trx, actor.tenantId, true);
      if (
        s.status === 'cancelled' ||
        (s.status === 'active' && s.cancel_at_period_end)
      )
        throw new ApiException(
          409,
          'ALREADY_CANCELLED',
          'The subscription is already cancelled.',
        );
      const tenant = await trx
        .selectFrom('tenants')
        .select(['id', 'name'])
        .where('id', '=', actor.tenantId)
        .executeTakeFirstOrThrow();
      // No more charges: every unpaid invoice is given up.
      await trx
        .updateTable('subscription_invoices')
        .set({
          status: 'void',
          voided_at: now,
          void_reason: 'The subscription was cancelled',
        })
        .where('tenant_id', '=', actor.tenantId)
        .where('status', '=', 'issued')
        .execute();
      const atPeriodEnd =
        s.status === 'active' &&
        s.current_period_end &&
        s.current_period_end > now;
      if (atPeriodEnd) {
        await trx
          .updateTable('subscriptions')
          .set({
            cancel_at_period_end: true,
            cancel_reason: reason,
            next_plan_id: null,
            next_cycle: null,
          })
          .where('tenant_id', '=', actor.tenantId)
          .execute();
        await this.lifecycle.record(trx, {
          tenantId: actor.tenantId,
          type: 'cancellation_requested',
          actor: owner(actor),
          fromStatus: s.status,
          toStatus: s.status,
          detail: { reason, endsOn: s.current_period_end!.toISOString() },
        });
      } else {
        await this.lifecycle.setStatus(trx, s, 'cancelled', {
          type: 'cancelled',
          actor: owner(actor),
          set: {
            cancelled_at: now,
            cancel_reason: reason,
            next_plan_id: null,
            next_cycle: null,
          },
          detail: { reason },
        });
      }
      // The platform team sees every cancellation in its own log.
      await this.audit.record(trx, {
        actor: null,
        action: 'subscription.cancelled_by_restaurant',
        restaurant: tenant,
        note: reason,
        newValues: {
          endsOn: atPeriodEnd ? s.current_period_end!.toISOString() : 'now',
        },
      });
      return { endsOn: atPeriodEnd ? s.current_period_end! : null };
    });
    await this.entitlements.forget(actor.tenantId);
    await this.lifecycle.tellOwner(actor.tenantId, {
      subject: 'Your RMS subscription is cancelled',
      heading: 'Your subscription is cancelled',
      paragraphs: [
        result.endsOn
          ? `You can use RMS as usual until ${new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(result.endsOn)}. You will not be charged again.`
          : 'You will not be charged. You can still sign in and see and export your data.',
        'Nothing has been deleted. You can subscribe again at any time under Settings → Subscription.',
      ],
    });
  }

  /** Takes back a cancellation while the paid period is still running. */
  async keep(actor: AuthContext): Promise<void> {
    await this.platform.db.transaction().execute(async (trx) => {
      const s = await this.row(trx, actor.tenantId, true);
      if (!(s.status === 'active' && s.cancel_at_period_end))
        throw new ApiException(
          409,
          'NOT_CANCELLING',
          'The subscription is not set to end.',
        );
      await trx
        .updateTable('subscriptions')
        .set({ cancel_at_period_end: false, cancel_reason: null })
        .where('tenant_id', '=', actor.tenantId)
        .execute();
      await this.lifecycle.record(trx, {
        tenantId: actor.tenantId,
        type: 'cancellation_withdrawn',
        actor: owner(actor),
      });
    });
    await this.entitlements.forget(actor.tenantId);
  }

  // ── Billing history ──────────────────────────────────────────────────────

  async invoices(query: {
    page: number;
    pageSize: number;
    status?: 'issued' | 'paid' | 'void';
    from?: string;
    to?: string;
  }): Promise<Paginated<InvoiceListItem>> {
    const { limit, offset } = toLimitOffset(query);
    return this.tenantDb.run(async (trx) => {
      let base = trx.selectFrom('subscription_invoices');
      if (query.status) base = base.where('status', '=', query.status);
      if (query.from)
        base = base.where(
          'issued_at',
          '>=',
          new Date(`${query.from}T00:00:00+05:30`),
        );
      if (query.to)
        base = base.where(
          'issued_at',
          '<',
          new Date(
            new Date(`${query.to}T00:00:00+05:30`).getTime() + 86_400_000,
          ),
        );
      const [{ total }, rows] = await Promise.all([
        base
          .select((eb) => eb.fn.countAll<string>().as('total'))
          .executeTakeFirstOrThrow(),
        base
          .selectAll()
          .orderBy('issued_at', 'desc')
          .orderBy('seq', 'desc')
          .limit(limit)
          .offset(offset)
          .execute(),
      ]);
      const payments =
        rows.length === 0
          ? []
          : await trx
              .selectFrom('subscription_payments')
              .select([
                'invoice_id',
                'status',
                'method',
                'created_at',
                'confirmed_at',
              ])
              .where(
                'invoice_id',
                'in',
                rows.map((row) => row.id),
              )
              .orderBy('created_at', 'desc')
              .execute();
      return paginated(
        rows.map((row) => {
          // A payment that went through tells more than a later one that was only opened.
          const mine = payments.filter((p) => p.invoice_id === row.id);
          const payment =
            mine.find((p) => p.status === 'succeeded') ??
            mine.find((p) => p.status !== 'created') ??
            null;
          return {
            id: row.id,
            number: row.number,
            date: row.issued_at.toISOString(),
            kind: row.kind,
            plan: row.plan_name,
            cycle: row.cycle,
            period: {
              start: row.period_start.toISOString(),
              end: row.period_end.toISOString(),
            },
            taxablePaise: row.taxable_paise,
            gstPaise: row.cgst_paise + row.sgst_paise + row.igst_paise,
            totalPaise: row.total_paise,
            status: row.status,
            payment: payment
              ? {
                  status: payment.status,
                  method: payment.method,
                  at: (
                    payment.confirmed_at ?? payment.created_at
                  ).toISOString(),
                }
              : null,
          };
        }),
        Number(total),
        query,
      );
    });
  }

  /** The PDF of one of this restaurant's invoices. Another restaurant's is "not found". */
  async invoicePdf(
    invoiceId: string,
  ): Promise<{ number: string; pdf: Buffer }> {
    const invoice = await this.tenantDb.run((trx) =>
      trx
        .selectFrom('subscription_invoices')
        .selectAll()
        .where('id', '=', invoiceId)
        .executeTakeFirst(),
    );
    if (!invoice)
      throw new ApiException(404, 'NOT_FOUND', 'Invoice not found.');
    return { number: invoice.number, pdf: await this.invoicing.pdf(invoice) };
  }
}
