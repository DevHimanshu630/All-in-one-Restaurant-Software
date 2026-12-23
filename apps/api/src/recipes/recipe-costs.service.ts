import {
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import {
  type Paginated,
  paginated,
  toLimitOffset,
} from '../common/pagination.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import { MonitoringService } from '../platform/monitoring.service.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type { Database } from '../database/types.js';
import { seesCosts } from '../inventory/documents.service.js';
import { COST_UNIT } from '../inventory/quantity.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import { loadBook } from './recipe-book.js';
import type { CostChangesQuery } from './recipes.schemas.js';
import { foodCostPercent, loadSelling, outletSetting } from './selling.js';

type Trx = Transaction<Database>;

export interface CostChange {
  id: string;
  recipeId: string;
  name: string;
  kind: 'dish' | 'addon' | 'preparation';
  /** Paise for a portion; for a preparation, for a kg, litre or piece. */
  oldCostPaise: number | null;
  newCostPaise: number | null;
  complete: boolean;
  cause: 'purchase' | 'recipe' | 'first';
  causeItemName: string | null;
  pricePaise: number | null;
  foodCostPercent: number | null;
  aboveTarget: boolean;
  at: string;
}

const EVERY_MS = 5000;
const MAX_ATTEMPTS = 5;
const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Keeps the cost of every recipe up to date. A purchase or a change to a
 * recipe leaves a note in `recipe_cost_queue`; this works the notes off a
 * moment later and writes a line of history for each recipe whose cost moved.
 */
@Injectable()
export class RecipeCostsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RecipeCostsService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly platform: PlatformDbService,
    private readonly tenantDb: TenantDbService,
    private readonly outletAccess: OutletAccessService,
    private readonly realtime: RealtimeService,
    // Absent in tests that put the app together without the platform area.
    @Optional() private readonly monitoring?: MonitoringService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.tick(), EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.process();
      await this.monitoring?.job('recipe_costs', true);
    } catch (error) {
      this.logger.error('Recipe costs could not be worked out', error);
      await this.monitoring?.job('recipe_costs', false, error);
    } finally {
      this.running = false;
    }
  }

  /** Works off the waiting notes. Returns how many lines of history it wrote. */
  async process(limit = 100): Promise<number> {
    const waiting = await this.platform.db
      .selectFrom('recipe_cost_queue')
      .select(['id', 'tenant_id'])
      .where('attempts', '<', MAX_ATTEMPTS)
      .orderBy('created_at')
      .limit(limit)
      .execute();
    let written = 0;
    for (const job of waiting) {
      try {
        written += await this.tenantDb.withTenant(job.tenant_id, (trx) =>
          this.one(trx, job.id),
        );
      } catch (error) {
        this.logger.warn(
          `Recipe cost job ${job.id} failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        await this.tenantDb.withTenant(job.tenant_id, (trx) =>
          trx
            .updateTable('recipe_cost_queue')
            .set((eb) => ({ attempts: eb('attempts', '+', 1) }))
            .where('id', '=', job.id)
            .execute(),
        );
      }
    }
    return written;
  }

  private async one(trx: Trx, id: string): Promise<number> {
    const job = await trx
      .selectFrom('recipe_cost_queue')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .skipLocked()
      .executeTakeFirst();
    if (!job) return 0;
    const outlets = job.outlet_id
      ? [{ id: job.outlet_id }]
      : await trx.selectFrom('outlets').select('id').execute();
    let written = 0;
    for (const outlet of outlets) {
      written += await this.recalculate(trx, job.tenant_id, outlet.id, {
        itemId: job.item_id,
        lineageId: job.lineage_id,
        cause: job.cause === 'purchase' ? 'purchase' : 'recipe',
      });
    }
    await trx.deleteFrom('recipe_cost_queue').where('id', '=', id).execute();
    return written;
  }

  /**
   * Works out again the recipes that a change touches, at one outlet, and
   * writes history for those whose cost is no longer what was last written.
   */
  private async recalculate(
    trx: Trx,
    tenantId: string,
    outletId: string,
    change: {
      itemId: string | null;
      lineageId: string | null;
      cause: 'purchase' | 'recipe';
    },
  ): Promise<number> {
    const book = await loadBook(trx, outletId);
    if (book.empty) return 0;
    const active = [...book.byId.values()];
    // What the changed recipe makes: recipes that use it change with it.
    const changed = change.lineageId
      ? active.find((r) => r.lineage_id === change.lineageId)
      : undefined;
    const touched = active.filter((recipe) => {
      if (changed) {
        if (recipe.id === changed.id) return true;
        if (
          changed.kind === 'dish' &&
          recipe.menu_item_id === changed.menu_item_id &&
          recipe.multiplier !== null
        ) {
          return true;
        }
        return (
          changed.item_id !== null &&
          this.uses(book, recipe.id, changed.item_id)
        );
      }
      if (change.itemId) return book.cost(recipe).items.has(change.itemId);
      return false;
    });
    if (touched.length === 0) return 0;
    const target = await outletSetting(trx, outletId, 'foodCostTargetPercent');
    const selling = new Map(
      (await loadSelling(trx, outletId)).map((s) => [
        `${s.menuItemId}:${s.variantId ?? ''}`,
        s,
      ]),
    );
    let written = 0;
    let alert = false;
    for (const recipe of touched) {
      const cost = book.cost(recipe);
      const last = await trx
        .selectFrom('recipe_cost_history')
        .select(['new_cost', 'complete', 'above_target'])
        .where('outlet_id', '=', outletId)
        .where('lineage_id', '=', recipe.lineage_id)
        .orderBy('created_at', 'desc')
        .limit(1)
        .executeTakeFirst();
      const now = cost.perUnit.toFixed(6);
      if (
        last &&
        Number(last.new_cost).toFixed(6) === now &&
        last.complete === cost.complete
      ) {
        continue;
      }
      // Nothing to say about a recipe that has never had a price.
      if (!last && cost.batch === 0) continue;
      const sold =
        recipe.kind === 'dish'
          ? selling.get(`${recipe.menu_item_id}:${recipe.variant_id ?? ''}`)
          : undefined;
      const percent =
        sold && cost.complete
          ? foodCostPercent(cost.perUnit, sold.netPricePaise)
          : null;
      const above = percent !== null && percent > target;
      await trx
        .insertInto('recipe_cost_history')
        .values({
          tenant_id: tenantId,
          outlet_id: outletId,
          lineage_id: recipe.lineage_id,
          recipe_id: recipe.id,
          old_cost: last ? last.new_cost : null,
          new_cost: now,
          complete: cost.complete,
          cause: last ? change.cause : 'first',
          cause_item_id: change.itemId,
          price_paise: sold?.netPricePaise ?? null,
          food_cost_pct: percent,
          above_target: above,
        })
        .execute();
      written++;
      // Tell people only when a dish goes over the line, not on every paisa.
      if (above && !(last?.above_target ?? false)) alert = true;
    }
    if (alert) {
      this.realtime.announce(tenantId, outletId, {
        topic: 'recipes',
        action: 'cost_alert',
      });
    }
    return written;
  }

  /** Whether a recipe uses a stock item, directly or through preparations. */
  private uses(
    book: Awaited<ReturnType<typeof loadBook>>,
    recipeId: string,
    itemId: string,
    depth = 0,
  ): boolean {
    if (depth > 12) return false;
    for (const line of book.lines.get(recipeId) ?? []) {
      if (line.item_id === itemId) return true;
      const made = book.preparation(line.item_id);
      if (made && this.uses(book, made.id, itemId, depth + 1)) return true;
    }
    return false;
  }

  async changes(
    actor: AuthContext,
    outletId: string,
    query: CostChangesQuery,
  ): Promise<Paginated<CostChange> & { aboveTargetNow: number }> {
    if (!seesCosts(actor)) {
      throw new ApiException(
        403,
        'FORBIDDEN',
        'You do not have permission to see costs.',
      );
    }
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      let base = trx
        .selectFrom('recipe_cost_history as h')
        .where('h.outlet_id', '=', outletId);
      if (query.aboveTarget !== undefined) {
        base = base.where('h.above_target', '=', query.aboveTarget);
      }
      const total = await base
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .executeTakeFirstOrThrow();
      const { limit, offset } = toLimitOffset(query);
      const rows = await base
        .innerJoin('recipes as r', 'r.id', 'h.recipe_id')
        .leftJoin('inventory_items as i', 'i.id', 'h.cause_item_id')
        .leftJoin('inventory_items as made', 'made.id', 'r.item_id')
        .selectAll('h')
        .select([
          'r.name',
          'r.kind',
          'i.name as cause_item_name',
          'made.base_unit as made_unit',
        ])
        .orderBy('h.created_at', 'desc')
        .limit(limit)
        .offset(offset)
        .execute();
      // Dishes over the line as things stand: the latest line of each recipe.
      const latest = await trx
        .selectFrom('recipe_cost_history as h')
        .innerJoin('recipes as r', 'r.id', 'h.recipe_id')
        .distinctOn('h.lineage_id')
        .select(['h.lineage_id', 'h.above_target', 'r.status'])
        .where('h.outlet_id', '=', outletId)
        .orderBy('h.lineage_id')
        .orderBy('h.created_at', 'desc')
        .execute();
      return {
        ...paginated(
          rows.map((row) => {
            const times = row.made_unit ? COST_UNIT[row.made_unit].factor : 1;
            const money = (value: string | null) =>
              value === null ? null : round2(Number(value) * times);
            return {
              id: row.id,
              recipeId: row.recipe_id,
              name: row.name,
              kind: row.kind,
              oldCostPaise: money(row.old_cost),
              newCostPaise: money(row.new_cost),
              complete: row.complete,
              cause: row.cause,
              causeItemName: row.cause_item_name,
              pricePaise: row.price_paise,
              foodCostPercent:
                row.food_cost_pct === null ? null : Number(row.food_cost_pct),
              aboveTarget: row.above_target,
              at: row.created_at.toISOString(),
            };
          }),
          Number(total.n),
          query,
        ),
        aboveTargetNow: latest.filter(
          (row) => row.above_target && row.status === 'active',
        ).length,
      };
    });
  }
}
