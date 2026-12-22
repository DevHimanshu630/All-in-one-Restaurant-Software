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
  RequisitionStatus,
} from '../database/types.js';
import { LedgerService } from '../inventory/ledger.service.js';
import { COST_UNIT, qty } from '../inventory/quantity.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';
import type {
  RequisitionInput,
  RequisitionsQuery,
} from './purchasing.schemas.js';

type Trx = Transaction<Database>;

export interface RequisitionLine {
  id: string;
  itemId: string;
  itemName: string;
  baseUnit: BaseUnit;
  quantity: number;
  enteredQuantity: number;
  enteredUnit: string;
  note: string | null;
  /** Stock in hand at the outlet now, in the base unit. */
  inStock: number;
}

export interface Requisition {
  id: string;
  outletId: string;
  number: number;
  status: RequisitionStatus;
  neededOn: string | null;
  note: string | null;
  lineCount: number;
  createdAt: string;
  createdBy: string | null;
  createdById: string | null;
  submittedAt: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
  purchaseOrderId: string | null;
  purchaseOrderNumber: string | null;
  lines?: RequisitionLine[];
}

export interface Suggestion {
  itemId: string;
  itemName: string;
  baseUnit: BaseUnit;
  inStock: number;
  minLevel: number;
  /** What to ask for, in `unit`. */
  quantity: number;
  unit: string;
}

const notFound = () =>
  new ApiException(404, 'NOT_FOUND', 'Purchase request not found.');
const iso = (value: Date | null) => (value ? value.toISOString() : null);
const manages = (actor: AuthContext) =>
  actor.permissions.includes('purchasing.manage');

/**
 * Purchase requests: the kitchen or the store asks for things to be bought,
 * a manager decides, and an approved request becomes a purchase order. The
 * step is there for restaurants that want it; an order can be made without.
 */
