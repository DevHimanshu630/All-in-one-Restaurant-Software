import { Injectable } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type { BaseUnit, Database, RecipeKind } from '../database/types.js';
import { seesCosts } from '../inventory/documents.service.js';
import { LedgerService } from '../inventory/ledger.service.js';
import { COST_UNIT, qty } from '../inventory/quantity.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import {
  loadBook,
  RecipeBook,
  type RecipeCost,
  type RecipeRow,
} from './recipe-book.js';
import type {
  CopyRecipeInput,
  CreateRecipeInput,
  SaveRecipeInput,
  TargetsQuery,
} from './recipes.schemas.js';
import { foodCostPercent, loadSelling, outletSetting } from './selling.js';

type Trx = Transaction<Database>;

export interface RecipeSummary {
  id: string;
  status: RecipeRow['status'];
  version: number;
  multiplier: number | null;
}

export interface CostSummary {
  /** Paise for one portion; for a preparation, for one kg, litre or piece. */
  costPaise: number;
  /** False when an ingredient has no price yet: the cost leaves it out. */
  complete: boolean;
  foodCostPercent: number | null;
  aboveTarget: boolean;
}

export interface RecipeTarget {
  kind: RecipeKind;
  menuItemId: string | null;
  variantId: string | null;
  optionId: string | null;
  itemId: string | null;
  name: string;
  /** The size, the add-on group or the unit, shown under the name. */
  detail: string | null;
  group: string;
  /** The row is the item itself, whose recipe its sizes can be multiples of. */
  base: boolean;
  pricePaise: number | null;
  netPricePaise: number | null;
  recipe: RecipeSummary | null;
  /** A size with no recipe of its own that is sold with the item's recipe. */
  inherits: boolean;
  /** `null` without the permission to see costs, or with no outlet chosen. */
  cost: CostSummary | null;
}

export interface RecipeLineView {
  id: string;
  itemId: string;
  itemName: string;
  baseUnit: BaseUnit;
  itemStatus: 'active' | 'inactive';
  isPreparation: boolean;
  quantity: number;
  enteredQuantity: number;
  enteredUnit: string;
  wastagePercent: number;
  /** What is taken from stock for one batch, in the base unit. */
  grossQuantity: number;
  optional: boolean;
  /** Paise per kg, litre or piece. */
  unitCostPaise: number | null;
  costPaise: number | null;
  noPrice: boolean;
  substituteName: string | null;
}

export interface RecipeView {
  id: string;
  lineageId: string;
  version: number;
  kind: RecipeKind;
  status: RecipeRow['status'];
  name: string;
  menuItemId: string | null;
  variantId: string | null;
  optionId: string | null;
  itemId: string | null;
  baseUnit: BaseUnit | null;
  multiplier: number | null;
  /** For a multiple: the recipe it multiplies, when there is one in use. */
  baseRecipeId: string | null;
  yieldQuantity: number;
  yieldUnit: string | null;
  lossPercent: number;
  /** Portions or base units after cooking loss. */
  usableYield: number;
  madeToOrder: boolean;
  note: string | null;
  updatedAt: string;
  updatedBy: string | null;
  lines: RecipeLineView[];
  pricePaise: number | null;
  netPricePaise: number | null;
  targetPercent: number | null;
  cost:
    | (CostSummary & {
        /** Paise for the whole batch. */
        batchPaise: number;
      })
    | null;
  versions: {
    id: string;
    version: number;
    status: RecipeRow['status'];
    updatedAt: string;
    updatedBy: string | null;
  }[];
}

const notFound = () => new ApiException(404, 'NOT_FOUND', 'Recipe not found.');
const fieldError = (field: string, message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { field, message },
  ]);
const round2 = (value: number) => Math.round(value * 100) / 100;

interface Target {
  kind: RecipeKind;
  menuItemId: string | null;
  variantId: string | null;
  optionId: string | null;
  itemId: string | null;
  name: string;
  baseUnit: BaseUnit | null;
}

