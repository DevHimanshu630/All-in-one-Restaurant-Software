import { Injectable } from '@nestjs/common';
import { type Selectable, sql, type Transaction } from 'kysely';
import { ApiException } from '../common/api-error.js';
import { businessDate } from '../common/business-time.js';
import type {
  Database,
  InventoryBatchesTable,
  InventoryItemsTable,
  InventoryPackUnitsTable,
  MovementType,
  StockMovementsTable,
} from '../database/types.js';
import { RequestContext } from '../logging/request-context.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import { fromMilli, milli, negate, standardUnit, toBase } from './quantity.js';

type Trx = Transaction<Database>;
export type ItemRow = Selectable<InventoryItemsTable>;
export type MovementRow = Selectable<StockMovementsTable>;
type BatchRow = Selectable<InventoryBatchesTable>;
type PackRow = Selectable<InventoryPackUnitsTable>;

/** Who is changing the stock. `userId` is empty for work done by the software itself. */
export interface Actor {
  tenantId: string;
  userId: string | null;
}

export interface NewBatch {
  batchNumber?: string | null;
  expiryOn?: string | null;
  manufacturedOn?: string | null;
}

export interface PostInput {
  outletId: string;
  itemId: string;
  type: MovementType;
  /** In the base unit. Positive adds stock, negative removes it. */
  quantity: string;
  /** Paise per base unit, for stock that comes in with a known cost. */
  unitCost?: string;
  /** The batch to add to or take from. */
  batchId?: string | null;
  /** The batch this incoming stock starts or joins, by its number. */
  newBatch?: NewBatch;
  source: {
    type: string;
    id: string;
    lineId?: string | null;
    /** The document as people know it: "Purchase 12". */
    ref?: string | null;
  };
  reversesId?: string;
  entered?: { quantity: string; unit: string; packUnitId: string | null };
  reason?: string | null;
  note?: string | null;
  /** Sales are never stopped by what the stock screen says. */
  allowNegative?: boolean;
  /** Do not pick expired batches when none was chosen. */
  skipExpired?: boolean;
  /** Field name used in validation errors. */
  field?: string;
}

export interface ResolvedUnit {
  label: string;
  factor: string;
  packUnitId: string | null;
}

const fieldError = (field: string, message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { field, message },
  ]);

/**
 * The stock ledger. Every module that changes stock calls `post`, inside its
 * own transaction; nothing else writes `stock_movements` or `stock_balances`.
 */
@Injectable()
export class LedgerService {
  private readonly days = new WeakMap<Trx, Map<string, string>>();

  constructor(private readonly realtime: RealtimeService) {}

  /** The outlet's business date now. */
  async today(trx: Trx, outletId: string): Promise<string> {
    let known = this.days.get(trx);
    if (!known) this.days.set(trx, (known = new Map()));
    const cached = known.get(outletId);
    if (cached) return cached;
    const outlet = await trx
      .selectFrom('outlets')
      .select(['timezone', 'business_day_start'])
      .where('id', '=', outletId)
      .executeTakeFirstOrThrow();
    const day = businessDate(
      new Date(),
      outlet.timezone,
      outlet.business_day_start,
    );
    known.set(outletId, day);
    return day;
  }

  async item(trx: Trx, itemId: string, field = 'itemId'): Promise<ItemRow> {
    const item = await trx
      .selectFrom('inventory_items')
      .selectAll()
      .where('id', '=', itemId)
      .executeTakeFirst();
    if (!item) throw fieldError(field, 'This item does not exist.');
    return item;
  }

  /** An item that can still be received, counted and moved. */
  async activeItem(trx: Trx, itemId: string, field = 'itemId') {
    const item = await this.item(trx, itemId, field);
    if (item.status !== 'active') {
      throw fieldError(field, `${item.name} is switched off.`);
    }
    return item;
  }

