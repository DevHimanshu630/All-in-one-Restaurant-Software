import { Injectable } from '@nestjs/common';
import type { Selectable, Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type {
  Database,
  PrinterPurpose,
  PrintersTable,
} from '../database/types.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import { BillsService } from './bills.service.js';
import type {
  CreatePrinterInput,
  Printer,
  UpdatePrinterInput,
} from './printers.schemas.js';

type Trx = Transaction<Database>;
type Row = Selectable<PrintersTable>;

const notFound = () => new ApiException(404, 'NOT_FOUND', 'Printer not found.');
const toPrinter = (row: Row): Printer => ({
  id: row.id,
  outletId: row.outlet_id,
  name: row.name,
  purpose: row.purpose,
  paperWidth: row.paper_width,
  isDefault: row.is_default,
  status: row.status,
});

/**
 * The printers of an outlet. Printing goes through the browser, so the
 * device itself is chosen in the browser's print window; what is kept here is
 * what each printer is for and how wide its paper is, which decides the
 * layout that is printed.
 */
@Injectable()
export class PrintersService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly outletAccess: OutletAccessService,
    private readonly bills: BillsService,
  ) {}

  async list(actor: AuthContext, outletId: string): Promise<Printer[]> {
    await this.outletAccess.assert(actor, outletId);
    return this.tenantDb.run(async (trx) =>
      (
        await trx
          .selectFrom('printers')
          .selectAll()
          .where('outlet_id', '=', outletId)
          .orderBy('purpose', 'desc')
          .orderBy('created_at')
          .execute()
      ).map(toPrinter),
    );
  }

  async create(
    actor: AuthContext,
    outletId: string,
    input: CreatePrinterInput,
  ): Promise<Printer> {
    await this.outletAccess.assert(actor, outletId);
    return this.named(() =>
      this.tenantDb.run(async (trx) => {
        const existing = await this.defaultOf(trx, outletId, input.purpose);
        // The first printer for a purpose is the one to use.
        const makeDefault = input.isDefault === true || !existing;
        if (makeDefault) await this.clearDefault(trx, outletId, input.purpose);
        const row = await trx
          .insertInto('printers')
          .values({
            tenant_id: actor.tenantId,
            outlet_id: outletId,
            name: input.name,
            purpose: input.purpose,
            paper_width: input.paperWidth,
            is_default: makeDefault,
          })
          .returningAll()
          .executeTakeFirstOrThrow();
        await this.bills.audit(trx, actor, 'printer.added', {
          outletId,
          name: row.name,
          purpose: row.purpose,
          paperWidth: row.paper_width,
        });
        return toPrinter(row);
      }),
    );
  }

  async update(
    actor: AuthContext,
    printerId: string,
    input: UpdatePrinterInput,
  ): Promise<Printer> {
    return this.named(() =>
      this.tenantDb.run(async (trx) => {
        const row = await trx
          .selectFrom('printers')
          .selectAll()
          .where('id', '=', printerId)
          .forUpdate()
          .executeTakeFirst();
        if (!row) throw notFound();
        await this.outletAccess.assertIn(trx, actor, row.outlet_id);
        const purpose = input.purpose ?? row.purpose;
        const status = input.status ?? row.status;
        // A printer that is switched off cannot be the one to use.
        let isDefault =
          status === 'inactive' ? false : (input.isDefault ?? row.is_default);
        if (purpose !== row.purpose && input.isDefault === undefined) {
          isDefault = false;
        }
        if (isDefault) {
          await this.clearDefault(trx, row.outlet_id, purpose, row.id);
        }
        // Clear first, so the "one default" rule never sees two at once.
        if (row.is_default && (purpose !== row.purpose || !isDefault)) {
          await trx
            .updateTable('printers')
            .set({ is_default: false })
            .where('id', '=', row.id)
            .execute();
        }
        const saved = await trx
          .updateTable('printers')
          .set({
            name: input.name,
            purpose: input.purpose,
            paper_width: input.paperWidth,
            status: input.status,
            is_default: isDefault,
          })
          .where('id', '=', row.id)
          .returningAll()
          .executeTakeFirstOrThrow();
        // When the default goes away, the oldest working printer takes over.
        if (row.is_default && !saved.is_default) {
          await this.promote(trx, row.outlet_id, row.purpose);
        }
        if (!saved.is_default && saved.status === 'active') {
          const has = await this.defaultOf(trx, saved.outlet_id, saved.purpose);
          if (!has) await this.promote(trx, saved.outlet_id, saved.purpose);
        }
        const changed = (
          ['name', 'purpose', 'paper_width', 'status', 'is_default'] as const
        ).filter((key) => row[key] !== saved[key]);
        if (changed.length > 0) {
          await this.bills.audit(
            trx,
            actor,
            saved.status !== row.status
              ? saved.status === 'inactive'
                ? 'printer.deactivated'
                : 'printer.reactivated'
              : 'printer.updated',
            { outletId: saved.outlet_id, name: saved.name },
          );
        }
        const fresh = await trx
          .selectFrom('printers')
          .selectAll()
          .where('id', '=', row.id)
          .executeTakeFirstOrThrow();
        return toPrinter(fresh);
      }),
    );
  }

  /** The paper the outlet's receipts are printed on: its default receipt printer's, or 80 mm. */
  async receiptPaper(trx: Trx, outletId: string): Promise<Row['paper_width']> {
    const row = await this.defaultOf(trx, outletId, 'receipt');
    return row?.paper_width ?? '80mm';
  }

  private defaultOf(trx: Trx, outletId: string, purpose: PrinterPurpose) {
    return trx
      .selectFrom('printers')
      .selectAll()
      .where('outlet_id', '=', outletId)
      .where('purpose', '=', purpose)
      .where('is_default', '=', true)
      .executeTakeFirst();
  }

  private async clearDefault(
    trx: Trx,
    outletId: string,
    purpose: PrinterPurpose,
    except?: string,
  ): Promise<void> {
    let query = trx
      .updateTable('printers')
      .set({ is_default: false })
      .where('outlet_id', '=', outletId)
      .where('purpose', '=', purpose)
      .where('is_default', '=', true);
    if (except) query = query.where('id', '<>', except);
    await query.execute();
  }

  private async promote(
    trx: Trx,
    outletId: string,
    purpose: PrinterPurpose,
  ): Promise<void> {
    const next = await trx
      .selectFrom('printers')
      .select('id')
      .where('outlet_id', '=', outletId)
      .where('purpose', '=', purpose)
      .where('status', '=', 'active')
      .orderBy('created_at')
      .limit(1)
      .executeTakeFirst();
    if (next) {
      await trx
        .updateTable('printers')
        .set({ is_default: true })
        .where('id', '=', next.id)
        .execute();
    }
  }

  private async named<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      const pg = (error ?? {}) as { code?: string; constraint?: string };
      if (pg.code === '23505' && pg.constraint === 'printers_outlet_name_key') {
        throw new ApiException(
          400,
          'VALIDATION_FAILED',
          'Request validation failed',
          [
            {
              field: 'name',
              message: 'This outlet already has a printer with this name.',
            },
          ],
        );
      }
      throw error;
    }
  }
}