/** Recipes: what each dish, add-on and preparation is made of. */
@Injectable()
export class RecipesService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly outletAccess: OutletAccessService,
    private readonly ledger: LedgerService,
  ) {}

  // --- The list ---------------------------------------------------------------

  /**
   * Everything a recipe can be written for, with the recipe it has (or that
   * it has none) and, for an outlet, what it costs to make.
   */
  async targets(
    actor: AuthContext,
    query: TargetsQuery,
  ): Promise<{ targetPercent: number | null; rows: RecipeTarget[] }> {
    return this.tenantDb.run(async (trx) => {
      const costs = seesCosts(actor) && query.outletId !== undefined;
      if (query.outletId) {
        await this.outletAccess.assertIn(trx, actor, query.outletId);
      }
      const book = await loadBook(trx, costs ? query.outletId : undefined, [
        'draft',
        'archived',
      ]);
      const current = await trx
        .selectFrom('recipes')
        .selectAll()
        .where('status', '<>', 'superseded')
        .where('kind', '=', query.kind)
        .execute();
      const target = costs
        ? await outletSetting(trx, query.outletId!, 'foodCostTargetPercent')
        : null;
      const summary = (recipe: RecipeRow | undefined): RecipeSummary | null =>
        recipe
          ? {
              id: recipe.id,
              status: recipe.status,
              version: recipe.version,
              multiplier:
                recipe.multiplier === null ? null : Number(recipe.multiplier),
            }
          : null;
      const costOf = (
        recipe: RecipeRow | undefined,
        netPrice: number | null,
        perUnitTimes = 1,
      ): CostSummary | null => {
        if (!costs || !recipe || recipe.status !== 'active') return null;
        const cost = book.cost(recipe);
        const costPaise = round2(cost.perUnit * perUnitTimes);
        const percent =
          cost.complete && netPrice !== null
            ? foodCostPercent(costPaise, netPrice)
            : null;
        return {
          costPaise,
          complete: cost.complete,
          foodCostPercent: percent,
          aboveTarget: percent !== null && target !== null && percent > target,
        };
      };
      let rows: RecipeTarget[] = [];

      if (query.kind === 'dish') {
        const selling = await loadSelling(trx, query.outletId);
        const mine = new Map(
          current.map((r) => [`${r.menu_item_id}:${r.variant_id ?? ''}`, r]),
        );
        const seen = new Set<string>();
        for (const sold of selling) {
          if (sold.hasVariants && !seen.has(sold.menuItemId)) {
            seen.add(sold.menuItemId);
            const base = mine.get(`${sold.menuItemId}:`);
            rows.push({
              kind: 'dish',
              menuItemId: sold.menuItemId,
              variantId: null,
              optionId: null,
              itemId: null,
              name: sold.itemName,
              detail: 'All sizes',
              group: sold.categoryName,
              base: true,
              pricePaise: null,
              netPricePaise: null,
              recipe: summary(base),
              inherits: false,
              cost: costOf(base, null),
            });
          }
          const own = mine.get(`${sold.menuItemId}:${sold.variantId ?? ''}`);
          const base = sold.variantId
            ? mine.get(`${sold.menuItemId}:`)
            : undefined;
          const inherits =
            !own && base !== undefined && base.status === 'active';
          rows.push({
            kind: 'dish',
            menuItemId: sold.menuItemId,
            variantId: sold.variantId,
            optionId: null,
            itemId: null,
            name: sold.itemName,
            detail: sold.variantName,
            group: sold.categoryName,
            base: false,
            pricePaise: sold.pricePaise,
            netPricePaise: sold.netPricePaise,
            recipe: summary(own),
            inherits,
            cost: costOf(
              own ?? (inherits ? base : undefined),
              sold.netPricePaise,
            ),
          });
        }
      } else if (query.kind === 'addon') {
        const options = await trx
          .selectFrom('modifier_options as o')
          .innerJoin('modifier_groups as g', 'g.id', 'o.group_id')
          .select(['o.id', 'o.name', 'o.price_paise', 'g.name as group_name'])
          .where('o.status', '=', 'active')
          .where('g.status', '=', 'active')
          .orderBy('g.name')
          .orderBy('o.position')
          .orderBy('o.name')
          .execute();
        const mine = new Map(current.map((r) => [r.modifier_option_id, r]));
        rows = options.map((option) => ({
          kind: 'addon' as const,
          menuItemId: null,
          variantId: null,
          optionId: option.id,
          itemId: null,
          name: option.name,
          detail: null,
          group: option.group_name,
          base: false,
          pricePaise: option.price_paise,
          netPricePaise: null,
          recipe: summary(mine.get(option.id)),
          inherits: false,
          cost: costOf(mine.get(option.id), null),
        }));
      } else {
        const items = await trx
          .selectFrom('inventory_items as i')
          .innerJoin('inventory_categories as c', 'c.id', 'i.category_id')
          .select(['i.id', 'i.name', 'i.base_unit', 'c.name as category_name'])
          .where('i.item_type', '=', 'semi_finished')
          .where('i.status', '=', 'active')
          .orderBy('i.name')
          .execute();
        const mine = new Map(current.map((r) => [r.item_id, r]));
        rows = items.map((item) => ({
          kind: 'preparation' as const,
          menuItemId: null,
          variantId: null,
          optionId: null,
          itemId: item.id,
          name: item.name,
          detail: `per ${COST_UNIT[item.base_unit].code === 'l' ? 'L' : COST_UNIT[item.base_unit].code}`,
          group: item.category_name,
          base: false,
          pricePaise: null,
          netPricePaise: null,
          recipe: summary(mine.get(item.id)),
          inherits: false,
          cost: costOf(
            mine.get(item.id),
            null,
            COST_UNIT[item.base_unit].factor,
          ),
        }));
      }
      if (query.search) {
        const wanted = query.search.toLowerCase();
        rows = rows.filter((row) =>
          `${row.name} ${row.detail ?? ''} ${row.group}`
            .toLowerCase()
            .includes(wanted),
        );
      }
      return { targetPercent: target, rows };
    });
  }

  // --- Reading ----------------------------------------------------------------

  async get(
    actor: AuthContext,
    recipeId: string,
    outletId?: string,
  ): Promise<RecipeView> {
    return this.tenantDb.run(async (trx) => {
      if (outletId) await this.outletAccess.assertIn(trx, actor, outletId);
      return this.read(trx, actor, recipeId, outletId);
    });
  }

  async read(
    trx: Trx,
    actor: AuthContext,
    recipeId: string,
    outletId?: string,
  ): Promise<RecipeView> {
    const row = await trx
      .selectFrom('recipes as r')
      .leftJoin('users as u', 'u.id', 'r.updated_by')
      .leftJoin('inventory_items as i', 'i.id', 'r.item_id')
      .selectAll('r')
      .select(['u.name as updated_name', 'i.base_unit as item_base_unit'])
      .where('r.id', '=', recipeId)
      .executeTakeFirst();
    if (!row) throw notFound();
    const costs = seesCosts(actor) && outletId !== undefined;
    const book = await loadBook(trx, costs ? outletId : undefined);
    const lines = await trx
      .selectFrom('recipe_lines as l')
      .innerJoin('inventory_items as i', 'i.id', 'l.item_id')
      .selectAll('l')
      .select(['i.name', 'i.base_unit', 'i.status as item_status'])
      .where('l.recipe_id', '=', recipeId)
      .orderBy('l.position')
      .execute();
    // A version that is no longer in use is costed as it stands.
    const priced: RecipeBook = book.byId.has(recipeId)
      ? book
      : await this.bookWith(trx, book, row);
    const cost: RecipeCost | null = costs ? priced.cost(row) : null;
    const lineCost = new Map(cost?.lines.map((l) => [l.lineId, l]));
    const versions = await trx
      .selectFrom('recipes as r')
      .leftJoin('users as u', 'u.id', 'r.updated_by')
      .select(['r.id', 'r.version', 'r.status', 'r.updated_at', 'u.name'])
      .where('r.lineage_id', '=', row.lineage_id)
      .orderBy('r.version', 'desc')
      .execute();

    let pricePaise: number | null = null;
    let netPricePaise: number | null = null;
    if (row.kind === 'dish') {
      const sold = (await loadSelling(trx, outletId)).find(
        (s) =>
          s.menuItemId === row.menu_item_id && s.variantId === row.variant_id,
      );
      pricePaise = sold?.pricePaise ?? null;
      netPricePaise = sold?.netPricePaise ?? null;
    } else if (row.kind === 'addon') {
      const option = await trx
        .selectFrom('modifier_options')
        .select('price_paise')
        .where('id', '=', row.modifier_option_id!)
        .executeTakeFirst();
      pricePaise = option?.price_paise ?? null;
    }
    const target = costs
      ? await outletSetting(trx, outletId!, 'foodCostTargetPercent')
      : null;
    const baseUnit = row.item_base_unit;
    const times = baseUnit ? COST_UNIT[baseUnit].factor : 1;
    const costPaise = cost ? round2(cost.perUnit * times) : 0;
    const percent =
      cost?.complete && netPricePaise !== null
        ? foodCostPercent(costPaise, netPricePaise)
        : null;
    const source = book.source(row);

    return {
      id: row.id,
      lineageId: row.lineage_id,
      version: row.version,
      kind: row.kind,
      status: row.status,
      name: row.name,
      menuItemId: row.menu_item_id,
      variantId: row.variant_id,
      optionId: row.modifier_option_id,
      itemId: row.item_id,
      baseUnit,
      multiplier: row.multiplier === null ? null : Number(row.multiplier),
      baseRecipeId: row.multiplier !== null && source ? source.recipe.id : null,
      yieldQuantity:
        row.yield_entered === null
          ? qty(row.yield_quantity)
          : qty(row.yield_entered),
      yieldUnit: row.yield_unit,
      lossPercent: Number(row.loss_pct),
      usableYield: round3(
        Number(row.yield_quantity) * (1 - Number(row.loss_pct) / 100),
      ),
      madeToOrder: row.made_to_order,
      note: row.note,
      updatedAt: row.updated_at.toISOString(),
      updatedBy: row.updated_name,
      lines: lines.map((line) => {
        const found = lineCost.get(line.id);
        const factor = COST_UNIT[line.base_unit].factor;
        return {
          id: line.id,
          itemId: line.item_id,
          itemName: line.name,
          baseUnit: line.base_unit,
          itemStatus: line.item_status,
          isPreparation: book.preparation(line.item_id) !== undefined,
          quantity: qty(line.quantity),
          enteredQuantity: qty(line.entered_quantity),
          enteredUnit: line.entered_unit,
          wastagePercent: Number(line.wastage_pct),
          grossQuantity: round3(
            Number(line.quantity) / (1 - Number(line.wastage_pct) / 100),
          ),
          optional: line.optional,
          unitCostPaise:
            found && found.unitCost !== null
              ? round2(found.unitCost * factor)
              : null,
          costPaise: found && found.cost !== null ? round2(found.cost) : null,
          noPrice: costs && !line.optional && found?.cost === null,
          substituteName: found?.substituteItemId
            ? (book.items.get(found.substituteItemId)?.name ?? null)
            : null,
        };
      }),
      pricePaise,
      netPricePaise,
      targetPercent: target,
      cost: cost
        ? {
            costPaise,
            batchPaise: round2(cost.batch),
            complete: cost.complete,
            foodCostPercent: percent,
            aboveTarget:
              percent !== null && target !== null && percent > target,
          }
        : null,
      versions: versions.map((v) => ({
        id: v.id,
        version: v.version,
        status: v.status,
        updatedAt: v.updated_at.toISOString(),
        updatedBy: v.name,
      })),
    };
  }

  /** The book with one more recipe in it, treated as if it were in use. */
  private async bookWith(
    trx: Trx,
    book: RecipeBook,
    row: RecipeRow,
  ): Promise<RecipeBook> {
    const others = [...book.byId.values()].filter(
      (r) =>
        !(
          r.kind === row.kind &&
          r.menu_item_id === row.menu_item_id &&
          r.variant_id === row.variant_id &&
          r.modifier_option_id === row.modifier_option_id &&
          r.item_id === row.item_id
        ),
    );
    const lines = await trx
      .selectFrom('recipe_lines')
      .selectAll()
      .where('recipe_id', 'in', [row.id, ...others.map((r) => r.id)])
      .execute();
    return new RecipeBook(
      [...others, { ...row, status: 'active' }],
      lines,
      book.items,
      book.substitutions,
      book.prices,
    );
  }

  // --- Writing ----------------------------------------------------------------

  async create(
    actor: AuthContext,
    input: CreateRecipeInput,
    outletId?: string,
  ): Promise<RecipeView> {
    return this.tenantDb.run(async (trx) => {
      if (outletId) await this.outletAccess.assertIn(trx, actor, outletId);
      const target = await this.target(trx, input);
      const existing = await this.current(trx, target);
      if (existing) {
        throw new ApiException(
          409,
          'RECIPE_EXISTS',
          `${target.name} already has a recipe. Open it to change it.`,
        );
      }
      const recipe = await trx
        .insertInto('recipes')
        .values({
          tenant_id: actor.tenantId,
          kind: target.kind,
          menu_item_id: target.menuItemId,
          variant_id: target.variantId,
          modifier_option_id: target.optionId,
          item_id: target.itemId,
          name: target.name,
          yield_quantity: 1,
          loss_pct: 0,
          created_by: actor.userId,
          updated_by: actor.userId,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.write(trx, actor, recipe, target, input);
      await this.audit(trx, actor, 'recipe.created', recipe, target);
      if (input.activate) await this.activateIn(trx, actor, recipe.id);
      return this.read(trx, actor, recipe.id, outletId);
    });
  }

  /**
   * Saves a recipe. A draft is changed where it is. A recipe in use is
   * never changed: the old version is kept and a new one takes its place.
   */
  async save(
    actor: AuthContext,
    recipeId: string,
    input: SaveRecipeInput,
    outletId?: string,
  ): Promise<RecipeView> {
    return this.tenantDb.run(async (trx) => {
      if (outletId) await this.outletAccess.assertIn(trx, actor, outletId);
      const recipe = await this.lock(trx, recipeId);
      if (recipe.status === 'superseded') {
        throw new ApiException(
          409,
          'RECIPE_SUPERSEDED',
          'This is an older version of the recipe. Open the current one to change it.',
        );
      }
      const target = await this.targetOf(trx, recipe);
      if (recipe.status !== 'active') {
        await this.write(trx, actor, recipe, target, input);
        await this.audit(trx, actor, 'recipe.updated', recipe, target);
        return this.read(trx, actor, recipe.id, outletId);
      }
      const before = await this.signature(trx, recipe.id);
      // Out of the way first: only one recipe of a thing is current.
      await trx
        .updateTable('recipes')
        .set({ status: 'superseded' })
        .where('id', '=', recipe.id)
        .execute();
      const next = await trx
        .insertInto('recipes')
        .values({
          tenant_id: actor.tenantId,
          lineage_id: recipe.lineage_id,
          version: recipe.version + 1,
          kind: recipe.kind,
          menu_item_id: recipe.menu_item_id,
          variant_id: recipe.variant_id,
          modifier_option_id: recipe.modifier_option_id,
          item_id: recipe.item_id,
          name: target.name,
          status: 'active',
          yield_quantity: 1,
          loss_pct: 0,
          created_by: recipe.created_by,
          created_at: recipe.created_at,
          updated_by: actor.userId,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.write(trx, actor, next, target, input, true);
      if ((await this.signature(trx, next.id)) === before) {
        // Nothing was changed: keep the version that was there.
        await trx.deleteFrom('recipes').where('id', '=', next.id).execute();
        await trx
          .updateTable('recipes')
          .set({ status: 'active' })
          .where('id', '=', recipe.id)
          .execute();
        return this.read(trx, actor, recipe.id, outletId);
      }
      await this.audit(trx, actor, 'recipe.updated', next, target, {
        fromVersion: recipe.version,
      });
      await this.queueCost(trx, actor.tenantId, recipe.lineage_id);
      return this.read(trx, actor, next.id, outletId);
    });
  }

  async activate(
    actor: AuthContext,
    recipeId: string,
    outletId?: string,
  ): Promise<RecipeView> {
    return this.tenantDb.run(async (trx) => {
      if (outletId) await this.outletAccess.assertIn(trx, actor, outletId);
      await this.activateIn(trx, actor, recipeId);
      return this.read(trx, actor, recipeId, outletId);
    });
  }

  private async activateIn(trx: Trx, actor: AuthContext, recipeId: string) {
    const recipe = await this.lock(trx, recipeId);
    if (recipe.status === 'active') return;
    if (recipe.status === 'superseded') {
      throw new ApiException(
        409,
        'RECIPE_SUPERSEDED',
        'This is an older version of the recipe. It cannot be put back in use.',
      );
    }
    const target = await this.targetOf(trx, recipe);
    if (recipe.multiplier === null) {
      const counted = await trx
        .selectFrom('recipe_lines')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('recipe_id', '=', recipeId)
        .where('optional', '=', false)
        .executeTakeFirstOrThrow();
      if (Number(counted.n) === 0) {
        throw new ApiException(
          409,
          'RECIPE_EMPTY',
          'Add at least one ingredient before putting the recipe in use.',
        );
      }
    } else {
      const base = await trx
        .selectFrom('recipes')
        .select('id')
        .where('kind', '=', 'dish')
        .where('menu_item_id', '=', recipe.menu_item_id)
        .where('variant_id', 'is', null)
        .where('status', '=', 'active')
        .where('multiplier', 'is', null)
        .executeTakeFirst();
      if (!base) {
        throw new ApiException(
          409,
          'RECIPE_NO_BASE',
          'This size is a multiple of the recipe for all sizes. Put that recipe in use first.',
        );
      }
    }
    await trx
      .updateTable('recipes')
      .set({
        status: 'active',
        updated_by: actor.userId,
        updated_at: sql`now()`,
      })
      .where('id', '=', recipeId)
      .execute();
    await this.audit(trx, actor, 'recipe.activated', recipe, target);
    await this.queueCost(trx, actor.tenantId, recipe.lineage_id);
  }

  /** Takes a recipe out of use: no costing and no stock deduction from it. */
  async archive(
    actor: AuthContext,
    recipeId: string,
    outletId?: string,
  ): Promise<RecipeView> {
    return this.tenantDb.run(async (trx) => {
      if (outletId) await this.outletAccess.assertIn(trx, actor, outletId);
      const recipe = await this.lock(trx, recipeId);
      if (recipe.status === 'superseded') throw notFound();
      if (recipe.status !== 'archived') {
        if (recipe.kind === 'dish' && recipe.variant_id === null) {
          const multiples = await trx
            .selectFrom('recipes')
            .select('name')
            .where('menu_item_id', '=', recipe.menu_item_id)
            .where('multiplier', 'is not', null)
            .where('status', '=', 'active')
            .execute();
          if (multiples.length > 0) {
            throw new ApiException(
              409,
              'RECIPE_IN_USE',
              `These sizes are multiples of this recipe: ${multiples.map((m) => m.name).join(', ')}. Archive them first.`,
            );
          }
        }
        await trx
          .updateTable('recipes')
          .set({
            status: 'archived',
            updated_by: actor.userId,
            updated_at: sql`now()`,
          })
          .where('id', '=', recipeId)
          .execute();
        await this.audit(
          trx,
          actor,
          'recipe.archived',
          recipe,
          await this.targetOf(trx, recipe),
        );
      }
      return this.read(trx, actor, recipeId, outletId);
    });
  }

  /** Starts a draft for another dish with the same ingredients. */
  async copy(
    actor: AuthContext,
    recipeId: string,
    input: CopyRecipeInput,
  ): Promise<RecipeView> {
    return this.tenantDb.run(async (trx) => {
      const from = await this.lock(trx, recipeId);
      const target = await this.target(trx, input);
      if (target.kind !== from.kind) {
        throw fieldError(
          'kind',
          'A recipe can be copied to the same kind of thing only.',
        );
      }
      if (await this.current(trx, target)) {
        throw new ApiException(
          409,
          'RECIPE_EXISTS',
          `${target.name} already has a recipe. Open it to change it.`,
        );
      }
      // A multiple has no lines of its own: copy what it multiplies.
      const source =
        from.multiplier === null
          ? from
          : ((await trx
              .selectFrom('recipes')
              .selectAll()
              .where('kind', '=', 'dish')
              .where('menu_item_id', '=', from.menu_item_id)
              .where('variant_id', 'is', null)
              .where('status', '=', 'active')
              .executeTakeFirst()) ?? from);
      const sameUnit =
        target.kind !== 'preparation' ||
        (await this.targetOf(trx, source)).baseUnit === target.baseUnit;
      const recipe = await trx
        .insertInto('recipes')
        .values({
          tenant_id: actor.tenantId,
          kind: target.kind,
          menu_item_id: target.menuItemId,
          variant_id: target.variantId,
          modifier_option_id: target.optionId,
          item_id: target.itemId,
          name: target.name,
          yield_quantity: sameUnit ? source.yield_quantity : 1,
          yield_entered: sameUnit ? source.yield_entered : null,
          yield_unit: sameUnit ? source.yield_unit : null,
          loss_pct: source.loss_pct,
          made_to_order: source.made_to_order,
          note: source.note,
          created_by: actor.userId,
          updated_by: actor.userId,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      const lines = await trx
        .selectFrom('recipe_lines')
        .selectAll()
        .where('recipe_id', '=', source.id)
        .where('item_id', '<>', target.itemId ?? source.id)
        .execute();
      if (lines.length > 0) {
        await trx
          .insertInto('recipe_lines')
          .values(
            lines.map((line) => ({
              tenant_id: actor.tenantId,
              recipe_id: recipe.id,
              position: line.position,
              item_id: line.item_id,
              quantity: line.quantity,
              entered_quantity: line.entered_quantity,
              entered_unit: line.entered_unit,
              wastage_pct: line.wastage_pct,
              optional: line.optional,
            })),
          )
          .execute();
      }
      await this.audit(trx, actor, 'recipe.created', recipe, target, {
        copiedFrom: from.name,
      });
      return this.read(trx, actor, recipe.id);
    });
  }

  /** Active recipes that use a stock item, for the warning before it is switched off. */
  async usedIn(trx: Trx, itemId: string): Promise<string[]> {
    const rows = await trx
      .selectFrom('recipe_lines as l')
      .innerJoin('recipes as r', 'r.id', 'l.recipe_id')
      .select('r.name')
      .where('l.item_id', '=', itemId)
      .where('r.status', '=', 'active')
      .orderBy('r.name')
      .execute();
    return rows.map((row) => row.name);
  }

  // --- Internals --------------------------------------------------------------

  /** Writes the content of a recipe row: its yield and its lines. */
  private async write(
    trx: Trx,
    actor: AuthContext,
    recipe: RecipeRow,
    target: Target,
    input: SaveRecipeInput,
    inUse = recipe.status === 'active',
  ): Promise<void> {
    const multiple = input.multiplier ?? null;
    if (multiple !== null) {
      if (target.kind !== 'dish' || target.variantId === null) {
        throw fieldError(
          'multiplier',
          'Only a size of a dish can be a multiple of the recipe for all sizes.',
        );
      }
      if (input.lines.length > 0) {
        throw fieldError(
          'lines',
          'A size written as a multiple has no ingredients of its own.',
        );
      }
    }
    let yieldBase = String(input.yieldQuantity);
    let yieldEntered: string | null = null;
    let yieldUnit: string | null = null;
    if (target.kind === 'preparation' && multiple === null) {
      const item = await this.ledger.item(trx, target.itemId!);
      const measured = await this.ledger.measure(
        trx,
        item,
        input.yieldQuantity,
        input.yieldUnit ?? item.base_unit,
        'yieldQuantity',
      );
      yieldBase = measured.base;
      yieldEntered = measured.entered.quantity;
      yieldUnit = measured.entered.unit;
    }
    if (target.kind !== 'preparation' && input.madeToOrder) {
      throw fieldError(
        'madeToOrder',
        'Only a preparation can be made to order.',
      );
    }
    await trx
      .updateTable('recipes')
      .set({
        name: target.name,
        multiplier: multiple,
        yield_quantity: multiple === null ? yieldBase : 1,
        yield_entered: multiple === null ? yieldEntered : null,
        yield_unit: multiple === null ? yieldUnit : null,
        loss_pct: multiple === null ? input.lossPercent : 0,
        made_to_order: input.madeToOrder,
        note: input.note ?? null,
        updated_by: actor.userId,
        updated_at: sql`now()`,
      })
      .where('id', '=', recipe.id)
      .execute();
    await trx
      .deleteFrom('recipe_lines')
      .where('recipe_id', '=', recipe.id)
      .execute();

    const seen = new Set<string>();
    for (const [position, line] of input.lines.entries()) {
      const at = `lines.${position}`;
      if (seen.has(line.itemId)) {
        throw fieldError(
          `${at}.itemId`,
          'This ingredient is already in the recipe. Change its quantity instead.',
        );
      }
      seen.add(line.itemId);
      if (line.itemId === target.itemId) {
        throw fieldError(
          `${at}.itemId`,
          'A preparation cannot be an ingredient of itself.',
        );
      }
      const item = await this.ledger.activeItem(
        trx,
        line.itemId,
        `${at}.itemId`,
      );
      const measured = await this.ledger.measure(
        trx,
        item,
        line.quantity,
        line.unit,
        `${at}.quantity`,
      );
      await trx
        .insertInto('recipe_lines')
        .values({
          tenant_id: actor.tenantId,
          recipe_id: recipe.id,
          position,
          item_id: item.id,
          quantity: measured.base,
          entered_quantity: measured.entered.quantity,
          entered_unit: measured.entered.unit,
          wastage_pct: line.wastagePercent,
          optional: line.optional,
        })
        .execute();
    }
    if (target.kind === 'preparation' && input.lines.length > 0) {
      // Drafts count too: two drafts that need each other could otherwise
      // both be put in use.
      const book = await loadBook(trx, undefined, ['draft']);
      const circle = book.circle(
        target.itemId!,
        input.lines.map((line) => line.itemId),
      );
      if (circle) {
        throw new ApiException(
          409,
          'RECIPE_CIRCULAR',
          `This would make ${target.name} an ingredient of itself: ${[target.name, ...circle].join(' → ')}.`,
          [
            {
              field: 'lines',
              message: `${target.name} would be an ingredient of itself: ${[target.name, ...circle].join(' → ')}.`,
            },
          ],
        );
      }
    }
    if (
      inUse &&
      multiple === null &&
      !input.lines.some((line) => !line.optional)
    ) {
      throw fieldError(
        'lines',
        'A recipe in use needs at least one ingredient. Archive it to stop using it.',
      );
    }
  }

  /** The content of a recipe as one string, to tell whether a save changed it. */
  private async signature(trx: Trx, recipeId: string): Promise<string> {
    const recipe = await trx
      .selectFrom('recipes')
      .select([
        'multiplier',
        'yield_quantity',
        'yield_unit',
        'loss_pct',
        'made_to_order',
        'note',
      ])
      .where('id', '=', recipeId)
      .executeTakeFirstOrThrow();
    const lines = await trx
      .selectFrom('recipe_lines')
      .select([
        'item_id',
        'quantity',
        'entered_unit',
        'wastage_pct',
        'optional',
        'position',
      ])
      .where('recipe_id', '=', recipeId)
      .orderBy('position')
      .execute();
    return JSON.stringify([recipe, lines]);
  }

  private async lock(trx: Trx, recipeId: string): Promise<RecipeRow> {
    const recipe = await trx
      .selectFrom('recipes')
      .selectAll()
      .where('id', '=', recipeId)
      .forUpdate()
      .executeTakeFirst();
    if (!recipe) throw notFound();
    return recipe;
  }

  private async current(trx: Trx, target: Target) {
    let query = trx
      .selectFrom('recipes')
      .select('id')
      .where('kind', '=', target.kind)
      .where('status', '<>', 'superseded');
    query =
      target.menuItemId === null
        ? query.where('menu_item_id', 'is', null)
        : query.where('menu_item_id', '=', target.menuItemId);
    query =
      target.variantId === null
        ? query.where('variant_id', 'is', null)
        : query.where('variant_id', '=', target.variantId);
    query =
      target.optionId === null
        ? query.where('modifier_option_id', 'is', null)
        : query.where('modifier_option_id', '=', target.optionId);
    query =
      target.itemId === null
        ? query.where('item_id', 'is', null)
        : query.where('item_id', '=', target.itemId);
    return query.executeTakeFirst();
  }

  private targetOf(trx: Trx, recipe: RecipeRow): Promise<Target> {
    return this.target(trx, {
      kind: recipe.kind,
      menuItemId: recipe.menu_item_id,
      variantId: recipe.variant_id,
      optionId: recipe.modifier_option_id,
      itemId: recipe.item_id,
    });
  }

  /** Checks what a recipe is for and gives it its name. */
  private async target(trx: Trx, input: CopyRecipeInput): Promise<Target> {
    if (input.kind === 'dish') {
      if (!input.menuItemId) {
        throw fieldError('menuItemId', 'Choose a menu item.');
      }
      const item = await trx
        .selectFrom('menu_items')
        .select(['id', 'name'])
        .where('id', '=', input.menuItemId)
        .executeTakeFirst();
      if (!item)
        throw fieldError('menuItemId', 'This menu item does not exist.');
      let name = item.name;
      if (input.variantId) {
        const variant = await trx
          .selectFrom('menu_item_variants')
          .select('name')
          .where('id', '=', input.variantId)
          .where('item_id', '=', item.id)
          .executeTakeFirst();
        if (!variant) {
          throw fieldError(
            'variantId',
            'This size does not belong to the item.',
          );
        }
        name = `${item.name} (${variant.name})`;
      }
      return {
        kind: 'dish',
        menuItemId: item.id,
        variantId: input.variantId ?? null,
        optionId: null,
        itemId: null,
        name,
        baseUnit: null,
      };
    }
    if (input.kind === 'addon') {
      if (!input.optionId) throw fieldError('optionId', 'Choose an add-on.');
      const option = await trx
        .selectFrom('modifier_options as o')
        .innerJoin('modifier_groups as g', 'g.id', 'o.group_id')
        .select(['o.id', 'o.name', 'g.name as group_name'])
        .where('o.id', '=', input.optionId)
        .executeTakeFirst();
      if (!option) throw fieldError('optionId', 'This add-on does not exist.');
      return {
        kind: 'addon',
        menuItemId: null,
        variantId: null,
        optionId: option.id,
        itemId: null,
        name: `${option.group_name}: ${option.name}`,
        baseUnit: null,
      };
    }
    if (!input.itemId) throw fieldError('itemId', 'Choose a stock item.');
    const item = await this.ledger.item(trx, input.itemId);
    if (item.item_type !== 'semi_finished') {
      throw fieldError(
        'itemId',
        `${item.name} is not a semi-finished item. Change its type in Inventory, Items first.`,
      );
    }
    return {
      kind: 'preparation',
      menuItemId: null,
      variantId: null,
      optionId: null,
      itemId: item.id,
      name: item.name,
      baseUnit: item.base_unit,
    };
  }

  /** Asks for the cost of a recipe, and of what is made from it, to be worked out again. */
  async queueCost(trx: Trx, tenantId: string, lineageId: string) {
    await trx
      .insertInto('recipe_cost_queue')
      .values({ tenant_id: tenantId, lineage_id: lineageId, cause: 'recipe' })
      .execute();
  }

  private audit(
    trx: Trx,
    actor: AuthContext,
    action: string,
    recipe: RecipeRow,
    target: Target,
    extra: Record<string, unknown> = {},
  ) {
    return this.ledger.audit(trx, actor, action, {
      recipeId: recipe.id,
      name: target.name,
      kind: target.kind,
      version: recipe.version,
      ...extra,
    });
  }
}

const round3 = (value: number) => Math.round(value * 1000) / 1000;
