import { Injectable } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import {
  type Paginated,
  paginated,
  toLimitOffset,
} from '../common/pagination.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type {
  BaseUnit,
  Database,
  StockCountStatus,
} from '../database/types.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import { seesCosts } from './documents.service.js';
import { CatalogService } from './catalog.service.js';
import type {
  CountLinesInput,
  CreateCountInput,
  PageQuery,
  UnitOption,
} from './inventory.schemas.js';
import { LedgerService } from './ledger.service.js';
import { add, milli, negate, qty, qtyOrNull, valuePaise } from './quantity.js';

type Trx = Transaction<Database>;

export interface CountLine {
  itemId: string;
  itemName: string;
  itemCode: string;
  categoryName: string;
  baseUnit: BaseUnit;
  /** The units the count of this item can be entered in. */
  units: UnitOption[];
  /** The unit to offer: the one last used, else the item's usual unit. */
  unit: string;
  /** What was counted, in the base unit. `null` until someone counts it. */
  countedQuantity: number | null;
  enteredQuantity: number | null;
  enteredUnit: string | null;
  /** Hidden from the person counting until the count is approved. */
  systemQuantity: number | null;
  variance: number | null;
  varianceValuePaise: number | null;
}
export interface StockCount {
  id: string;
  outletId: string;
  number: number;
  status: StockCountStatus;
  categoryId: string | null;
  categoryName: string | null;
  note: string | null;
  itemCount: number;
  countedCount: number;
  startedAt: string;
  startedBy: string | null;
  submittedAt: string | null;
  submittedBy: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionComment: string | null;
  /** Whether system quantities and differences are included for this person. */
  showsSystem: boolean;
  varianceValuePaise: number | null;
  lines?: CountLine[];
}

const OPEN: StockCountStatus[] = ['draft', 'in_progress'];
const notFound = () => new ApiException(404, 'NOT_FOUND', 'Count not found.');
const wrongStatus = (message: string) =>
  new ApiException(409, 'COUNT_STATUS', message);
const iso = (value: Date | null) => (value ? value.toISOString() : null);

/**
 * Physical stock counts. Counting changes nothing; stock changes only when a
 * manager approves the count, by the difference found for each item.
 */
