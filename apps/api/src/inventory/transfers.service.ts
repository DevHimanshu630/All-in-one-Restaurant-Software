import { Injectable } from '@nestjs/common';
import { type Selectable, sql, type Transaction } from 'kysely';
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
  StockTransfersTable,
  StockTransferStatus,
} from '../database/types.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import { CatalogService } from './catalog.service.js';
import { DocumentsService, seesCosts } from './documents.service.js';
import type {
  CreateTransferInput,
  ReceiveTransferInput,
  TransfersQuery,
  UpdateTransferInput,
} from './inventory.schemas.js';
import { LedgerService } from './ledger.service.js';
import {
  add,
  displayCost,
  fromMilli,
  milli,
  negate,
  qty,
  qtyOrNull,
  valuePaise,
} from './quantity.js';

type Trx = Transaction<Database>;
type TransferRow = Selectable<StockTransfersTable>;

export interface TransferLine {
  itemId: string;
  itemName: string;
  baseUnit: BaseUnit;
  quantity: number;
  enteredQuantity: number;
  enteredUnit: string;
  /** In the base unit. `null` until the transfer is received. */
  receivedQuantity: number | null;
  shortQuantity: number | null;
  unitCostPaise: number | null;
  valuePaise: number | null;
}
export interface Transfer {
  id: string;
  number: number;
  from: { id: string; name: string };
  to: { id: string; name: string };
  status: StockTransferStatus;
  note: string | null;
  lineCount: number;
  createdAt: string;
  createdBy: string | null;
  dispatchedAt: string | null;
  dispatchedBy: string | null;
  receivedAt: string | null;
  receivedBy: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  /** What this person may do next. */
  canDispatch: boolean;
  canReceive: boolean;
  canCancel: boolean;
  valuePaise: number | null;
  lines?: TransferLine[];
}

const notFound = () =>
  new ApiException(404, 'NOT_FOUND', 'Transfer not found.');
const wrongStatus = (message: string) =>
  new ApiException(409, 'TRANSFER_STATUS', message);
const iso = (value: Date | null) => (value ? value.toISOString() : null);

/**
 * Stock moving from one outlet to another. It leaves the sender when the
 * transfer is dispatched and reaches the receiver when the receiver confirms
 * what arrived; in between it is on the road and belongs to neither.
 */
