import { Injectable, Logger } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import { CacheService } from '../cache/cache.service.js';
import { ApiException } from '../common/api-error.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import type { Database } from '../database/types.js';
import {
  accessFor,
  type Entitlements,
  FEATURE_KEYS,
  type FeatureKey,
  FEATURES,
  LIMIT_KEYS,
  type LimitKey,
  LIMITS,
  readEntitlements,
} from './entitlements.js';

const CACHE_SECONDS = 60;

/** How many of each counted thing a restaurant has now. */
export async function countUsage(
  db: PlatformDbService['db'] | Transaction<Database>,
  tenantId: string,
): Promise<Record<LimitKey, number>> {
  const result = await sql<{
    outlets: number;
    staff: number;
    menu_items: number;
  }>`
    select
      (select count(*)::int from outlets where tenant_id = ${tenantId} and status = 'active') as outlets,
      (select count(*)::int from users where tenant_id = ${tenantId} and status = 'active') as staff,
      (select count(*)::int from menu_items where tenant_id = ${tenantId} and status = 'active') as menu_items
  `.execute(db);
  return result.rows[0];
}

/**
 * What a restaurant may use: the features and limits of its plan, and
 * whether it can change anything at all right now. Every check is made on
 * the server, so nothing here can be skipped from the browser.
 *
 * The answer is kept in Redis for a minute and thrown away the moment the
 * plan or the status changes, so an upgrade works without signing in again.
 */
@Injectable()
export class EntitlementsService {
  private readonly logger = new Logger('Entitlements');

  constructor(
    private readonly platform: PlatformDbService,
    private readonly cache: CacheService,
  ) {}

  async for(tenantId: string): Promise<Entitlements> {
    return this.cache
      .forTenant(tenantId)
      .wrap('entitlements', CACHE_SECONDS, () => this.load(tenantId));
  }

  /** Call after anything that changes a restaurant's plan or status. */
  async forget(tenantIds: string | string[]): Promise<void> {
    for (const id of [tenantIds].flat())
      await this.cache.forTenant(id).delete('entitlements');
  }

  private async load(tenantId: string): Promise<Entitlements> {
    const db = this.platform.db;
    const subscription = await db
      .selectFrom('subscriptions')
      .innerJoin(
        'subscription_plans',
        'subscription_plans.id',
        'subscriptions.plan_id',
      )
      .select([
        'subscriptions.status',
        'subscriptions.plan_id',
        'subscription_plans.code',
        'subscription_plans.name',
      ])
      .where('subscriptions.tenant_id', '=', tenantId)
      .executeTakeFirst();
    if (!subscription) {
      // Every restaurant gets a subscription when it signs up. One without is
      // our mistake, and must not stop a restaurant from working.
      this.logger.warn({ message: 'Restaurant has no subscription', tenantId });
      return {
        status: 'active',
        access: 'full',
        plan: { code: 'none', name: 'No plan' },
        features: Object.fromEntries(
          FEATURE_KEYS.map((key) => [key, true]),
        ) as Entitlements['features'],
        limits: Object.fromEntries(
          LIMIT_KEYS.map((key) => [key, null]),
        ) as Entitlements['limits'],
      };
    }
    const rows = await db
      .selectFrom('plan_entitlements')
      .select(['key', 'value'])
      .where('plan_id', '=', subscription.plan_id)
      .execute();
    const { features, limits } = readEntitlements(rows);
    return {
      status: subscription.status,
      access: accessFor(subscription.status),
      plan: { code: subscription.code, name: subscription.name },
      features,
      limits,
    };
  }

  /** Refuses with 403 when the restaurant's plan does not include the feature. */
  async assertFeature(tenantId: string, feature: FeatureKey): Promise<void> {
    const entitlements = await this.for(tenantId);
    if (!entitlements.features[feature])
      throw new ApiException(
        403,
        'FEATURE_NOT_IN_PLAN',
        `${FEATURES[feature].label} is not part of the ${entitlements.plan.name} plan. The owner can upgrade under Settings → Subscription.`,
      );
  }

  /**
   * Refuses to add one more of something when the plan's limit is reached.
   * Call it inside the transaction that adds the record, before adding it.
   *
   * Two requests at the same moment cannot both slip under the limit: each
   * waits here for the other's transaction to finish before it counts.
   * What already exists above a limit is never touched.
   */
  async assertRoomFor(
    trx: Transaction<Database>,
    tenantId: string,
    limit: LimitKey,
  ): Promise<void> {
    const entitlements = await this.for(tenantId);
    const allowed = entitlements.limits[limit];
    if (allowed === null) return;
    await sql`select pg_advisory_xact_lock(hashtextextended(${`plan-limit:${tenantId}:${limit}`}, 0))`.execute(
      trx,
    );
    const used = (await countUsage(trx, tenantId))[limit];
    if (used >= allowed)
      throw new ApiException(
        403,
        'PLAN_LIMIT_REACHED',
        allowed === 0
          ? `The ${entitlements.plan.name} plan does not include any ${LIMITS[limit].one}s.`
          : `The ${entitlements.plan.name} plan allows ${allowed} ${LIMITS[limit].one}${allowed === 1 ? '' : 's'}, and you have ${used}. The owner can upgrade under Settings → Subscription.`,
      );
  }
}
