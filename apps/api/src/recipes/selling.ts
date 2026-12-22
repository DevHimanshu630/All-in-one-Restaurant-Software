import type { Transaction } from 'kysely';
import type { Database } from '../database/types.js';
import { BUILT_IN_SETTINGS } from '../outlets/outlet-settings.schemas.js';

type Trx = Transaction<Database>;

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/**
 * One outlet setting, read inside the caller's transaction (background work
 * has no request to take the restaurant from).
 */
export async function outletSetting<
  K extends 'foodCostTargetPercent' | 'purchaseApprovalLimitPaise',
>(trx: Trx, outletId: string, key: K): Promise<number> {
  const outlet = await trx
    .selectFrom('outlets')
    .select('settings')
    .where('id', '=', outletId)
    .executeTakeFirst();
  const tenant = await trx
    .selectFrom('tenants')
    .select('outlet_defaults')
    .executeTakeFirstOrThrow();
  const own = asObject(outlet?.settings)[key];
  const shared = asObject(tenant.outlet_defaults)[key];
  if (typeof own === 'number') return own;
  if (typeof shared === 'number') return shared;
  return BUILT_IN_SETTINGS[key];
}

/** A price as the restaurant earns it: without the GST inside it. */
export const beforeTax = (
  pricePaise: number,
  rateBps: number,
  inclusive: boolean,
): number =>
  inclusive ? Math.round((pricePaise * 10000) / (10000 + rateBps)) : pricePaise;

export interface Selling {
  menuItemId: string;
  variantId: string | null;
  itemName: string;
  variantName: string | null;
  categoryId: string;
  categoryName: string;
  /** The price on the menu at the outlet, as the guest sees it. */
  pricePaise: number;
  /** The same without GST. Food cost is measured against this. */
  netPricePaise: number;
  hasVariants: boolean;
}

/**
 * Everything on the menu that is sold, one row for each size, with the price
 * the outlet charges (its own price when it has one, else the menu price).
 */
export async function loadSelling(
  trx: Trx,
  outletId?: string,
): Promise<Selling[]> {
  const [tenant, rates, categories, items, variants, prices] =
    await Promise.all([
      trx
        .selectFrom('tenants')
        .select('prices_include_tax')
        .executeTakeFirstOrThrow(),
      trx.selectFrom('tax_rates').selectAll().execute(),
      trx
        .selectFrom('menu_categories')
        .select(['id', 'name', 'tax_rate_id', 'position'])
        .execute(),
      trx
        .selectFrom('menu_items')
        .select(['id', 'name', 'category_id', 'price_paise', 'tax_rate_id'])
        .where('archived_at', 'is', null)
        .orderBy('position')
        .orderBy('name')
        .execute(),
      trx
        .selectFrom('menu_item_variants')
        .select(['id', 'item_id', 'name', 'price_paise'])
        .where('status', '=', 'active')
        .orderBy('position')
        .orderBy('name')
        .execute(),
      outletId
        ? trx
            .selectFrom('menu_prices')
            .select(['item_id', 'variant_id', 'price_paise'])
            .where('outlet_id', '=', outletId)
            .where('channel', 'is', null)
            .execute()
        : Promise.resolve([]),
    ]);
  const rateOf = new Map(rates.map((rate) => [rate.id, rate.rate_bps]));
  const fallback = rates.find((rate) => rate.is_default)?.rate_bps ?? 0;
  const categoryOf = new Map(categories.map((c) => [c.id, c]));
  const own = new Map(
    prices.map((p) => [`${p.item_id}:${p.variant_id ?? ''}`, p.price_paise]),
  );
  const sizes = new Map<string, typeof variants>();
  for (const variant of variants) {
    const list = sizes.get(variant.item_id);
    if (list) list.push(variant);
    else sizes.set(variant.item_id, [variant]);
  }
  const rows: Selling[] = [];
  const ordered = [...items].sort(
    (a, b) =>
      (categoryOf.get(a.category_id)?.position ?? 0) -
      (categoryOf.get(b.category_id)?.position ?? 0),
  );
  for (const item of ordered) {
    const category = categoryOf.get(item.category_id);
    const rate =
      (item.tax_rate_id ? rateOf.get(item.tax_rate_id) : undefined) ??
      (category?.tax_rate_id ? rateOf.get(category.tax_rate_id) : undefined) ??
      fallback;
    const row = (
      variantId: string | null,
      variantName: string | null,
      menuPrice: number,
      hasVariants: boolean,
    ): Selling => {
      const pricePaise = own.get(`${item.id}:${variantId ?? ''}`) ?? menuPrice;
      return {
        menuItemId: item.id,
        variantId,
        itemName: item.name,
        variantName,
        categoryId: item.category_id,
        categoryName: category?.name ?? '',
        pricePaise,
        netPricePaise: beforeTax(pricePaise, rate, tenant.prices_include_tax),
        hasVariants,
      };
    };
    const list = sizes.get(item.id) ?? [];
    if (list.length === 0) {
      rows.push(row(null, null, item.price_paise, false));
    } else {
      for (const variant of list) {
        rows.push(row(variant.id, variant.name, variant.price_paise, true));
      }
    }
  }
  return rows;
}

/** Ingredient cost as a share of the price, to two places. */
export const foodCostPercent = (
  costPaise: number,
  netPricePaise: number,
): number | null =>
  netPricePaise > 0
    ? Math.round((costPaise / netPricePaise) * 10000) / 100
    : null;
