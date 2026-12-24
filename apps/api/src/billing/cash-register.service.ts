import { Injectable } from '@nestjs/common';
import type { Selectable, Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type { CashSessionsTable, Database } from '../database/types.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import { BillsService } from './bills.service.js';
import type {
  CashMovementInput,
  CashRegister,
  CashSession,
  CloseRegisterInput,
  OpenRegisterInput,
} from './cash-register.schemas.js';

type Trx = Transaction<Database>;
type SessionRow = Selectable<CashSessionsTable>;

const closed = () =>
  new ApiException(
    409,
    'CASH_REGISTER_CLOSED',
    'The cash register is not open. Open it first.',
  );
const fieldError = (field: string, message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { field, message },
  ]);

/**
 * The cash drawer of an outlet. One session at a time: opened with the cash
 * that is in the drawer, closed with a count. In between, cash payments, cash
 * in and cash out move what the drawer should hold.
 */
@Injectable()
export class CashRegisterService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly outletAccess: OutletAccessService,
    private readonly bills: BillsService,
  ) {}

  async get(actor: AuthContext, outletId: string): Promise<CashRegister> {
    await this.outletAccess.assert(actor, outletId);
    return this.tenantDb.run((trx) => this.register(trx, outletId));
  }

  async open(
    actor: AuthContext,
    outletId: string,
    input: OpenRegisterInput,
  ): Promise<CashRegister> {
    await this.outletAccess.assert(actor, outletId);
    try {
      return await this.tenantDb.run(async (trx) => {
        const outlet = await trx
          .selectFrom('outlets')
          .select('status')
          .where('id', '=', outletId)
          .executeTakeFirstOrThrow();
        if (outlet.status !== 'active') {
          throw new ApiException(
            409,
            'OUTLET_INACTIVE',
            'This outlet is deactivated.',
          );
        }
        await trx
          .insertInto('cash_sessions')
          .values({
            tenant_id: actor.tenantId,
            outlet_id: outletId,
            opening_paise: input.openingPaise,
            opened_by: actor.userId,
          })
          .execute();
        await this.bills.audit(trx, actor, 'cash.register_opened', {
          outletId,
          openingPaise: input.openingPaise,
        });
        return this.register(trx, outletId);
      });
    } catch (error) {
      const pg = (error ?? {}) as { code?: string; constraint?: string };
      if (
        pg.code === '23505' &&
        pg.constraint === 'cash_sessions_one_open_key'
      ) {
        throw new ApiException(
          409,
          'CASH_REGISTER_OPEN',
          'The cash register is already open.',
        );
      }
      throw error;
    }
  }

  async move(
    actor: AuthContext,
    outletId: string,
    input: CashMovementInput,
  ): Promise<CashRegister> {
    await this.outletAccess.assert(actor, outletId);
    return this.tenantDb.run(async (trx) => {
      const session = await this.openSession(trx, outletId, true);
      if (!session) throw closed();
      if (input.type === 'out') {
        const { expectedPaise } = await this.summary(trx, session);
        if (input.amountPaise > expectedPaise) {
          throw fieldError(
            'amountPaise',
            'There is not that much cash in the drawer.',
          );
        }
      }
      await trx
        .insertInto('cash_movements')
        .values({
          tenant_id: actor.tenantId,
          session_id: session.id,
          type: input.type,
          amount_paise: input.amountPaise,
          reason: input.reason,
          created_by: actor.userId,
        })
        .execute();
      await this.bills.audit(
        trx,
        actor,
        input.type === 'in' ? 'cash.added' : 'cash.taken_out',
        { outletId, amountPaise: input.amountPaise, reason: input.reason },
      );
      return this.register(trx, outletId);
    });
  }

  async close(
    actor: AuthContext,
    outletId: string,
    input: CloseRegisterInput,
  ): Promise<CashSession> {
    await this.outletAccess.assert(actor, outletId);
    return this.tenantDb.run(async (trx) => {
      // Locked, so no cash payment can slip in while the drawer is counted.
      const session = await this.openSession(trx, outletId, true);
      if (!session) throw closed();
      const { expectedPaise } = await this.summary(trx, session);
      const difference = input.countedPaise - expectedPaise;
      if (difference !== 0 && !input.note) {
        throw fieldError(
          'note',
          'The count does not match. Add a note to explain the difference.',
        );
      }
      const row = await trx
        .updateTable('cash_sessions')
        .set({
          status: 'closed',
          expected_paise: expectedPaise,
          counted_paise: input.countedPaise,
          difference_paise: difference,
          close_note: input.note ?? null,
          closed_by: actor.userId,
          closed_at: new Date(),
        })
        .where('id', '=', session.id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.bills.audit(trx, actor, 'cash.register_closed', {
        outletId,
        expectedPaise,
        countedPaise: input.countedPaise,
        differencePaise: difference,
        note: input.note ?? null,
      });
      return this.toSession(trx, row);
    });
  }

  /** Closed sessions, newest first, for a manager or owner to check. */
  async history(actor: AuthContext, outletId: string): Promise<CashSession[]> {
    await this.outletAccess.assert(actor, outletId);
    return this.tenantDb.run(async (trx) => {
      const rows = await trx
        .selectFrom('cash_sessions')
        .selectAll()
        .where('outlet_id', '=', outletId)
        .where('status', '=', 'closed')
        .orderBy('closed_at', 'desc')
        .limit(60)
        .execute();
      const sessions: CashSession[] = [];
      for (const row of rows) sessions.push(await this.toSession(trx, row));
      return sessions;
    });
  }

  /**
   * The session cash can go into right now. With `lock`, it cannot be closed
   * until the caller's transaction ends.
   */
  async openSession(
    trx: Trx,
    outletId: string,
    lock = false,
  ): Promise<SessionRow | undefined> {
    let query = trx
      .selectFrom('cash_sessions')
      .selectAll()
      .where('outlet_id', '=', outletId)
      .where('status', '=', 'open');
    if (lock) query = query.forUpdate();
    return query.executeTakeFirst();
  }

  private async register(trx: Trx, outletId: string): Promise<CashRegister> {
    const session = await this.openSession(trx, outletId);
    const last = await trx
      .selectFrom('cash_sessions')
      .select(['closed_at', 'counted_paise'])
      .where('outlet_id', '=', outletId)
      .where('status', '=', 'closed')
      .orderBy('closed_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    return {
      session: session ? await this.toSession(trx, session) : null,
      lastClosed:
        last?.closed_at && last.counted_paise !== null
          ? {
              closedAt: last.closed_at.toISOString(),
              countedPaise: last.counted_paise,
            }
          : null,
    };
  }

  /** What the drawer of a session holds now, and how it got there. */
  async summary(trx: Trx, session: SessionRow) {
    const sum = (rows: { amount: unknown }[]) => Number(rows[0]?.amount ?? 0);
    const cash = sum(
      await trx
        .selectFrom('payments')
        .select((eb) => eb.fn.sum('amount_paise').as('amount'))
        .where('cash_session_id', '=', session.id)
        .execute(),
    );
    const movements = await trx
      .selectFrom('cash_movements')
      .select('type')
      .select((eb) => eb.fn.sum('amount_paise').as('amount'))
      .where('session_id', '=', session.id)
      .groupBy('type')
      .execute();
    const moved = (type: 'in' | 'out') =>
      Number(movements.find((m) => m.type === type)?.amount ?? 0);
    const cashRefundsPaise = sum(
      await trx
        .selectFrom('refunds')
        .select((eb) => eb.fn.sum('amount_paise').as('amount'))
        .where('cash_session_id', '=', session.id)
        .execute(),
    );
    return {
      cashSalesPaise: cash,
      cashRefundsPaise,
      cashInPaise: moved('in'),
      cashOutPaise: moved('out'),
      expectedPaise:
        session.opening_paise +
        cash -
        cashRefundsPaise +
        moved('in') -
        moved('out'),
    };
  }

  private async toSession(trx: Trx, session: SessionRow): Promise<CashSession> {
    const summary = await this.summary(trx, session);
    // Card and UPI do not touch the drawer; they are shown so the shift adds up.
    const taken = await trx
      .selectFrom('payments')
      .select('method')
      .select((eb) => [
        eb.fn.sum('amount_paise').as('amount'),
        eb.fn.countAll().as('count'),
      ])
      .where('outlet_id', '=', session.outlet_id)
      .where('created_at', '>=', session.opened_at)
      .$if(session.closed_at !== null, (qb) =>
        qb.where('created_at', '<=', session.closed_at as Date),
      )
      .groupBy('method')
      .execute();
    const of = (method: string) =>
      Number(taken.find((t) => t.method === method)?.amount ?? 0);
    const movements = await trx
      .selectFrom('cash_movements')
      .innerJoin('users', 'users.id', 'cash_movements.created_by')
      .selectAll('cash_movements')
      .select('users.name as created_by_name')
      .where('session_id', '=', session.id)
      .orderBy('cash_movements.created_at')
      .execute();
    const names = await trx
      .selectFrom('users')
      .select(['id', 'name'])
      .where(
        'id',
        'in',
        [session.opened_by, session.closed_by].filter(
          (id): id is string => id !== null,
        ),
      )
      .execute();
    const nameOf = (id: string | null) =>
      names.find((n) => n.id === id)?.name ?? null;
    return {
      id: session.id,
      status: session.status,
      openingPaise: session.opening_paise,
      openedAt: session.opened_at.toISOString(),
      openedByName: nameOf(session.opened_by) ?? '',
      ...summary,
      // A closed session keeps what was expected when it was counted.
      expectedPaise: session.expected_paise ?? summary.expectedPaise,
      totals: {
        cash: of('cash'),
        card: of('card'),
        upi: of('upi'),
        online: of('online'),
        payments: taken.reduce((n, t) => n + Number(t.count), 0),
      },
      movements: movements.map((m) => ({
        id: m.id,
        type: m.type,
        amountPaise: m.amount_paise,
        reason: m.reason,
        createdAt: m.created_at.toISOString(),
        createdByName: m.created_by_name,
      })),
      countedPaise: session.counted_paise,
      differencePaise: session.difference_paise,
      closeNote: session.close_note,
      closedAt: session.closed_at?.toISOString() ?? null,
      closedByName: nameOf(session.closed_by),
    };
  }
}