@Injectable()
export class CountsService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly outletAccess: OutletAccessService,
    private readonly ledger: LedgerService,
    private readonly catalog: CatalogService,
  ) {}

  async list(
    actor: AuthContext,
    outletId: string,
    query: PageQuery,
  ): Promise<Paginated<StockCount>> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const base = trx
        .selectFrom('stock_counts')
        .where('outlet_id', '=', outletId)
        .where('status', '<>', 'discarded');
      const total = await base
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .executeTakeFirstOrThrow();
      const { limit, offset } = toLimitOffset(query);
      const ids = await base
        .select('id')
        .orderBy('number', 'desc')
        .limit(limit)
        .offset(offset)
        .execute();
      const data: StockCount[] = [];
      for (const { id } of ids)
        data.push(await this.read(trx, actor, id, false));
      return paginated(data, Number(total.n), query);
    });
  }

  async get(actor: AuthContext, countId: string): Promise<StockCount> {
    return this.tenantDb.run(async (trx) => {
      const count = await this.read(trx, actor, countId);
      await this.outletAccess.assertIn(trx, actor, count.outletId);
      return count;
    });
  }

  async start(
    actor: AuthContext,
    outletId: string,
    input: CreateCountInput,
  ): Promise<StockCount> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const open = await trx
        .selectFrom('stock_counts')
        .select(['id', 'number'])
        .where('outlet_id', '=', outletId)
        .where('status', 'in', ['draft', 'in_progress', 'submitted'])
        .executeTakeFirst();
      if (open) {
        throw new ApiException(
          409,
          'COUNT_OPEN',
          `Count ${open.number} is still open at this outlet. Finish or discard it first.`,
        );
      }
      let items = trx
        .selectFrom('inventory_items')
        .select('id')
        .where('status', '=', 'active');
      if (input.categoryId) {
        const categoryId = input.categoryId;
        const category = await trx
          .selectFrom('inventory_categories')
          .select('id')
          .where('id', '=', categoryId)
          .executeTakeFirst();
        if (!category) {
          throw new ApiException(
            400,
            'VALIDATION_FAILED',
            'Request validation failed',
            [{ field: 'categoryId', message: 'This category does not exist.' }],
          );
        }
        items = items.where((eb) =>
          eb.or([
            eb('category_id', '=', categoryId),
            eb(
              'category_id',
              'in',
              eb
                .selectFrom('inventory_categories')
                .select('id')
                .where('parent_id', '=', categoryId),
            ),
          ]),
        );
      }
      const rows = await items.execute();
      if (rows.length === 0) {
        throw new ApiException(
          409,
          'COUNT_EMPTY',
          'There are no items to count here yet.',
        );
      }
      const number = await this.ledger.nextNumber(
        trx,
        actor.tenantId,
        outletId,
        'count',
      );
      const count = await trx
        .insertInto('stock_counts')
        .values({
          tenant_id: actor.tenantId,
          outlet_id: outletId,
          number,
          category_id: input.categoryId ?? null,
          note: input.note ?? null,
          started_by: actor.userId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await trx
        .insertInto('stock_count_lines')
        .values(
          rows.map((row) => ({
            tenant_id: actor.tenantId,
            count_id: count.id,
            item_id: row.id,
          })),
        )
        .execute();
      await this.ledger.audit(trx, actor, 'inventory.count_started', {
        outletId,
        countId: count.id,
        number,
        items: rows.length,
      });
      return this.read(trx, actor, count.id);
    });
  }

  /** Saves what has been counted so far. Can be called as often as needed. */
  async saveLines(
    actor: AuthContext,
    countId: string,
    input: CountLinesInput,
  ): Promise<StockCount> {
    return this.tenantDb.run(async (trx) => {
      const count = await this.locked(trx, actor, countId);
      if (!OPEN.includes(count.status)) {
        throw wrongStatus('This count is submitted and can no longer change.');
      }
      for (const [index, line] of input.lines.entries()) {
        const exists = await trx
          .selectFrom('stock_count_lines')
          .select('id')
          .where('count_id', '=', countId)
          .where('item_id', '=', line.itemId)
          .executeTakeFirst();
        if (!exists) {
          throw new ApiException(
            400,
            'VALIDATION_FAILED',
            'Request validation failed',
            [
              {
                field: `lines.${index}.itemId`,
                message: 'This item is not part of the count.',
              },
            ],
          );
        }
        let values: {
          counted_quantity: string | null;
          entered_quantity: string | null;
          entered_unit: string | null;
        } = {
          counted_quantity: null,
          entered_quantity: null,
          entered_unit: null,
        };
        if (line.quantity !== null) {
          const item = await this.ledger.item(trx, line.itemId);
          const measured = await this.ledger.measure(
            trx,
            item,
            line.quantity,
            line.unit ?? item.base_unit,
            `lines.${index}.quantity`,
          );
          values = {
            counted_quantity: measured.base,
            entered_quantity: measured.entered.quantity,
            entered_unit: measured.entered.unit,
          };
        }
        await trx
          .updateTable('stock_count_lines')
          .set({ ...values, updated_by: actor.userId, updated_at: sql`now()` })
          .where('id', '=', exists.id)
          .execute();
      }
      if (count.status === 'draft') {
        await trx
          .updateTable('stock_counts')
          .set({ status: 'in_progress' })
          .where('id', '=', countId)
          .execute();
      }
      return this.read(trx, actor, countId);
    });
  }

  /** Closes the count for changes and notes what the system held at that moment. */
  async submit(actor: AuthContext, countId: string): Promise<StockCount> {
    return this.tenantDb.run(async (trx) => {
      const count = await this.locked(trx, actor, countId);
      if (!OPEN.includes(count.status)) {
        throw wrongStatus('This count is already submitted.');
      }
      const lines = await trx
        .selectFrom('stock_count_lines')
        .select(['id', 'item_id', 'counted_quantity'])
        .where('count_id', '=', countId)
        .execute();
      if (!lines.some((line) => line.counted_quantity !== null)) {
        throw new ApiException(
          409,
          'COUNT_EMPTY',
          'Nothing has been counted yet.',
        );
      }
      for (const line of lines) {
        const balance = await trx
          .selectFrom('stock_balances')
          .select(['quantity', 'avg_cost'])
          .where('outlet_id', '=', count.outlet_id)
          .where('item_id', '=', line.item_id)
          .executeTakeFirst();
        await trx
          .updateTable('stock_count_lines')
          .set({
            system_quantity: balance?.quantity ?? '0',
            unit_cost: balance?.avg_cost ?? '0',
          })
          .where('id', '=', line.id)
          .execute();
      }
      await trx
        .updateTable('stock_counts')
        .set({
          status: 'submitted',
          submitted_by: actor.userId,
          submitted_at: sql`now()`,
        })
        .where('id', '=', countId)
        .execute();
      await this.ledger.audit(trx, actor, 'inventory.count_submitted', {
        outletId: count.outlet_id,
        countId,
        number: count.number,
        counted: lines.filter((l) => l.counted_quantity !== null).length,
        notCounted: lines.filter((l) => l.counted_quantity === null).length,
      });
      return this.read(trx, actor, countId);
    });
  }

  /**
   * Makes the stock match the count: one movement for each item whose count
   * differs from what the system held when the count was submitted. Stock
   * that moved after that moment (a sale, a delivery) stays counted on top.
   */
  async approve(
    actor: AuthContext,
    countId: string,
    comment: string | null,
  ): Promise<StockCount> {
    return this.tenantDb.run(async (trx) => {
      const count = await this.locked(trx, actor, countId);
      if (count.status !== 'submitted') {
        throw wrongStatus(
          count.status === 'approved'
            ? 'This count is already approved.'
            : 'Only a submitted count can be approved.',
        );
      }
      const lines = await trx
        .selectFrom('stock_count_lines')
        .selectAll()
        .where('count_id', '=', countId)
        .where('counted_quantity', 'is not', null)
        .orderBy('item_id')
        .execute();
      let changed = 0;
      let value = 0;
      for (const line of lines) {
        const difference = add(
          line.counted_quantity ?? '0',
          negate(line.system_quantity ?? '0'),
        );
        if (milli(difference) === 0) continue;
        const movements = await this.ledger.post(trx, actor, {
          outletId: count.outlet_id,
          itemId: line.item_id,
          type: 'count',
          quantity: difference,
          source: {
            type: 'count',
            id: countId,
            lineId: line.id,
            ref: `Count ${count.number}`,
          },
          reason: 'Stock count',
          // The shelves are the truth, even when the system thought less was there.
          allowNegative: true,
        });
        changed++;
        value += movements.reduce((sum, m) => sum + Number(m.value_paise), 0);
      }
      await trx
        .updateTable('stock_counts')
        .set({
          status: 'approved',
          decided_by: actor.userId,
          decided_at: sql`now()`,
          decision_comment: comment,
        })
        .where('id', '=', countId)
        .execute();
      await this.ledger.audit(trx, actor, 'inventory.count_approved', {
        outletId: count.outlet_id,
        countId,
        number: count.number,
        itemsChanged: changed,
        valuePaise: value,
        comment,
      });
      return this.read(trx, actor, countId);
    });
  }

  async reject(
    actor: AuthContext,
    countId: string,
    comment: string,
  ): Promise<StockCount> {
    return this.tenantDb.run(async (trx) => {
      const count = await this.locked(trx, actor, countId);
      if (count.status !== 'submitted') {
        throw wrongStatus('Only a submitted count can be rejected.');
      }
      await trx
        .updateTable('stock_counts')
        .set({
          status: 'rejected',
          decided_by: actor.userId,
          decided_at: sql`now()`,
          decision_comment: comment,
        })
        .where('id', '=', countId)
        .execute();
      await this.ledger.audit(trx, actor, 'inventory.count_rejected', {
        outletId: count.outlet_id,
        countId,
        number: count.number,
        comment,
      });
      return this.read(trx, actor, countId);
    });
  }

  /** Opens a rejected count again so it can be counted again. */
  async recount(actor: AuthContext, countId: string): Promise<StockCount> {
    return this.tenantDb.run(async (trx) => {
      const count = await this.locked(trx, actor, countId);
      if (count.status !== 'rejected') {
        throw wrongStatus('Only a rejected count can be counted again.');
      }
      const open = await trx
        .selectFrom('stock_counts')
        .select('number')
        .where('outlet_id', '=', count.outlet_id)
        .where('status', 'in', ['draft', 'in_progress', 'submitted'])
        .executeTakeFirst();
      if (open) {
        throw new ApiException(
          409,
          'COUNT_OPEN',
          `Count ${open.number} is still open at this outlet. Finish or discard it first.`,
        );
      }
      await trx
        .updateTable('stock_count_lines')
        .set({ system_quantity: null, unit_cost: null })
        .where('count_id', '=', countId)
        .execute();
      await trx
        .updateTable('stock_counts')
        .set({
          status: 'in_progress',
          submitted_by: null,
          submitted_at: null,
        })
        .where('id', '=', countId)
        .execute();
      await this.ledger.audit(trx, actor, 'inventory.count_reopened', {
        outletId: count.outlet_id,
        countId,
        number: count.number,
      });
      return this.read(trx, actor, countId);
    });
  }

  async discard(actor: AuthContext, countId: string): Promise<void> {
    await this.tenantDb.run(async (trx) => {
      const count = await this.locked(trx, actor, countId);
      if (!OPEN.includes(count.status)) {
        throw wrongStatus('A submitted count cannot be discarded.');
      }
      await trx
        .updateTable('stock_counts')
        .set({ status: 'discarded' })
        .where('id', '=', countId)
        .execute();
      await this.ledger.audit(trx, actor, 'inventory.count_discarded', {
        outletId: count.outlet_id,
        countId,
        number: count.number,
      });
    });
  }

  private async locked(trx: Trx, actor: AuthContext, countId: string) {
    const count = await trx
      .selectFrom('stock_counts')
      .selectAll()
      .where('id', '=', countId)
      .forUpdate()
      .executeTakeFirst();
    if (!count || count.status === 'discarded') throw notFound();
    await this.outletAccess.assertIn(trx, actor, count.outlet_id);
    return count;
  }

  private async read(
    trx: Trx,
    actor: AuthContext,
    countId: string,
    withLines = true,
  ): Promise<StockCount> {
    const row = await trx
      .selectFrom('stock_counts as c')
      .leftJoin('inventory_categories as g', 'g.id', 'c.category_id')
      .leftJoin('users as s', 's.id', 'c.started_by')
      .leftJoin('users as u', 'u.id', 'c.submitted_by')
      .leftJoin('users as d', 'd.id', 'c.decided_by')
      .selectAll('c')
      .select([
        'g.name as category_name',
        's.name as started_name',
        'u.name as submitted_name',
        'd.name as decided_name',
      ])
      .where('c.id', '=', countId)
      .executeTakeFirst();
    if (!row || row.status === 'discarded') throw notFound();
    // The person counting must not be led by what the system expects.
    const showsSystem =
      row.status === 'approved' ||
      (row.status !== 'draft' &&
        row.status !== 'in_progress' &&
        actor.permissions.includes('inventory.reconcile'));
    const costs = showsSystem && seesCosts(actor);
    const rows = await trx
      .selectFrom('stock_count_lines as l')
      .innerJoin('inventory_items as i', 'i.id', 'l.item_id')
      .innerJoin('inventory_categories as g', 'g.id', 'i.category_id')
      .select([
        'l.item_id',
        'l.counted_quantity',
        'l.entered_quantity',
        'l.entered_unit',
        'l.system_quantity',
        'l.unit_cost',
        'i.name',
        'i.code',
        'i.base_unit',
        'g.name as category_name',
      ])
      .where('l.count_id', '=', countId)
      .orderBy(sql`lower(g.name)`)
      .orderBy(sql`lower(i.name)`)
      .execute();
    const items = withLines
      ? await this.catalog.present(
          trx,
          await trx
            .selectFrom('inventory_items')
            .selectAll()
            .where(
              'id',
              'in',
              rows.map((line) => line.item_id),
            )
            .execute(),
        )
      : [];
    const unitsOf = new Map(items.map((item) => [item.id, item]));
    let total = 0;
    const lines: CountLine[] = rows.map((line) => {
      const item = unitsOf.get(line.item_id);
      const units = item?.units ?? [];
      const variance =
        showsSystem &&
        line.counted_quantity !== null &&
        line.system_quantity !== null
          ? add(line.counted_quantity, negate(line.system_quantity))
          : null;
      const value =
        costs && variance !== null
          ? valuePaise(variance, line.unit_cost ?? '0')
          : null;
      total += value ?? 0;
      return {
        itemId: line.item_id,
        itemName: line.name,
        itemCode: line.code,
        categoryName: line.category_name,
        baseUnit: line.base_unit,
        units,
        unit:
          units.find((unit) => unit.label === line.entered_unit)?.value ??
          item?.purchaseUnit?.value ??
          line.base_unit,
        countedQuantity: qtyOrNull(line.counted_quantity),
        enteredQuantity: qtyOrNull(line.entered_quantity),
        enteredUnit: line.entered_unit,
        systemQuantity: showsSystem ? qtyOrNull(line.system_quantity) : null,
        variance: variance === null ? null : qty(variance),
        varianceValuePaise: value,
      };
    });
    return {
      id: row.id,
      outletId: row.outlet_id,
      number: row.number,
      status: row.status,
      categoryId: row.category_id,
      categoryName: row.category_name,
      note: row.note,
      itemCount: lines.length,
      countedCount: lines.filter((l) => l.countedQuantity !== null).length,
      startedAt: row.created_at.toISOString(),
      startedBy: row.started_name,
      submittedAt: iso(row.submitted_at),
      submittedBy: row.submitted_name,
      decidedAt: iso(row.decided_at),
      decidedBy: row.decided_name,
      decisionComment: row.decision_comment,
      showsSystem,
      varianceValuePaise: costs ? total : null,
      lines: withLines ? lines : undefined,
    };
  }
}
