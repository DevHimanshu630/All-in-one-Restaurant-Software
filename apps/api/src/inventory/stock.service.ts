import { Injectable } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { shiftDate } from '../common/business-time.js';
import {
  type Paginated,
  paginated,
  toLimitOffset,
} from '../common/pagination.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type { BaseUnit, Database, MovementType } from '../database/types.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import { OutletSettingsService } from '../outlets/outlet-settings.service.js';
import { CatalogService } from './catalog.service.js';
import { seesCosts } from './documents.service.js';
import type {
  BatchesQuery,
  MovementsQuery,
  ReportQuery,
  SetLevelsInput,
  StockQuery,
  UnitOption,
  ValuationQuery,
} from './inventory.schemas.js';
import { LedgerService, trim } from './ledger.service.js';
import {
  displayCost,
  milli,
  qty,
  qtyOrNull,
  toBase,
  valuePaise,
} from './quantity.js';

type Trx = Transaction<Database>;

export interface StockRow {
  itemId: string;
  name: string;
  code: string;
  categoryId: string;
  categoryName: string;
  baseUnit: BaseUnit;
  quantity: number;
  purchaseUnit: UnitOption | null;
  /** The same quantity in the unit the item is bought in. */
  purchaseQuantity: number | null;
  units: UnitOption[];
  minLevel: number | null;
  reorderQuantity: number | null;
  low: boolean;
  trackBatches: boolean;
  trackExpiry: boolean;
  /** Paise per kilogram, litre or piece. Only for people who may see costs. */
  unitCostPaise: number | null;
  valuePaise: number | null;
}
export interface Batch {
  id: string;
  itemId: string;
  itemName: string;
  baseUnit: BaseUnit;
  batchNumber: string;
  receivedOn: string;
  expiryOn: string | null;
  manufacturedOn: string | null;
  quantity: number;
  /** Days until it expires; negative once it has. */
  daysLeft: number | null;
  state: 'ok' | 'expiring' | 'expired';
  valuePaise: number | null;
}
export interface StockDetail extends StockRow {
  batches: Batch[];
  /** Stock that belongs to no batch. */
  looseQuantity: number;
  prices: {
    at: string;
    pricePaise: number;
    unit: string;
    supplierName: string | null;
  }[];
}
export interface Movement {
  id: string;
  at: string;
  businessDate: string;
  itemId: string;
  itemName: string;
  baseUnit: BaseUnit;
  type: MovementType;
  quantity: number;
  balanceAfter: number;
  enteredQuantity: number | null;
  enteredUnit: string | null;
  batchNumber: string | null;
  sourceType: string;
  sourceId: string;
  sourceRef: string | null;
  /** This movement undoes an earlier one. */
  reversal: boolean;
  reason: string | null;
  note: string | null;
  by: string | null;
  unitCostPaise: number | null;
  valuePaise: number | null;
}
export interface Alerts {
  lowStock: {
    itemId: string;
    name: string;
    code: string;
    baseUnit: BaseUnit;
    quantity: number;
    minLevel: number;
    reorderQuantity: number | null;
    since: string;
  }[];
  expiringSoon: number;
  expired: number;
  warningDays: number;
}
export interface Valuation {
  date: string | null;
  method: 'weighted_average';
  rows: {
    outletId: string;
    outletName: string;
    itemId: string;
    name: string;
    code: string;
    categoryId: string;
    categoryName: string;
    baseUnit: BaseUnit;
    quantity: number;
    unitCostPaise: number;
    valuePaise: number;
  }[];
  categories: { categoryId: string; name: string; valuePaise: number }[];
  outlets: { outletId: string; name: string; valuePaise: number }[];
  totalPaise: number;
}

const fieldError = (field: string, message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { field, message },
  ]);
const like = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

