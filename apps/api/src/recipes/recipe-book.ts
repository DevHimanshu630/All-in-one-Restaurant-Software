import type { Selectable, Transaction } from 'kysely';
import type {
  BaseUnit,
  Database,
  InventoryItemType,
  RecipeLinesTable,
  RecipesTable,
} from '../database/types.js';

type Trx = Transaction<Database>;
export type RecipeRow = Selectable<RecipesTable>;
export type RecipeLineRow = Selectable<RecipeLinesTable>;

export interface BookItem {
  id: string;
  name: string;
  baseUnit: BaseUnit;
  type: InventoryItemType;
  status: 'active' | 'inactive';
}

export interface Substitution {
  substituteItemId: string;
  /** Base units of the substitute for one base unit of the item. */
  ratio: number;
}

/** What one ingredient of an exploded recipe takes from stock. */
export interface Need {
  itemId: string;
  /** Thousandths of the base unit. */
  milli: number;
  /** The ingredient this one stands in for. */
  insteadOf?: string;
}

export interface UsedRecipe {
  id: string;
  lineageId: string;
  version: number;
  name: string;
}

export interface LineCost {
  lineId: string;
  itemId: string;
  /** Base units taken from stock for one batch of the recipe, with trim loss. */
  grossQuantity: number;
  /** Paise per base unit; `null` when the item has never been bought. */
  unitCost: number | null;
  /** Paise for one batch of the recipe. */
  cost: number | null;
  /** The item is a preparation costed from its own recipe. */
  fromRecipe: boolean;
  substituteItemId: string | null;
}

export interface RecipeCost {
  /** Paise for one batch of the recipe. */
  batch: number;
  /** Paise for one portion, or one base unit of a preparation. */
  perUnit: number;
  /** Portions or base units that one batch gives after cooking loss. */
  usable: number;
  /** False when an ingredient has no price: the figures leave it out. */
  complete: boolean;
  lines: LineCost[];
  /** Every stock item the cost depends on, through preparations too. */
  items: Set<string>;
}

const DEPTH = 12;

const dishKey = (menuItemId: string, variantId: string | null) =>
  `${menuItemId}:${variantId ?? ''}`;

/**
 * The recipes of a restaurant, loaded once, and the sums done on them: what
 * selling a dish takes from stock and what a recipe costs to make.
 *
 * Quantities are worked on as ordinary numbers here and rounded to a
 * thousandth of the base unit at the end. A recipe is a small sum of small
 * quantities, far inside what a double holds exactly enough.
 */
export class RecipeBook {
  readonly byId = new Map<string, RecipeRow>();
  readonly lines = new Map<string, RecipeLineRow[]>();
  private readonly dishes = new Map<string, RecipeRow>();
  private readonly addons = new Map<string, RecipeRow>();
  private readonly preparations = new Map<string, RecipeRow>();
  private readonly costs = new Map<string, RecipeCost>();

  constructor(
    recipes: RecipeRow[],
    lines: RecipeLineRow[],
    readonly items: Map<string, BookItem>,
    /** Substitutes in use at the outlet, by the item they replace. */
    readonly substitutions: Map<string, Substitution> = new Map(),
    /** Paise per base unit at the outlet. Items never bought are missing. */
    readonly prices: Map<string, number> = new Map(),
  ) {
    for (const recipe of recipes) {
      this.byId.set(recipe.id, recipe);
      if (recipe.status !== 'active') continue;
      if (recipe.kind === 'dish') {
        this.dishes.set(
          dishKey(recipe.menu_item_id!, recipe.variant_id),
          recipe,
        );
      } else if (recipe.kind === 'addon') {
        this.addons.set(recipe.modifier_option_id!, recipe);
      } else {
        this.preparations.set(recipe.item_id!, recipe);
      }
    }
    for (const line of lines) {
      const list = this.lines.get(line.recipe_id);
      if (list) list.push(line);
      else this.lines.set(line.recipe_id, [line]);
    }
    for (const list of this.lines.values()) {
      list.sort((a, b) => a.position - b.position);
    }
  }

  get empty(): boolean {
    return (
      this.dishes.size === 0 &&
      this.addons.size === 0 &&
      this.preparations.size === 0
    );
  }

  /** The recipe in use for a dish: its size's own, or the recipe of the item. */
  dish(menuItemId: string, variantId: string | null): RecipeRow | undefined {
    return (
      this.dishes.get(dishKey(menuItemId, variantId)) ??
      (variantId ? this.dishes.get(dishKey(menuItemId, null)) : undefined)
    );
  }

  /** Only the recipe written for exactly this size (or for the item itself). */
  dishExact(menuItemId: string, variantId: string | null) {
    return this.dishes.get(dishKey(menuItemId, variantId));
  }

  addon(optionId: string): RecipeRow | undefined {
    return this.addons.get(optionId);
  }

  preparation(itemId: string): RecipeRow | undefined {
    return this.preparations.get(itemId);
  }