@Injectable()
export class RequisitionsService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly outletAccess: OutletAccessService,
    private readonly ledger: LedgerService,
    private readonly orders: PurchaseOrdersService,
  ) {}

  async list(
    actor: AuthContext,
    outletId: string,
    query: RequisitionsQuery,
  ): Promise<Paginated<Requisition>> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      let base = trx
        .selectFrom('purchase_requisitions')
        .where('outlet_id', '=', outletId);
      if (query.status) base = base.where('status', '=', query.status);
      // Someone who only asks sees what they asked for.
      if (query.mine || !manages(actor)) {
        base = base.where('created_by', '=', actor.userId);
      } else {
        // Another person's draft is not yet anyone else's business.
        base = base.where((eb) =>
          eb.or([
            eb('status', '<>', 'draft'),
            eb('created_by', '=', actor.userId),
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
      const data: Requisition[] = [];
      for (const { id } of ids) data.push(await this.read(trx, id, false));
      return paginated(data, Number(total.n), query);
    });
  }

  async get(actor: AuthContext, id: string): Promise<Requisition> {
    return this.tenantDb.run(async (trx) => {
      const requisition = await this.read(trx, id);
      await this.outletAccess.assertIn(trx, actor, requisition.outletId);
      this.assertSees(actor, requisition);
      return requisition;
    });
  }

  /** Items at or below their minimum level, with what would fill them up again. */
  async suggestions(
    actor: AuthContext,
    outletId: string,
  ): Promise<Suggestion[]> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const rows = await trx
        .selectFrom('stock_balances as b')
        .innerJoin('inventory_items as i', 'i.id', 'b.item_id')
        .select([
          'i.id',
          'i.name',
          'i.base_unit',
          'b.quantity',
          'b.min_level',
          'b.reorder_quantity',
        ])
        .where('b.outlet_id', '=', outletId)
        .where('i.status', '=', 'active')
        .where('b.min_level', 'is not', null)
        .whereRef('b.quantity', '<=', 'b.min_level')
        .orderBy('i.name')
        .execute();
      return rows.map((row) => {
        const unit = COST_UNIT[row.base_unit];
        // The quantity the item is set to be reordered in; without one,
        // enough to be back at twice the minimum.
        const base =
          row.reorder_quantity !== null && Number(row.reorder_quantity) > 0
            ? Number(row.reorder_quantity)
            : Math.max(
                Number(row.min_level) * 2 - Math.max(Number(row.quantity), 0),
                Number(row.min_level),
              );
        const quantity = Math.max(
          Math.ceil((base / unit.factor) * 100) / 100,
          0.01,
        );
        return {
          itemId: row.id,
          itemName: row.name,
          baseUnit: row.base_unit,
          inStock: qty(row.quantity),
          minLevel: qty(row.min_level ?? '0'),
          quantity,
          unit: unit.code,
        };
      });
    });
  }

  async create(
    actor: AuthContext,
    outletId: string,
    input: RequisitionInput,
  ): Promise<Requisition> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, outletId);
      const number = await this.ledger.nextNumber(
        trx,
        actor.tenantId,
        outletId,
        'requisition',
      );
      const row = await trx
        .insertInto('purchase_requisitions')
        .values({
          tenant_id: actor.tenantId,
          outlet_id: outletId,
          number,
          needed_on: input.neededOn ?? null,
          note: input.note ?? null,
          created_by: actor.userId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await this.writeLines(trx, actor, row.id, input);
      if (input.submit) await this.submitIn(trx, actor, row.id);
      return this.read(trx, row.id);
    });
  }

  async update(
    actor: AuthContext,
    id: string,
    input: RequisitionInput,
  ): Promise<Requisition> {
    return this.tenantDb.run(async (trx) => {
      const row = await this.lock(trx, actor, id);
      if (row.status !== 'draft' && row.status !== 'rejected') {
        throw new ApiException(
          409,
          'REQUEST_NOT_EDITABLE',
          'This request has been sent for a decision and can no longer be changed.',
        );
      }
      if (row.created_by !== actor.userId) {
        throw new ApiException(
          403,
          'FORBIDDEN',
          'Only the person who made a request can change it.',
        );
      }
      await trx
        .updateTable('purchase_requisitions')
        .set({
          needed_on: input.neededOn ?? null,
          note: input.note ?? null,
          // A rejected request that is changed starts again.
          status: 'draft',
          decided_by: null,
          decided_at: null,
        })
        .where('id', '=', id)
        .execute();
      await trx
        .deleteFrom('purchase_requisition_lines')
        .where('requisition_id', '=', id)
        .execute();
      await this.writeLines(trx, actor, id, input);
      if (input.submit) await this.submitIn(trx, actor, id);
      return this.read(trx, id);
    });
  }

  async submit(actor: AuthContext, id: string): Promise<Requisition> {
    return this.tenantDb.run(async (trx) => {
      const row = await this.lock(trx, actor, id);
      if (row.created_by !== actor.userId) {
        throw new ApiException(
          403,
          'FORBIDDEN',
          'Only the person who made a request can send it.',
        );
      }
      await this.submitIn(trx, actor, id);
      return this.read(trx, id);
    });
  }

  private async submitIn(trx: Trx, actor: AuthContext, id: string) {
    const row = await trx
      .selectFrom('purchase_requisitions')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    if (row.status === 'submitted') return;
    if (row.status !== 'draft') {
      throw new ApiException(
        409,
        'REQUEST_NOT_EDITABLE',
        'This request has already been decided.',
      );
    }
    await trx
      .updateTable('purchase_requisitions')
      .set({ status: 'submitted', submitted_at: sql`now()` })
      .where('id', '=', id)
      .execute();
    await this.ledger.audit(trx, actor, 'purchasing.request_submitted', {
      outletId: row.outlet_id,
      requisitionId: id,
      number: row.number,
    });
  }

  async decide(
    actor: AuthContext,
    id: string,
    approve: boolean,
    note: string | null,
  ): Promise<Requisition> {
    return this.tenantDb.run(async (trx) => {
      const row = await this.lock(trx, actor, id);
      if (row.status !== 'submitted') {
        throw new ApiException(
          409,
          'REQUEST_NOT_WAITING',
          row.status === 'draft'
            ? 'This request has not been sent for a decision yet.'
            : 'This request has already been decided.',
        );
      }
      await trx
        .updateTable('purchase_requisitions')
        .set({
          status: approve ? 'approved' : 'rejected',
          decided_by: actor.userId,
          decided_at: sql`now()`,
          decision_note: note,
        })
        .where('id', '=', id)
        .execute();
      await this.ledger.audit(
        trx,
        actor,
        approve ? 'purchasing.request_approved' : 'purchasing.request_rejected',
        {
          outletId: row.outlet_id,
          requisitionId: id,
          number: row.number,
          note,
        },
      );
      return this.read(trx, id);
    });
  }

  /** Makes a draft purchase order from an approved request, once. */
  async convert(
    actor: AuthContext,
    id: string,
    supplierId: string,
  ): Promise<Requisition> {
    return this.tenantDb.run(async (trx) => {
      const row = await this.lock(trx, actor, id);
      if (row.status === 'converted') {
        throw new ApiException(
          409,
          'REQUEST_CONVERTED',
          'A purchase order has already been made from this request.',
        );
      }
      if (row.status !== 'approved') {
        throw new ApiException(
          409,
          'REQUEST_NOT_APPROVED',
          'Only an approved request can become a purchase order.',
        );
      }
      const lines = await trx
        .selectFrom('purchase_requisition_lines')
        .selectAll()
        .where('requisition_id', '=', id)
        .orderBy('position')
        .execute();
      // A date that has gone by is not carried over: the order would not save.
      const today = await this.ledger.today(trx, row.outlet_id);
      const order = await this.orders.createIn(trx, actor, row.outlet_id, {
        supplierId,
        expectedOn:
          row.needed_on && row.needed_on >= today ? row.needed_on : null,
        note: row.note,
        submit: false,
        lines: await Promise.all(
          lines.map(async (line) => ({
            itemId: line.item_id,
            quantity: Number(line.entered_quantity),
            unit: line.pack_unit_id ?? line.entered_unit,
            pricePaise: await this.orders.lastPrice(
              trx,
              row.outlet_id,
              line.item_id,
              line.pack_unit_id ?? line.entered_unit,
            ),
            gstRate: 0,
          })),
        ),
      });
      await trx
        .updateTable('purchase_requisitions')
        .set({
          status: 'converted',
          purchase_order_id: order.id,
          converted_by: actor.userId,
          converted_at: sql`now()`,
        })
        .where('id', '=', id)
        .execute();
      await this.ledger.audit(trx, actor, 'purchasing.request_converted', {
        outletId: row.outlet_id,
        requisitionId: id,
        number: row.number,
        purchaseOrder: order.number,
      });
      return this.read(trx, id);
    });
  }

  // --- Internals --------------------------------------------------------------

  private assertSees(actor: AuthContext, requisition: Requisition) {
    if (manages(actor) && requisition.status !== 'draft') return;
    if (requisition.createdById === actor.userId) return;
    throw notFound();
  }

  private async lock(trx: Trx, actor: AuthContext, id: string) {
    const row = await trx
      .selectFrom('purchase_requisitions')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
    if (!row) throw notFound();
    await this.outletAccess.assertIn(trx, actor, row.outlet_id);
    return row;
  }

  private async writeLines(
    trx: Trx,
    actor: AuthContext,
    id: string,
    input: RequisitionInput,
  ) {
    const seen = new Set<string>();
    for (const [position, line] of input.lines.entries()) {
      const at = `lines.${position}`;
      if (seen.has(line.itemId)) {
        throw new ApiException(
          400,
          'VALIDATION_FAILED',
          'Request validation failed',
          [
            {
              field: `${at}.itemId`,
              message: 'This item is already on the request.',
            },
          ],
        );
      }
      seen.add(line.itemId);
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
        .insertInto('purchase_requisition_lines')
        .values({
          tenant_id: actor.tenantId,
          requisition_id: id,
          position,
          item_id: item.id,
          quantity: measured.base,
          entered_quantity: measured.entered.quantity,
          entered_unit: measured.entered.unit,
          pack_unit_id: measured.entered.packUnitId,
          note: line.note ?? null,
        })
        .execute();
    }
  }

  private async read(
    trx: Trx,
    id: string,
    withLines = true,
  ): Promise<Requisition> {
    const row = await trx
      .selectFrom('purchase_requisitions as r')
      .leftJoin('users as c', 'c.id', 'r.created_by')
      .leftJoin('users as d', 'd.id', 'r.decided_by')
      .leftJoin('purchase_orders as o', 'o.id', 'r.purchase_order_id')
      .selectAll('r')
      .select((eb) => [
        'c.name as created_name',
        'd.name as decided_name',
        'o.number as order_number',
        eb
          .selectFrom('purchase_requisition_lines as l')
          .select(eb.fn.countAll<string>().as('n'))
          .whereRef('l.requisition_id', '=', 'r.id')
          .as('line_count'),
      ])
      .where('r.id', '=', id)
      .executeTakeFirst();
    if (!row) throw notFound();
    const lines = withLines
      ? await trx
          .selectFrom('purchase_requisition_lines as l')
          .innerJoin('inventory_items as i', 'i.id', 'l.item_id')
          .leftJoin('stock_balances as b', (join) =>
            join
              .onRef('b.item_id', '=', 'l.item_id')
              .on('b.outlet_id', '=', row.outlet_id),
          )
          .select([
            'l.id',
            'l.item_id',
            'l.quantity',
            'l.entered_quantity',
            'l.entered_unit',
            'l.note',
            'i.name',
            'i.base_unit',
            'b.quantity as in_stock',
          ])
          .where('l.requisition_id', '=', id)
          .orderBy('l.position')
          .execute()
      : undefined;
    return {
      id: row.id,
      outletId: row.outlet_id,
      number: row.number,
      status: row.status,
      neededOn: row.needed_on,
      note: row.note,
      lineCount: Number(row.line_count ?? 0),
      createdAt: row.created_at.toISOString(),
      createdBy: row.created_name,
      createdById: row.created_by,
      submittedAt: iso(row.submitted_at),
      decidedAt: iso(row.decided_at),
      decidedBy: row.decided_name,
      decisionNote: row.decision_note,
      purchaseOrderId: row.purchase_order_id,
      purchaseOrderNumber: row.order_number,
      lines: lines?.map((line) => ({
        id: line.id,
        itemId: line.item_id,
        itemName: line.name,
        baseUnit: line.base_unit,
        quantity: qty(line.quantity),
        enteredQuantity: qty(line.entered_quantity),
        enteredUnit: line.entered_unit,
        note: line.note,
        inStock: qty(line.in_stock ?? '0'),
      })),
    };
  }
}