/** What is in stock, why it changed, what it is worth and what needs attention. */
@Injectable()
export class StockService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly outletAccess: OutletAccessService,
    private readonly outletSettings: OutletSettingsService,
    private readonly ledger: LedgerService,
    private readonly catalog: CatalogService,
  ) {}

  // --- Stock in hand --------------------------------------------------------

  async stock(
    actor: AuthContext,
    outletId: string,
    query: StockQuery,
  ): Promise<Paginated<StockRow>> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      let base = trx
        .selectFrom('inventory_items as i')
        .leftJoin('stock_balances as b', (join) =>
          join.onRef('b.item_id', '=', 'i.id').on('b.outlet_id', '=', outletId),
        )
        // Items that are switched off still show while the outlet holds some.
        .where((eb) =>
          eb.or([
            eb('i.status', '=', 'active'),
            eb(sql`coalesce(b.quantity, 0)`, '<>', 0),
          ]),
        );
      if (query.search) {
        const text = like(query.search);
        base = base.where((eb) =>
          eb.or([eb('i.name', 'ilike', text), eb('i.code', 'ilike', text)]),
        );
      }
      if (query.categoryId) {
        const categoryId = query.categoryId;
        base = base.where((eb) =>
          eb.or([
            eb('i.category_id', '=', categoryId),
            eb(
              'i.category_id',
              'in',
              eb
                .selectFrom('inventory_categories')
                .select('id')
                .where('parent_id', '=', categoryId),
            ),
          ]),
        );
      }
      if (query.low) {
        base = base.where(
          sql<boolean>`b.min_level is not null and b.quantity <= b.min_level`,
        );
      }
      const total = await base
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .executeTakeFirstOrThrow();
      const column = {
        name: sql`lower(i.name)`,
        code: sql`lower(i.code)`,
        quantity: sql`coalesce(b.quantity, 0)`,
      }[query.sort.field];
      const { limit, offset } = toLimitOffset(query);
      const ids = await base
        .select('i.id')
        .orderBy(column, query.sort.direction)
        .orderBy('i.id')
        .limit(limit)
        .offset(offset)
        .execute();
      const rows = await this.rows(
        trx,
        actor,
        outletId,
        ids.map((row) => row.id),
      );
      return paginated(rows, Number(total.n), query);
    });
  }

  async detail(
    actor: AuthContext,
    outletId: string,
    itemId: string,
  ): Promise<StockDetail> {
    const warningDays = await this.warningDays(actor, outletId);
    return this.tenantDb.run(async (trx) => {
      const [row] = await this.rows(trx, actor, outletId, [itemId]);
      if (!row) throw new ApiException(404, 'NOT_FOUND', 'Item not found.');
      const batches = await this.batchRows(trx, actor, outletId, warningDays, {
        itemId,
        state: 'all',
      });
      const batched = batches.reduce((sum, b) => sum + milli(b.quantity), 0);
      const prices = seesCosts(actor)
        ? await trx
            .selectFrom('inventory_price_history')
            .select(['created_at', 'price_paise', 'unit', 'supplier_name'])
            .where('item_id', '=', itemId)
            .where('outlet_id', '=', outletId)
            .orderBy('created_at', 'desc')
            .limit(10)
            .execute()
        : [];
      return {
        ...row,
        batches,
        looseQuantity: row.trackBatches
          ? (milli(row.quantity) - batched) / 1000
          : 0,
        prices: prices.map((price) => ({
          at: price.created_at.toISOString(),
          pricePaise: Number(price.price_paise),
          unit: price.unit,
          supplierName: price.supplier_name,
        })),
      };
    });
  }

  private async rows(
    trx: Trx,
    actor: AuthContext,
    outletId: string,
    itemIds: string[],
  ): Promise<StockRow[]> {
    if (itemIds.length === 0) return [];
    const items = await trx
      .selectFrom('inventory_items')
      .selectAll()
      .where('id', 'in', itemIds)
      .execute();
    const presented = await this.catalog.present(trx, items);
    const balances = await trx
      .selectFrom('stock_balances')
      .selectAll()
      .where('outlet_id', '=', outletId)
      .where('item_id', 'in', itemIds)
      .execute();
    const costs = seesCosts(actor);
    return itemIds.flatMap((id) => {
      const item = presented.find((i) => i.id === id);
      if (!item) return [];
      const balance = balances.find((b) => b.item_id === id);
      const quantity = balance?.quantity ?? '0';
      const min = balance?.min_level ?? null;
      return [
        {
          itemId: item.id,
          name: item.name,
          code: item.code,
          categoryId: item.categoryId,
          categoryName: item.categoryName,
          baseUnit: item.baseUnit,
          quantity: qty(quantity),
          purchaseUnit: item.purchaseUnit,
          purchaseQuantity: item.purchaseUnit
            ? Math.round((qty(quantity) / item.purchaseUnit.factor) * 1000) /
              1000
            : null,
          units: item.units,
          minLevel: qtyOrNull(min),
          reorderQuantity: qtyOrNull(balance?.reorder_quantity ?? null),
          low: min !== null && milli(quantity) <= milli(min),
          trackBatches: item.trackBatches,
          trackExpiry: item.trackExpiry,
          unitCostPaise: costs
            ? displayCost(balance?.avg_cost ?? '0', item.baseUnit)
            : null,
          valuePaise: costs
            ? Math.max(valuePaise(quantity, balance?.avg_cost ?? '0'), 0)
            : null,
        },
      ];
    });
  }

  // --- Movements ------------------------------------------------------------

  async movements(
    actor: AuthContext,
    outletId: string,
    query: MovementsQuery,
  ): Promise<Paginated<Movement>> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      let base = trx
        .selectFrom('stock_movements as m')
        .where('m.outlet_id', '=', outletId);
      if (query.itemId) base = base.where('m.item_id', '=', query.itemId);
      if (query.type) base = base.where('m.type', '=', query.type);
      if (query.from) base = base.where('m.business_date', '>=', query.from);
      if (query.to) base = base.where('m.business_date', '<=', query.to);
      const total = await base
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .executeTakeFirstOrThrow();
      const { limit, offset } = toLimitOffset(query);
      const rows = await base
        .innerJoin('inventory_items as i', 'i.id', 'm.item_id')
        .leftJoin('inventory_batches as b', 'b.id', 'm.batch_id')
        .leftJoin('users as u', 'u.id', 'm.created_by')
        .selectAll('m')
        .select([
          'i.name as item_name',
          'i.base_unit',
          'b.batch_number',
          'u.name as user_name',
        ])
        .orderBy('m.seq', 'desc')
        .limit(limit)
        .offset(offset)
        .execute();
      const costs = seesCosts(actor);
      return paginated(
        rows.map((row) => ({
          id: row.id,
          at: row.created_at.toISOString(),
          businessDate: row.business_date,
          itemId: row.item_id,
          itemName: row.item_name,
          baseUnit: row.base_unit,
          type: row.type,
          quantity: qty(row.quantity),
          balanceAfter: qty(row.balance_after),
          enteredQuantity: qtyOrNull(row.entered_quantity),
          enteredUnit: row.entered_unit,
          batchNumber: row.batch_number,
          sourceType: row.source_type,
          sourceId: row.source_id,
          sourceRef: row.source_ref,
          reversal: row.reverses_id !== null,
          reason: row.reason,
          note: row.note,
          by: row.user_name,
          unitCostPaise: costs
            ? displayCost(row.unit_cost, row.base_unit)
            : null,
          valuePaise: costs ? Number(row.value_paise) : null,
        })),
        Number(total.n),
        query,
      );
    });
  }

  // --- Minimum levels and alerts -------------------------------------------

  async setLevels(
    actor: AuthContext,
    outletId: string,
    input: SetLevelsInput,
  ): Promise<{ updated: number }> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      let updated = 0;
      for (const [index, level] of input.levels.entries()) {
        const at = `levels.${index}`;
        const item = await this.ledger.item(trx, level.itemId, `${at}.itemId`);
        const unit = await this.ledger.unit(
          trx,
          item,
          level.unit ?? item.base_unit,
          `${at}.unit`,
        );
        const min =
          level.minLevel === null ? null : toBase(level.minLevel, unit.factor);
        const reorder =
          level.reorderQuantity === null || level.reorderQuantity === undefined
            ? null
            : toBase(level.reorderQuantity, unit.factor);
        if (min === null && reorder !== null) {
          throw fieldError(
            `${at}.minLevel`,
            'Enter the minimum level this reorder quantity belongs to.',
          );
        }
        const before = await this.ledger.lock(
          trx,
          actor.tenantId,
          outletId,
          item.id,
        );
        const old = await trx
          .selectFrom('stock_balances')
          .select(['min_level', 'reorder_quantity'])
          .where('outlet_id', '=', outletId)
          .where('item_id', '=', item.id)
          .executeTakeFirstOrThrow();
        const same = (a: string | null, b: string | null) =>
          (a === null) === (b === null) &&
          (a === null || milli(a) === milli(b ?? '0'));
        if (same(old.min_level, min) && same(old.reorder_quantity, reorder)) {
          continue;
        }
        await trx
          .updateTable('stock_balances')
          .set({ min_level: min, reorder_quantity: reorder })
          .where('outlet_id', '=', outletId)
          .where('item_id', '=', item.id)
          .execute();
        await this.ledger.checkLevel(
          trx,
          actor.tenantId,
          outletId,
          item.id,
          before.quantity,
          min,
        );
        const show = (value: string | null) =>
          value === null ? null : `${trim(value)} ${item.base_unit}`;
        await this.ledger.audit(trx, actor, 'inventory.level_changed', {
          outletId,
          itemId: item.id,
          name: item.name,
          from: {
            minLevel: show(old.min_level),
            reorderQuantity: show(old.reorder_quantity),
          },
          to: { minLevel: show(min), reorderQuantity: show(reorder) },
        });
        updated++;
      }
      return { updated };
    });
  }

  async alerts(actor: AuthContext, outletId: string): Promise<Alerts> {
    const warningDays = await this.warningDays(actor, outletId);
    return this.tenantDb.run(async (trx) => {
      const rows = await trx
        .selectFrom('stock_alerts as a')
        .innerJoin('inventory_items as i', 'i.id', 'a.item_id')
        .innerJoin('stock_balances as b', (join) =>
          join
            .onRef('b.item_id', '=', 'a.item_id')
            .onRef('b.outlet_id', '=', 'a.outlet_id'),
        )
        .select([
          'a.item_id',
          'a.opened_at',
          'i.name',
          'i.code',
          'i.base_unit',
          'b.quantity',
          'b.min_level',
          'b.reorder_quantity',
        ])
        .where('a.outlet_id', '=', outletId)
        .where('a.status', '=', 'open')
        .where('i.status', '=', 'active')
        .orderBy(sql`lower(i.name)`)
        .execute();
      const today = await this.ledger.today(trx, outletId);
      const batches = await trx
        .selectFrom('inventory_batches')
        .select((eb) => [
          eb.fn
            .count<string>('id')
            .filterWhere('expiry_on', '<', today)
            .as('expired'),
          eb.fn
            .count<string>('id')
            .filterWhere('expiry_on', '>=', today)
            .filterWhere('expiry_on', '<=', shiftDate(today, warningDays))
            .as('soon'),
        ])
        .where('outlet_id', '=', outletId)
        .where('quantity', '>', '0')
        .where('expiry_on', 'is not', null)
        .executeTakeFirstOrThrow();
      return {
        lowStock: rows.map((row) => ({
          itemId: row.item_id,
          name: row.name,
          code: row.code,
          baseUnit: row.base_unit,
          quantity: qty(row.quantity),
          minLevel: qty(row.min_level ?? '0'),
          reorderQuantity: qtyOrNull(row.reorder_quantity),
          since: row.opened_at.toISOString(),
        })),
        expiringSoon: Number(batches.soon),
        expired: Number(batches.expired),
        warningDays,
      };
    });
  }

  // --- Batches and expiry ---------------------------------------------------

  async batches(
    actor: AuthContext,
    outletId: string,
    query: BatchesQuery,
  ): Promise<Batch[]> {
    const warningDays = await this.warningDays(actor, outletId);
    return this.tenantDb.run((trx) =>
      this.batchRows(trx, actor, outletId, warningDays, query),
    );
  }

  private async batchRows(
    trx: Trx,
    actor: AuthContext,
    outletId: string,
    warningDays: number,
    query: BatchesQuery,
  ): Promise<Batch[]> {
    const today = await this.ledger.today(trx, outletId);
    const until = shiftDate(today, warningDays);
    let base = trx
      .selectFrom('inventory_batches as b')
      .innerJoin('inventory_items as i', 'i.id', 'b.item_id')
      .select([
        'b.id',
        'b.item_id',
        'b.batch_number',
        'b.received_on',
        'b.expiry_on',
        'b.manufactured_on',
        'b.quantity',
        'b.unit_cost',
        'i.name',
        'i.base_unit',
      ])
      .where('b.outlet_id', '=', outletId)
      .where('b.quantity', '>', '0');
    if (query.itemId) base = base.where('b.item_id', '=', query.itemId);
    if (query.state === 'expired') {
      base = base.where('b.expiry_on', '<', today);
    }
    if (query.state === 'expiring') {
      base = base
        .where('b.expiry_on', '>=', today)
        .where('b.expiry_on', '<=', until);
    }
    const rows = await base
      .orderBy(sql`b.expiry_on asc nulls last`)
      .orderBy('b.received_on')
      .orderBy('b.created_at')
      .limit(500)
      .execute();
    const costs = seesCosts(actor);
    return rows.map((row) => {
      const daysLeft = row.expiry_on
        ? Math.round(
            (Date.parse(`${row.expiry_on}T00:00:00Z`) -
              Date.parse(`${today}T00:00:00Z`)) /
              86_400_000,
          )
        : null;
      return {
        id: row.id,
        itemId: row.item_id,
        itemName: row.name,
        baseUnit: row.base_unit,
        batchNumber: row.batch_number,
        receivedOn: row.received_on,
        expiryOn: row.expiry_on,
        manufacturedOn: row.manufactured_on,
        quantity: qty(row.quantity),
        daysLeft,
        state:
          daysLeft === null
            ? 'ok'
            : daysLeft < 0
              ? 'expired'
              : daysLeft <= warningDays
                ? 'expiring'
                : 'ok',
        valuePaise: costs ? valuePaise(row.quantity, row.unit_cost) : null,
      };
    });
  }

  private async warningDays(actor: AuthContext, outletId: string) {
    await this.outletAccess.assert(actor, outletId);
    const { settings } = await this.outletSettings.getSettings(outletId);
    return settings.expiryWarningDays;
  }

  // --- Valuation ------------------------------------------------------------

  /**
   * What the stock is worth, at weighted average cost and without GST. Each
   * movement notes the quantity and average cost it left behind, so the value
   * on any past day is read from the last movement of that day.
   */
  async valuation(
    actor: AuthContext,
    query: ValuationQuery,
  ): Promise<Valuation> {
    return this.tenantDb.run(async (trx) => {
      const outlets = await this.outlets(trx, actor, query.outletId);
      if (outlets.length === 0) return emptyValuation(query.date ?? null);
      const date = query.date ?? null;
      const rows = await sql<{
        outlet_id: string;
        outlet_name: string;
        item_id: string;
        name: string;
        code: string;
        category_id: string;
        category_name: string;
        base_unit: BaseUnit;
        quantity: string;
        unit_cost: string;
      }>`
        select o.id as outlet_id, o.name as outlet_name, i.id as item_id, i.name, i.code,
               c.id as category_id, c.name as category_name, i.base_unit,
               last.balance_after as quantity, last.avg_cost_after as unit_cost
        from (
          select distinct on (m.outlet_id, m.item_id)
                 m.outlet_id, m.item_id, m.balance_after, m.avg_cost_after
          from stock_movements m
          where m.outlet_id in (${sql.join(outlets)})
            and (${date}::date is null or m.business_date <= ${date}::date)
          order by m.outlet_id, m.item_id, m.seq desc
        ) last
        join inventory_items i on i.id = last.item_id
        join inventory_categories c on c.id = i.category_id
        join outlets o on o.id = last.outlet_id
        where last.balance_after > 0
          and (${query.categoryId ?? null}::uuid is null
               or c.id = ${query.categoryId ?? null}::uuid
               or c.parent_id = ${query.categoryId ?? null}::uuid)
        order by lower(o.name), lower(c.name), lower(i.name)
      `.execute(trx);
      const list = rows.rows.map((row) => ({
        outletId: row.outlet_id,
        outletName: row.outlet_name,
        itemId: row.item_id,
        name: row.name,
        code: row.code,
        categoryId: row.category_id,
        categoryName: row.category_name,
        baseUnit: row.base_unit,
        quantity: qty(row.quantity),
        unitCostPaise: displayCost(row.unit_cost, row.base_unit),
        valuePaise: valuePaise(row.quantity, row.unit_cost),
      }));
      const group = <K extends string>(
        key: (row: (typeof list)[number]) => [string, string],
        idName: K,
      ) => {
        const totals = new Map<string, { name: string; valuePaise: number }>();
        for (const row of list) {
          const [id, name] = key(row);
          const entry = totals.get(id) ?? { name, valuePaise: 0 };
          entry.valuePaise += row.valuePaise;
          totals.set(id, entry);
        }
        return [...totals].map(
          ([id, entry]) =>
            ({ [idName]: id, ...entry }) as Record<K, string> & {
              name: string;
              valuePaise: number;
            },
        );
      };
      return {
        date,
        method: 'weighted_average',
        rows: list,
        categories: group((r) => [r.categoryId, r.categoryName], 'categoryId'),
        outlets: group((r) => [r.outletId, r.outletName], 'outletId'),
        totalPaise: list.reduce((sum, row) => sum + row.valuePaise, 0),
      };
    });
  }

  /** The outlets a report covers: the one asked for, or every outlet the person works at. */
  private async outlets(
    trx: Trx,
    actor: AuthContext,
    outletId?: string,
  ): Promise<string[]> {
    if (outletId) {
      await this.outletAccess.assertIn(trx, actor, outletId);
      return [outletId];
    }
    const allowed = await this.outletAccess.outletIds(trx, actor);
    if (allowed !== 'all') return allowed;
    const all = await trx.selectFrom('outlets').select('id').execute();
    return all.map((outlet) => outlet.id);
  }

  // --- Reports --------------------------------------------------------------

  /** Opening, in, out and closing for each item over a period. */
  async stockSummary(actor: AuthContext, query: ReportQuery) {
    return this.tenantDb.run(async (trx) => {
      const outlets = await this.outlets(trx, actor, query.outletId);
      if (outlets.length === 0) return { rows: [], closingValuePaise: null };
      const result = await sql<{
        item_id: string;
        name: string;
        code: string;
        category_name: string;
        base_unit: BaseUnit;
        opening: string;
        inward: string;
        outward: string;
        closing_value: string;
      }>`
        with moved as (
          select m.item_id,
            coalesce(sum(m.quantity) filter (where m.business_date < ${query.from}::date), 0) as opening,
            coalesce(sum(m.quantity) filter (where m.business_date >= ${query.from}::date and m.quantity > 0), 0) as inward,
            coalesce(-sum(m.quantity) filter (where m.business_date >= ${query.from}::date and m.quantity < 0), 0) as outward
          from stock_movements m
          where m.outlet_id in (${sql.join(outlets)}) and m.business_date <= ${query.to}::date
          group by m.item_id
        ), valued as (
          select last.item_id, sum(round(greatest(last.balance_after, 0) * last.avg_cost_after)) as closing_value
          from (
            select distinct on (m.outlet_id, m.item_id) m.item_id, m.balance_after, m.avg_cost_after
            from stock_movements m
            where m.outlet_id in (${sql.join(outlets)}) and m.business_date <= ${query.to}::date
            order by m.outlet_id, m.item_id, m.seq desc
          ) last
          group by last.item_id
        )
        select i.id as item_id, i.name, i.code, c.name as category_name, i.base_unit,
               moved.opening, moved.inward, moved.outward, coalesce(valued.closing_value, 0) as closing_value
        from moved
        join inventory_items i on i.id = moved.item_id
        join inventory_categories c on c.id = i.category_id
        left join valued on valued.item_id = moved.item_id
        where (${query.itemId ?? null}::uuid is null or i.id = ${query.itemId ?? null}::uuid)
          and (${query.categoryId ?? null}::uuid is null
               or c.id = ${query.categoryId ?? null}::uuid
               or c.parent_id = ${query.categoryId ?? null}::uuid)
        order by lower(c.name), lower(i.name)
      `.execute(trx);
      const costs = seesCosts(actor);
      const rows = result.rows.map((row) => ({
        itemId: row.item_id,
        name: row.name,
        code: row.code,
        categoryName: row.category_name,
        baseUnit: row.base_unit,
        opening: qty(row.opening),
        inward: qty(row.inward),
        outward: qty(row.outward),
        closing:
          (milli(row.opening) + milli(row.inward) - milli(row.outward)) / 1000,
        closingValuePaise: costs ? Number(row.closing_value) : null,
      }));
      return {
        rows,
        closingValuePaise: costs
          ? rows.reduce((sum, row) => sum + (row.closingValuePaise ?? 0), 0)
          : null,
      };
    });
  }

  /** How much of each item moved, by kind of movement. */
  async movementSummary(actor: AuthContext, query: ReportQuery) {
    return this.tenantDb.run(async (trx) => {
      const outlets = await this.outlets(trx, actor, query.outletId);
      if (outlets.length === 0) return { rows: [], types: [] };
      const result = await this.filtered(
        trx
          .selectFrom('stock_movements as m')
          .innerJoin('inventory_items as i', 'i.id', 'm.item_id')
          .innerJoin('inventory_categories as c', 'c.id', 'i.category_id')
          .where('m.outlet_id', 'in', outlets)
          .where('m.business_date', '>=', query.from)
          .where('m.business_date', '<=', query.to),
        query,
      )
        .select((eb) => [
          'm.type',
          'm.item_id',
          'i.name',
          'i.code',
          'i.base_unit',
          eb.fn.sum<string>('m.quantity').as('quantity'),
          eb.fn.sum<string>('m.value_paise').as('value'),
          eb.fn.countAll<string>().as('movements'),
        ])
        .groupBy(['m.type', 'm.item_id', 'i.name', 'i.code', 'i.base_unit'])
        .orderBy('m.type')
        .orderBy(sql`lower(i.name)`)
        .execute();
      const costs = seesCosts(actor);
      const rows = result.map((row) => ({
        type: row.type,
        itemId: row.item_id,
        name: row.name,
        code: row.code,
        baseUnit: row.base_unit,
        quantity: qty(row.quantity),
        movements: Number(row.movements),
        valuePaise: costs ? Number(row.value) : null,
      }));
      const types = [...new Set(rows.map((row) => row.type))].map((type) => {
        const ofType = rows.filter((row) => row.type === type);
        return {
          type,
          items: ofType.length,
          movements: ofType.reduce((sum, row) => sum + row.movements, 0),
          valuePaise: costs
            ? ofType.reduce((sum, row) => sum + (row.valuePaise ?? 0), 0)
            : null,
        };
      });
      return { rows, types };
    });
  }

  /** What was thrown away and why. Entries that were taken back are left out. */
  async wastageSummary(actor: AuthContext, query: ReportQuery) {
    return this.tenantDb.run(async (trx) => {
      const outlets = await this.outlets(trx, actor, query.outletId);
      if (outlets.length === 0) {
        return { rows: [], reasons: [], totalPaise: null };
      }
      const result = await this.filtered(
        trx
          .selectFrom('stock_entries as e')
          .innerJoin('inventory_items as i', 'i.id', 'e.item_id')
          .innerJoin('inventory_categories as c', 'c.id', 'i.category_id')
          .innerJoin('outlets as o', 'o.id', 'e.outlet_id')
          .where('e.kind', '=', 'wastage')
          .where('e.status', '=', 'posted')
          .where('e.outlet_id', 'in', outlets)
          .where(
            sql`(e.created_at at time zone o.timezone)::date`,
            '>=',
            query.from,
          )
          .where(
            sql`(e.created_at at time zone o.timezone)::date`,
            '<=',
            query.to,
          ),
        query,
      )
        .select((eb) => [
          'e.reason',
          'e.item_id',
          'i.name',
          'i.code',
          'i.base_unit',
          eb.fn.sum<string>('e.quantity').as('quantity'),
          eb.fn.sum<string>('e.value_paise').as('value'),
          eb.fn.countAll<string>().as('entries'),
        ])
        .groupBy(['e.reason', 'e.item_id', 'i.name', 'i.code', 'i.base_unit'])
        .orderBy('e.reason')
        .orderBy(sql`lower(i.name)`)
        .execute();
      const costs = seesCosts(actor);
      const rows = result.map((row) => ({
        reason: row.reason,
        itemId: row.item_id,
        name: row.name,
        code: row.code,
        baseUnit: row.base_unit,
        quantity: Math.abs(qty(row.quantity)),
        entries: Number(row.entries),
        valuePaise: costs ? Math.abs(Number(row.value)) : null,
      }));
      const reasons = [...new Set(rows.map((row) => row.reason))].map(
        (reason) => {
          const ofReason = rows.filter((row) => row.reason === reason);
          return {
            reason,
            entries: ofReason.reduce((sum, row) => sum + row.entries, 0),
            valuePaise: costs
              ? ofReason.reduce((sum, row) => sum + (row.valuePaise ?? 0), 0)
              : null,
          };
        },
      );
      return {
        rows,
        reasons,
        totalPaise: costs
          ? rows.reduce((sum, row) => sum + (row.valuePaise ?? 0), 0)
          : null,
      };
    });
  }

  /** The differences found by approved stock counts. */
  async varianceReport(actor: AuthContext, query: ReportQuery) {
    return this.tenantDb.run(async (trx) => {
      const outlets = await this.outlets(trx, actor, query.outletId);
      if (outlets.length === 0) return { rows: [], totalPaise: null };
      const result = await this.filtered(
        trx
          .selectFrom('stock_count_lines as l')
          .innerJoin('stock_counts as k', 'k.id', 'l.count_id')
          .innerJoin('inventory_items as i', 'i.id', 'l.item_id')
          .innerJoin('inventory_categories as c', 'c.id', 'i.category_id')
          .innerJoin('outlets as o', 'o.id', 'k.outlet_id')
          .where('k.status', '=', 'approved')
          .where('k.outlet_id', 'in', outlets)
          .where('l.counted_quantity', 'is not', null)
          .where(sql<boolean>`l.counted_quantity <> l.system_quantity`)
          .where(
            sql`(k.decided_at at time zone o.timezone)::date`,
            '>=',
            query.from,
          )
          .where(
            sql`(k.decided_at at time zone o.timezone)::date`,
            '<=',
            query.to,
          ),
        query,
      )
        .select([
          'k.number',
          'k.decided_at',
          'o.name as outlet_name',
          'l.item_id',
          'i.name',
          'i.code',
          'i.base_unit',
          'l.system_quantity',
          'l.counted_quantity',
          'l.unit_cost',
        ])
        .orderBy('k.decided_at', 'desc')
        .orderBy(sql`lower(i.name)`)
        .limit(2000)
        .execute();
      const costs = seesCosts(actor);
      const rows = result.map((row) => {
        const variance =
          (milli(row.counted_quantity ?? '0') -
            milli(row.system_quantity ?? '0')) /
          1000;
        return {
          countNumber: row.number,
          approvedAt: row.decided_at?.toISOString() ?? null,
          outletName: row.outlet_name,
          itemId: row.item_id,
          name: row.name,
          code: row.code,
          baseUnit: row.base_unit,
          systemQuantity: qty(row.system_quantity ?? '0'),
          countedQuantity: qty(row.counted_quantity ?? '0'),
          variance,
          valuePaise: costs
            ? valuePaise(variance.toFixed(3), row.unit_cost ?? '0')
            : null,
        };
      });
      return {
        rows,
        totalPaise: costs
          ? rows.reduce((sum, row) => sum + (row.valuePaise ?? 0), 0)
          : null,
      };
    });
  }

  /** The item and category filters shared by the reports. */
  private filtered<
    Q extends {
      where(expression: ReturnType<typeof sql<boolean>>): Q;
    },
  >(base: Q, query: ReportQuery): Q {
    let result = base;
    if (query.itemId) {
      result = result.where(sql<boolean>`i.id = ${query.itemId}::uuid`);
    }
    if (query.categoryId) {
      result = result.where(
        sql<boolean>`(c.id = ${query.categoryId}::uuid or c.parent_id = ${query.categoryId}::uuid)`,
      );
    }
    return result;
  }
}

const emptyValuation = (date: string | null): Valuation => ({
  date,
  method: 'weighted_average',
  rows: [],
  categories: [],
  outlets: [],
  totalPaise: 0,
});
