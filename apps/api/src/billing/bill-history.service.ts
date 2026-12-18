import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { instantOf, shiftDate } from '../common/business-time.js';
import {
  type Paginated,
  paginated,
  toLimitOffset,
} from '../common/pagination.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type { PaymentMethod } from '../database/types.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import type { BillHistoryQuery, BillHistoryRow } from './bills.schemas.js';

/**
 * Every bill of an outlet, old and new: paid, cancelled and refunded ones
 * included. Read only. Nothing is ever removed, so the records are there for
 * the years tax law asks for.
 */
@Injectable()
export class BillHistoryService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly outletAccess: OutletAccessService,
  ) {}

  async list(
    actor: AuthContext,
    outletId: string,
    query: BillHistoryQuery,
  ): Promise<Paginated<BillHistoryRow>> {
    await this.outletAccess.assert(actor, outletId);
    return this.tenantDb.run(async (trx) => {
      const outlet = await trx
        .selectFrom('outlets')
        .select(['timezone', 'business_day_start'])
        .where('id', '=', outletId)
        .executeTakeFirstOrThrow();
      // A bill belongs to the moment it was issued; a draft to when it was started.
      const at = sql<Date>`coalesce(bills.finalised_at, bills.created_at)`;
      const who = sql<string>`coalesce(bills.finalised_by, bills.created_by)`;
      const start = (date: string) =>
        instantOf(date, outlet.business_day_start, outlet.timezone);

      let base = trx
        .selectFrom('bills')
        .where('bills.outlet_id', '=', outletId);
      if (query.from) base = base.where(at, '>=', start(query.from));
      if (query.to) base = base.where(at, '<', start(shiftDate(query.to, 1)));
      if (query.cashierId) base = base.where(who, '=', query.cashierId);
      if (query.method) {
        const method = query.method;
        base = base.where((eb) =>
          eb.exists(
            eb
              .selectFrom('payments')
              .select('payments.id')
              .whereRef('payments.bill_id', '=', 'bills.id')
              .where('payments.method', '=', method),
          ),
        );
      }
      if (query.q) {
        const like = `%${query.q.replace(/[\\%_]/g, '\\$&')}%`;
        base = base.where((eb) =>
          eb.or([
            eb('bills.invoice_number', 'ilike', like),
            eb('bills.table_label', 'ilike', like),
            eb('bills.customer_name', 'ilike', like),
            eb('bills.customer_phone', 'ilike', like),
          ]),
        );
      }
      switch (query.status) {
        case 'draft':
          base = base.where('bills.status', '=', 'draft');
          break;
        case 'unpaid':
          base = base.where('bills.status', '=', 'finalised');
          break;
        case 'part_paid':
          base = base.where('bills.status', '=', 'partially_paid');
          break;
        case 'paid':
          base = base
            .where('bills.status', '=', 'paid')
            .where('bills.refunded_paise', '=', 0);
          break;
        case 'refunded':
          base = base.where('bills.refunded_paise', '>', 0);
          break;
        case 'cancelled':
          base = base.where('bills.status', '=', 'cancelled');
          break;
        default:
      }

      const { count } = await base
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .executeTakeFirstOrThrow();
      const { limit, offset } = toLimitOffset(query);
      const rows = await base
        .innerJoin('users as maker', 'maker.id', 'bills.created_by')
        .leftJoin('users as issuer', 'issuer.id', 'bills.finalised_by')
        .selectAll('bills')
        .select(['maker.name as maker_name', 'issuer.name as issuer_name'])
        .select(at.as('at'))
        .orderBy(at, query.sort.direction)
        .orderBy('bills.id')
        .limit(limit)
        .offset(offset)
        .execute();
      const ids = rows.map((row) => row.id);
      const units =
        ids.length === 0
          ? []
          : await trx
              .selectFrom('bill_lines')
              .select('bill_id')
              .select((eb) => eb.fn.sum<string>('quantity').as('units'))
              .where('bill_id', 'in', ids)
              .where('status', '=', 'active')
              .groupBy('bill_id')
              .execute();
      const paid =
        ids.length === 0
          ? []
          : await trx
              .selectFrom('payments')
              .select(['bill_id', 'method'])
              .where('bill_id', 'in', ids)
              .orderBy('created_at')
              .execute();
      const methodsOf = (billId: string) =>
        [
          ...new Set(
            paid.filter((p) => p.bill_id === billId).map((p) => p.method),
          ),
        ] as PaymentMethod[];

      return paginated(
        rows.map((row) => ({
          id: row.id,
          status: row.status,
          orderType: row.order_type,
          tableLabel: row.table_label,
          customerName: row.customer_name,
          invoiceNumber: row.invoice_number,
          itemCount: Number(
            units.find((u) => u.bill_id === row.id)?.units ?? 0,
          ),
          totalPaise: row.total_paise,
          duePaise: row.total_paise - row.paid_paise,
          paidPaise: row.paid_paise,
          refundedPaise: row.refunded_paise,
          at: new Date(row.at).toISOString(),
          cashierName: row.issuer_name ?? row.maker_name,
          methods: methodsOf(row.id),
          cancelReason: row.cancel_reason,
          createdAt: row.created_at.toISOString(),
          createdByName: row.maker_name,
        })),
        Number(count),
        query,
      );
    });
  }

  /** The people who have made or issued bills at an outlet, for the "cashier" filter. */
  async cashiers(
    actor: AuthContext,
    outletId: string,
  ): Promise<{ id: string; name: string }[]> {
    await this.outletAccess.assert(actor, outletId);
    return this.tenantDb.run((trx) =>
      trx
        .selectFrom('users')
        .select(['users.id', 'users.name'])
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom('bills')
              .select('bills.id')
              .where('bills.outlet_id', '=', outletId)
              .where((inner) =>
                inner.or([
                  inner('bills.created_by', '=', inner.ref('users.id')),
                  inner('bills.finalised_by', '=', inner.ref('users.id')),
                ]),
              ),
          ),
        )
        .orderBy('users.name')
        .execute(),
    );
  }
}
