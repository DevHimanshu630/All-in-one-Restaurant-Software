import { Injectable } from '@nestjs/common';
import { type Selectable, sql, type Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type {
  BillLinesTable,
  BillsTable,
  Database,
  OrderChannel,
  PaymentMethod,
} from '../database/types.js';
import { RequestContext } from '../logging/request-context.js';
import { businessDate } from '../common/business-time.js';
import { OutletMenuService } from '../menu/outlet-menu.service.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import { OutletSettingsService } from '../outlets/outlet-settings.service.js';
import {
  type BillAmounts,
  calculateBill,
  type Discount,
  discountShareBps,
} from './bill-calc.js';
import type {
  AddLineInput,
  Bill,
  BillSummary,
  BillingSetup,
  CreateBillInput,
  DiscountInput,
  UpdateBillInput,
  UpdateLineInput,
  PrintResult,
  Seller,
} from './bills.schemas.js';
import { SaleStockService } from '../recipes/sale-stock.service.js';
import { financialYear, invoiceNumber } from './invoice-number.js';
import { type ModifierSnapshot, resolveMenuLine } from './menu-line.js';

type Trx = Transaction<Database>;
type BillRow = Selectable<BillsTable>;
type LineRow = Selectable<BillLinesTable>;

/** The most a cashier may discount a bill by, in basis points. More needs `billing.manage`. */
export const CASHIER_DISCOUNT_LIMIT_BPS = 1000;
const ORDER_TYPE_WORDS: Record<OrderChannel, string> = {
  dine_in: 'dine-in',
  takeaway: 'takeaway',
  delivery: 'delivery',
};

const notFound = () => new ApiException(404, 'NOT_FOUND', 'Bill not found.');
const fieldError = (field: string, message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { field, message },
  ]);
const forbidden = (message: string) =>
  new ApiException(403, 'FORBIDDEN', message);

/** How an outlet works out a bill right now. */
export interface BillConfig {
  pricesIncludeTax: boolean;
  chargeTax: boolean;
  roundToRupee: boolean;
  /** The outlet's service charge, in basis points; 0 for none. */
  serviceChargeBps: number;
  /** The order types the service charge is added to. */
  serviceChargeOrderTypes: OrderChannel[];
  orderTypes: OrderChannel[];
  paymentMethods: Exclude<PaymentMethod, 'online'>[];
  printAfterPayment: boolean;
  /** Print a paper ticket for the kitchen when an order is sent. */
  kotPrinting: boolean;
  /** Fixed charges by order type, in paise; 0 for none. */
  charges: Record<OrderChannel, number>;
  /** The GST rate of those charges: the restaurant's default rate. */
  chargeTaxBps: number;
}

const CHARGE_LABELS: Record<OrderChannel, string> = {
  dine_in: 'Charge',
  takeaway: 'Packaging charge',
  delivery: 'Delivery charge',
};

/** The fixed charge an outlet adds to a bill of this order type, if any. */
export function chargeFor(config: BillConfig, orderType: OrderChannel) {
  const amountPaise = config.charges[orderType] ?? 0;
  return amountPaise > 0
    ? {
        amountPaise,
        taxRateBps: config.chargeTaxBps,
        label: CHARGE_LABELS[orderType],
      }
    : null;
}

/** What is needed to issue a bill, read before the bill is locked. */
export interface IssueContext {
  config: BillConfig;
  billPrefix: string;
  header: string;
  footer: string;
}

const EVENT_ORDER = [
  'created',
  'issued',
  'payment',
  'refund',
  'printed',
  'cancelled',
];

const pgError = (error: unknown) =>
  (error ?? {}) as { code?: string; constraint?: string };

const toDiscount = (
  type: string | null,
  value: number | null,
): Discount | null =>
  type && value ? { type: type as Discount['type'], value } : null;

/**
 * Bills while they are being made. A draft can be changed freely; once it is
 * finalised it becomes an invoice and nothing on it changes again.
 */