@Injectable()
export class TransfersService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly outletAccess: OutletAccessService,
    private readonly ledger: LedgerService,
    private readonly documents: DocumentsService,
    private readonly catalog: CatalogService,
  ) {}

  async list(
    actor: AuthContext,
    query: TransfersQuery,
  ): Promise<Paginated<Transfer>> {
    return this.tenantDb.run(async (trx) => {
      const allowed = await this.outletAccess.outletIds(trx, actor);
      if (query.outletId) {
        await this.outletAccess.assertIn(trx, actor, query.outletId);
      }
      let base = trx.selectFrom('stock_transfers');
      const outlets =
        query.outletId !== undefined
          ? [query.outletId]
          : allowed === 'all'
            ? null
            : allowed;
      if (outlets) {
        if (outlets.length === 0) return paginated([], 0, query);
        base = base.where((eb) =>
          query.direction === 'out'
            ? eb('from_outlet_id', 'in', outlets)
            : query.direction === 'in'
              ? eb('to_outlet_id', 'in', outlets)
              : eb.or([
                  eb('from_outlet_id', 'in', outlets),
                  eb('to_outlet_id', 'in', outlets),
                ]),
        );
      }
      if (query.status) base = base.where('status', '=', query.status);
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
      const data: Transfer[] = [];
      for (const { id } of ids)
        data.push(await this.read(trx, actor, id, false));
      return paginated(data, Number(total.n), query);
    });
  }

  async get(actor: AuthContext, transferId: string): Promise<Transfer> {
    return this.tenantDb.run(async (trx) => {
      const row = await this.row(trx, transferId, false);
      await this.assertEither(trx, actor, row);
      return this.read(trx, actor, transferId);
    });
  }

  async create(
    actor: AuthContext,
    input: CreateTransferInput,
  ): Promise<Transfer> {
    return this.tenantDb.run(async (trx) => {
      await this.outletAccess.assertIn(trx, actor, input.fromOutletId);
      const destination = await trx
        .selectFrom('outlets')
        .select(['id', 'status'])
        .where('id', '=', input.toOutletId)
        .executeTakeFirst();
      if (!destination || destination.status !== 'active') {
        throw new ApiException(
          400,
          'VALIDATION_FAILED',
          'Request validation failed',
          [
            {
              field: 'toOutletId',
              message: 'Choose an open outlet of this restaurant.',
            },
          ],
        );
      }
      const number = await this.ledger.nextNumber(
        trx,
        actor.tenantId,
        input.fromOutletId,
        'transfer',
      );
      const transfer = await trx
        .insertInto('stock_transfers')
        .values({
          tenant_id: actor.tenantId,
          number,
          from_outlet_id: input.fromOutletId,
          to_outlet_id: input.toOutletId,
          note: input.note ?? null,
          created_by: actor.userId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await this.writeLines(trx, actor.tenantId, transfer.id, input.lines);
      await this.ledger.audit(trx, actor, 'inventory.transfer_created', {
        outletId: input.fromOutletId,
        transferId: transfer.id,
        number,
        toOutletId: input.toOutletId,
        items: input.lines.length,
      });
      if (input.dispatch) await this.send(trx, actor, transfer.id);
      return this.read(trx, actor, transfer.id);
    });
  }

  async update(
    actor: AuthContext,
    transferId: string,
    input: UpdateTransferInput,
  ): Promise<Transfer> {
    return this.tenantDb.run(async (trx) => {
      const row = await this.row(trx, transferId);
      await this.outletAccess.assertIn(trx, actor, row.from_outlet_id);
      if (row.status !== 'draft') {
        throw wrongStatus(
          'This transfer has been sent and can no longer change.',
        );
      }
      await trx
        .deleteFrom('stock_transfer_lines')
        .where('transfer_id', '=', transferId)
        .execute();
      await this.writeLines(trx, actor.tenantId, transferId, input.lines);
      await trx
        .updateTable('stock_transfers')
        .set({ note: input.note ?? null })
        .where('id', '=', transferId)
        .execute();
      return this.read(trx, actor, transferId);
    });
  }

  async dispatch(actor: AuthContext, transferId: string): Promise<Transfer> {
    return this.tenantDb.run(async (trx) => {
      await this.send(trx, actor, transferId);
      return this.read(trx, actor, transferId);
    });
  }

  private async send(trx: Trx, actor: AuthContext, transferId: string) {
    const row = await this.row(trx, transferId);
    await this.outletAccess.assertIn(trx, actor, row.from_outlet_id);
    if (row.status !== 'draft') {
      throw wrongStatus('This transfer has already been sent.');
    }
    const lines = await trx
      .selectFrom('stock_transfer_lines')
      .selectAll()
      .where('transfer_id', '=', transferId)
      .orderBy('item_id')
      .execute();
    for (const line of lines) {
      const item = await this.ledger.activeItem(trx, line.item_id);
      const movements = await this.ledger.post(
        trx,
        actor,
        {
          outletId: row.from_outlet_id,
          itemId: item.id,
          type: 'transfer_out',
          quantity: negate(line.quantity),
          source: {
            type: 'transfer',
            id: transferId,
            lineId: line.id,
            ref: `Transfer ${row.number}`,
          },
          entered: {
            quantity: line.entered_quantity,
            unit: line.entered_unit,
            packUnitId: line.pack_unit_id,
          },
          // Expired stock is written off, not sent to another outlet.
          skipExpired: true,
          field: `lines.${line.position}.quantity`,
        },
        item,
      );
      // The stock travels at what it cost the sender.
      await trx
        .updateTable('stock_transfer_lines')
        .set({ unit_cost: movements[0].unit_cost })
        .where('id', '=', line.id)
        .execute();
    }
    await trx
      .updateTable('stock_transfers')
      .set({
        status: 'dispatched',
        dispatched_by: actor.userId,
        dispatched_at: sql`now()`,
      })
      .where('id', '=', transferId)
      .execute();
    await this.ledger.audit(trx, actor, 'inventory.transfer_dispatched', {
      outletId: row.from_outlet_id,
      transferId,
      number: row.number,
      toOutletId: row.to_outlet_id,
    });
  }

  /**
   * The receiving outlet confirms what arrived. What was sent is added to
   * its stock, and anything missing is written off there as wastage, so the
   * loss shows up in the wastage figures with its cost.
   */
  async receive(
    actor: AuthContext,
    transferId: string,
    input: ReceiveTransferInput,
  ): Promise<Transfer> {
    return this.tenantDb.run(async (trx) => {
      const row = await this.row(trx, transferId);
      await this.outletAccess.assertIn(trx, actor, row.to_outlet_id);
      if (row.status !== 'dispatched') {
        throw wrongStatus(
          row.status === 'draft'
            ? 'This transfer has not been sent yet.'
            : row.status === 'received'
              ? 'This transfer is already received.'
              : 'This transfer was cancelled.',
        );
      }
      const lines = await trx
        .selectFrom('stock_transfer_lines')
        .selectAll()
        .where('transfer_id', '=', transferId)
        .orderBy('item_id')
        .execute();
      const shortage = await this.catalog.systemReason(
        trx,
        actor.tenantId,
        'transfer_shortage',
      );
      for (const [index, given] of input.lines.entries()) {
        if (!lines.some((line) => line.item_id === given.itemId)) {
          throw new ApiException(
            400,
            'VALIDATION_FAILED',
            'Request validation failed',
            [
              {
                field: `lines.${index}.itemId`,
                message: 'This item is not on the transfer.',
              },
            ],
          );
        }
      }
      let short = 0;
      for (const line of lines) {
        const item = await this.ledger.item(trx, line.item_id);
        const given = input.lines.find((l) => l.itemId === line.item_id);
        // Entered in the unit of the line: 2 of 3 bags arrived.
        const received = given
          ? fromMilli(
              (milli(given.receivedQuantity) * milli(line.quantity)) /
                milli(line.entered_quantity),
            )
          : line.quantity;
        if (milli(received) > milli(line.quantity)) {
          throw new ApiException(
            400,
            'VALIDATION_FAILED',
            'Request validation failed',
            [
              {
                field: `lines.${input.lines.indexOf(given!)}.receivedQuantity`,
                message:
                  'More than was sent. Record the extra as a purchase or an adjustment.',
              },
            ],
          );
        }
        const sent = await trx
          .selectFrom('stock_movements as m')
          .leftJoin('inventory_batches as b', 'b.id', 'm.batch_id')
          .select([
            'm.quantity',
            'm.unit_cost',
            'b.batch_number',
            'b.expiry_on',
            'b.manufactured_on',
          ])
          .where('m.source_type', '=', 'transfer')
          .where('m.source_line_id', '=', line.id)
          .where('m.type', '=', 'transfer_out')
          .where('m.reverses_id', 'is', null)
          .orderBy('m.seq')
          .execute();
        for (const part of sent) {
          await this.ledger.post(
            trx,
            actor,
            {
              outletId: row.to_outlet_id,
              itemId: item.id,
              type: 'transfer_in',
              quantity: negate(part.quantity),
              unitCost: part.unit_cost,
              newBatch: item.track_batches
                ? {
                    // Stock that was in no batch at the sender still needs one here.
                    batchNumber: part.batch_number ?? `TR-${row.number}`,
                    expiryOn: part.expiry_on,
                    manufacturedOn: part.manufactured_on,
                  }
                : undefined,
              source: {
                type: 'transfer',
                id: transferId,
                lineId: line.id,
                ref: `Transfer ${row.number}`,
              },
            },
            item,
          );
        }
        const missing = add(line.quantity, negate(received));
        if (milli(missing) > 0) {
          short++;
          await this.documents.entry(trx, actor, {
            outletId: row.to_outlet_id,
            kind: 'wastage',
            itemId: item.id,
            quantity: negate(missing),
            entered: {
              quantity: missing,
              unit: item.base_unit,
              packUnitId: null,
            },
            reasonId: shortage.id,
            reason: shortage.name,
            note: `Transfer ${row.number}`,
            batchId: null,
            origin: { type: 'transfer', id: transferId },
          });
        }
        await trx
          .updateTable('stock_transfer_lines')
          .set({ received_quantity: received })
          .where('id', '=', line.id)
          .execute();
      }
      await trx
        .updateTable('stock_transfers')
        .set({
          status: 'received',
          received_by: actor.userId,
          received_at: sql`now()`,
        })
        .where('id', '=', transferId)
        .execute();
      await this.ledger.audit(trx, actor, 'inventory.transfer_received', {
        outletId: row.to_outlet_id,
        transferId,
        number: row.number,
        fromOutletId: row.from_outlet_id,
        itemsShort: short,
      });
      return this.read(trx, actor, transferId);
    });
  }

  /** A draft is simply dropped; a transfer on the road goes back into the sender's stock. */
  async cancel(
    actor: AuthContext,
    transferId: string,
    reason: string,
  ): Promise<Transfer> {
    return this.tenantDb.run(async (trx) => {
      const row = await this.row(trx, transferId);
      await this.outletAccess.assertIn(trx, actor, row.from_outlet_id);
      if (row.status !== 'draft' && row.status !== 'dispatched') {
        throw wrongStatus(
          row.status === 'received'
            ? 'This transfer was received and can no longer be cancelled.'
            : 'This transfer is already cancelled.',
        );
      }
      if (row.status === 'dispatched') {
        const movements = await this.ledger.movementsOf(
          trx,
          'transfer',
          transferId,
        );
        await this.ledger.reverse(trx, actor, movements, reason);
      }
      await trx
        .updateTable('stock_transfers')
        .set({
          status: 'cancelled',
          cancelled_by: actor.userId,
          cancelled_at: sql`now()`,
          cancel_reason: reason,
        })
        .where('id', '=', transferId)
        .execute();
      await this.ledger.audit(trx, actor, 'inventory.transfer_cancelled', {
        outletId: row.from_outlet_id,
        transferId,
        number: row.number,
        wasSent: row.status === 'dispatched',
        reason,
      });
      return this.read(trx, actor, transferId);
    });
  }

  private async writeLines(
    trx: Trx,
    tenantId: string,
    transferId: string,
    lines: CreateTransferInput['lines'],
  ) {
    for (const [position, line] of lines.entries()) {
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
      await trx
        .insertInto('stock_transfer_lines')
        .values({
          tenant_id: tenantId,
          transfer_id: transferId,
          item_id: item.id,
          position,
          quantity: measured.base,
          entered_quantity: measured.entered.quantity,
          entered_unit: measured.entered.unit,
          pack_unit_id: measured.entered.packUnitId,
        })
        .execute();
    }
  }

  private async row(
    trx: Trx,
    transferId: string,
    lock = true,
  ): Promise<TransferRow> {
    let query = trx
      .selectFrom('stock_transfers')
      .selectAll()
      .where('id', '=', transferId);
    if (lock) query = query.forUpdate();
    const row = await query.executeTakeFirst();
    if (!row) throw notFound();
    return row;
  }

  /** Both the sender and the receiver may look at a transfer. */
  private async assertEither(trx: Trx, actor: AuthContext, row: TransferRow) {
    const allowed = await this.outletAccess.outletIds(trx, actor);
    if (
      allowed !== 'all' &&
      !allowed.includes(row.from_outlet_id) &&
      !allowed.includes(row.to_outlet_id)
    ) {
      throw new ApiException(
        403,
        'OUTLET_FORBIDDEN',
        'You are not assigned to either outlet of this transfer.',
      );
    }
  }

  private async read(
    trx: Trx,
    actor: AuthContext,
    transferId: string,
    withLines = true,
  ): Promise<Transfer> {
    const row = await trx
      .selectFrom('stock_transfers as t')
      .innerJoin('outlets as f', 'f.id', 't.from_outlet_id')
      .innerJoin('outlets as o', 'o.id', 't.to_outlet_id')
      .leftJoin('users as c', 'c.id', 't.created_by')
      .leftJoin('users as d', 'd.id', 't.dispatched_by')
      .leftJoin('users as r', 'r.id', 't.received_by')
      .leftJoin('users as x', 'x.id', 't.cancelled_by')
      .selectAll('t')
      .select([
        'f.name as from_name',
        'o.name as to_name',
        'c.name as created_name',
        'd.name as dispatched_name',
        'r.name as received_name',
        'x.name as cancelled_name',
      ])
      .where('t.id', '=', transferId)
      .executeTakeFirst();
    if (!row) throw notFound();
    const costs = seesCosts(actor);
    const rows = await trx
      .selectFrom('stock_transfer_lines as l')
      .innerJoin('inventory_items as i', 'i.id', 'l.item_id')
      .select([
        'l.item_id',
        'l.quantity',
        'l.entered_quantity',
        'l.entered_unit',
        'l.received_quantity',
        'l.unit_cost',
        'i.name',
        'i.base_unit',
      ])
      .where('l.transfer_id', '=', transferId)
      .orderBy('l.position')
      .execute();
    const sent = row.status !== 'draft';
    const lines: TransferLine[] = rows.map((line) => ({
      itemId: line.item_id,
      itemName: line.name,
      baseUnit: line.base_unit,
      quantity: qty(line.quantity),
      enteredQuantity: qty(line.entered_quantity),
      enteredUnit: line.entered_unit,
      receivedQuantity: qtyOrNull(line.received_quantity),
      shortQuantity:
        line.received_quantity === null
          ? null
          : qty(add(line.quantity, negate(line.received_quantity))),
      unitCostPaise:
        costs && sent ? displayCost(line.unit_cost, line.base_unit) : null,
      valuePaise:
        costs && sent ? valuePaise(line.quantity, line.unit_cost) : null,
    }));
    const allowed = await this.outletAccess.outletIds(trx, actor);
    const mine = (outletId: string) =>
      allowed === 'all' || allowed.includes(outletId);
    const manages = actor.permissions.includes('inventory.manage');
    return {
      id: row.id,
      number: row.number,
      from: { id: row.from_outlet_id, name: row.from_name },
      to: { id: row.to_outlet_id, name: row.to_name },
      status: row.status,
      note: row.note,
      lineCount: lines.length,
      createdAt: row.created_at.toISOString(),
      createdBy: row.created_name,
      dispatchedAt: iso(row.dispatched_at),
      dispatchedBy: row.dispatched_name,
      receivedAt: iso(row.received_at),
      receivedBy: row.received_name,
      cancelledAt: iso(row.cancelled_at),
      cancelledBy: row.cancelled_name,
      cancelReason: row.cancel_reason,
      canDispatch:
        manages && row.status === 'draft' && mine(row.from_outlet_id),
      canReceive:
        manages && row.status === 'dispatched' && mine(row.to_outlet_id),
      canCancel:
        manages &&
        (row.status === 'draft' || row.status === 'dispatched') &&
        mine(row.from_outlet_id),
      valuePaise:
        costs && sent
          ? lines.reduce((sum, line) => sum + (line.valuePaise ?? 0), 0)
          : null,
      lines: withLines ? lines : undefined,
    };
  }
}
