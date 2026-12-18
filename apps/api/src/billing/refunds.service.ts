import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type { Bill, RefundInput } from './bills.schemas.js';
import { BillsService } from './bills.service.js';
import { CashRegisterService } from './cash-register.service.js';

const fieldError = (field: string, message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { field, message },
  ]);
const METHOD_WORDS = { cash: 'cash', card: 'card', upi: 'UPI' } as const;
const rupees = (paise: number) => `₹${(paise / 100).toFixed(2)}`;

/**
 * Money given back on a bill. A refund is a new record: the bill and its
 * payments stay exactly as they were.
 */
@Injectable()
export class RefundsService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly bills: BillsService,
    private readonly cashRegister: CashRegisterService,
  ) {}

  async refund(
    actor: AuthContext,
    billId: string,
    input: RefundInput,
  ): Promise<Bill> {
    await this.tenantDb.run((trx) => this.bills.find(trx, actor, billId));
    try {
      return await this.tenantDb.run(async (trx) => {
        const bill = await this.bills.lock(trx, billId);
        const seen = await trx
          .selectFrom('refunds')
          .select('bill_id')
          .where('idempotency_key', '=', input.idempotencyKey)
          .executeTakeFirst();
        if (seen) {
          if (seen.bill_id !== billId) {
            throw new ApiException(
              409,
              'REFUND_KEY_USED',
              'This refund was already recorded on another bill.',
            );
          }
          return this.bills.toBill(trx, bill);
        }
        if (bill.status === 'cancelled') {
          throw new ApiException(
            409,
            'BILL_CANCELLED',
            'This bill was cancelled.',
          );
        }
        const held = bill.paid_paise - bill.refunded_paise;
        if (held <= 0) {
          throw new ApiException(
            409,
            'NOTHING_TO_REFUND',
            bill.paid_paise === 0
              ? 'Nothing has been paid on this bill.'
              : 'Everything paid on this bill has already been refunded.',
          );
        }

        // Money goes back the way it came: no more by a method than was paid by it.
        const sumOf = async (table: 'payments' | 'refunds') =>
          Number(
            (
              await trx
                .selectFrom(table)
                .select((eb) => eb.fn.sum('amount_paise').as('amount'))
                .where('bill_id', '=', billId)
                .where('method', '=', input.method)
                .executeTakeFirst()
            )?.amount ?? 0,
          );
        const paidBy = await sumOf('payments');
        const room = paidBy - (await sumOf('refunds'));
        if (room <= 0) {
          throw fieldError(
            'method',
            paidBy === 0
              ? `Nothing was paid by ${METHOD_WORDS[input.method]} on this bill.`
              : `Everything paid by ${METHOD_WORDS[input.method]} has already been refunded.`,
          );
        }

        const items: { lineId: string; name: string; quantity: number }[] = [];
        let itemsAmount = 0;
        if (input.items && input.items.length > 0) {
          const lines = await trx
            .selectFrom('bill_lines')
            .select(['id', 'name', 'quantity', 'total_paise', 'status'])
            .where('bill_id', '=', billId)
            .execute();
          const asked = new Map<string, number>();
          for (const item of input.items) {
            asked.set(
              item.lineId,
              (asked.get(item.lineId) ?? 0) + item.quantity,
            );
          }
          for (const [lineId, quantity] of asked) {
            const line = lines.find((l) => l.id === lineId);
            if (!line || line.status !== 'active') {
              throw fieldError(
                'items',
                'One of these items is not on the bill.',
              );
            }
            if (quantity > line.quantity) {
              throw fieldError(
                'items',
                `Only ${line.quantity} × ${line.name} is on the bill.`,
              );
            }
            // The share of the line, GST included, for the units given back.
            itemsAmount += Math.floor(
              (line.total_paise * quantity + Math.floor(line.quantity / 2)) /
                line.quantity,
            );
            items.push({ lineId, name: line.name, quantity });
          }
        }
        const amount = input.amountPaise ?? itemsAmount;
        if (amount < 1) {
          throw fieldError(
            'amountPaise',
            'There is nothing to refund for these items.',
          );
        }
        const most = Math.min(room, held);
        if (amount > most) {
          throw fieldError(
            'amountPaise',
            `At most ${rupees(most)} can be refunded by ${METHOD_WORDS[input.method]}.`,
          );
        }

        let sessionId: string | null = null;
        if (input.method === 'cash') {
          const session = await this.cashRegister.openSession(
            trx,
            bill.outlet_id,
            true,
          );
          if (!session) {
            throw new ApiException(
              409,
              'CASH_REGISTER_CLOSED',
              'Open the cash register before refunding cash.',
            );
          }
          const { expectedPaise } = await this.cashRegister.summary(
            trx,
            session,
          );
          if (amount > expectedPaise) {
            throw new ApiException(
              409,
              'NOT_ENOUGH_CASH',
              `There is only ${rupees(expectedPaise)} in the cash drawer.`,
            );
          }
          sessionId = session.id;
        }

        await trx
          .insertInto('refunds')
          .values({
            tenant_id: actor.tenantId,
            outlet_id: bill.outlet_id,
            bill_id: billId,
            method: input.method,
            amount_paise: amount,
            reason: input.reason,
            items: JSON.stringify(
              items.map(({ name, quantity }) => ({ name, quantity })),
            ),
            cash_session_id: sessionId,
            idempotency_key: input.idempotencyKey,
            created_by: actor.userId,
          })
          .execute();
        const fresh = await trx
          .updateTable('bills')
          .set({ refunded_paise: bill.refunded_paise + amount })
          .where('id', '=', billId)
          .returningAll()
          .executeTakeFirstOrThrow();
        await this.bills.audit(trx, actor, 'bill.refunded', {
          billId,
          outletId: bill.outlet_id,
          invoiceNumber: bill.invoice_number,
          method: input.method,
          amountPaise: amount,
          reason: input.reason,
          full: fresh.refunded_paise >= fresh.paid_paise,
        });
        return this.bills.toBill(trx, fresh);
      });
    } catch (error) {
      const pg = (error ?? {}) as { code?: string; constraint?: string };
      if (pg.code === '23505' && pg.constraint === 'refunds_idempotency_key') {
        // The same request arrived twice at once: the other one recorded it.
        return this.bills.get(actor, billId);
      }
      throw error;
    }
  }
}