@Injectable()
export class BillsService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly outletAccess: OutletAccessService,
    private readonly outletSettings: OutletSettingsService,
    private readonly outletMenu: OutletMenuService,
    private readonly realtime: RealtimeService,
    private readonly saleStock: SaleStockService,
  ) {}

  async create(
    actor: AuthContext,
    outletId: string,
    input: CreateBillInput,
  ): Promise<Bill> {
    await this.outletAccess.assert(actor, outletId);
    const config = await this.config(outletId);
    this.assertOrderType(config, input.orderType);
    const id = await this.tenantDb.run(async (trx) => {
      const outlet = await trx
        .selectFrom('outlets')
        .select('status')
        .where('id', '=', outletId)
        .executeTakeFirstOrThrow();
      if (outlet.status !== 'active') {
        throw new ApiException(
          409,
          'OUTLET_INACTIVE',
          'This outlet is deactivated, so no new bills can be made here.',
        );
      }
      const row = await trx
        .insertInto('bills')
        .values({
          tenant_id: actor.tenantId,
          outlet_id: outletId,
          order_type: input.orderType,
          table_label: input.tableLabel ?? null,
          created_by: actor.userId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await this.recalculate(trx, row.id, config);
      return row.id;
    });
    return this.get(actor, id);
  }

  /** What the billing screen needs to know about an outlet before a bill exists. */
  async setup(actor: AuthContext, outletId: string): Promise<BillingSetup> {
    await this.outletAccess.assert(actor, outletId);
    const config = await this.config(outletId);
    return {
      orderTypes: config.orderTypes,
      serviceChargeBps: config.serviceChargeBps,
      serviceChargeOrderTypes: config.serviceChargeOrderTypes,
      pricesIncludeTax: config.pricesIncludeTax,
      chargeTax: config.chargeTax,
      discountLimitBps: this.mayManage(actor)
        ? null
        : CASHIER_DISCOUNT_LIMIT_BPS,
      paymentMethods: config.paymentMethods,
      receiptPaper: await this.tenantDb.run(async (trx) => {
        const printer = await trx
          .selectFrom('printers')
          .select('paper_width')
          .where('outlet_id', '=', outletId)
          .where('purpose', '=', 'receipt')
          .where('is_default', '=', true)
          .executeTakeFirst();
        return printer?.paper_width ?? '80mm';
      }),
      printAfterPayment: config.printAfterPayment,
    };
  }

  /** Bills still being made or waiting for payment, oldest first. */
  async listOpen(actor: AuthContext, outletId: string): Promise<BillSummary[]> {
    await this.outletAccess.assert(actor, outletId);
    return this.tenantDb.run(async (trx) => {
      const rows = await trx
        .selectFrom('bills')
        .innerJoin('users', 'users.id', 'bills.created_by')
        .selectAll('bills')
        .select('users.name as created_by_name')
        .where('bills.outlet_id', '=', outletId)
        .where('bills.status', 'in', ['draft', 'finalised', 'partially_paid'])
        .orderBy('bills.created_at')
        .limit(200)
        .execute();
      if (rows.length === 0) return [];
      const counts = await trx
        .selectFrom('bill_lines')
        .select('bill_id')
        .select((eb) => eb.fn.sum<string>('quantity').as('units'))
        .where(
          'bill_id',
          'in',
          rows.map((r) => r.id),
        )
        .where('status', '=', 'active')
        .groupBy('bill_id')
        .execute();
      const units = new Map(counts.map((c) => [c.bill_id, Number(c.units)]));
      return rows.map((row) => ({
        id: row.id,
        status: row.status,
        orderType: row.order_type,
        tableLabel: row.table_label,
        customerName: row.customer_name,
        invoiceNumber: row.invoice_number,
        itemCount: units.get(row.id) ?? 0,
        totalPaise: row.total_paise,
        duePaise: row.total_paise - row.paid_paise,
        createdAt: row.created_at.toISOString(),
        createdByName: row.created_by_name,
      }));
    });
  }

  async get(actor: AuthContext, billId: string): Promise<Bill> {
    return this.tenantDb.run(async (trx) => {
      const bill = await this.find(trx, actor, billId);
      return this.toBill(trx, bill);
    });
  }

  async update(
    actor: AuthContext,
    billId: string,
    input: UpdateBillInput,
  ): Promise<Bill> {
    return this.change(actor, billId, async (trx, bill, config) => {
      if (input.orderType && input.orderType !== bill.order_type) {
        this.assertOrderType(config, input.orderType);
        // Each order type has its own menu and prices, so the items must be chosen again.
        const line = await trx
          .selectFrom('bill_lines')
          .select('id')
          .where('bill_id', '=', billId)
          .limit(1)
          .executeTakeFirst();
        if (line) {
          throw new ApiException(
            409,
            'BILL_HAS_ITEMS',
            'Take the items off first: each order type has its own menu and prices.',
          );
        }
      }
      await trx
        .updateTable('bills')
        .set({
          order_type: input.orderType,
          table_label: input.tableLabel,
          customer_name: input.customerName,
          customer_phone: input.customerPhone,
          customer_gstin: input.customerGstin,
          notes: input.notes,
        })
        .where('id', '=', billId)
        .execute();
    });
  }

  /**
   * Adds an item. Its name, price and GST are copied from the outlet's menu
   * at this moment, so a later menu change never alters the bill.
   */
  async addLine(
    actor: AuthContext,
    billId: string,
    input: AddLineInput,
  ): Promise<Bill> {
    // The menu is read first: it decides what may be sold and at what price.
    const header = await this.tenantDb.run((trx) =>
      this.find(trx, actor, billId),
    );
    const menu = await this.outletMenu.outletMenu(
      actor,
      header.outlet_id,
      header.order_type,
    );
    const { item, variant, modifiers, unitPrice, mergeKey } = resolveMenuLine(
      menu,
      header.order_type,
      input,
    );
    const quantity = input.quantity ?? 1;

    return this.change(actor, billId, async (trx, bill) => {
      this.assertOwnItems(bill);
      // The same thing ordered again adds to the quantity, unless that line
      // has its own discount or has already gone to the kitchen.
      const same = await trx
        .selectFrom('bill_lines')
        .select(['id', 'quantity'])
        .where('bill_id', '=', billId)
        .where('merge_key', '=', mergeKey)
        .where('unit_price_paise', '=', unitPrice)
        .where('status', '=', 'active')
        .where('discount_type', 'is', null)
        .where('kot_sent_at', 'is', null)
        .executeTakeFirst();
      if (same) {
        if (same.quantity + quantity > 999) {
          throw fieldError('quantity', 'Enter 999 or less.');
        }
        await trx
          .updateTable('bill_lines')
          .set({ quantity: same.quantity + quantity })
          .where('id', '=', same.id)
          .execute();
        return;
      }
      const last = await trx
        .selectFrom('bill_lines')
        .select((eb) => eb.fn.max('position').as('max'))
        .where('bill_id', '=', billId)
        .executeTakeFirst();
      await trx
        .insertInto('bill_lines')
        .values({
          tenant_id: actor.tenantId,
          bill_id: billId,
          item_id: item.id,
          variant_id: variant?.id ?? null,
          name: item.name,
          variant_name: variant?.name ?? null,
          code: item.code,
          food_type: item.foodType,
          hsn_code: item.hsnCode,
          tax_rate_bps: item.tax.rateBps,
          tax_name: item.tax.name,
          modifiers: JSON.stringify(modifiers),
          merge_key: mergeKey,
          unit_price_paise: unitPrice,
          quantity,
          position: (last?.max ?? 0) + 1,
        })
        .execute();
    });
  }

  async updateLine(
    actor: AuthContext,
    billId: string,
    lineId: string,
    input: UpdateLineInput,
  ): Promise<Bill> {
    return this.change(actor, billId, async (trx, bill) => {
      const line = await this.line(trx, billId, lineId);
      if (line.status === 'void') {
        throw new ApiException(409, 'LINE_VOID', 'This item was voided.');
      }
      if (input.quantity !== undefined && input.quantity !== line.quantity) {
        this.assertOwnItems(bill);
        if (line.kot_sent_at && input.quantity < line.quantity) {
          // The kitchen may already have made it: taking some off is a void.
          this.assertMayManage(
            actor,
            'Only a manager or owner can reduce an item that was sent to the kitchen.',
          );
          if (!input.reason) throw fieldError('reason', 'Enter a reason.');
          await this.audit(trx, actor, 'bill.line_quantity_reduced', {
            billId,
            outletId: bill.outlet_id,
            item: line.name,
            from: line.quantity,
            to: input.quantity,
            reason: input.reason,
          });
        }
        await trx
          .updateTable('bill_lines')
          .set({ quantity: input.quantity })
          .where('id', '=', lineId)
          .execute();
      }
      if (input.discount !== undefined) {
        const quantity = input.quantity ?? line.quantity;
        await this.setLineDiscount(
          trx,
          actor,
          bill,
          line,
          quantity,
          input.discount,
        );
      }
    });
  }

  /** Takes a line off. One the kitchen has seen is kept as a void, with a reason. */
  async removeLine(
    actor: AuthContext,
    billId: string,
    lineId: string,
    reason: string | undefined,
  ): Promise<Bill> {
    return this.change(actor, billId, async (trx, bill) => {
      this.assertOwnItems(bill);
      const line = await this.line(trx, billId, lineId);
      if (line.status === 'void') return;
      if (!line.kot_sent_at) {
        await trx.deleteFrom('bill_lines').where('id', '=', lineId).execute();
        return;
      }
      this.assertMayManage(
        actor,
        'Only a manager or owner can void an item that was sent to the kitchen.',
      );
      if (!reason) throw fieldError('reason', 'Enter a reason.');
      await trx
        .updateTable('bill_lines')
        .set({
          status: 'void',
          void_reason: reason,
          voided_by: actor.userId,
          voided_at: new Date(),
        })
        .where('id', '=', lineId)
        .execute();
      await this.audit(trx, actor, 'bill.line_voided', {
        billId,
        outletId: bill.outlet_id,
        item: line.name,
        quantity: line.quantity,
        reason,
      });
    });
  }

  async setDiscount(
    actor: AuthContext,
    billId: string,
    discount: DiscountInput | null,
  ): Promise<Bill> {
    return this.change(actor, billId, async (trx, bill) => {
      const had = toDiscount(bill.discount_type, bill.discount_value);
      if (!discount) {
        if (!had) return;
        await trx
          .updateTable('bills')
          .set({
            discount_type: null,
            discount_value: null,
            discount_reason: null,
            discount_by: null,
          })
          .where('id', '=', billId)
          .execute();
        await this.audit(trx, actor, 'bill.discount_removed', {
          billId,
          outletId: bill.outlet_id,
          was: had,
        });
        return;
      }
      await trx
        .updateTable('bills')
        .set({
          discount_type: discount.type,
          discount_value: discount.value,
          discount_reason: discount.reason,
          discount_by: actor.userId,
        })
        .where('id', '=', billId)
        .execute();
      await this.audit(trx, actor, 'bill.discount_applied', {
        billId,
        outletId: bill.outlet_id,
        type: discount.type,
        value: discount.value,
        reason: discount.reason,
      });
    });
  }

  /** Takes the service charge off a bill, or puts it back. A guest may ask for it to be removed. */
  async setServiceCharge(
    actor: AuthContext,
    billId: string,
    apply: boolean,
    reason: string | undefined,
  ): Promise<Bill> {
    return this.change(actor, billId, async (trx, bill) => {
      if (apply === !bill.service_charge_removed) return;
      if (!apply && !reason) throw fieldError('reason', 'Enter a reason.');
      await trx
        .updateTable('bills')
        .set({
          service_charge_removed: !apply,
          service_charge_removed_reason: apply ? null : reason,
        })
        .where('id', '=', billId)
        .execute();
      await this.audit(
        trx,
        actor,
        apply ? 'bill.service_charge_restored' : 'bill.service_charge_removed',
        { billId, outletId: bill.outlet_id, reason: reason ?? null },
      );
    });
  }

  /**
   * Cancels a bill. It is kept, with the reason, and an issued bill keeps its
   * number. A draft can be cancelled by anyone who bills; an issued bill only
   * by a manager or owner, and only when no money is held against it.
   */
  async cancel(
    actor: AuthContext,
    billId: string,
    reason: string,
  ): Promise<Bill> {
    const header = await this.tenantDb.run((trx) =>
      this.find(trx, actor, billId),
    );
    if (header.status === 'draft')
      return this.cancelDraft(actor, billId, reason);
    this.assertMayManage(
      actor,
      'Only a manager or owner can cancel a bill that has been issued.',
    );
    return this.tenantDb.run(async (trx) => {
      const bill = await this.lock(trx, billId);
      if (bill.status === 'cancelled') {
        throw new ApiException(
          409,
          'BILL_CANCELLED',
          'This bill is already cancelled.',
        );
      }
      if (bill.paid_paise - bill.refunded_paise > 0) {
        throw new ApiException(
          409,
          'BILL_HAS_PAYMENTS',
          'This bill has payments. Refund them first, then cancel it.',
        );
      }
      const cancelled = await trx
        .updateTable('bills')
        .set({
          status: 'cancelled',
          cancelled_at: new Date(),
          cancelled_by: actor.userId,
          cancel_reason: reason,
        })
        .where('id', '=', billId)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.saleStock.cancelled(trx, billId);
      await this.audit(trx, actor, 'bill.cancelled', {
        billId,
        outletId: bill.outlet_id,
        invoiceNumber: bill.invoice_number,
        totalPaise: bill.total_paise,
        reason,
      });
      return this.toBill(trx, cancelled);
    });
  }

  private async cancelDraft(
    actor: AuthContext,
    billId: string,
    reason: string,
  ): Promise<Bill> {
    return this.change(actor, billId, async (trx, bill) => {
      await trx
        .updateTable('bills')
        .set({
          status: 'cancelled',
          cancelled_at: new Date(),
          cancelled_by: actor.userId,
          cancel_reason: reason,
        })
        .where('id', '=', billId)
        .execute();
      await this.audit(trx, actor, 'bill.cancelled', {
        billId,
        outletId: bill.outlet_id,
        totalPaise: bill.total_paise,
        reason,
      });
    });
  }

  /**
   * Issues the bill: gives it its number and fixes everything on it. From
   * here on it can only be paid, refunded or cancelled. Asking again returns
   * the same bill, never a second number.
   */
  async finalise(actor: AuthContext, billId: string): Promise<Bill> {
    const header = await this.tenantDb.run((trx) =>
      this.find(trx, actor, billId),
    );
    const context = await this.issueContext(header.outlet_id);
    return this.issuing(() =>
      this.tenantDb.run(async (trx) => {
        const bill = await this.lock(trx, billId);
        const issued =
          bill.status === 'draft'
            ? await this.issue(trx, actor, bill, context)
            : bill;
        if (issued.status === 'cancelled') {
          throw new ApiException(
            409,
            'BILL_NOT_EDITABLE',
            'This bill was cancelled.',
          );
        }
        return this.toBill(trx, issued);
      }),
    );
  }

  /**
   * Records that the bill is being printed. A bill is printed as an original
   * once for each state it has been in: when issued, after each payment or
   * refund, when cancelled. Printing it again in the same state is a
   * duplicate and is marked so. Printing never changes the bill and never
   * gives it a new number.
   */
  async recordPrint(actor: AuthContext, billId: string): Promise<PrintResult> {
    return this.tenantDb.run(async (trx) => {
      await this.find(trx, actor, billId);
      const bill = await this.lock(trx, billId);
      if (bill.status === 'draft') {
        throw new ApiException(
          409,
          'BILL_NOT_ISSUED',
          'Issue the bill before printing it.',
        );
      }
      const earlier = await trx
        .selectFrom('bill_prints')
        .select('printed_at')
        .where('bill_id', '=', billId)
        .execute();
      // When the bill last changed: a receipt printed after a payment is not
      // a copy of the bill that was printed before it.
      const last = async (table: 'payments' | 'refunds') =>
        (
          await trx
            .selectFrom(table)
            .select((eb) => eb.fn.max('created_at').as('at'))
            .where('bill_id', '=', billId)
            .executeTakeFirst()
        )?.at ?? null;
      const changedAt = Math.max(
        ...[
          bill.finalised_at,
          bill.cancelled_at,
          await last('payments'),
          await last('refunds'),
        ].map((at) => (at ? new Date(at).getTime() : 0)),
      );
      const duplicate = earlier.some(
        (print) => print.printed_at.getTime() >= changedAt,
      );
      const copy = earlier.length + 1;
      await trx
        .insertInto('bill_prints')
        .values({
          tenant_id: actor.tenantId,
          bill_id: billId,
          duplicate,
          printed_by: actor.userId,
        })
        .execute();
      await this.audit(
        trx,
        actor,
        duplicate ? 'bill.reprinted' : 'bill.printed',
        {
          billId,
          outletId: bill.outlet_id,
          invoiceNumber: bill.invoice_number,
          copy,
        },
      );
      return { duplicate, copy, bill: await this.toBill(trx, bill) };
    });
  }

  async issueContext(outletId: string): Promise<IssueContext> {
    const [{ settings }, config] = await Promise.all([
      this.outletSettings.getSettings(outletId),
      this.config(outletId),
    ]);
    return {
      config,
      billPrefix: settings.billPrefix,
      header: settings.billHeader,
      footer: settings.billFooter,
    };
  }

  /** Turns the errors of issuing into words. */
  async issuing<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (
        pgError(error).code === '23505' &&
        pgError(error).constraint === 'bills_tenant_invoice_number_key'
      ) {
        throw new ApiException(
          409,
          'BILL_PREFIX_CLASH',
          "Another outlet of this restaurant uses the same bill number prefix. Change this outlet's prefix in its settings, then try again.",
        );
      }
      if (error instanceof RangeError) {
        throw new ApiException(
          409,
          'BILL_NUMBERS_USED_UP',
          'This outlet has used all its bill numbers for this year. Choose a shorter bill number prefix in its settings.',
        );
      }
      throw error;
    }
  }

  lock(trx: Trx, billId: string): Promise<BillRow> {
    return trx
      .selectFrom('bills')
      .selectAll()
      .where('id', '=', billId)
      .forUpdate()
      .executeTakeFirstOrThrow();
  }

  /** Issues a draft that the caller has locked. */
  async issue(
    trx: Trx,
    actor: AuthContext,
    bill: BillRow,
    context: IssueContext,
  ): Promise<BillRow> {
    const amounts = await this.recalculate(trx, bill.id, context.config);
    const active = await trx
      .selectFrom('bill_lines')
      .select('id')
      .where('bill_id', '=', bill.id)
      .where('status', '=', 'active')
      .limit(1)
      .executeTakeFirst();
    if (!active) {
      throw new ApiException(
        409,
        'BILL_EMPTY',
        'Add an item to the bill first.',
      );
    }
    const outlet = await trx
      .selectFrom('outlets')
      .selectAll()
      .where('id', '=', bill.outlet_id)
      .executeTakeFirstOrThrow();
    const tenant = await trx
      .selectFrom('tenants')
      .select(['name', 'legal_name'])
      .executeTakeFirstOrThrow();
    const now = new Date();
    const day = businessDate(now, outlet.timezone, outlet.business_day_start);
    const fy = financialYear(day);
    // Takes the next number. The row is locked until this bill is saved, so
    // two tills never get the same one and no number is skipped.
    const sequence = await trx
      .insertInto('invoice_sequences')
      .values({
        tenant_id: actor.tenantId,
        outlet_id: outlet.id,
        fy,
        last_seq: 1,
      })
      .onConflict((oc) =>
        oc.columns(['outlet_id', 'fy']).doUpdateSet({
          last_seq: sql<number>`invoice_sequences.last_seq + 1`,
        }),
      )
      .returning('last_seq')
      .executeTakeFirstOrThrow();
    const number = invoiceNumber(context.billPrefix, fy, sequence.last_seq);
    const seller: Seller = {
      restaurantName: tenant.name,
      legalName: tenant.legal_name,
      outletName: outlet.name,
      addressLines: [
        [outlet.address_line1, outlet.address_line2].filter(Boolean).join(', '),
        [outlet.area, outlet.city, outlet.pin_code].filter(Boolean).join(', '),
      ].filter((line) => line !== ''),
      stateCode: outlet.state_code,
      phone: outlet.phone,
      gstin: outlet.gstin,
      fssaiNumber: outlet.fssai_number,
      header: context.header,
      footer: context.footer,
    };
    const issued = await trx
      .updateTable('bills')
      .set({
        // Nothing to collect on a bill that comes to zero.
        status: amounts.totalPaise === 0 ? 'paid' : 'finalised',
        invoice_number: number,
        invoice_fy: fy,
        invoice_seq: sequence.last_seq,
        // Only a regular GST taxpayer issues a tax invoice.
        document_type:
          outlet.gst_type === 'regular'
            ? 'tax_invoice'
            : outlet.gst_type === 'composition'
              ? 'bill_of_supply'
              : 'bill',
        seller: JSON.stringify(seller),
        business_date: day,
        // The database's clock, like the payment that may follow in the same step.
        finalised_at: sql<Date>`now()`,
        finalised_by: actor.userId,
      })
      .where('id', '=', bill.id)
      .returningAll()
      .executeTakeFirstOrThrow();
    if (issued.status === 'paid') {
      await this.completeOrderIfServed(trx, actor, issued);
    }
    // The sale is made: its ingredients leave the stock.
    await this.saleStock.sold(trx, actor, issued);
    await this.audit(trx, actor, 'bill.issued', {
      billId: bill.id,
      outletId: outlet.id,
      invoiceNumber: number,
      totalPaise: amounts.totalPaise,
    });
    return issued;
  }

  // --- Bills made from orders ------------------------------------------------

  /**
   * Makes the bill of an order, or brings its draft bill up to date with the
   * order. The items come from the order: the same thing asked for several
   * times is one line on the bill. Discounts already given on a line are kept.
   */
  async syncFromOrder(
    trx: Trx,
    actor: AuthContext,
    order: {
      id: string;
      outlet_id: string;
      order_type: OrderChannel;
      table_name: string | null;
      customer_name: string | null;
      customer_phone: string | null;
    },
    billId: string | null,
    config: BillConfig,
  ): Promise<BillRow> {
    const items = await trx
      .selectFrom('order_items')
      .selectAll()
      .where('order_id', '=', order.id)
      .where('status', '=', 'active')
      .orderBy('position')
      .execute();
    let id = billId;
    if (!id) {
      const row = await trx
        .insertInto('bills')
        .values({
          tenant_id: actor.tenantId,
          outlet_id: order.outlet_id,
          order_type: order.order_type,
          table_label: order.table_name,
          customer_name: order.customer_name,
          customer_phone: order.customer_phone,
          order_id: order.id,
          created_by: actor.userId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      id = row.id;
    }
    const before = await trx
      .selectFrom('bill_lines')
      .selectAll()
      .where('bill_id', '=', id)
      .execute();
    const key = (line: { merge_key: string; unit_price_paise: number }) =>
      `${line.merge_key}@${line.unit_price_paise}`;
    const discounts = new Map(
      before
        .filter((line) => line.discount_type)
        .map((line) => [key(line), line]),
    );
    await trx.deleteFrom('bill_lines').where('bill_id', '=', id).execute();
    const lines = new Map<string, (typeof items)[number] & { total: number }>();
    for (const item of items) {
      const same = lines.get(key(item));
      if (same) same.total += item.quantity;
      else lines.set(key(item), { ...item, total: item.quantity });
    }
    let position = 0;
    for (const line of lines.values()) {
      const kept = discounts.get(key(line));
      position += 1;
      await trx
        .insertInto('bill_lines')
        .values({
          tenant_id: actor.tenantId,
          bill_id: id,
          item_id: line.item_id,
          variant_id: line.variant_id,
          name: line.name,
          variant_name: line.variant_name,
          code: line.code,
          food_type: line.food_type,
          hsn_code: line.hsn_code,
          tax_rate_bps: line.tax_rate_bps,
          tax_name: line.tax_name,
          modifiers: JSON.stringify(line.modifiers),
          merge_key: line.merge_key,
          unit_price_paise: line.unit_price_paise,
          quantity: line.total,
          // An amount off cannot be more than the line now comes to.
          discount_type:
            kept && this.fits(kept, line.unit_price_paise * line.total)
              ? kept.discount_type
              : null,
          discount_value:
            kept && this.fits(kept, line.unit_price_paise * line.total)
              ? kept.discount_value
              : null,
          discount_reason:
            kept && this.fits(kept, line.unit_price_paise * line.total)
              ? kept.discount_reason
              : null,
          discount_by:
            kept && this.fits(kept, line.unit_price_paise * line.total)
              ? kept.discount_by
              : null,
          kot_sent_at: line.sent_at,
          position,
        })
        .execute();
    }
    await trx
      .updateTable('bills')
      .set({
        table_label: order.table_name,
        customer_name: sql`coalesce(customer_name, ${order.customer_name})`,
        customer_phone: sql`coalesce(customer_phone, ${order.customer_phone})`,
      })
      .where('id', '=', id)
      .execute();
    const bill = await trx
      .selectFrom('bills')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    if (
      bill.discount_type === 'amount' &&
      (bill.discount_value ?? 0) >
        [...lines.values()].reduce(
          (sum, line) => sum + line.unit_price_paise * line.total,
          0,
        )
    ) {
      // The order shrank below a fixed discount: the discount goes, to be given again.
      await trx
        .updateTable('bills')
        .set({
          discount_type: null,
          discount_value: null,
          discount_reason: null,
          discount_by: null,
        })
        .where('id', '=', id)
        .execute();
    }
    await this.recalculate(trx, id, config);
    return trx
      .selectFrom('bills')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
  }

  private fits(
    line: { discount_type: string | null; discount_value: number | null },
    amount: number,
  ): boolean {
    return (
      line.discount_type !== 'amount' || (line.discount_value ?? 0) <= amount
    );
  }

  /** The items of a bill made from an order are changed on the order, so the kitchen is told too. */
  private assertOwnItems(bill: BillRow): void {
    if (bill.order_id) {
      throw new ApiException(
        409,
        'BILL_FROM_ORDER',
        'This bill was made from an order. Change the items on the order.',
      );
    }
  }

  /**
   * Called when a bill has just been paid in full: its order is done if the
   * food has gone out (served at the table, or ready to be handed over).
   */
  async completeOrderIfServed(
    trx: Trx,
    actor: AuthContext,
    bill: BillRow,
  ): Promise<void> {
    if (!bill.order_id) return;
    const order = await trx
      .selectFrom('orders')
      .select(['id', 'status', 'order_type'])
      .where('id', '=', bill.order_id)
      .forUpdate()
      .executeTakeFirst();
    if (!order) return;
    const out =
      order.status === 'served' ||
      (order.status === 'ready' && order.order_type !== 'dine_in');
    await trx
      .insertInto('order_events')
      .values({
        tenant_id: actor.tenantId,
        order_id: order.id,
        type: 'paid',
        detail: JSON.stringify({
          bill: bill.invoice_number,
          totalPaise: bill.total_paise,
        }),
        created_by: actor.userId,
      })
      .execute();
    if (!out) return;
    await trx
      .updateTable('orders')
      .set({ status: 'completed', completed_at: new Date() })
      .where('id', '=', order.id)
      .execute();
    await trx
      .insertInto('order_events')
      .values({
        tenant_id: actor.tenantId,
        order_id: order.id,
        type: 'status_changed',
        detail: JSON.stringify({ from: order.status, to: 'completed' }),
        created_by: actor.userId,
      })
      .execute();
  }

  // --- Helpers ---------------------------------------------------------------

  /**
   * Runs a change on a draft bill: checks the person may work at its outlet,
   * locks the bill so two tills cannot change it at once, applies the change,
   * works the amounts out again and checks the discount limit.
   */
  private async change(
    actor: AuthContext,
    billId: string,
    work: (trx: Trx, bill: BillRow, config: BillConfig) => Promise<void>,
  ): Promise<Bill> {
    const header = await this.tenantDb.run((trx) =>
      this.find(trx, actor, billId),
    );
    const config = await this.config(header.outlet_id);
    return this.tenantDb.run(async (trx) => {
      const bill = await trx
        .selectFrom('bills')
        .selectAll()
        .where('id', '=', billId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (bill.status !== 'draft') {
        throw new ApiException(
          409,
          'BILL_NOT_EDITABLE',
          bill.status === 'cancelled'
            ? 'This bill was cancelled and cannot be changed.'
            : 'This bill has been issued and cannot be changed. Use a refund or a cancellation.',
        );
      }
      await work(trx, bill, config);
      const amounts = await this.recalculate(trx, billId, config);
      if (
        discountShareBps(amounts) > CASHIER_DISCOUNT_LIMIT_BPS &&
        !this.mayManage(actor)
      ) {
        throw forbidden(
          `A discount above ${CASHIER_DISCOUNT_LIMIT_BPS / 100}% of the bill needs a manager or owner.`,
        );
      }
      const fresh = await trx
        .selectFrom('bills')
        .selectAll()
        .where('id', '=', billId)
        .executeTakeFirstOrThrow();
      return this.toBill(trx, fresh);
    });
  }

  private async setLineDiscount(
    trx: Trx,
    actor: AuthContext,
    bill: BillRow,
    line: LineRow,
    quantity: number,
    discount: DiscountInput | null,
  ): Promise<void> {
    const had = toDiscount(line.discount_type, line.discount_value);
    if (!discount) {
      if (!had) return;
      await trx
        .updateTable('bill_lines')
        .set({
          discount_type: null,
          discount_value: null,
          discount_reason: null,
          discount_by: null,
        })
        .where('id', '=', line.id)
        .execute();
      await this.audit(trx, actor, 'bill.line_discount_removed', {
        billId: bill.id,
        outletId: bill.outlet_id,
        item: line.name,
        was: had,
      });
      return;
    }
    if (
      discount.type === 'amount' &&
      discount.value > line.unit_price_paise * quantity
    ) {
      throw fieldError(
        'discount.value',
        'The discount cannot be more than the item amount.',
      );
    }
    await trx
      .updateTable('bill_lines')
      .set({
        discount_type: discount.type,
        discount_value: discount.value,
        discount_reason: discount.reason,
        discount_by: actor.userId,
      })
      .where('id', '=', line.id)
      .execute();
    await this.audit(trx, actor, 'bill.line_discount_applied', {
      billId: bill.id,
      outletId: bill.outlet_id,
      item: line.name,
      type: discount.type,
      value: discount.value,
      reason: discount.reason,
    });
  }

  /** Works out every amount on a draft bill and stores it on the bill and its lines. */
  private async recalculate(
    trx: Trx,
    billId: string,
    config: BillConfig,
  ): Promise<BillAmounts> {
    const bill = await trx
      .selectFrom('bills')
      .selectAll()
      .where('id', '=', billId)
      .executeTakeFirstOrThrow();
    const lines = await trx
      .selectFrom('bill_lines')
      .selectAll()
      .where('bill_id', '=', billId)
      .orderBy('position')
      .execute();
    const billDiscount = toDiscount(bill.discount_type, bill.discount_value);
    const rate = config.serviceChargeOrderTypes.includes(bill.order_type)
      ? config.serviceChargeBps
      : 0;
    const extra = chargeFor(config, bill.order_type);
    const amounts = calculateBill({
      lines: lines.map((line) => ({
        id: line.id,
        unitPricePaise: line.unit_price_paise,
        quantity: line.quantity,
        taxRateBps: line.tax_rate_bps,
        discount: toDiscount(line.discount_type, line.discount_value),
        void: line.status === 'void',
      })),
      billDiscount,
      serviceChargeBps: bill.service_charge_removed ? 0 : rate,
      pricesIncludeTax: config.pricesIncludeTax,
      chargeTax: config.chargeTax,
      roundToRupee: config.roundToRupee,
      extraCharge: extra,
    });
    if (
      billDiscount?.type === 'amount' &&
      billDiscount.value > amounts.grossPaise - amounts.itemDiscountPaise
    ) {
      throw fieldError(
        'value',
        'The discount cannot be more than the bill amount.',
      );
    }
    for (const line of amounts.lines) {
      await trx
        .updateTable('bill_lines')
        .set({
          gross_paise: line.grossPaise,
          item_discount_paise: line.itemDiscountPaise,
          bill_discount_paise: line.billDiscountPaise,
          service_charge_paise: line.serviceChargePaise,
          taxable_paise: line.taxablePaise,
          cgst_paise: line.cgstPaise,
          sgst_paise: line.sgstPaise,
          total_paise: line.totalPaise,
        })
        .where('id', '=', line.id)
        .execute();
    }
    await trx
      .updateTable('bills')
      .set({
        service_charge_bps: rate,
        prices_include_tax: config.pricesIncludeTax,
        charge_tax: config.chargeTax,
        round_to_rupee: config.roundToRupee,
        gross_paise: amounts.grossPaise,
        item_discount_paise: amounts.itemDiscountPaise,
        bill_discount_paise: amounts.billDiscountPaise,
        service_charge_paise: amounts.serviceChargePaise,
        taxable_paise: amounts.taxablePaise,
        cgst_paise: amounts.cgstPaise,
        sgst_paise: amounts.sgstPaise,
        round_off_paise: amounts.roundOffPaise,
        total_paise: amounts.totalPaise,
        charge_label:
          amounts.charge.amountPaise > 0 ? (extra?.label ?? null) : null,
        charge_paise: amounts.charge.amountPaise,
        charge_tax_bps:
          amounts.charge.amountPaise > 0 ? (extra?.taxRateBps ?? 0) : 0,
        charge_taxable_paise: amounts.charge.taxablePaise,
        charge_cgst_paise: amounts.charge.cgstPaise,
        charge_sgst_paise: amounts.charge.sgstPaise,
      })
      .where('id', '=', billId)
      .execute();
    return amounts;
  }

  /** How an outlet works out a bill right now. */
  async config(outletId: string): Promise<BillConfig> {
    const { settings } = await this.outletSettings.getSettings(outletId);
    return this.tenantDb.run(async (trx) => {
      const tenant = await trx
        .selectFrom('tenants')
        .select('prices_include_tax')
        .executeTakeFirstOrThrow();
      const outlet = await trx
        .selectFrom('outlets')
        .select('gst_type')
        .where('id', '=', outletId)
        .executeTakeFirstOrThrow();
      return {
        pricesIncludeTax: tenant.prices_include_tax,
        // Only a regular GST taxpayer charges GST to guests.
        chargeTax: outlet.gst_type === 'regular',
        roundToRupee: settings.rounding === 'nearest_rupee',
        serviceChargeBps: Math.round(settings.serviceChargePercent * 100),
        serviceChargeOrderTypes: settings.serviceChargeOrderTypes,
        orderTypes: settings.orderTypes,
        paymentMethods: settings.paymentMethods,
        printAfterPayment: settings.printAfterPayment,
        kotPrinting: settings.kotPrinting,
        charges: {
          dine_in: 0,
          takeaway: settings.packagingChargePaise,
          delivery: settings.deliveryChargePaise,
        },
        // A charge that goes with the food is taxed like the food.
        chargeTaxBps:
          (
            await trx
              .selectFrom('tax_rates')
              .select('rate_bps')
              .where('is_default', '=', true)
              .executeTakeFirst()
          )?.rate_bps ?? 0,
      };
    });
  }

  private assertOrderType(config: BillConfig, orderType: OrderChannel): void {
    if (!config.orderTypes.includes(orderType)) {
      throw fieldError(
        'orderType',
        `This outlet does not take ${ORDER_TYPE_WORDS[orderType]} orders.`,
      );
    }
  }

  private mayManage(actor: AuthContext): boolean {
    return actor.permissions.includes('billing.manage');
  }

  assertMayManage(actor: AuthContext, message: string): void {
    if (!this.mayManage(actor)) throw forbidden(message);
  }

  /** A bill the person may work with: in their restaurant and at an outlet they are assigned to. */
  async find(trx: Trx, actor: AuthContext, billId: string): Promise<BillRow> {
    const bill = await trx
      .selectFrom('bills')
      .selectAll()
      .where('id', '=', billId)
      .executeTakeFirst();
    if (!bill) throw notFound();
    await this.outletAccess.assertIn(trx, actor, bill.outlet_id);
    return bill;
  }

  private async line(
    trx: Trx,
    billId: string,
    lineId: string,
  ): Promise<LineRow> {
    const line = await trx
      .selectFrom('bill_lines')
      .selectAll()
      .where('id', '=', lineId)
      .where('bill_id', '=', billId)
      .forUpdate()
      .executeTakeFirst();
    if (!line) {
      throw new ApiException(404, 'NOT_FOUND', 'This item is not on the bill.');
    }
    return line;
  }

  async toBill(trx: Trx, bill: BillRow): Promise<Bill> {
    const payments = await trx
      .selectFrom('payments')
      .innerJoin('users', 'users.id', 'payments.created_by')
      .selectAll('payments')
      .select('users.name as created_by_name')
      .where('payments.bill_id', '=', bill.id)
      .orderBy('payments.created_at')
      .execute();
    const refunds = await trx
      .selectFrom('refunds')
      .innerJoin('users', 'users.id', 'refunds.created_by')
      .selectAll('refunds')
      .select('users.name as created_by_name')
      .where('refunds.bill_id', '=', bill.id)
      .orderBy('refunds.created_at')
      .execute();
    const prints = await trx
      .selectFrom('bill_prints')
      .innerJoin('users', 'users.id', 'bill_prints.printed_by')
      .select(['bill_prints.duplicate', 'bill_prints.printed_at'])
      .select('users.name as printed_by_name')
      .where('bill_prints.bill_id', '=', bill.id)
      .orderBy('bill_prints.printed_at')
      .execute();
    const people = await trx
      .selectFrom('users')
      .select(['id', 'name'])
      .where(
        'id',
        'in',
        [bill.created_by, bill.finalised_by, bill.cancelled_by].filter(
          (id): id is string => id !== null,
        ),
      )
      .execute();
    const nameOf = (id: string | null) =>
      people.find((p) => p.id === id)?.name ?? null;
    const issuer = { name: nameOf(bill.finalised_by) };
    const left = (method: PaymentMethod) =>
      payments
        .filter((p) => p.method === method)
        .reduce((sum, p) => sum + p.amount_paise, 0) -
      refunds
        .filter((r) => r.method === method)
        .reduce((sum, r) => sum + r.amount_paise, 0);
    const methodWord = {
      cash: 'Cash',
      card: 'Card',
      upi: 'UPI',
      online: 'Online',
    } as const;
    const events: Bill['events'] = [
      {
        type: 'created' as const,
        at: bill.created_at,
        byName: nameOf(bill.created_by) ?? '',
        detail: null,
        amountPaise: null,
      },
      ...(bill.finalised_at
        ? [
            {
              type: 'issued' as const,
              at: bill.finalised_at,
              byName: nameOf(bill.finalised_by) ?? '',
              detail: bill.invoice_number,
              amountPaise: bill.total_paise,
            },
          ]
        : []),
      ...payments.map((p) => ({
        type: 'payment' as const,
        at: p.created_at,
        byName: p.created_by_name,
        detail: [methodWord[p.method], p.reference].filter(Boolean).join(' · '),
        amountPaise: p.amount_paise,
      })),
      ...refunds.map((r) => ({
        type: 'refund' as const,
        at: r.created_at,
        byName: r.created_by_name,
        detail: `${methodWord[r.method]} · ${r.reason}`,
        amountPaise: r.amount_paise,
      })),
      ...prints.map((p) => ({
        type: 'printed' as const,
        at: p.printed_at,
        byName: p.printed_by_name,
        detail: p.duplicate ? 'Duplicate copy' : null,
        amountPaise: null,
      })),
      ...(bill.cancelled_at
        ? [
            {
              type: 'cancelled' as const,
              at: bill.cancelled_at,
              byName: nameOf(bill.cancelled_by) ?? '',
              detail: bill.cancel_reason,
              amountPaise: null,
            },
          ]
        : []),
    ]
      // Things done in one step share a time: they are told in the order they happen.
      .sort(
        (a, b) =>
          a.at.getTime() - b.at.getTime() ||
          EVENT_ORDER.indexOf(a.type) - EVENT_ORDER.indexOf(b.type),
      )
      .map((event) => ({ ...event, at: event.at.toISOString() }));
    const fromOrder = bill.order_id
      ? await trx
          .selectFrom('orders')
          .select(['id', 'seq'])
          .where('id', '=', bill.order_id)
          .executeTakeFirst()
      : undefined;
    const [lines, creator] = await Promise.all([
      trx
        .selectFrom('bill_lines')
        .selectAll()
        .where('bill_id', '=', bill.id)
        .orderBy('position')
        .execute(),
      trx
        .selectFrom('users')
        .select('name')
        .where('id', '=', bill.created_by)
        .executeTakeFirst(),
    ]);
    const groups = new Map<
      number,
      {
        rateBps: number;
        taxablePaise: number;
        cgstPaise: number;
        sgstPaise: number;
      }
    >();
    if (bill.charge_tax) {
      for (const line of lines) {
        if (line.status === 'void') continue;
        const group = groups.get(line.tax_rate_bps) ?? {
          rateBps: line.tax_rate_bps,
          taxablePaise: 0,
          cgstPaise: 0,
          sgstPaise: 0,
        };
        group.taxablePaise += line.taxable_paise;
        group.cgstPaise += line.cgst_paise;
        group.sgstPaise += line.sgst_paise;
        groups.set(line.tax_rate_bps, group);
      }
    }
    if (bill.charge_tax && bill.charge_paise > 0) {
      // The charge is taxed too: it joins the group of its rate.
      const group = groups.get(bill.charge_tax_bps) ?? {
        rateBps: bill.charge_tax_bps,
        taxablePaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
      };
      group.taxablePaise += bill.charge_taxable_paise;
      group.cgstPaise += bill.charge_cgst_paise;
      group.sgstPaise += bill.charge_sgst_paise;
      groups.set(bill.charge_tax_bps, group);
    }
    return {
      id: bill.id,
      outletId: bill.outlet_id,
      status: bill.status,
      orderType: bill.order_type,
      tableLabel: bill.table_label,
      customerName: bill.customer_name,
      customerPhone: bill.customer_phone,
      customerGstin: bill.customer_gstin,
      notes: bill.notes,
      lines: lines.map((line) => ({
        id: line.id,
        itemId: line.item_id,
        variantId: line.variant_id,
        name: line.name,
        variantName: line.variant_name,
        code: line.code,
        hsnCode: line.hsn_code,
        foodType: line.food_type,
        modifiers: (line.modifiers as ModifierSnapshot[]).map((m) => ({
          groupName: m.groupName,
          name: m.name,
          pricePaise: m.pricePaise,
        })),
        unitPricePaise: line.unit_price_paise,
        quantity: line.quantity,
        taxRateBps: line.tax_rate_bps,
        discount:
          line.discount_type && line.discount_value
            ? {
                type: line.discount_type,
                value: line.discount_value,
                reason: line.discount_reason,
              }
            : null,
        status: line.status,
        voidReason: line.void_reason,
        sentToKitchen: line.kot_sent_at !== null,
        grossPaise: line.gross_paise,
        itemDiscountPaise: line.item_discount_paise,
        totalPaise: line.total_paise,
      })),
      discount:
        bill.discount_type && bill.discount_value
          ? {
              type: bill.discount_type,
              value: bill.discount_value,
              reason: bill.discount_reason,
            }
          : null,
      serviceCharge: {
        rateBps: bill.service_charge_bps,
        removed: bill.service_charge_removed,
        removedReason: bill.service_charge_removed_reason,
      },
      charge:
        bill.charge_paise > 0
          ? {
              label: bill.charge_label ?? 'Charge',
              amountPaise: bill.charge_paise,
              taxRateBps: bill.charge_tax_bps,
            }
          : null,
      pricesIncludeTax: bill.prices_include_tax,
      chargeTax: bill.charge_tax,
      amounts: {
        grossPaise: bill.gross_paise,
        itemDiscountPaise: bill.item_discount_paise,
        billDiscountPaise: bill.bill_discount_paise,
        serviceChargePaise: bill.service_charge_paise,
        chargePaise: bill.charge_paise,
        taxablePaise: bill.taxable_paise,
        cgstPaise: bill.cgst_paise,
        sgstPaise: bill.sgst_paise,
        roundOffPaise: bill.round_off_paise,
        totalPaise: bill.total_paise,
        paidPaise: bill.paid_paise,
        duePaise: bill.total_paise - bill.paid_paise,
        refundedPaise: bill.refunded_paise,
      },
      taxGroups: [...groups.values()].sort((a, b) => a.rateBps - b.rateBps),
      invoiceNumber: bill.invoice_number,
      order: fromOrder ? { id: fromOrder.id, number: fromOrder.seq } : null,
      documentType: bill.document_type,
      seller: (bill.seller as Seller | null) ?? null,
      businessDate: bill.business_date,
      issuedAt: bill.finalised_at?.toISOString() ?? null,
      issuedByName: issuer.name,
      payments: payments.map((payment) => ({
        id: payment.id,
        method: payment.method,
        amountPaise: payment.amount_paise,
        tenderedPaise: payment.tendered_paise,
        changePaise: payment.change_paise,
        reference: payment.reference,
        cardLast4: payment.card_last4,
        createdAt: payment.created_at.toISOString(),
        createdByName: payment.created_by_name,
      })),
      refunds: refunds.map((refund) => ({
        id: refund.id,
        method: refund.method,
        amountPaise: refund.amount_paise,
        reason: refund.reason,
        items: refund.items as { name: string; quantity: number }[],
        createdAt: refund.created_at.toISOString(),
        createdByName: refund.created_by_name,
      })),
      refundable: {
        cash: left('cash'),
        card: left('card'),
        upi: left('upi'),
        online: left('online'),
      },
      printCount: prints.length,
      events,
      cancelReason: bill.cancel_reason,
      cancelledAt: bill.cancelled_at?.toISOString() ?? null,
      cancelledByName: nameOf(bill.cancelled_by),
      createdAt: bill.created_at.toISOString(),
      createdByName: creator?.name ?? '',
    };
  }

  async audit(
    trx: Trx,
    actor: AuthContext,
    action: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    const request = RequestContext.get();
    // The outlet's name is kept with the entry, so it still reads well if the outlet is renamed.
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
    if (typeof metadata.outletId === 'string') {
      // Whatever is worth a line in the log is worth showing on open screens at once.
      this.realtime.announce(actor.tenantId, metadata.outletId, {
        topic: action.split('.')[0],
        action,
        billId: metadata.billId,
        orderId: metadata.orderId,
      });
    }
  }
}
