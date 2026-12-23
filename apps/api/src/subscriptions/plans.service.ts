import { Injectable } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import { ApiException } from '../common/api-error.js';
import { diff } from '../common/changes.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import type { BillingCycle, Database, PlanStatus } from '../database/types.js';
import { PlatformAuditService } from '../platform/platform-audit.service.js';
import type { PlatformAuth } from '../platform/platform.types.js';
import {
  ENTITLEMENT_KEYS,
  type EntitlementKey,
  FEATURE_KEYS,
  type Features,
  type Limits,
  readEntitlements,
} from './entitlements.js';

export interface Plan {
  id: string;
  code: string;
  name: string;
  description: string;
  status: PlanStatus;
  displayOrder: number;
  /** The price in force now for each cycle; null when none has been set. */
  prices: Record<BillingCycle, number | null>;
  features: Features;
  limits: Limits;
  /** Keys that still need a value before the plan can be made active. */
  missing: EntitlementKey[];
  /** Restaurants on this plan now, whatever their status. */
  subscribers: number;
}

export interface PlanInput {
  code?: string;
  name: string;
  description: string;
  displayOrder: number;
}

const notFound = () => new ApiException(404, 'NOT_FOUND', 'Plan not found.');

type Db = PlatformDbService['db'] | Transaction<Database>;

