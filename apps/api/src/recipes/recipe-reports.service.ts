import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type { BaseUnit } from '../database/types.js';
import { seesCosts } from '../inventory/documents.service.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import { loadBook } from './recipe-book.js';
import type {
  ConsumptionQuery,
  ProfitabilityQuery,
} from './recipes.schemas.js';
import { foodCostPercent, loadSelling, outletSetting } from './selling.js';

export interface ProfitRow {
  menuItemId: string;
  variantId: string | null;
  name: string;
  detail: string | null;
  category: string;
  /** The price without GST. */
  pricePaise: number;
  /** `null` when the dish has no recipe or an ingredient has no price. */
  costPaise: number | null;
  profitPaise: number | null;
  foodCostPercent: number | null;
  aboveTarget: boolean;
  /** Why there is no cost. */
  missing: 'no_recipe' | 'no_price' | null;
  /** Sold in the period, on bills that were not cancelled. */
  soldQuantity: number;
  salesPaise: number;
  /** What the ingredients cost when each sale left the stock. */
  soldCostPaise: number;
  /** Portions sold whose stock was deducted, so whose cost is known. */
  costedQuantity: number;
  soldProfitPaise: number | null;
}

export interface Profitability {
  from: string | null;
  to: string | null;
  targetPercent: number;
  rows: ProfitRow[];
  totals: {
    salesPaise: number;
    costPaise: number;
    profitPaise: number;
    foodCostPercent: number | null;
  };
}

export interface ConsumptionRow {
  itemId: string;
  itemName: string;
  category: string;
  baseUnit: BaseUnit;
  opening: number;
  received: number;
  transferredOut: number;
  closing: number;
  /** Opening + received - sent to other outlets - closing. */
  actual: number;
  /** What sales and preparations should have used, by the recipes. */
  theoretical: number;
  wastage: number;
  /** Actual - theoretical - recorded wastage. Above zero is stock that is gone with no record. */
  unexplained: number;
  unexplainedPercent: number | null;
  unexplainedPaise: number | null;
  flagged: boolean;
}

export interface Consumption {
  from: { id: string; number: number; at: string };
  to: { id: string; number: number; at: string };
  /** An unexplained difference above this share of the expected use is marked. */
  flagAbovePercent: number;
  rows: ConsumptionRow[];
  totals: { unexplainedPaise: number | null; flagged: number };
}

const forbidden = () =>
  new ApiException(
    403,
    'FORBIDDEN',
    'You do not have permission to see costs.',
  );
const decidedAt = (countId: string) =>
  sql<Date>`(select decided_at from stock_counts where id = ${countId})`;
const round2 = (value: number) => Math.round(value * 100) / 100;
const round3 = (value: number) => Math.round(value * 1000) / 1000;
/** A difference this large, against what the recipes say, is worth a look. */
const FLAG_PERCENT = 5;