  /**
   * What a unit means for an item: a standard unit of the item's own kind
   * (kg for an item kept in grams) or one of the item's packs.
   */
  async unit(
    trx: Trx,
    item: ItemRow,
    unit: string,
    field = 'unit',
  ): Promise<ResolvedUnit> {
    const standard = standardUnit(unit);
    if (standard) {
      if (standard.base !== item.base_unit) {
        throw fieldError(
          field,
          `${item.name} is kept in ${item.base_unit}, so it cannot be measured in ${standard.label}.`,
        );
      }
      return {
        label: standard.label,
        factor: String(standard.factor),
        packUnitId: null,
      };
    }
    // A pack by its id, or by its name as it is written in an import file.
    const packs = trx
      .selectFrom('inventory_pack_units')
      .selectAll()
      .where('item_id', '=', item.id);
    const pack: PackRow | undefined = /^[0-9a-f-]{36}$/i.test(unit)
      ? await packs.where('id', '=', unit).executeTakeFirst()
      : await packs
          .where(sql`lower(name)`, '=', unit.trim().toLowerCase())
          .executeTakeFirst();
    if (!pack) throw fieldError(field, 'Choose a unit of this item.');
    if (pack.status !== 'active') {
      throw fieldError(field, `The pack "${pack.name}" is switched off.`);
    }
    return { label: pack.name, factor: pack.factor, packUnitId: pack.id };
  }

  /** An entered quantity and unit, as the base quantity and what to remember of the entry. */
  async measure(
    trx: Trx,
    item: ItemRow,
    quantity: number,
    unit: string,
    field = 'quantity',
  ) {
    const resolved = await this.unit(
      trx,
      item,
      unit,
      field.replace(/quantity$/, 'unit'),
    );
    const base = toBase(quantity, resolved.factor);
    if (milli(base) === 0 && quantity !== 0) {
      throw fieldError(field, 'This quantity is too small to record.');
    }
    return {
      base,
      factor: resolved.factor,
      entered: {
        quantity: fromMilli(milli(quantity)),
        unit: resolved.label,
        packUnitId: resolved.packUnitId,
      },
    };
  }

  /** The next number of a kind of document at an outlet. */
  async nextNumber(
    trx: Trx,
    tenantId: string,
    outletId: string,
    kind: string,
  ): Promise<number> {
    const row = await trx
      .insertInto('inventory_sequences')
      .values({
        tenant_id: tenantId,
        outlet_id: outletId,
        kind,
        last_number: 1,
      })
      .onConflict((oc) =>
        oc.columns(['outlet_id', 'kind']).doUpdateSet({
          last_number: sql<number>`inventory_sequences.last_number + 1`,
        }),
      )
      .returning('last_number')
      .executeTakeFirstOrThrow();
    return row.last_number;
  }

  /** Stock in hand, locking the row until the transaction ends. */
  async lock(trx: Trx, tenantId: string, outletId: string, itemId: string) {
    return trx
      .insertInto('stock_balances')
      .values({ tenant_id: tenantId, outlet_id: outletId, item_id: itemId })
      .onConflict((oc) =>
        oc
          .columns(['outlet_id', 'item_id'])
          .doUpdateSet({ updated_at: sql`now()` }),
      )
      .returning(['quantity', 'avg_cost', 'min_level'])
      .executeTakeFirstOrThrow();
  }