  /**
   * The recipe whose lines a recipe is made from, and how many times: itself
   * once, or for a size written as a multiple, the item's recipe that many
   * times. `undefined` when a multiple has nothing to multiply.
   */
  source(recipe: RecipeRow): { recipe: RecipeRow; times: number } | undefined {
    if (recipe.multiplier === null) return { recipe, times: 1 };
    const base = this.dishes.get(dishKey(recipe.menu_item_id!, null));
    if (!base || base.multiplier !== null) return undefined;
    return { recipe: base, times: Number(recipe.multiplier) };
  }

  /** Portions or base units one batch gives once cooking loss is taken off. */
  usable(recipe: RecipeRow): number {
    return Number(recipe.yield_quantity) * (1 - Number(recipe.loss_pct) / 100);
  }

  /**
   * What `wanted` portions (or base units of a preparation) take from stock.
   * A preparation kept in stock is taken as itself; one made to order is
   * broken down into what it is made of.
   */
  explode(
    recipe: RecipeRow,
    wanted: number,
  ): { needs: Need[]; used: UsedRecipe[]; complete: boolean } {
    const totals = new Map<string, Need>();
    const used = new Map<string, UsedRecipe>();
    const complete = this.walk(recipe, wanted, totals, used, 0);
    const needs = [...totals.values()]
      .map((need) => ({ ...need, milli: Math.round(need.milli) }))
      .filter((need) => need.milli > 0);
    return { needs, used: [...used.values()], complete };
  }

  private walk(
    recipe: RecipeRow,
    wanted: number,
    totals: Map<string, Need>,
    used: Map<string, UsedRecipe>,
    depth: number,
  ): boolean {
    if (depth > DEPTH) return false;
    used.set(recipe.id, {
      id: recipe.id,
      lineageId: recipe.lineage_id,
      version: recipe.version,
      name: recipe.name,
    });
    const source = this.source(recipe);
    if (!source) return false;
    if (source.recipe !== recipe) {
      return this.walk(
        source.recipe,
        wanted * source.times,
        totals,
        used,
        depth + 1,
      );
    }
    const usable = this.usable(recipe);
    if (usable <= 0) return false;
    const scale = wanted / usable;
    let complete = true;
    for (const line of this.lines.get(recipe.id) ?? []) {
      if (line.optional) continue;
      const gross =
        (Number(line.quantity) / (1 - Number(line.wastage_pct) / 100)) * scale;
      const made = this.preparations.get(line.item_id);
      if (made?.made_to_order) {
        complete = this.walk(made, gross, totals, used, depth + 1) && complete;
        continue;
      }
      const swap = this.substitutions.get(line.item_id);
      const itemId = swap ? swap.substituteItemId : line.item_id;
      const milli = gross * (swap ? swap.ratio : 1) * 1000;
      const key = swap ? `${itemId}<${line.item_id}` : itemId;
      const known = totals.get(key);
      if (known) known.milli += milli;
      else {
        totals.set(key, {
          itemId,
          milli,
          insteadOf: swap ? line.item_id : undefined,
        });
      }
    }
    return complete;
  }

  /** Paise for one base unit of a stock item at the outlet. */
  private itemCost(
    itemId: string,
    depth: number,
    items: Set<string>,
  ): { cost: number | null; fromRecipe: boolean; complete: boolean } {
    const made = this.preparations.get(itemId);
    if (made && depth <= DEPTH) {
      const cost = this.cost(made, depth + 1);
      for (const item of cost.items) items.add(item);
      return {
        cost: cost.perUnit,
        fromRecipe: true,
        complete: cost.complete,
      };
    }
    items.add(itemId);
    const price = this.prices.get(itemId);
    return {
      cost: price ?? null,
      fromRecipe: false,
      complete: price !== undefined,
    };
  }

  /** What a recipe costs to make at the outlet's prices. */
  cost(recipe: RecipeRow, depth = 0): RecipeCost {
    const known = this.costs.get(recipe.id);
    if (known) return known;
    const source = this.source(recipe);
    if (!source) {
      return {
        batch: 0,
        perUnit: 0,
        usable: 1,
        complete: false,
        lines: [],
        items: new Set(),
      };
    }
    if (source.recipe !== recipe) {
      const base = this.cost(source.recipe, depth + 1);
      const result: RecipeCost = {
        batch: base.perUnit * source.times,
        perUnit: base.perUnit * source.times,
        usable: 1,
        complete: base.complete,
        lines: [],
        items: base.items,
      };
      this.costs.set(recipe.id, result);
      return result;
    }
    const items = new Set<string>();
    const lines: LineCost[] = [];
    let batch = 0;
    let complete = true;
    for (const line of this.lines.get(recipe.id) ?? []) {
      const gross =
        Number(line.quantity) / (1 - Number(line.wastage_pct) / 100);
      if (line.optional) {
        lines.push({
          lineId: line.id,
          itemId: line.item_id,
          grossQuantity: gross,
          unitCost: null,
          cost: null,
          fromRecipe: false,
          substituteItemId: null,
        });
        continue;
      }
      const swap = this.preparations.get(line.item_id)?.made_to_order
        ? undefined
        : this.substitutions.get(line.item_id);
      const priced = this.itemCost(
        swap ? swap.substituteItemId : line.item_id,
        depth,
        items,
      );
      if (swap) items.add(line.item_id);
      const unitCost =
        priced.cost === null ? null : priced.cost * (swap ? swap.ratio : 1);
      const cost = unitCost === null ? null : unitCost * gross;
      if (cost !== null) batch += cost;
      complete = complete && priced.complete;
      lines.push({
        lineId: line.id,
        itemId: line.item_id,
        grossQuantity: gross,
        unitCost,
        cost,
        fromRecipe: priced.fromRecipe,
        substituteItemId: swap ? swap.substituteItemId : null,
      });
    }
    const usable = this.usable(recipe);
    const result: RecipeCost = {
      batch,
      perUnit: usable > 0 ? batch / usable : 0,
      usable,
      complete: complete && lines.some((line) => line.cost !== null),
      lines,
      items,
    };
    this.costs.set(recipe.id, result);
    return result;
  }