/** The price of a plan for a cycle that is in force at `at`. */
export async function priceAt(
  db: Db,
  planId: string,
  cycle: BillingCycle,
  at = new Date(),
): Promise<number | null> {
  const row = await db
    .selectFrom('plan_prices')
    .select('amount_paise')
    .where('plan_id', '=', planId)
    .where('cycle', '=', cycle)
    .where('effective_from', '<=', at)
    .orderBy('effective_from', 'desc')
    .orderBy('created_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  return row?.amount_paise ?? null;
}

/**
 * The catalogue of plans: what can be bought, for how much, and what it
 * includes. Only the platform team changes it; every change is recorded.
 */
@Injectable()
export class PlansService {
  constructor(
    private readonly platform: PlatformDbService,
    private readonly audit: PlatformAuditService,
  ) {}

  /** Every plan, or only the ones a restaurant may choose. */
  async list(only?: 'active'): Promise<Plan[]> {
    const db = this.platform.db;
    let query = db
      .selectFrom('subscription_plans')
      .selectAll()
      .orderBy('display_order')
      .orderBy('name');
    if (only) query = query.where('status', '=', 'active');
    const plans = await query.execute();
    if (plans.length === 0) return [];
    const ids = plans.map((plan) => plan.id);
    const [prices, entitlements, subscribers] = await Promise.all([
      // The newest price of each plan and cycle that has already taken effect.
      sql<{ plan_id: string; cycle: BillingCycle; amount_paise: number }>`
        select distinct on (plan_id, cycle) plan_id, cycle, amount_paise
        from plan_prices
        where plan_id = any(${ids}::uuid[]) and effective_from <= now()
        order by plan_id, cycle, effective_from desc, created_at desc
      `.execute(db),
      db
        .selectFrom('plan_entitlements')
        .selectAll()
        .where('plan_id', 'in', ids)
        .execute(),
      db
        .selectFrom('subscriptions')
        .select(['plan_id'])
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('plan_id', 'in', ids)
        .groupBy('plan_id')
        .execute(),
    ]);
    return plans.map((plan) => {
      const mine = prices.rows.filter((p) => p.plan_id === plan.id);
      const read = readEntitlements(
        entitlements.filter((e) => e.plan_id === plan.id),
      );
      return {
        id: plan.id,
        code: plan.code,
        name: plan.name,
        description: plan.description,
        status: plan.status,
        displayOrder: plan.display_order,
        prices: {
          monthly:
            mine.find((p) => p.cycle === 'monthly')?.amount_paise ?? null,
          yearly: mine.find((p) => p.cycle === 'yearly')?.amount_paise ?? null,
        },
        features: read.features,
        limits: read.limits,
        missing: read.missing,
        subscribers: Number(
          subscribers.find((s) => s.plan_id === plan.id)?.n ?? 0,
        ),
      };
    });
  }

  async one(id: string): Promise<Plan> {
    const plan = (await this.list()).find((p) => p.id === id);
    if (!plan) throw notFound();
    return plan;
  }

  async create(actor: PlatformAuth, input: PlanInput): Promise<Plan> {
    if (!input.code)
      throw new ApiException(400, 'VALIDATION_FAILED', 'Enter a code.', [
        { field: 'code', message: 'Enter a code.' },
      ]);
    let id: string;
    try {
      id = await this.platform.db.transaction().execute(async (trx) => {
        const row = await trx
          .insertInto('subscription_plans')
          .values({
            code: input.code!,
            name: input.name,
            description: input.description,
            display_order: input.displayOrder,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await this.audit.record(trx, {
          actor,
          action: 'plan.created',
          target: input.name,
          newValues: { ...input },
        });
        return row.id;
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw new ApiException(
          409,
          'PLAN_CODE_TAKEN',
          'Another plan already has this code.',
          [{ field: 'code', message: 'Another plan already has this code.' }],
        );
      throw error;
    }
    return this.one(id);
  }

  /** Name, description and order. The code never changes: invoices and settings refer to it. */
  async update(
    actor: PlatformAuth,
    id: string,
    input: PlanInput,
  ): Promise<Plan> {
    await this.platform.db.transaction().execute(async (trx) => {
      const before = await this.locked(trx, id);
      const next = {
        name: input.name,
        description: input.description,
        display_order: input.displayOrder,
      };
      const changes = diff(before, next);
      if (Object.keys(changes).length === 0) return;
      await trx
        .updateTable('subscription_plans')
        .set(next)
        .where('id', '=', id)
        .execute();
      await this.audit.record(trx, {
        actor,
        action: 'plan.changed',
        target: before.name,
        oldValues: Object.fromEntries(
          Object.entries(changes).map(([k, v]) => [k, v.from]),
        ),
        newValues: Object.fromEntries(
          Object.entries(changes).map(([k, v]) => [k, v.to]),
        ),
      });
    });
    return this.one(id);
  }

  /**
   * active: restaurants can choose it. archived: hidden from new choices; the
   * restaurants already on it carry on as before.
   */
  async setStatus(
    actor: PlatformAuth,
    id: string,
    status: 'active' | 'archived',
  ): Promise<Plan> {
    await this.platform.db.transaction().execute(async (trx) => {
      const before = await this.locked(trx, id);
      if (before.status === status) return;
      if (status === 'active') {
        const [entitlements, monthly, yearly] = await Promise.all([
          trx
            .selectFrom('plan_entitlements')
            .selectAll()
            .where('plan_id', '=', id)
            .execute(),
          priceAt(trx, id, 'monthly'),
          priceAt(trx, id, 'yearly'),
        ]);
        const { missing } = readEntitlements(entitlements);
        if (missing.length > 0)
          throw new ApiException(
            409,
            'PLAN_INCOMPLETE',
            `Set what the plan includes first. Missing: ${missing.join(', ')}.`,
          );
        if (monthly === null && yearly === null)
          throw new ApiException(
            409,
            'PLAN_HAS_NO_PRICE',
            'Set a price for at least one billing cycle first.',
          );
      }
      await trx
        .updateTable('subscription_plans')
        .set({ status })
        .where('id', '=', id)
        .execute();
      await this.audit.record(trx, {
        actor,
        action: status === 'active' ? 'plan.activated' : 'plan.archived',
        target: before.name,
        oldValues: { status: before.status },
        newValues: { status },
      });
    });
    return this.one(id);
  }

  /** Only a plan nobody is or was on, and that was never invoiced, can be removed. */
  async remove(actor: PlatformAuth, id: string): Promise<void> {
    await this.platform.db.transaction().execute(async (trx) => {
      const plan = await this.locked(trx, id);
      const [subscriber, invoice] = await Promise.all([
        trx
          .selectFrom('subscriptions')
          .select('id')
          .where((eb) =>
            eb.or([eb('plan_id', '=', id), eb('next_plan_id', '=', id)]),
          )
          .limit(1)
          .executeTakeFirst(),
        trx
          .selectFrom('subscription_invoices')
          .select('id')
          .where('plan_id', '=', id)
          .limit(1)
          .executeTakeFirst(),
      ]);
      if (subscriber || invoice)
        throw new ApiException(
          409,
          'PLAN_IN_USE',
          'Restaurants are on this plan, or have been invoiced for it. Archive it instead.',
        );
      await trx.deleteFrom('plan_prices').where('plan_id', '=', id).execute();
      await trx.deleteFrom('subscription_plans').where('id', '=', id).execute();
      await this.audit.record(trx, {
        actor,
        action: 'plan.deleted',
        target: plan.name,
        oldValues: { code: plan.code },
      });
    });
  }

  /**
   * Sets the price of a plan for a cycle from now on. The old price stays in
   * the history, and invoices already made and restaurants already subscribed
   * keep the amount they had.
   */
  async setPrice(
    actor: PlatformAuth,
    id: string,
    cycle: BillingCycle,
    amountPaise: number,
  ): Promise<Plan> {
    await this.platform.db.transaction().execute(async (trx) => {
      const plan = await this.locked(trx, id);
      const before = await priceAt(trx, id, cycle);
      if (before === amountPaise) return;
      await trx
        .insertInto('plan_prices')
        .values({
          plan_id: id,
          cycle,
          amount_paise: amountPaise,
          created_by: actor.userId,
        })
        .execute();
      await this.audit.record(trx, {
        actor,
        action: 'plan.price_changed',
        target: `${plan.name}, ${cycle}`,
        oldValues: { amountPaise: before },
        newValues: { amountPaise },
      });
    });
    return this.one(id);
  }

  /** Every price a plan has had, newest first. */
  async priceHistory(
    id: string,
  ): Promise<{ cycle: BillingCycle; amountPaise: number; from: string }[]> {
    await this.one(id);
    const rows = await this.platform.db
      .selectFrom('plan_prices')
      .select(['cycle', 'amount_paise', 'effective_from'])
      .where('plan_id', '=', id)
      .orderBy('effective_from', 'desc')
      .orderBy('created_at', 'desc')
      .execute();
    return rows.map((row) => ({
      cycle: row.cycle,
      amountPaise: row.amount_paise,
      from: row.effective_from.toISOString(),
    }));
  }

  /** Sets some or all of what a plan includes. Returns the tenants it affects, for the cache. */
  async setEntitlements(
    actor: PlatformAuth,
    id: string,
    values: Partial<Record<EntitlementKey, boolean | number | null>>,
  ): Promise<{ plan: Plan; tenantIds: string[] }> {
    const problems: { field: string; message: string }[] = [];
    for (const [key, value] of Object.entries(values)) {
      if (!ENTITLEMENT_KEYS.includes(key as EntitlementKey))
        problems.push({
          field: key,
          message: 'This is not something a plan can include.',
        });
      else if ((FEATURE_KEYS as string[]).includes(key)) {
        if (typeof value !== 'boolean')
          problems.push({ field: key, message: 'Choose on or off.' });
      } else if (
        value !== null &&
        !(
          typeof value === 'number' &&
          Number.isInteger(value) &&
          value >= 0 &&
          value <= 100_000
        )
      )
        problems.push({
          field: key,
          message: 'Enter a whole number, or leave it empty for no limit.',
        });
    }
    if (problems.length > 0)
      throw new ApiException(
        400,
        'VALIDATION_FAILED',
        'Check what the plan includes.',
        problems,
      );
    const tenantIds = await this.platform.db
      .transaction()
      .execute(async (trx) => {
        const plan = await this.locked(trx, id);
        const stored = await trx
          .selectFrom('plan_entitlements')
          .selectAll()
          .where('plan_id', '=', id)
          .execute();
        const before = Object.fromEntries(
          stored.map((row) => [row.key, row.value]),
        );
        const changed = Object.entries(values).filter(
          ([key, value]) => !(key in before) || before[key] !== value,
        );
        if (changed.length === 0) return [];
        for (const [key, value] of changed)
          await trx
            .insertInto('plan_entitlements')
            .values({ plan_id: id, key, value: JSON.stringify(value) })
            .onConflict((oc) =>
              oc
                .columns(['plan_id', 'key'])
                .doUpdateSet({ value: JSON.stringify(value) }),
            )
            .execute();
        await this.audit.record(trx, {
          actor,
          action: 'plan.contents_changed',
          target: plan.name,
          oldValues: Object.fromEntries(
            changed.map(([key]) => [
              key,
              key in before ? before[key] : 'not set',
            ]),
          ),
          newValues: Object.fromEntries(
            changed.map(([key, value]) => [
              key,
              value === null ? 'no limit' : value,
            ]),
          ),
        });
        const affected = await trx
          .selectFrom('subscriptions')
          .select('tenant_id')
          .where('plan_id', '=', id)
          .execute();
        return affected.map((row) => row.tenant_id);
      });
    return { plan: await this.one(id), tenantIds };
  }

  private async locked(trx: Transaction<Database>, id: string) {
    const row = await trx
      .selectFrom('subscription_plans')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
    if (!row) throw notFound();
    return row;
  }
}