  /**
   * Records a change of stock and returns the movements it made: one, or one
   * per batch when the quantity was taken from several batches.
   */
  async post(
    trx: Trx,
    actor: Actor,
    input: PostInput,
    known?: ItemRow,
  ): Promise<MovementRow[]> {
    const item = known ?? (await this.item(trx, input.itemId));
    const amount = milli(input.quantity);
    if (amount === 0) throw new Error('A stock movement needs a quantity.');
    const before = await this.lock(
      trx,
      actor.tenantId,
      input.outletId,
      item.id,
    );
    if (amount < 0 && !input.allowNegative) {
      const available = milli(before.quantity);
      if (available + amount < 0) {
        throw new ApiException(
          409,
          'INSUFFICIENT_STOCK',
          `Only ${trim(fromMilli(Math.max(available, 0)))} ${item.base_unit} of ${item.name} is in stock.`,
          [
            {
              field: input.field ?? 'quantity',
              message: `Only ${trim(fromMilli(Math.max(available, 0)))} ${item.base_unit} is in stock.`,
            },
          ],
        );
      }
    }
    const day = await this.today(trx, input.outletId);
    const parts = item.track_batches
      ? await this.batches(trx, actor, item, input, day, milli(before.quantity))
      : [{ batchId: null as string | null, quantity: input.quantity }];

    const made: MovementRow[] = [];
    let after = before;
    for (const part of parts) {
      // Stock that comes in at a known cost moves the average. So does undoing
      // such a movement: it leaves at the cost it came in at.
      const cost =
        input.unitCost !== undefined &&
        (milli(part.quantity) > 0 || input.reversesId !== undefined)
          ? input.unitCost
          : null;
      const balance = await trx
        .updateTable('stock_balances')
        .set({
          avg_cost:
            cost === null
              ? sql`avg_cost`
              : sql`case
                  when quantity <= 0 and ${part.quantity}::numeric > 0 then ${cost}::numeric
                  when quantity + ${part.quantity}::numeric <= 0 then avg_cost
                  else greatest(round((quantity * avg_cost + ${part.quantity}::numeric * ${cost}::numeric)
                    / (quantity + ${part.quantity}::numeric), 6), 0) end`,
          quantity: sql`quantity + ${part.quantity}::numeric`,
          updated_at: sql`now()`,
        })
        .where('outlet_id', '=', input.outletId)
        .where('item_id', '=', item.id)
        .returning(['quantity', 'avg_cost', 'min_level'])
        .executeTakeFirstOrThrow();
      const unitCost = cost ?? after.avg_cost;
      after = balance;
      const movement = await trx
        .insertInto('stock_movements')
        .values({
          tenant_id: actor.tenantId,
          outlet_id: input.outletId,
          item_id: item.id,
          batch_id: part.batchId,
          type: input.type,
          quantity: part.quantity,
          unit_cost: unitCost,
          value_paise: sql`round(${part.quantity}::numeric * ${unitCost}::numeric)`,
          balance_after: balance.quantity,
          avg_cost_after: balance.avg_cost,
          source_type: input.source.type,
          source_id: input.source.id,
          source_line_id: input.source.lineId ?? null,
          source_ref: input.source.ref ?? null,
          reverses_id: input.reversesId ?? null,
          entered_quantity:
            parts.length === 1 ? (input.entered?.quantity ?? null) : null,
          entered_unit:
            parts.length === 1 ? (input.entered?.unit ?? null) : null,
          pack_unit_id: input.entered?.packUnitId ?? null,
          reason: input.reason ?? null,
          note: input.note ?? null,
          business_date: day,
          created_by: actor.userId,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      made.push(movement);
    }
    await this.checkLevel(
      trx,
      actor.tenantId,
      input.outletId,
      item.id,
      after.quantity,
      after.min_level,
    );
    return made;
  }

  /**
   * Undoes movements with opposite ones. Stock that has since been used
   * cannot be taken back: the reversal then fails for lack of stock.
   */
  async reverse(
    trx: Trx,
    actor: Actor,
    movements: MovementRow[],
    reason: string,
    allowNegative = false,
  ): Promise<MovementRow[]> {
    const made: MovementRow[] = [];
    for (const movement of movements) {
      made.push(
        ...(await this.post(trx, actor, {
          outletId: movement.outlet_id,
          itemId: movement.item_id,
          type: movement.type,
          quantity: negate(movement.quantity),
          unitCost: movement.unit_cost,
          batchId: movement.batch_id,
          source: {
            type: movement.source_type,
            id: movement.source_id,
            lineId: movement.source_line_id,
            ref: movement.source_ref,
          },
          reversesId: movement.id,
          reason,
          allowNegative,
        })),
      );
    }
    return made;
  }

  /** The movements a document made that have not been reversed. */
  async movementsOf(trx: Trx, sourceType: string, sourceId: string) {
    return trx
      .selectFrom('stock_movements')
      .selectAll()
      .where('source_type', '=', sourceType)
      .where('source_id', '=', sourceId)
      .where('reverses_id', 'is', null)
      .orderBy('seq')
      .execute();
  }

  /** Which batches a movement of a batch-tracked item touches. */
  private async batches(
    trx: Trx,
    actor: Actor,
    item: ItemRow,
    input: PostInput,
    day: string,
    stockBefore: number,
  ): Promise<{ batchId: string | null; quantity: string }[]> {
    const amount = milli(input.quantity);
    const field = input.field ?? 'quantity';
    if (input.batchId) {
      const batch = await trx
        .selectFrom('inventory_batches')
        .selectAll()
        .where('id', '=', input.batchId)
        .where('outlet_id', '=', input.outletId)
        .where('item_id', '=', item.id)
        .forUpdate()
        .executeTakeFirst();
      if (!batch) throw fieldError('batchId', 'Choose a batch of this item.');
      if (milli(batch.quantity) + amount < 0) {
        throw new ApiException(
          409,
          'BATCH_INSUFFICIENT',
          `Batch ${batch.batch_number} holds only ${trim(batch.quantity)} ${item.base_unit}.`,
          [
            {
              field,
              message: `This batch holds only ${trim(batch.quantity)} ${item.base_unit}.`,
            },
          ],
        );
      }
      await this.changeBatch(trx, batch.id, input.quantity);
      return [{ batchId: batch.id, quantity: input.quantity }];
    }

    // Undoing a movement that touched no batch touches no batch either.
    if (input.reversesId) return [{ batchId: null, quantity: input.quantity }];

    if (amount > 0) {
      const number = input.newBatch?.batchNumber?.trim();
      if (!number) {
        // Stock that turned up in a count or a correction belongs to no delivery.
        if (input.type === 'count' || input.type === 'adjustment') {
          return [{ batchId: null, quantity: input.quantity }];
        }
        throw fieldError(
          'batchNumber',
          `${item.name} is tracked by batch. Enter the batch number.`,
        );
      }
      const expiry = input.newBatch?.expiryOn ?? null;
      const existing = await trx
        .selectFrom('inventory_batches')
        .selectAll()
        .where('outlet_id', '=', input.outletId)
        .where('item_id', '=', item.id)
        .where(sql`lower(batch_number)`, '=', number.toLowerCase())
        .forUpdate()
        .executeTakeFirst();
      if (item.track_expiry && !expiry && !existing?.expiry_on) {
        throw fieldError(
          'expiryOn',
          `${item.name} is tracked by expiry. Enter the expiry date.`,
        );
      }
      if (existing) {
        if (expiry && existing.expiry_on && expiry !== existing.expiry_on) {
          throw fieldError(
            'expiryOn',
            `Batch ${existing.batch_number} already has the expiry date ${existing.expiry_on}. Use another batch number.`,
          );
        }
        await this.changeBatch(trx, existing.id, input.quantity);
        return [{ batchId: existing.id, quantity: input.quantity }];
      }
      const created = await trx
        .insertInto('inventory_batches')
        .values({
          tenant_id: actor.tenantId,
          outlet_id: input.outletId,
          item_id: item.id,
          batch_number: number,
          received_on: day,
          expiry_on: item.track_expiry ? expiry : null,
          manufactured_on: input.newBatch?.manufacturedOn ?? null,
          quantity: input.quantity,
          unit_cost: input.unitCost ?? '0',
          source_type: input.source.type,
          source_id: input.source.id,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return [{ batchId: created.id, quantity: input.quantity }];
    }

    // Going out with no batch chosen: the batch that expires first goes
    // first, then the oldest delivery.
    const open: BatchRow[] = await trx
      .selectFrom('inventory_batches')
      .selectAll()
      .where('outlet_id', '=', input.outletId)
      .where('item_id', '=', item.id)
      .where('quantity', '>', '0')
      .orderBy(sql`expiry_on asc nulls last`)
      .orderBy('received_on')
      .orderBy('created_at')
      .forUpdate()
      .execute();
    const parts: { batchId: string | null; quantity: string }[] = [];
    let left = -amount;
    let batched = 0;
    let skipped = 0;
    for (const batch of open) {
      const holds = milli(batch.quantity);
      batched += holds;
      if (left === 0) continue;
      if (input.skipExpired && batch.expiry_on && batch.expiry_on < day) {
        skipped += holds;
        continue;
      }
      const take = Math.min(left, holds);
      left -= take;
      const quantity = fromMilli(-take);
      await this.changeBatch(trx, batch.id, quantity);
      parts.push({ batchId: batch.id, quantity });
    }
    if (left > 0) {
      // What is in stock but in no batch (found in a count, say).
      const loose = Math.max(stockBefore - batched, 0);
      if (!input.allowNegative && left > loose) {
        throw new ApiException(
          409,
          'INSUFFICIENT_STOCK',
          skipped > 0
            ? `Part of the stock of ${item.name} has expired and cannot be used. Write it off first.`
            : `Not enough ${item.name} in stock.`,
          [
            {
              field,
              message:
                skipped > 0
                  ? 'Part of this stock has expired. Write it off first.'
                  : 'Not enough in stock.',
            },
          ],
        );
      }
      parts.push({ batchId: null, quantity: fromMilli(-left) });
    }
    return parts;
  }

  private async changeBatch(trx: Trx, batchId: string, quantity: string) {
    await trx
      .updateTable('inventory_batches')
      .set({ quantity: sql`quantity + ${quantity}::numeric` })
      .where('id', '=', batchId)
      .execute();
  }

  /**
   * Opens a low-stock alert when stock is at or below its minimum, and
   * closes it when stock is above again. One open alert per item and outlet.
   */
  async checkLevel(
    trx: Trx,
    tenantId: string,
    outletId: string,
    itemId: string,
    quantity: string,
    minLevel: string | null,
  ): Promise<void> {
    const low = minLevel !== null && milli(quantity) <= milli(minLevel);
    if (low) {
      const opened = await trx
        .insertInto('stock_alerts')
        .values({
          tenant_id: tenantId,
          outlet_id: outletId,
          item_id: itemId,
          quantity,
          min_level: minLevel,
        })
        .onConflict((oc) =>
          oc
            .columns(['outlet_id', 'item_id'])
            .where('status', '=', 'open')
            .doNothing(),
        )
        .returning('id')
        .executeTakeFirst();
      if (opened) {
        this.realtime.announce(tenantId, outletId, {
          topic: 'inventory',
          action: 'low_stock',
          itemId,
        });
      }
      return;
    }
    const resolved = await trx
      .updateTable('stock_alerts')
      .set({ status: 'resolved', resolved_at: sql`now()` })
      .where('outlet_id', '=', outletId)
      .where('item_id', '=', itemId)
      .where('status', '=', 'open')
      .returning('id')
      .executeTakeFirst();
    if (resolved) {
      this.realtime.announce(tenantId, outletId, {
        topic: 'inventory',
        action: 'stock_ok',
        itemId,
      });
    }
  }

  async audit(
    trx: Trx,
    actor: Actor,
    action: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    const request = RequestContext.get();
    const outlet =
      typeof metadata.outletId === 'string'
        ? await trx
            .selectFrom('outlets')
            .select('name')
            .where('id', '=', metadata.outletId)
            .executeTakeFirst()
        : undefined;
    await trx
      .insertInto('audit_logs')
      .values({
        tenant_id: actor.tenantId,
        user_id: actor.userId,
        action,
        ip: request?.ip ?? null,
        user_agent: request?.userAgent ?? null,
        metadata: JSON.stringify({ ...metadata, outletName: outlet?.name }),
      })
      .execute();
  }
}

/** `2500.000` as `2500`, `2.500` as `2.5`. */
export function trim(quantity: string): string {
  return quantity.includes('.') ? quantity.replace(/\.?0+$/, '') : quantity;
}