  /**
   * Whether making `itemId` would need `itemId` itself, through the lines
   * given and the preparations they use. Returns the names on the way round.
   */
  circle(itemId: string, lineItemIds: string[]): string[] | undefined {
    const seen = new Set<string>();
    const visit = (current: string, path: string[]): string[] | undefined => {
      if (current === itemId) return path;
      if (seen.has(current)) return undefined;
      seen.add(current);
      const made = this.preparations.get(current);
      if (!made) return undefined;
      for (const line of this.lines.get(made.id) ?? []) {
        const found = visit(line.item_id, [
          ...path,
          this.items.get(line.item_id)?.name ?? 'an item',
        ]);
        if (found) return found;
      }
      return undefined;
    };
    for (const first of lineItemIds) {
      const found = visit(first, [this.items.get(first)?.name ?? 'an item']);
      if (found) return found;
    }
    return undefined;
  }
}

/**
 * Loads the book. With an outlet it also loads that outlet's prices and the
 * substitutes it is using, which costs and sales need.
 */
export async function loadBook(
  trx: Trx,
  outletId?: string,
  extraStatuses: RecipeRow['status'][] = [],
): Promise<RecipeBook> {
  const recipes = await trx
    .selectFrom('recipes')
    .selectAll()
    .where('status', 'in', ['active', ...extraStatuses])
    .execute();
  const lines =
    recipes.length > 0
      ? await trx
          .selectFrom('recipe_lines')
          .selectAll()
          .where(
            'recipe_id',
            'in',
            recipes.map((r) => r.id),
          )
          .execute()
      : [];
  const itemRows = await trx
    .selectFrom('inventory_items')
    .select(['id', 'name', 'base_unit', 'item_type', 'status'])
    .execute();
  const items = new Map<string, BookItem>(
    itemRows.map((row) => [
      row.id,
      {
        id: row.id,
        name: row.name,
        baseUnit: row.base_unit,
        type: row.item_type,
        status: row.status,
      },
    ]),
  );
  if (!outletId) return new RecipeBook(recipes, lines, items);

  const swaps = await trx
    .selectFrom('outlet_substitutions')
    .select(['item_id', 'substitute_item_id', 'ratio'])
    .where('outlet_id', '=', outletId)
    .where('ended_at', 'is', null)
    .where((eb) =>
      eb.or([eb('ends_at', 'is', null), eb('ends_at', '>', new Date())]),
    )
    .execute();
  const substitutions = new Map<string, Substitution>(
    swaps.map((row) => [
      row.item_id,
      { substituteItemId: row.substitute_item_id, ratio: Number(row.ratio) },
    ]),
  );
  return new RecipeBook(
    recipes,
    lines,
    items,
    substitutions,
    await loadPrices(trx, outletId),
  );
}

/**
 * What a base unit of each item costs at an outlet, without GST: the
 * weighted average of the stock it holds, or, for an item it holds none of,
 * the last price paid (there first, then at any outlet).
 */
export async function loadPrices(
  trx: Trx,
  outletId: string,
): Promise<Map<string, number>> {
  const prices = new Map<string, number>();
  const history = await trx
    .selectFrom('inventory_price_history')
    .select(['item_id', 'outlet_id', 'unit_cost'])
    .orderBy('created_at', 'desc')
    .execute();
  // Newest first: the first one seen for an item is the one to keep, with
  // this outlet's own price winning over another outlet's.
  const own = new Set<string>();
  for (const row of history) {
    const cost = Number(row.unit_cost);
    if (cost <= 0) continue;
    if (row.outlet_id === outletId) {
      if (!own.has(row.item_id)) {
        own.add(row.item_id);
        prices.set(row.item_id, cost);
      }
    } else if (!prices.has(row.item_id)) {
      prices.set(row.item_id, cost);
    }
  }
  const balances = await trx
    .selectFrom('stock_balances')
    .select(['item_id', 'avg_cost'])
    .where('outlet_id', '=', outletId)
    .where('avg_cost', '>', '0')
    .execute();
  for (const row of balances) prices.set(row.item_id, Number(row.avg_cost));
  return prices;
}