/** What the recipes say about money: profit by dish, and stock that went missing. */
@Injectable()
export class RecipeReportsService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly outletAccess: OutletAccessService,
  ) {}

  async profitability(
    actor: AuthContext,
    outletId: string,
    query: ProfitabilityQuery,
  ): Promise<Profitability> {
    if (!seesCosts(actor)) throw forbidden();
    if (query.from && query.to && query.from > query.to) {
      throw new ApiException(
        400,
        'VALIDATION_FAILED',
        'Request validation failed',
        [{ field: 'to', message: 'The end date is before the start date.' }],
      );
    }
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const book = await loadBook(trx, outletId);
      const target = await outletSetting(
        trx,
        outletId,
        'foodCostTargetPercent',
      );
      const selling = await loadSelling(trx, outletId);
      let sold = trx
        .selectFrom('bill_lines as l')
        .innerJoin('bills as b', 'b.id', 'l.bill_id')
        .leftJoin('stock_deductions as d', (join) =>
          join.onRef('d.bill_line_id', '=', 'l.id').on('d.status', '=', 'done'),
        )
        .select(['l.item_id', 'l.variant_id'])
        .select((eb) => [
          eb.fn.sum<string>('l.quantity').as('quantity'),
          eb.fn.sum<string>('l.taxable_paise').as('sales'),
          eb.fn.sum<string>('d.cost_paise').as('cost'),
          sql<string>`coalesce(sum(l.quantity) filter (where d.id is not null), 0)`.as(
            'costed',
          ),
        ])
        .where('b.outlet_id', '=', outletId)
        .where('b.status', 'in', ['finalised', 'partially_paid', 'paid'])
        .where('l.status', '=', 'active')
        .groupBy(['l.item_id', 'l.variant_id']);
      if (query.from) sold = sold.where('b.business_date', '>=', query.from);
      if (query.to) sold = sold.where('b.business_date', '<=', query.to);
      const sales = new Map(
        (await sold.execute()).map((row) => [
          `${row.item_id}:${row.variant_id ?? ''}`,
          row,
        ]),
      );
      const rows: ProfitRow[] = selling.map((dish) => {
        const recipe = book.dish(dish.menuItemId, dish.variantId);
        const cost = recipe ? book.cost(recipe) : undefined;
        const costPaise = cost?.complete ? round2(cost.perUnit) : null;
        const percent =
          costPaise === null
            ? null
            : foodCostPercent(costPaise, dish.netPricePaise);
        const sale = sales.get(`${dish.menuItemId}:${dish.variantId ?? ''}`);
        const quantity = Number(sale?.quantity ?? 0);
        const costed = Number(sale?.costed ?? 0);
        const salesPaise = Number(sale?.sales ?? 0);
        const soldCost = Number(sale?.cost ?? 0);
        return {
          menuItemId: dish.menuItemId,
          variantId: dish.variantId,
          name: dish.itemName,
          detail: dish.variantName,
          category: dish.categoryName,
          pricePaise: dish.netPricePaise,
          costPaise,
          profitPaise:
            costPaise === null ? null : round2(dish.netPricePaise - costPaise),
          foodCostPercent: percent,
          aboveTarget: percent !== null && percent > target,
          missing: !recipe ? 'no_recipe' : cost?.complete ? null : 'no_price',
          soldQuantity: quantity,
          salesPaise,
          soldCostPaise: soldCost,
          costedQuantity: costed,
          // Profit is only known for sales whose stock was deducted.
          soldProfitPaise:
            quantity > 0 && costed === quantity ? salesPaise - soldCost : null,
        };
      });
      const known = rows.filter((row) => row.soldProfitPaise !== null);
      const totalSales = known.reduce((sum, row) => sum + row.salesPaise, 0);
      const totalCost = known.reduce((sum, row) => sum + row.soldCostPaise, 0);
      return {
        from: query.from ?? null,
        to: query.to ?? null,
        targetPercent: target,
        rows,
        totals: {
          salesPaise: totalSales,
          costPaise: totalCost,
          profitPaise: totalSales - totalCost,
          foodCostPercent: foodCostPercent(totalCost, totalSales),
        },
      };
    });
  }

  /**
   * Compares what the recipes say was used between two approved stock
   * counts with what really left the stock. The counts are the fixed points:
   * without one at each end there is nothing true to compare.
   */
  async consumption(
    actor: AuthContext,
    outletId: string,
    query: ConsumptionQuery,
  ): Promise<Consumption> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const counts = await trx
        .selectFrom('stock_counts')
        .select(['id', 'number', 'status', 'decided_at', 'outlet_id'])
        .where('id', 'in', [query.fromCountId, query.toCountId])
        .where('outlet_id', '=', outletId)
        .execute();
      const from = counts.find((c) => c.id === query.fromCountId);
      const to = counts.find((c) => c.id === query.toCountId);
      const problem = (field: string, message: string) =>
        new ApiException(
          400,
          'VALIDATION_FAILED',
          'Request validation failed',
          [{ field, message }],
        );
      if (!from?.decided_at || from.status !== 'approved') {
        throw problem(
          'fromCountId',
          'Choose an approved stock count to start from.',
        );
      }
      if (!to?.decided_at || to.status !== 'approved') {
        throw problem('toCountId', 'Choose an approved stock count to end at.');
      }
      if (to.decided_at <= from.decided_at) {
        throw problem(
          'toCountId',
          'The closing count must be later than the opening count.',
        );
      }
      // Only what was counted both times has a true opening and closing.
      let counted = trx
        .selectFrom('stock_count_lines as a')
        .innerJoin('stock_count_lines as b', 'b.item_id', 'a.item_id')
        .innerJoin('inventory_items as i', 'i.id', 'a.item_id')
        .innerJoin('inventory_categories as c', 'c.id', 'i.category_id')
        .leftJoin('stock_balances as s', (join) =>
          join.onRef('s.item_id', '=', 'i.id').on('s.outlet_id', '=', outletId),
        )
        .select([
          'i.id',
          'i.name',
          'i.base_unit',
          'c.name as category',
          's.avg_cost',
        ])
        .where('a.count_id', '=', from.id)
        .where('b.count_id', '=', to.id)
        .where('a.counted_quantity', 'is not', null)
        .where('b.counted_quantity', 'is not', null)
        .orderBy('i.name');
      if (query.categoryId) {
        counted = counted.where('i.category_id', '=', query.categoryId);
      }
      const items = await counted.execute();
      const moved = await trx
        .selectFrom('stock_movements')
        .select(['item_id', 'type'])
        .select((eb) => eb.fn.sum<string>('quantity').as('quantity'))
        .where('outlet_id', '=', outletId)
        // Compared in the database: its timestamps are finer than a JS date.
        .where('created_at', '>', decidedAt(from.id))
        .where('created_at', '<=', decidedAt(to.id))
        .groupBy(['item_id', 'type'])
        .execute();
      const sums = new Map<string, Record<string, number>>();
      for (const row of moved) {
        const known = sums.get(row.item_id) ?? {};
        known[row.type] = Number(row.quantity);
        sums.set(row.item_id, known);
      }
      // Stock as the ledger had it once the opening count was approved. The
      // closing stock is that plus everything that moved since, which ends
      // with the corrections of the closing count.
      const before = await trx
        .selectFrom('stock_movements')
        .distinctOn('item_id')
        .select(['item_id', 'balance_after'])
        .where('outlet_id', '=', outletId)
        .where('created_at', '<=', decidedAt(from.id))
        .orderBy('item_id')
        .orderBy('seq', 'desc')
        .execute();
      const openingOf = new Map(
        before.map((row) => [row.item_id, Number(row.balance_after)]),
      );
      const costs = seesCosts(actor);
      const rows: ConsumptionRow[] = items.map((item) => {
        const m = sums.get(item.id) ?? {};
        const opening = openingOf.get(item.id) ?? 0;
        const closing =
          opening + Object.values(m).reduce((sum, value) => sum + value, 0);
        const received =
          (m.purchase ?? 0) +
          (m.transfer_in ?? 0) +
          (m.production_in ?? 0) +
          (m.opening ?? 0);
        const transferredOut = -(m.transfer_out ?? 0);
        const actual = opening + received - transferredOut - closing;
        const theoretical = -((m.sale ?? 0) + (m.production_out ?? 0));
        const wastage = -(m.wastage ?? 0);
        const unexplained = round3(actual - theoretical - wastage);
        const percent =
          theoretical > 0 ? round2((unexplained / theoretical) * 100) : null;
        return {
          itemId: item.id,
          itemName: item.name,
          category: item.category,
          baseUnit: item.base_unit,
          opening: round3(opening),
          received: round3(received),
          transferredOut: round3(transferredOut),
          closing: round3(closing),
          actual: round3(actual),
          theoretical: round3(theoretical),
          wastage: round3(wastage),
          unexplained,
          unexplainedPercent: percent,
          unexplainedPaise: costs
            ? Math.round(unexplained * Number(item.avg_cost ?? 0))
            : null,
          flagged:
            percent === null
              ? Math.abs(unexplained) > 0
              : Math.abs(percent) > FLAG_PERCENT,
        };
      });
      return {
        from: {
          id: from.id,
          number: from.number,
          at: from.decided_at.toISOString(),
        },
        to: { id: to.id, number: to.number, at: to.decided_at.toISOString() },
        flagAbovePercent: FLAG_PERCENT,
        rows,
        totals: {
          unexplainedPaise: costs
            ? rows.reduce((sum, row) => sum + (row.unexplainedPaise ?? 0), 0)
            : null,
          flagged: rows.filter((row) => row.flagged).length,
        },
      };
    });
  }
}
