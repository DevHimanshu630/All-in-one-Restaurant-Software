import { Injectable, Logger } from '@nestjs/common';
import { type Selectable, sql, type Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { stateName } from '../common/india.js';
import {
  type Paginated,
  paginated,
  toLimitOffset,
} from '../common/pagination.js';
import { financialYear } from '../billing/invoice-number.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type {
  BaseUnit,
  Database,
  PurchaseOrdersTable,
  PurchaseOrderStatus,
} from '../database/types.js';
import { LedgerService, trim } from '../inventory/ledger.service.js';
import { qty, valuePaise } from '../inventory/quantity.js';
import { MailService } from '../mail/mail.service.js';
import { purchaseOrderEmail } from '../mail/templates.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import { outletSetting } from '../recipes/selling.js';
import { type PdfOrder, purchaseOrderPdf, rupees } from './po-pdf.js';
import type {
  OrderInput,
  OrdersQuery,
  SendInput,
} from './purchasing.schemas.js';
import { SuppliersService } from './suppliers.service.js';

type Trx = Transaction<Database>;
type OrderRow = Selectable<PurchaseOrdersTable>;

export interface SupplierSnapshot {
  name: string;
  code: string;
  gstin: string | null;
  addressLines: string[];
  paymentTermsDays: number | null;
  contactName: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
}

export interface PurchaseOrderLine {
  id: string;
  itemId: string;
  itemName: string;
  baseUnit: BaseUnit;
  quantity: number;
  enteredQuantity: number;
  enteredUnit: string;
  /** What to send back as `unit` when the order is edited. */
  unit: string;
  pricePaise: number;
  amountPaise: number;
  gstRate: number;
  taxPaise: number;
}

export interface PurchaseOrder {
  id: string;
  outletId: string;
  number: string;
  status: PurchaseOrderStatus;
  supplierId: string;
  supplier: SupplierSnapshot;
  expectedOn: string | null;
  note: string | null;
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  lineCount: number;
  createdAt: string;
  createdBy: string | null;
  submittedAt: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
  sentAt: string | null;
  sentTo: string | null;
  cancelReason: string | null;
  /** Whether the person asking may approve or reject it now. */
  canDecide: boolean;
  /** Why not, when it is waiting and they have the permission. */
  decideProblem: string | null;
  requisitionNumber: number | null;
  lines?: PurchaseOrderLine[];
  history?: {
    type: string;
    at: string;
    by: string | null;
    detail: Record<string, unknown>;
  }[];
}

const notFound = () =>
  new ApiException(404, 'NOT_FOUND', 'Purchase order not found.');
const iso = (value: Date | null) => (value ? value.toISOString() : null);
const fieldError = (field: string, message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { field, message },
  ]);

/**
 * Purchase orders: what an outlet asks a supplier to deliver, at what price.
 * An order is approved before it goes out, and nothing on an approved order
 * changes. Stock changes only when the goods are received.
 */
