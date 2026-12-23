import type { Transaction } from 'kysely';
import type { Database } from '../database/types.js';
import { priceAt } from './plans.service.js';

/**
 * Gives a new restaurant its subscription, in the transaction that creates
 * the restaurant. With a trial length set it starts a free trial, with no
 * payment asked; with a trial length of 0 it waits for the first payment.
 *
 * A restaurant only ever gets this once: the row is unique per restaurant,
 * so there is no way to start a second trial.
 */
export async function startSubscription(
  trx: Transaction<Database>,
  tenantId: string,
  settings: { trialDays: number; trialPlanCode: string },
  now = new Date(),
): Promise<void> {
  const plan =
    (await trx
      .selectFrom('subscription_plans')
      .select(['id'])
      .where('code', '=', settings.trialPlanCode)
      .where('status', '!=', 'draft')
      .executeTakeFirst()) ??
    // The plan named in the settings is gone: use the fullest one on offer.
    (await trx
      .selectFrom('subscription_plans')
      .select(['id'])
      .where('status', '=', 'active')
      .orderBy('display_order', 'desc')
      .limit(1)
      .executeTakeFirst());
  // No plans at all (a brand-new installation): the restaurant works without one.
  if (!plan) return;
  const trial = settings.trialDays > 0;
  await trx
    .insertInto('subscriptions')
    .values({
      tenant_id: tenantId,
      plan_id: plan.id,
      cycle: 'monthly',
      price_paise: (await priceAt(trx, plan.id, 'monthly', now)) ?? 0,
      status: trial ? 'trial' : 'pending',
      trial_started_at: trial ? now : null,
      trial_ends_at: trial
        ? new Date(now.getTime() + settings.trialDays * 86_400_000)
        : null,
    })
    .execute();
  await trx
    .insertInto('subscription_events')
    .values({
      tenant_id: tenantId,
      type: trial ? 'trial_started' : 'created',
      to_status: trial ? 'trial' : 'pending',
      to_plan_id: plan.id,
      actor_kind: 'system',
      detail: JSON.stringify(trial ? { days: settings.trialDays } : {}),
    })
    .execute();
}
