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
import type { BaseUnit, Database } from '../database/types.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import { CatalogService } from './catalog.service.js';
import {
  type CreateAdjustmentInput,
  type CreatePurchaseInput,
  type CreateWastageInput,
  type EntriesQuery,
  type OpeningInput,
  openingLineSchema,
  type PurchasesQuery,
} from './inventory.schemas.js';
import { LedgerService, trim } from './ledger.service.js';
import {
  costPerBase,
  displayCost,
  milli,
  negate,
  qty,
  valuePaise,
} from './quantity.js';

type Trx = Transaction<Database>;

export interface OpeningLine {
  id: string;
  itemId: string;
  itemName: string;
  itemCode: string;
  baseUnit: BaseUnit;
  quantity: number;
  enteredQuantity: number;
  enteredUnit: string;
  /** Paise per kilogram, litre or piece. */
  unitCostPaise: number;
  valuePaise: number;
  batchNumber: string | null;
  expiryOn: string | null;
}
export interface Opening {
  outletId: string;
  finalisedAt: string | null;
  finalisedBy: string | null;
  lines: OpeningLine[];
  totalPaise: number;
}
export interface OpeningResult {
  saved: number;
  /** Rows that were not saved, by their place in the request (from 1). */
  errors: { row: number; item: string; message: string }[];
  opening: Opening;
}

export interface PurchaseLine {
  id: string;
  itemId: string;
  itemName: string;
  baseUnit: BaseUnit;
  quantity: number;
  enteredQuantity: number;
  enteredUnit: string;
  pricePaise: number;
  amountPaise: number;
  gstRate: number;
  taxPaise: number;
  batchNumber: string | null;
  expiryOn: string | null;
}
export interface Purchase {
  supplierId: string | null;
  id: string;
  outletId: string;
  number: number;
  supplierName: string | null;
  supplierGstin: string | null;
  billNumber: string | null;
  billDate: string;
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  status: 'posted' | 'cancelled';
  note: string | null;
  lineCount: number;
  createdAt: string;
  createdBy: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  lines?: PurchaseLine[];
}

export interface StockEntry {
  id: string;
  outletId: string;
  number: number;
  kind: 'wastage' | 'adjustment';
  itemId: string;
  itemName: string;
  baseUnit: BaseUnit;
  /** Signed: negative took stock out. */
  quantity: number;
  enteredQuantity: number;
  enteredUnit: string;
  reasonId: string | null;
  reason: string;
  note: string | null;
  quantityBefore: number;
  quantityAfter: number;
  /** Only for people who may see costs. */
  valuePaise: number | null;
  status: 'posted' | 'reversed';
  batchNumber: string | null;
  createdAt: string;
  createdBy: string | null;
  reversedAt: string | null;
  reversedBy: string | null;
  reverseReason: string | null;
}

const notFound = (what: string) =>
  new ApiException(404, 'NOT_FOUND', `${what} not found.`);
const fieldError = (field: string, message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { field, message },
  ]);
const iso = (value: Date | null) => (value ? value.toISOString() : null);
export const seesCosts = (actor: AuthContext) =>
  actor.permissions.includes('inventory.costs');