@Injectable()
export class PurchaseOrdersService {
  private readonly logger = new Logger(PurchaseOrdersService.name);

  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly outletAccess: OutletAccessService,
    private readonly ledger: LedgerService,
    private readonly suppliers: SuppliersService,
    private readonly mail: MailService,
  ) {}

  async list(
    actor: AuthContext,
    outletId: string,
    query: OrdersQuery,
  ): Promise<Paginated<PurchaseOrder> & { awaiting: number }> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const limitPaise = await outletSetting(
        trx,
        outletId,
        'purchaseApprovalLimitPaise',
      );
      // What this person may decide: everything for the owner, up to the
      // outlet limit for anyone else who approves.
      const capped = actor.role !== 'owner' && limitPaise > 0;
      let base = trx
        .selectFrom('purchase_orders')
        .where('outlet_id', '=', outletId);
      if (query.status) base = base.where('status', '=', query.status);
      if (query.awaitingMe) {
        base = base.where('status', '=', 'pending');
        if (capped) base = base.where('total_paise', '<=', String(limitPaise));
      }
      if (query.supplierId) {
        base = base.where('supplier_id', '=', query.supplierId);
      }
      if (query.search) {
        const like = `%${query.search.replace(/[\\%_]/g, '\\$&')}%`;
        base = base.where((eb) =>
          eb.or([
            eb('number', 'ilike', like),
            eb(sql<string>`supplier->>'name'`, 'ilike', like),
          ]),
        );
      }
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
      const data: PurchaseOrder[] = [];
      for (const { id } of ids) {
        data.push(await this.read(trx, actor, id, false, limitPaise));
      }
      let waiting = trx
        .selectFrom('purchase_orders')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('outlet_id', '=', outletId)
        .where('status', '=', 'pending');
      if (capped) {
        waiting = waiting.where('total_paise', '<=', String(limitPaise));
      }
      const awaiting = actor.permissions.includes('purchasing.approve')
        ? await waiting.executeTakeFirstOrThrow()
        : { n: '0' };
      return {
        ...paginated(data, Number(total.n), query),
        awaiting: Number(awaiting.n),
      };
    });
  }

  async get(actor: AuthContext, id: string): Promise<PurchaseOrder> {
    return this.tenantDb.run(async (trx) => {
      const order = await this.read(trx, actor, id);
      await this.outletAccess.assertIn(trx, actor, order.outletId);
      return order;
    });
  }

  async create(
    actor: AuthContext,
    outletId: string,
    input: OrderInput,
  ): Promise<PurchaseOrder> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const order = await this.createIn(trx, actor, outletId, input);
      return this.read(trx, actor, order.id);
    });
  }

  /** Creates an order inside the caller's transaction. */
  async createIn(
    trx: Trx,
    actor: AuthContext,
    outletId: string,
    input: OrderInput,
  ): Promise<{ id: string; number: string }> {
    const supplier = await this.suppliers.active(trx, input.supplierId);
    const today = await this.ledger.today(trx, outletId);
    if (input.expectedOn && input.expectedOn < today) {
      throw fieldError(
        'expectedOn',
        'The delivery date cannot be in the past.',
      );
    }
    const fy = financialYear(today);
    // The row stays locked until the order is saved, so two people never
    // get the same number. A number is never used again, even for an order
    // that is cancelled.
    const sequence = await trx
      .insertInto('purchase_order_sequences')
      .values({ tenant_id: actor.tenantId, fy, last_seq: 1 })
      .onConflict((oc) =>
        oc.columns(['tenant_id', 'fy']).doUpdateSet({
          last_seq: sql<number>`purchase_order_sequences.last_seq + 1`,
        }),
      )
      .returning('last_seq')
      .executeTakeFirstOrThrow();
    const number = `PO/${fy}/${String(sequence.last_seq).padStart(4, '0')}`;
    const row = await trx
      .insertInto('purchase_orders')
      .values({
        tenant_id: actor.tenantId,
        outlet_id: outletId,
        number,
        fy,
        seq: sequence.last_seq,
        supplier_id: supplier.id,
        supplier: JSON.stringify(await this.snapshot(trx, supplier.id)),
        expected_on: input.expectedOn ?? null,
        note: input.note ?? null,
        created_by: actor.userId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await this.writeLines(trx, actor, row.id, input);
    await this.event(trx, actor, row.id, 'created');
    await this.ledger.audit(trx, actor, 'purchasing.order_created', {
      outletId,
      purchaseOrderId: row.id,
      number,
      supplier: supplier.name,
    });
    if (input.submit) await this.submitIn(trx, actor, row.id);
    return { id: row.id, number };
  }

  async update(
    actor: AuthContext,
    id: string,
    input: OrderInput,
  ): Promise<PurchaseOrder> {
    return this.tenantDb.run(async (trx) => {
      const row = await this.lock(trx, actor, id);
      if (row.status !== 'draft' && row.status !== 'rejected') {
        throw new ApiException(
          409,
          'ORDER_NOT_EDITABLE',
          row.status === 'approved'
            ? 'This order is approved. Reopen it to change it; it will then need approval again.'
            : row.status === 'pending'
              ? 'This order is waiting for approval and cannot be changed.'
              : 'This order can no longer be changed.',
        );
      }
      const supplier = await this.suppliers.active(trx, input.supplierId);
      const today = await this.ledger.today(trx, row.outlet_id);
      if (input.expectedOn && input.expectedOn < today) {
        throw fieldError(
          'expectedOn',
          'The delivery date cannot be in the past.',
        );
      }
      await trx
        .updateTable('purchase_orders')
        .set({
          supplier_id: supplier.id,
          supplier: JSON.stringify(await this.snapshot(trx, supplier.id)),
          expected_on: input.expectedOn ?? null,
          note: input.note ?? null,
          status: 'draft',
        })
        .where('id', '=', id)
        .execute();
      await trx
        .deleteFrom('purchase_order_lines')
        .where('purchase_order_id', '=', id)
        .execute();
      await this.writeLines(trx, actor, id, input);
      await this.event(trx, actor, id, 'edited');
      if (input.submit) await this.submitIn(trx, actor, id);
      return this.read(trx, actor, id);
    });
  }

  async submit(actor: AuthContext, id: string): Promise<PurchaseOrder> {
    return this.tenantDb.run(async (trx) => {
      await this.lock(trx, actor, id);
      await this.submitIn(trx, actor, id);
      return this.read(trx, actor, id);
    });
  }

  private async submitIn(trx: Trx, actor: AuthContext, id: string) {
    const row = await trx
      .selectFrom('purchase_orders')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    if (row.status === 'pending') return;
    if (row.status !== 'draft' && row.status !== 'rejected') {
      throw new ApiException(
        409,
        'ORDER_NOT_EDITABLE',
        'This order has already been sent for approval.',
      );
    }
    await trx
      .updateTable('purchase_orders')
      .set({
        status: 'pending',
        submitted_by: actor.userId,
        submitted_at: sql`now()`,
        decided_by: null,
        decided_at: null,
        decision_note: null,
      })
      .where('id', '=', id)
      .execute();
    await this.event(trx, actor, id, 'submitted');
    await this.ledger.audit(trx, actor, 'purchasing.order_submitted', {
      outletId: row.outlet_id,
      purchaseOrderId: id,
      number: row.number,
      totalPaise: Number(row.total_paise),
    });
  }

  async decide(
    actor: AuthContext,
    id: string,
    approve: boolean,
    note: string | null,
  ): Promise<PurchaseOrder> {
    return this.tenantDb.run(async (trx) => {
      const row = await this.lock(trx, actor, id);
      if (row.status !== 'pending') {
        throw new ApiException(
          409,
          'ORDER_NOT_WAITING',
          row.status === 'draft' || row.status === 'rejected'
            ? 'This order has not been sent for approval yet.'
            : 'This order has already been decided.',
        );
      }
      const limit = await outletSetting(
        trx,
        row.outlet_id,
        'purchaseApprovalLimitPaise',
      );
      const problem = this.decideProblem(actor, row, limit);
      if (problem) throw new ApiException(403, 'APPROVAL_LIMIT', problem);
      await trx
        .updateTable('purchase_orders')
        .set({
          status: approve ? 'approved' : 'rejected',
          decided_by: actor.userId,
          decided_at: sql`now()`,
          decision_note: note,
        })
        .where('id', '=', id)
        .execute();
      await this.event(trx, actor, id, approve ? 'approved' : 'rejected', {
        note,
      });
      await this.ledger.audit(
        trx,
        actor,
        approve ? 'purchasing.order_approved' : 'purchasing.order_rejected',
        {
          outletId: row.outlet_id,
          purchaseOrderId: id,
          number: row.number,
          totalPaise: Number(row.total_paise),
          note,
        },
      );
      return this.read(trx, actor, id);
    });
  }

  /** Takes an approved order back to a draft so it can be changed. It then needs approval again. */
  async reopen(actor: AuthContext, id: string): Promise<PurchaseOrder> {
    return this.tenantDb.run(async (trx) => {
      const row = await this.lock(trx, actor, id);
      if (row.status !== 'approved' && row.status !== 'pending') {
        throw new ApiException(
          409,
          'ORDER_NOT_EDITABLE',
          row.status === 'sent'
            ? 'This order has gone to the supplier. Cancel it and make a new one instead.'
            : 'This order is not waiting or approved.',
        );
      }
      await trx
        .updateTable('purchase_orders')
        .set({
          status: 'draft',
          decided_by: null,
          decided_at: null,
          decision_note: null,
        })
        .where('id', '=', id)
        .execute();
      await this.event(trx, actor, id, 'reopened');
      await this.ledger.audit(trx, actor, 'purchasing.order_reopened', {
        outletId: row.outlet_id,
        purchaseOrderId: id,
        number: row.number,
      });
      return this.read(trx, actor, id);
    });
  }

  async cancel(
    actor: AuthContext,
    id: string,
    reason: string,
  ): Promise<PurchaseOrder> {
    return this.tenantDb.run(async (trx) => {
      const row = await this.lock(trx, actor, id);
      if (row.status === 'cancelled') {
        throw new ApiException(
          409,
          'ORDER_CANCELLED',
          'This order is already cancelled.',
        );
      }
      await trx
        .updateTable('purchase_orders')
        .set({
          status: 'cancelled',
          cancelled_by: actor.userId,
          cancelled_at: sql`now()`,
          cancel_reason: reason,
        })
        .where('id', '=', id)
        .execute();
      await this.event(trx, actor, id, 'cancelled', { reason });
      await this.ledger.audit(trx, actor, 'purchasing.order_cancelled', {
        outletId: row.outlet_id,
        purchaseOrderId: id,
        number: row.number,
        reason,
      });
      return this.read(trx, actor, id);
    });
  }

  /**
   * Sends an approved order to the supplier by email with the PDF, or
   * records that it was handed over another way. If the email does not go,
   * the order is not marked as sent.
   */
  async send(
    actor: AuthContext,
    id: string,
    input: SendInput,
  ): Promise<PurchaseOrder> {
    const prepared = await this.tenantDb.run(async (trx) => {
      const row = await this.find(trx, id);
      await this.outletAccess.assertIn(trx, actor, row.outlet_id);
      if (row.status !== 'approved' && row.status !== 'sent') {
        throw new ApiException(
          409,
          'ORDER_NOT_APPROVED',
          'Only an approved order can be sent to the supplier.',
        );
      }
      const pdf = await this.pdfOf(trx, row);
      const sender = await trx
        .selectFrom('users')
        .select('name')
        .where('id', '=', actor.userId)
        .executeTakeFirst();
      return { row, pdf, sender: sender?.name ?? null };
    });
    const supplier = prepared.row.supplier as SupplierSnapshot;
    let to: string;
    if (input.channel === 'email') {
      const email = input.email ?? supplier.email;
      if (!email) {
        throw fieldError(
          'email',
          `${supplier.name} has no email address. Enter one, or record that the order was given another way.`,
        );
      }
      to = email;
      try {
        await this.mail.send(
          purchaseOrderEmail(
            email,
            {
              number: prepared.row.number,
              buyer: prepared.pdf.order.buyer.name,
              outlet: prepared.pdf.order.buyer.outlet,
              supplier: supplier.contactName ?? supplier.name,
              total: rupees(Number(prepared.row.total_paise)),
              expectedOn: prepared.row.expected_on,
              sender: prepared.sender,
            },
            prepared.pdf.buffer,
          ),
        );
      } catch (error) {
        this.logger.warn(
          `Purchase order ${prepared.row.id} could not be emailed: ${error instanceof Error ? error.message : String(error)}`,
        );
        await this.tenantDb.run((trx) =>
          this.event(trx, actor, id, 'send_failed', { to: email }),
        );
        throw new ApiException(
          502,
          'EMAIL_FAILED',
          'The email could not be sent, so the order is not marked as sent. Try again in a moment, or download the PDF and send it yourself.',
        );
      }
    } else {
      to = input.how ?? 'Given to the supplier';
    }
    return this.tenantDb.run(async (trx) => {
      const row = await this.lock(trx, actor, id);
      if (row.status !== 'approved' && row.status !== 'sent') {
        throw new ApiException(
          409,
          'ORDER_NOT_APPROVED',
          'Only an approved order can be sent to the supplier.',
        );
      }
      await trx
        .updateTable('purchase_orders')
        .set({
          status: 'sent',
          sent_at: sql`now()`,
          sent_by: actor.userId,
          sent_to: to,
        })
        .where('id', '=', id)
        .execute();
      await this.event(trx, actor, id, 'sent', {
        channel: input.channel,
        to,
      });
      await this.ledger.audit(trx, actor, 'purchasing.order_sent', {
        outletId: row.outlet_id,
        purchaseOrderId: id,
        number: row.number,
        channel: input.channel,
        to,
      });
      return this.read(trx, actor, id);
    });
  }

  async pdf(
    actor: AuthContext,
    id: string,
  ): Promise<{ filename: string; buffer: Buffer }> {
    return this.tenantDb.run(async (trx) => {
      const row = await this.find(trx, id);
      await this.outletAccess.assertIn(trx, actor, row.outlet_id);
      const { buffer } = await this.pdfOf(trx, row);
      return {
        filename: `${row.number.replace(/[^A-Za-z0-9-]+/g, '-')}.pdf`,
        buffer,
      };
    });
  }

  async lastPriceFor(
    actor: AuthContext,
    outletId: string,
    itemId: string,
    unit: string,
  ): Promise<{ pricePaise: number }> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      return {
        pricePaise: await this.lastPrice(trx, outletId, itemId, unit),
      };
    });
  }

  /** What was last paid for one `unit` of an item, in paise; 0 when it was never bought. */
  async lastPrice(
    trx: Trx,
    outletId: string,
    itemId: string,
    unit: string,
  ): Promise<number> {
    const item = await this.ledger.item(trx, itemId);
    const last = await trx
      .selectFrom('inventory_price_history')
      .select('unit_cost')
      .where('item_id', '=', itemId)
      .orderBy(sql`(outlet_id = ${outletId})`, 'desc')
      .orderBy('created_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    if (!last) return 0;
    try {
      const resolved = await this.ledger.unit(trx, item, unit);
      return Math.round(Number(last.unit_cost) * Number(resolved.factor));
    } catch {
      return 0;
    }
  }

  // --- Internals --------------------------------------------------------------

  private decideProblem(
    actor: AuthContext,
    row: OrderRow,
    limitPaise: number,
  ): string | null {
    if (actor.role === 'owner' || limitPaise === 0) return null;
    if (Number(row.total_paise) <= limitPaise) return null;
    return `This order is above ${rupees(limitPaise)}, the most a manager may approve at this outlet. The owner has to approve it.`;
  }

  private async pdfOf(trx: Trx, row: OrderRow) {
    const [outlet, tenant, lines, approver] = await Promise.all([
      trx
        .selectFrom('outlets')
        .selectAll()
        .where('id', '=', row.outlet_id)
        .executeTakeFirstOrThrow(),
      trx
        .selectFrom('tenants')
        .select(['name', 'legal_name'])
        .executeTakeFirstOrThrow(),
      this.lines(trx, row.id),
      row.decided_by && row.status !== 'rejected'
        ? trx
            .selectFrom('users')
            .select('name')
            .where('id', '=', row.decided_by)
            .executeTakeFirst()
        : Promise.resolve(undefined),
    ]);
    const supplier = row.supplier as SupplierSnapshot;
    const order: PdfOrder = {
      number: row.number,
      date: (row.submitted_at ?? row.created_at).toISOString().slice(0, 10),
      expectedOn: row.expected_on,
      status: row.status,
      buyer: {
        name: tenant.legal_name ?? tenant.name,
        outlet: outlet.name,
        addressLines: [
          [outlet.address_line1, outlet.address_line2]
            .filter(Boolean)
            .join(', '),
          [outlet.area, outlet.city, outlet.pin_code]
            .filter(Boolean)
            .join(', '),
        ].filter((line) => line !== ''),
        gstin: outlet.gstin,
        phone: outlet.phone,
      },
      supplier: {
        name: supplier.name,
        addressLines: supplier.addressLines,
        gstin: supplier.gstin,
        contact: supplier.contactName,
        phone: supplier.phone,
      },
      lines: lines.map((line) => ({
        name: line.itemName,
        quantity: trim(line.enteredQuantity.toFixed(3)),
        unit: line.enteredUnit,
        pricePaise: line.pricePaise,
        gstRate: line.gstRate,
        amountPaise: line.amountPaise,
      })),
      subtotalPaise: Number(row.subtotal_paise),
      taxPaise: Number(row.tax_paise),
      totalPaise: Number(row.total_paise),
      note: row.note,
      approvedBy: approver?.name ?? null,
    };
    return { order, buffer: await purchaseOrderPdf(order) };
  }

  /** The supplier as it is now, kept on the order so later edits do not rewrite it. */
  private async snapshot(
    trx: Trx,
    supplierId: string,
  ): Promise<SupplierSnapshot> {
    const supplier = await trx
      .selectFrom('suppliers')
      .selectAll()
      .where('id', '=', supplierId)
      .executeTakeFirstOrThrow();
    const contacts = await this.suppliers.contacts(trx, supplierId);
    const contact =
      contacts.find((c) => c.receives_orders) ??
      contacts.find((c) => c.is_primary) ??
      contacts[0];
    return {
      name: supplier.name,
      code: supplier.code,
      gstin: supplier.gstin,
      addressLines: [
        [supplier.address_line1, supplier.address_line2]
          .filter(Boolean)
          .join(', '),
        [supplier.city, stateName(supplier.state_code), supplier.pin_code]
          .filter(Boolean)
          .join(', '),
      ].filter((line) => line !== ''),
      paymentTermsDays: supplier.payment_terms_days,
      contactName: contact?.name ?? null,
      phone: contact?.phone ?? null,
      whatsapp: contact?.whatsapp ?? contact?.phone ?? null,
      email: contact?.email ?? null,
    };
  }

  private async writeLines(
    trx: Trx,
    actor: AuthContext,
    id: string,
    input: OrderInput,
  ) {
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
      await trx
        .insertInto('purchase_order_lines')
        .values({
          tenant_id: actor.tenantId,
          purchase_order_id: id,
          position,
          item_id: item.id,
          quantity: measured.base,
          entered_quantity: measured.entered.quantity,
          entered_unit: measured.entered.unit,
          pack_unit_id: measured.entered.packUnitId,
          price_paise: line.pricePaise,
          amount_paise: amount,
          gst_rate: line.gstRate,
          tax_paise: lineTax,
        })
        .execute();
    }
    await trx
      .updateTable('purchase_orders')
      .set({
        subtotal_paise: subtotal,
        tax_paise: tax,
        total_paise: subtotal + tax,
      })
      .where('id', '=', id)
      .execute();
  }

  private async event(
    trx: Trx,
    actor: AuthContext,
    id: string,
    type: string,
    detail: Record<string, unknown> = {},
  ) {
    await trx
      .insertInto('purchase_order_events')
      .values({
        tenant_id: actor.tenantId,
        purchase_order_id: id,
        type,
        detail: JSON.stringify(detail),
        created_by: actor.userId,
      })
      .execute();
  }

  private async find(trx: Trx, id: string): Promise<OrderRow> {
    const row = await trx
      .selectFrom('purchase_orders')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    if (!row) throw notFound();
    return row;
  }

  private async lock(trx: Trx, actor: AuthContext, id: string) {
    const row = await trx
      .selectFrom('purchase_orders')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
    if (!row) throw notFound();
    await this.outletAccess.assertIn(trx, actor, row.outlet_id);
    return row;
  }

  private async lines(trx: Trx, id: string): Promise<PurchaseOrderLine[]> {
    const rows = await trx
      .selectFrom('purchase_order_lines as l')
      .innerJoin('inventory_items as i', 'i.id', 'l.item_id')
      .select([
        'l.id',
        'l.item_id',
        'l.quantity',
        'l.entered_quantity',
        'l.entered_unit',
        'l.pack_unit_id',
        'l.price_paise',
        'l.amount_paise',
        'l.gst_rate',
        'l.tax_paise',
        'i.name',
        'i.base_unit',
      ])
      .where('l.purchase_order_id', '=', id)
      .orderBy('l.position')
      .execute();
    return rows.map((line) => ({
      id: line.id,
      itemId: line.item_id,
      itemName: line.name,
      baseUnit: line.base_unit,
      quantity: qty(line.quantity),
      enteredQuantity: qty(line.entered_quantity),
      enteredUnit: line.entered_unit,
      unit: line.pack_unit_id ?? line.entered_unit.toLowerCase(),
      pricePaise: Number(line.price_paise),
      amountPaise: Number(line.amount_paise),
      gstRate: Number(line.gst_rate),
      taxPaise: Number(line.tax_paise),
    }));
  }

  private async read(
    trx: Trx,
    actor: AuthContext,
    id: string,
    full = true,
    knownLimit?: number,
  ): Promise<PurchaseOrder> {
    const row = await trx
      .selectFrom('purchase_orders as o')
      .leftJoin('users as c', 'c.id', 'o.created_by')
      .leftJoin('users as d', 'd.id', 'o.decided_by')
      .leftJoin('purchase_requisitions as r', 'r.purchase_order_id', 'o.id')
      .selectAll('o')
      .select((eb) => [
        'c.name as created_name',
        'd.name as decided_name',
        'r.number as requisition_number',
        eb
          .selectFrom('purchase_order_lines as l')
          .select(eb.fn.countAll<string>().as('n'))
          .whereRef('l.purchase_order_id', '=', 'o.id')
          .as('line_count'),
      ])
      .where('o.id', '=', id)
      .executeTakeFirst();
    if (!row) throw notFound();
    const may = actor.permissions.includes('purchasing.approve');
    const limit =
      knownLimit ??
      (await outletSetting(trx, row.outlet_id, 'purchaseApprovalLimitPaise'));
    const problem =
      row.status === 'pending' && may
        ? this.decideProblem(actor, row, limit)
        : null;
    const history = full
      ? await trx
          .selectFrom('purchase_order_events as e')
          .leftJoin('users as u', 'u.id', 'e.created_by')
          .select(['e.type', 'e.detail', 'e.created_at', 'u.name'])
          .where('e.purchase_order_id', '=', id)
          .orderBy('e.created_at')
          .execute()
      : undefined;
    return {
      id: row.id,
      outletId: row.outlet_id,
      number: row.number,
      status: row.status,
      supplierId: row.supplier_id,
      supplier: row.supplier as SupplierSnapshot,
      expectedOn: row.expected_on,
      note: row.note,
      subtotalPaise: Number(row.subtotal_paise),
      taxPaise: Number(row.tax_paise),
      totalPaise: Number(row.total_paise),
      lineCount: Number(row.line_count ?? 0),
      createdAt: row.created_at.toISOString(),
      createdBy: row.created_name,
      submittedAt: iso(row.submitted_at),
      decidedAt: iso(row.decided_at),
      decidedBy: row.decided_name,
      decisionNote: row.decision_note,
      sentAt: iso(row.sent_at),
      sentTo: row.sent_to,
      cancelReason: row.cancel_reason,
      canDecide: row.status === 'pending' && may && problem === null,
      decideProblem: problem,
      requisitionNumber: row.requisition_number,
      lines: full ? await this.lines(trx, id) : undefined,
      history: history?.map((event) => ({
        type: event.type,
        at: event.created_at.toISOString(),
        by: event.name,
        detail: (event.detail ?? {}) as Record<string, unknown>,
      })),
    };
  }
}