/** The documents that bring stock in or write it off by hand: opening stock, purchases, wastage and adjustments. */
@Injectable()
export class DocumentsService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly outletAccess: OutletAccessService,
    private readonly ledger: LedgerService,
    private readonly catalog: CatalogService,
  ) {}

  // --- Opening stock --------------------------------------------------------

  async opening(actor: AuthContext, outletId: string): Promise<Opening> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      return this.readOpening(trx, outletId);
    });
  }

  /**
   * Saves the rows that are right and reports the ones that are not, so one
   * bad row of an import does not lose the rest.
   */
  async saveOpening(
    actor: AuthContext,
    outletId: string,
    input: OpeningInput,
  ): Promise<OpeningResult> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const head = await this.openingHead(trx, actor.tenantId, outletId);
      if (head.finalised_at) throw finalised();
      const errors: OpeningResult['errors'] = [];
      let saved = 0;
      for (const [index, line] of input.lines.entries()) {
        const label = line.itemCode ?? line.itemId ?? '';
        try {
          const found = line.itemId
            ? await trx
                .selectFrom('inventory_items')
                .selectAll()
                .where('id', '=', line.itemId)
                .executeTakeFirst()
            : line.itemCode
              ? await trx
                  .selectFrom('inventory_items')
                  .selectAll()
                  .where(sql`lower(code)`, '=', line.itemCode.toLowerCase())
                  .executeTakeFirst()
              : undefined;
          if (!found) throw new Problem('No item has this code.');
          if (found.status !== 'active') {
            throw new Problem(`${found.name} is switched off.`);
          }
          const parsed = openingLineSchema.safeParse({
            quantity: numberOf(line.quantity),
            unitCostPaise: numberOf(line.unitCostPaise ?? 0),
          });
          if (!parsed.success) {
            const issue = parsed.error.issues[0];
            throw new Problem(
              `${issue.path[0] === 'quantity' ? 'Quantity' : 'Cost'}: ${issue.message}`,
            );
          }
          const already = await trx
            .selectFrom('stock_opening_lines')
            .select('id')
            .where('outlet_id', '=', outletId)
            .where('item_id', '=', found.id)
            .where('status', '=', 'active')
            .executeTakeFirst();
          if (already) {
            throw new Problem(
              `Opening stock of ${found.name} is already entered. Remove it first to enter it again.`,
            );
          }
          const measured = await this.ledger.measure(
            trx,
            found,
            parsed.data.quantity,
            line.unit || found.base_unit,
          );
          const unitCost = costPerBase(
            parsed.data.unitCostPaise,
            measured.factor,
          );
          const row = await trx
            .insertInto('stock_opening_lines')
            .values({
              tenant_id: actor.tenantId,
              outlet_id: outletId,
              item_id: found.id,
              quantity: measured.base,
              entered_quantity: measured.entered.quantity,
              entered_unit: measured.entered.unit,
              unit_cost: unitCost,
              created_by: actor.userId,
            })
            .returning('id')
            .executeTakeFirstOrThrow();
          let movements;
          try {
            movements = await this.ledger.post(
              trx,
              actor,
              {
                outletId,
                itemId: found.id,
                type: 'opening',
                quantity: measured.base,
                unitCost,
                newBatch: line,
                source: {
                  type: 'opening',
                  id: outletId,
                  lineId: row.id,
                  ref: 'Opening stock',
                },
                entered: measured.entered,
              },
              found,
            );
          } catch (error) {
            // The line was written before the ledger refused it.
            await trx
              .deleteFrom('stock_opening_lines')
              .where('id', '=', row.id)
              .execute();
            throw error;
          }
          await trx
            .updateTable('stock_opening_lines')
            .set({ batch_id: movements[0].batch_id })
            .where('id', '=', row.id)
            .execute();
          saved++;
        } catch (error) {
          const message =
            error instanceof Problem
              ? error.message
              : error instanceof ApiException
                ? detailOf(error)
                : undefined;
          if (message === undefined) throw error;
          errors.push({ row: index + 1, item: label, message });
        }
      }
      if (saved > 0) {
        await this.ledger.audit(trx, actor, 'inventory.opening_saved', {
          outletId,
          items: saved,
          rejected: errors.length,
        });
      }
      return { saved, errors, opening: await this.readOpening(trx, outletId) };
    });
  }

  async removeOpening(
    actor: AuthContext,
    outletId: string,
    itemId: string,
  ): Promise<Opening> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const head = await this.openingHead(trx, actor.tenantId, outletId);
      if (head.finalised_at) throw finalised();
      const line = await trx
        .selectFrom('stock_opening_lines')
        .selectAll()
        .where('outlet_id', '=', outletId)
        .where('item_id', '=', itemId)
        .where('status', '=', 'active')
        .forUpdate()
        .executeTakeFirst();
      if (!line) throw notFound('Opening stock of this item');
      const movements = await trx
        .selectFrom('stock_movements')
        .selectAll()
        .where('source_type', '=', 'opening')
        .where('source_line_id', '=', line.id)
        .where('reverses_id', 'is', null)
        .execute();
      await this.ledger.reverse(trx, actor, movements, 'Opening stock removed');
      await trx
        .updateTable('stock_opening_lines')
        .set({
          status: 'removed',
          removed_by: actor.userId,
          removed_at: sql`now()`,
        })
        .where('id', '=', line.id)
        .execute();
      const item = await this.ledger.item(trx, itemId);
      await this.ledger.audit(trx, actor, 'inventory.opening_removed', {
        outletId,
        itemId,
        name: item.name,
        quantity: `${trim(line.quantity)} ${item.base_unit}`,
      });
      return this.readOpening(trx, outletId);
    });
  }

  async finaliseOpening(
    actor: AuthContext,
    outletId: string,
  ): Promise<Opening> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const head = await this.openingHead(trx, actor.tenantId, outletId);
      if (head.finalised_at) throw finalised();
      await trx
        .updateTable('stock_openings')
        .set({ finalised_at: sql`now()`, finalised_by: actor.userId })
        .where('outlet_id', '=', outletId)
        .execute();
      const opening = await this.readOpening(trx, outletId);
      await this.ledger.audit(trx, actor, 'inventory.opening_finalised', {
        outletId,
        items: opening.lines.length,
      });
      return opening;
    });
  }

  private async openingHead(trx: Trx, tenantId: string, outletId: string) {
    return trx
      .insertInto('stock_openings')
      .values({ tenant_id: tenantId, outlet_id: outletId })
      .onConflict((oc) =>
        oc.column('outlet_id').doUpdateSet({ tenant_id: tenantId }),
      )
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  private async readOpening(trx: Trx, outletId: string): Promise<Opening> {
    const head = await trx
      .selectFrom('stock_openings')
      .leftJoin('users', 'users.id', 'stock_openings.finalised_by')
      .select(['stock_openings.finalised_at', 'users.name'])
      .where('outlet_id', '=', outletId)
      .executeTakeFirst();
    const rows = await trx
      .selectFrom('stock_opening_lines as l')
      .innerJoin('inventory_items as i', 'i.id', 'l.item_id')
      .leftJoin('inventory_batches as b', 'b.id', 'l.batch_id')
      .select([
        'l.id',
        'l.item_id',
        'l.quantity',
        'l.entered_quantity',
        'l.entered_unit',
        'l.unit_cost',
        'i.name',
        'i.code',
        'i.base_unit',
        'b.batch_number',
        'b.expiry_on',
      ])
      .where('l.outlet_id', '=', outletId)
      .where('l.status', '=', 'active')
      .orderBy(sql`lower(i.name)`)
      .execute();
    const lines = rows.map((row) => ({
      id: row.id,
      itemId: row.item_id,
      itemName: row.name,
      itemCode: row.code,
      baseUnit: row.base_unit,
      quantity: qty(row.quantity),
      enteredQuantity: qty(row.entered_quantity),
      enteredUnit: row.entered_unit,
      unitCostPaise: displayCost(row.unit_cost, row.base_unit),
      valuePaise: valuePaise(row.quantity, row.unit_cost),
      batchNumber: row.batch_number,
      expiryOn: row.expiry_on,
    }));
    return {
      outletId,
      finalisedAt: iso(head?.finalised_at ?? null),
      finalisedBy: head?.name ?? null,
      lines,
      totalPaise: lines.reduce((sum, line) => sum + line.valuePaise, 0),
    };
  }

  // --- Purchases ------------------------------------------------------------

  async createPurchase(
    actor: AuthContext,
    outletId: string,
    input: CreatePurchaseInput,
  ): Promise<Purchase> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const today = await this.ledger.today(trx, outletId);
      if (input.billDate > today) {
        throw fieldError('billDate', 'The bill date cannot be in the future.');
      }
      const supplier = input.supplierId
        ? await trx
            .selectFrom('suppliers')
            .select(['id', 'name', 'gstin', 'status'])
            .where('id', '=', input.supplierId)
            .executeTakeFirst()
        : undefined;
      if (input.supplierId && !supplier) {
        throw fieldError('supplierId', 'This supplier does not exist.');
      }
      if (supplier && supplier.status !== 'active') {
        throw fieldError('supplierId', `${supplier.name} is switched off.`);
      }
      const number = await this.ledger.nextNumber(
        trx,
        actor.tenantId,
        outletId,
        'purchase',
      );
      const purchase = await trx
        .insertInto('purchases')
        .values({
          tenant_id: actor.tenantId,
          outlet_id: outletId,
          number,
          supplier_id: supplier?.id ?? null,
          supplier_name: supplier?.name ?? input.supplierName ?? null,
          supplier_gstin: supplier?.gstin ?? input.supplierGstin ?? null,
          bill_number: input.billNumber ?? null,
          bill_date: input.billDate,
          note: input.note ?? null,
          created_by: actor.userId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      let subtotal = 0;
      let tax = 0;
      for (const [position, line] of input.lines.entries()) {
        const at = `lines.${position}`;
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
        const amount = valuePaise(
          measured.entered.quantity,
          String(line.pricePaise),
        );
        const lineTax = Math.round((amount * line.gstRate) / 100);
        subtotal += amount;
        tax += lineTax;
        const unitCost = costPerBase(line.pricePaise, measured.factor);
        const row = await trx
          .insertInto('purchase_lines')
          .values({
            tenant_id: actor.tenantId,
            purchase_id: purchase.id,
            item_id: item.id,
            position,
            quantity: measured.base,
            entered_quantity: measured.entered.quantity,
            entered_unit: measured.entered.unit,
            pack_unit_id: measured.entered.packUnitId,
            price_paise: line.pricePaise,
            amount_paise: amount,
            gst_rate: line.gstRate,
            tax_paise: lineTax,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        const movements = await this.at(at, () =>
          this.ledger.post(
            trx,
            actor,
            {
              outletId,
              itemId: item.id,
              type: 'purchase',
              quantity: measured.base,
              // Stock is valued without GST: the tax paid is claimed back.
              unitCost,
              newBatch: line,
              source: {
                type: 'purchase',
                id: purchase.id,
                lineId: row.id,
                ref: `Purchase ${number}`,
              },
              entered: measured.entered,
            },
            item,
          ),
        );
        await trx
          .updateTable('purchase_lines')
          .set({ batch_id: movements[0].batch_id })
          .where('id', '=', row.id)
          .execute();
        await trx
          .insertInto('inventory_price_history')
          .values({
            tenant_id: actor.tenantId,
            outlet_id: outletId,
            item_id: item.id,
            purchase_id: purchase.id,
            unit_cost: unitCost,
            price_paise: line.pricePaise,
            unit: measured.entered.unit,
            supplier_name: supplier?.name ?? input.supplierName ?? null,
          })
          .execute();
        // The cost of every recipe that uses the item is worked out again.
        await trx
          .insertInto('recipe_cost_queue')
          .values({
            tenant_id: actor.tenantId,
            outlet_id: outletId,
            item_id: item.id,
            cause: 'purchase',
          })
          .execute();
      }
      await trx
        .updateTable('purchases')
        .set({
          subtotal_paise: subtotal,
          tax_paise: tax,
          total_paise: subtotal + tax,
        })
        .where('id', '=', purchase.id)
        .execute();
      await this.ledger.audit(trx, actor, 'inventory.purchase_recorded', {
        outletId,
        purchaseId: purchase.id,
        number,
        supplier: input.supplierName ?? null,
        billNumber: input.billNumber ?? null,
        items: input.lines.length,
        totalPaise: subtotal + tax,
      });
      return this.readPurchase(trx, purchase.id);
    });
  }

  async purchases(
    actor: AuthContext,
    outletId: string,
    query: PurchasesQuery,
  ): Promise<Paginated<Purchase>> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      let base = trx.selectFrom('purchases').where('outlet_id', '=', outletId);
      if (query.search) {
        const like = `%${query.search.replace(/[\\%_]/g, '\\$&')}%`;
        base = base.where((eb) =>
          eb.or([
            eb('supplier_name', 'ilike', like),
            eb('bill_number', 'ilike', like),
          ]),
        );
      }
      if (query.status) base = base.where('status', '=', query.status);
      if (query.from) base = base.where('bill_date', '>=', query.from);
      if (query.to) base = base.where('bill_date', '<=', query.to);
      const total = await base
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .executeTakeFirstOrThrow();
      const { limit, offset } = toLimitOffset(query);
      const ids = await base
        .select('id')
        .orderBy('created_at', 'desc')
        .limit(limit)
        .offset(offset)
        .execute();
      const data: Purchase[] = [];
      for (const { id } of ids) {
        data.push(await this.readPurchase(trx, id, false));
      }
      return paginated(data, Number(total.n), query);
    });
  }

  async purchase(actor: AuthContext, purchaseId: string): Promise<Purchase> {
    return this.tenantDb.run(async (trx) => {
      const purchase = await this.readPurchase(trx, purchaseId);
      await this.outletAccess.assertIn(trx, actor, purchase.outletId);
      return purchase;
    });
  }

  /** A saved purchase is never edited: cancelling takes its stock back out. */
  async cancelPurchase(
    actor: AuthContext,
    purchaseId: string,
    reason: string,
  ): Promise<Purchase> {
    return this.tenantDb.run(async (trx) => {
      const row = await trx
        .selectFrom('purchases')
        .selectAll()
        .where('id', '=', purchaseId)
        .forUpdate()
        .executeTakeFirst();
      if (!row) throw notFound('Purchase');
      await this.outletAccess.assertIn(trx, actor, row.outlet_id);
      if (row.status === 'cancelled') {
        throw new ApiException(
          409,
          'PURCHASE_CANCELLED',
          'This purchase is already cancelled.',
        );
      }
      const movements = await this.ledger.movementsOf(
        trx,
        'purchase',
        purchaseId,
      );
      try {
        await this.ledger.reverse(trx, actor, movements, reason);
      } catch (error) {
        if (
          error instanceof ApiException &&
          ['INSUFFICIENT_STOCK', 'BATCH_INSUFFICIENT'].includes(code(error))
        ) {
          throw new ApiException(
            409,
            'PURCHASE_USED',
            'Some of this stock has already been used, so the purchase cannot be cancelled. Correct the difference with a stock adjustment.',
          );
        }
        throw error;
      }
      await trx
        .updateTable('purchases')
        .set({
          status: 'cancelled',
          cancelled_by: actor.userId,
          cancelled_at: sql`now()`,
          cancel_reason: reason,
        })
        .where('id', '=', purchaseId)
        .execute();
      const touched = [...new Set(movements.map((m) => m.item_id))];
      if (touched.length > 0) {
        await trx
          .insertInto('recipe_cost_queue')
          .values(
            touched.map((itemId) => ({
              tenant_id: actor.tenantId,
              outlet_id: row.outlet_id,
              item_id: itemId,
              cause: 'purchase',
            })),
          )
          .execute();
      }
      await this.ledger.audit(trx, actor, 'inventory.purchase_cancelled', {
        outletId: row.outlet_id,
        purchaseId,
        number: row.number,
        reason,
      });
      return this.readPurchase(trx, purchaseId);
    });
  }

  private async readPurchase(
    trx: Trx,
    purchaseId: string,
    withLines = true,
  ): Promise<Purchase> {
    const row = await trx
      .selectFrom('purchases as p')
      .leftJoin('users as c', 'c.id', 'p.created_by')
      .leftJoin('users as x', 'x.id', 'p.cancelled_by')
      .selectAll('p')
      .select((eb) => [
        'c.name as created_name',
        'x.name as cancelled_name',
        eb
          .selectFrom('purchase_lines')
          .select(eb.fn.countAll<string>().as('n'))
          .whereRef('purchase_lines.purchase_id', '=', 'p.id')
          .as('line_count'),
      ])
      .where('p.id', '=', purchaseId)
      .executeTakeFirst();
    if (!row) throw notFound('Purchase');
    const lines = withLines
      ? await trx
          .selectFrom('purchase_lines as l')
          .innerJoin('inventory_items as i', 'i.id', 'l.item_id')
          .leftJoin('inventory_batches as b', 'b.id', 'l.batch_id')
          .select([
            'l.id',
            'l.item_id',
            'l.quantity',
            'l.entered_quantity',
            'l.entered_unit',
            'l.price_paise',
            'l.amount_paise',
            'l.gst_rate',
            'l.tax_paise',
            'i.name',
            'i.base_unit',
            'b.batch_number',
            'b.expiry_on',
          ])
          .where('l.purchase_id', '=', purchaseId)
          .orderBy('l.position')
          .execute()
      : undefined;
    return {
      id: row.id,
      outletId: row.outlet_id,
      number: row.number,
      supplierId: row.supplier_id,
      supplierName: row.supplier_name,
      supplierGstin: row.supplier_gstin,
      billNumber: row.bill_number,
      billDate: row.bill_date,
      subtotalPaise: Number(row.subtotal_paise),
      taxPaise: Number(row.tax_paise),
      totalPaise: Number(row.total_paise),
      status: row.status,
      note: row.note,
      lineCount: Number(row.line_count ?? 0),
      createdAt: row.created_at.toISOString(),
      createdBy: row.created_name,
      cancelledAt: iso(row.cancelled_at),
      cancelledBy: row.cancelled_name,
      cancelReason: row.cancel_reason,
      lines: lines?.map((line) => ({
        id: line.id,
        itemId: line.item_id,
        itemName: line.name,
        baseUnit: line.base_unit,
        quantity: qty(line.quantity),
        enteredQuantity: qty(line.entered_quantity),
        enteredUnit: line.entered_unit,
        pricePaise: Number(line.price_paise),
        amountPaise: Number(line.amount_paise),
        gstRate: Number(line.gst_rate),
        taxPaise: Number(line.tax_paise),
        batchNumber: line.batch_number,
        expiryOn: line.expiry_on,
      })),
    };
  }

  // --- Wastage and adjustments ---------------------------------------------

  async createWastage(
    actor: AuthContext,
    outletId: string,
    input: CreateWastageInput,
  ): Promise<StockEntry> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      await this.catalog.listReasons(trx, actor.tenantId);
      const reason = await trx
        .selectFrom('wastage_reasons')
        .selectAll()
        .where('id', '=', input.reasonId)
        .executeTakeFirst();
      if (!reason || reason.status !== 'active') {
        throw fieldError('reasonId', 'Choose a reason.');
      }
      const item = await this.ledger.item(trx, input.itemId);
      const measured = await this.ledger.measure(
        trx,
        item,
        input.quantity,
        input.unit,
      );
      const id = await this.entry(trx, actor, {
        outletId,
        kind: 'wastage',
        itemId: item.id,
        quantity: negate(measured.base),
        entered: measured.entered,
        reasonId: reason.id,
        reason: reason.name,
        note: input.note ?? null,
        batchId: input.batchId ?? null,
      });
      return this.readEntry(trx, actor, id);
    });
  }

  async createAdjustment(
    actor: AuthContext,
    outletId: string,
    input: CreateAdjustmentInput,
  ): Promise<StockEntry> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const item = await this.ledger.item(trx, input.itemId);
      const measured = await this.ledger.measure(
        trx,
        item,
        input.quantity,
        input.unit,
      );
      const id = await this.entry(trx, actor, {
        outletId,
        kind: 'adjustment',
        itemId: item.id,
        quantity:
          input.direction === 'add' ? measured.base : negate(measured.base),
        entered: measured.entered,
        reasonId: null,
        reason: input.reason,
        note: input.note,
        batchId: input.batchId ?? null,
      });
      return this.readEntry(trx, actor, id);
    });
  }

  /**
   * Writes a wastage or adjustment entry and its stock movement. Also used
   * by other documents: an expired batch written off, a transfer that
   * arrived short.
   */
  async entry(
    trx: Trx,
    actor: { tenantId: string; userId: string | null },
    input: {
      outletId: string;
      kind: 'wastage' | 'adjustment';
      itemId: string;
      quantity: string;
      entered: { quantity: string; unit: string; packUnitId: string | null };
      reasonId: string | null;
      reason: string;
      note: string | null;
      batchId: string | null;
      origin?: { type: string; id: string };
    },
  ): Promise<string> {
    const item = await this.ledger.item(trx, input.itemId);
    const before = await this.ledger.lock(
      trx,
      actor.tenantId,
      input.outletId,
      item.id,
    );
    const number = await this.ledger.nextNumber(
      trx,
      actor.tenantId,
      input.outletId,
      input.kind,
    );
    const label = input.kind === 'wastage' ? 'Wastage' : 'Adjustment';
    const row = await trx
      .insertInto('stock_entries')
      .values({
        tenant_id: actor.tenantId,
        outlet_id: input.outletId,
        number,
        kind: input.kind,
        item_id: item.id,
        batch_id: input.batchId,
        quantity: input.quantity,
        entered_quantity: input.entered.quantity,
        entered_unit: input.entered.unit,
        reason_id: input.reasonId,
        reason: input.reason,
        note: input.note,
        quantity_before: before.quantity,
        quantity_after: before.quantity,
        origin_type: input.origin?.type ?? null,
        origin_id: input.origin?.id ?? null,
        created_by: actor.userId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const movements = await this.ledger.post(
      trx,
      actor,
      {
        outletId: input.outletId,
        itemId: item.id,
        type: input.kind,
        quantity: input.quantity,
        batchId: input.batchId,
        source: { type: input.kind, id: row.id, ref: `${label} ${number}` },
        entered: input.entered,
        reason: input.reason,
        note: input.note,
      },
      item,
    );
    const last = movements[movements.length - 1];
    const value = movements.reduce((sum, m) => sum + Number(m.value_paise), 0);
    await trx
      .updateTable('stock_entries')
      .set({ quantity_after: last.balance_after, value_paise: value })
      .where('id', '=', row.id)
      .execute();
    await this.ledger.audit(trx, actor, `inventory.${input.kind}_recorded`, {
      outletId: input.outletId,
      entryId: row.id,
      number,
      itemId: item.id,
      name: item.name,
      quantity: `${trim(input.quantity)} ${item.base_unit}`,
      quantityBefore: qty(before.quantity),
      quantityAfter: qty(last.balance_after),
      reason: input.reason,
      note: input.note,
    });
    return row.id;
  }

  /** Takes a wastage entry back: the stock returns and both stay on record. */
  async reverseWastage(
    actor: AuthContext,
    entryId: string,
    reason: string,
  ): Promise<StockEntry> {
    return this.tenantDb.run(async (trx) => {
      const row = await trx
        .selectFrom('stock_entries')
        .selectAll()
        .where('id', '=', entryId)
        .where('kind', '=', 'wastage')
        .forUpdate()
        .executeTakeFirst();
      if (!row) throw notFound('Wastage entry');
      await this.outletAccess.assertIn(trx, actor, row.outlet_id);
      if (row.status === 'reversed') {
        throw new ApiException(
          409,
          'ENTRY_REVERSED',
          'This entry was already taken back.',
        );
      }
      const movements = await this.ledger.movementsOf(trx, 'wastage', entryId);
      await this.ledger.reverse(trx, actor, movements, reason);
      await trx
        .updateTable('stock_entries')
        .set({
          status: 'reversed',
          reversed_by: actor.userId,
          reversed_at: sql`now()`,
          reverse_reason: reason,
        })
        .where('id', '=', entryId)
        .execute();
      await this.ledger.audit(trx, actor, 'inventory.wastage_reversed', {
        outletId: row.outlet_id,
        entryId,
        number: row.number,
        itemId: row.item_id,
        reason,
      });
      return this.readEntry(trx, actor, entryId);
    });
  }

  /** Writes off everything left in a batch that has expired. */
  async writeOffBatch(
    actor: AuthContext,
    batchId: string,
    note: string | null,
  ): Promise<StockEntry> {
    return this.tenantDb.run(async (trx) => {
      const batch = await trx
        .selectFrom('inventory_batches')
        .selectAll()
        .where('id', '=', batchId)
        .forUpdate()
        .executeTakeFirst();
      if (!batch) throw notFound('Batch');
      await this.outletAccess.assertIn(trx, actor, batch.outlet_id);
      const today = await this.ledger.today(trx, batch.outlet_id);
      if (!batch.expiry_on || batch.expiry_on >= today) {
        throw new ApiException(
          409,
          'BATCH_NOT_EXPIRED',
          'This batch has not expired. Record it as wastage with the right reason instead.',
        );
      }
      if (milli(batch.quantity) <= 0) {
        throw new ApiException(
          409,
          'BATCH_EMPTY',
          'Nothing is left in this batch.',
        );
      }
      const item = await this.ledger.item(trx, batch.item_id);
      const reason = await this.catalog.systemReason(
        trx,
        actor.tenantId,
        'expired',
      );
      const id = await this.entry(trx, actor, {
        outletId: batch.outlet_id,
        kind: 'wastage',
        itemId: item.id,
        quantity: negate(batch.quantity),
        entered: {
          quantity: batch.quantity,
          unit: item.base_unit,
          packUnitId: null,
        },
        reasonId: reason.id,
        reason: reason.name,
        note:
          note ?? `Batch ${batch.batch_number} expired on ${batch.expiry_on}`,
        batchId: batch.id,
      });
      return this.readEntry(trx, actor, id);
    });
  }

  async entries(
    actor: AuthContext,
    outletId: string,
    kind: 'wastage' | 'adjustment',
    query: EntriesQuery,
  ): Promise<Paginated<StockEntry>> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      let base = trx
        .selectFrom('stock_entries')
        .where('outlet_id', '=', outletId)
        .where('kind', '=', kind);
      if (query.itemId) base = base.where('item_id', '=', query.itemId);
      if (query.reasonId) base = base.where('reason_id', '=', query.reasonId);
      if (query.userId) base = base.where('created_by', '=', query.userId);
      if (query.status) base = base.where('status', '=', query.status);
      const zone = await trx
        .selectFrom('outlets')
        .select('timezone')
        .where('id', '=', outletId)
        .executeTakeFirstOrThrow();
      if (query.from) {
        base = base.where(
          sql`(created_at at time zone ${zone.timezone})::date`,
          '>=',
          query.from,
        );
      }
      if (query.to) {
        base = base.where(
          sql`(created_at at time zone ${zone.timezone})::date`,
          '<=',
          query.to,
        );
      }
      const total = await base
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .executeTakeFirstOrThrow();
      const { limit, offset } = toLimitOffset(query);
      const ids = await base
        .select('id')
        .orderBy('created_at', 'desc')
        .orderBy('number', 'desc')
        .limit(limit)
        .offset(offset)
        .execute();
      const data: StockEntry[] = [];
      for (const { id } of ids) data.push(await this.readEntry(trx, actor, id));
      return paginated(data, Number(total.n), query);
    });
  }

  private async readEntry(
    trx: Trx,
    actor: AuthContext,
    entryId: string,
  ): Promise<StockEntry> {
    const row = await trx
      .selectFrom('stock_entries as e')
      .innerJoin('inventory_items as i', 'i.id', 'e.item_id')
      .leftJoin('inventory_batches as b', 'b.id', 'e.batch_id')
      .leftJoin('users as c', 'c.id', 'e.created_by')
      .leftJoin('users as r', 'r.id', 'e.reversed_by')
      .selectAll('e')
      .select([
        'i.name as item_name',
        'i.base_unit',
        'b.batch_number',
        'c.name as created_name',
        'r.name as reversed_name',
      ])
      .where('e.id', '=', entryId)
      .executeTakeFirstOrThrow();
    return {
      id: row.id,
      outletId: row.outlet_id,
      number: row.number,
      kind: row.kind,
      itemId: row.item_id,
      itemName: row.item_name,
      baseUnit: row.base_unit,
      quantity: qty(row.quantity),
      enteredQuantity: qty(row.entered_quantity),
      enteredUnit: row.entered_unit,
      reasonId: row.reason_id,
      reason: row.reason,
      note: row.note,
      quantityBefore: qty(row.quantity_before),
      quantityAfter: qty(row.quantity_after),
      valuePaise: seesCosts(actor) ? Math.abs(Number(row.value_paise)) : null,
      status: row.status,
      batchNumber: row.batch_number,
      createdAt: row.created_at.toISOString(),
      createdBy: row.created_name,
      reversedAt: iso(row.reversed_at),
      reversedBy: row.reversed_name,
      reverseReason: row.reverse_reason,
    };
  }

  /** Points the fields of a ledger error at the line of the document it came from. */
  private async at<T>(prefix: string, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof ApiException) {
        for (const detail of error.details ?? []) {
          detail.field = `${prefix}.${detail.field}`;
        }
      }
      throw error;
    }
  }
}

/** A row of an import that cannot be saved; the message is for the person importing. */
class Problem extends Error {}

const finalised = () =>
  new ApiException(
    409,
    'OPENING_FINALISED',
    'Opening stock is finalised. Correct a quantity with a stock adjustment.',
  );

function numberOf(value: unknown): unknown {
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.replace(/,/g, '').trim());
    return Number.isNaN(parsed) ? value : parsed;
  }
  return value;
}

const code = (error: ApiException) => error.code;
const detailOf = (error: ApiException) =>
  error.details?.[0]?.message ?? error.message;
