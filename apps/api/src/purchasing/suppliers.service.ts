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
  Database,
  SupplierContactsTable,
  SuppliersTable,
} from '../database/types.js';
import { LedgerService } from '../inventory/ledger.service.js';
import type {
  ContactInput,
  CreateSupplierInput,
  SuppliersQuery,
  UpdateContactInput,
  UpdateSupplierInput,
} from './purchasing.schemas.js';

type Trx = Transaction<Database>;
type SupplierRow = Selectable<SuppliersTable>;
type ContactRow = Selectable<SupplierContactsTable>;

export interface SupplierContact {
  id: string;
  name: string;
  role: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  isPrimary: boolean;
  receivesOrders: boolean;
}

export interface Supplier {
  id: string;
  name: string;
  code: string;
  gstin: string | null;
  pan: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  pinCode: string | null;
  paymentTermsDays: number | null;
  note: string | null;
  status: 'active' | 'inactive';
  createdAt: string;
  contacts: SupplierContact[];
  /** Purchases and purchase orders made with this supplier. */
  documents: number;
}

const notFound = (what = 'Supplier') =>
  new ApiException(404, 'NOT_FOUND', `${what} not found.`);
const duplicate = (field: string, message: string) =>
  new ApiException(409, 'SUPPLIER_EXISTS', message, [{ field, message }]);

const FIELDS: Record<string, keyof SupplierRow> = {
  name: 'name',
  code: 'code',
  gstin: 'gstin',
  pan: 'pan',
  addressLine1: 'address_line1',
  addressLine2: 'address_line2',
  city: 'city',
  state: 'state_code',
  pinCode: 'pin_code',
  paymentTermsDays: 'payment_terms_days',
  note: 'note',
  status: 'status',
};

/** The suppliers a restaurant buys from. They belong to the restaurant, so every outlet uses the same list. */
@Injectable()
export class SuppliersService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly ledger: LedgerService,
  ) {}

  async list(query: SuppliersQuery): Promise<Paginated<Supplier>> {
    return this.tenantDb.run(async (trx) => {
      let base = trx.selectFrom('suppliers as s');
      if (query.status) base = base.where('s.status', '=', query.status);
      if (query.search) {
        const like = `%${query.search.replace(/[\\%_]/g, '\\$&')}%`;
        base = base.where((eb) =>
          eb.or([
            eb('s.name', 'ilike', like),
            eb('s.code', 'ilike', like),
            eb('s.gstin', 'ilike', like),
            eb('s.city', 'ilike', like),
          ]),
        );
      }
      const total = await base
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .executeTakeFirstOrThrow();
      const { limit, offset } = toLimitOffset(query);
      const column =
        query.sort.field === 'createdAt'
          ? 's.created_at'
          : query.sort.field === 'code'
            ? 's.code'
            : sql`lower(s.name)`;
      const rows = await base
        .selectAll('s')
        .orderBy(column, query.sort.direction)
        .limit(limit)
        .offset(offset)
        .execute();
      const data: Supplier[] = [];
      for (const row of rows) data.push(await this.present(trx, row));
      return paginated(data, Number(total.n), query);
    });
  }

  async get(supplierId: string): Promise<Supplier> {
    return this.tenantDb.run(async (trx) =>
      this.present(trx, await this.find(trx, supplierId)),
    );
  }

  async create(
    actor: AuthContext,
    input: CreateSupplierInput,
  ): Promise<Supplier> {
    return this.tenantDb.run(async (trx) => {
      const code = input.code ?? (await this.nextCode(trx));
      await this.assertFree(trx, { ...input, code });
      const row = await trx
        .insertInto('suppliers')
        .values({
          tenant_id: actor.tenantId,
          name: input.name,
          code,
          gstin: input.gstin ?? null,
          pan: input.pan ?? null,
          address_line1: input.addressLine1 ?? null,
          address_line2: input.addressLine2 ?? null,
          city: input.city ?? null,
          state_code: input.state ?? null,
          pin_code: input.pinCode ?? null,
          payment_terms_days: input.paymentTermsDays ?? null,
          note: input.note ?? null,
          created_by: actor.userId,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.ledger.audit(trx, actor, 'supplier.created', {
        supplierId: row.id,
        name: row.name,
        code: row.code,
        gstin: row.gstin,
      });
      return this.present(trx, row);
    });
  }

  async update(
    actor: AuthContext,
    supplierId: string,
    input: UpdateSupplierInput,
  ): Promise<Supplier> {
    return this.tenantDb.run(async (trx) => {
      const before = await this.find(trx, supplierId, true);
      const set: Record<string, unknown> = {};
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const [key, column] of Object.entries(FIELDS)) {
        const value = (input as Record<string, unknown>)[key];
        if (value === undefined) continue;
        // A code is never empty: leaving it out keeps the one it has.
        if (key === 'code' && value === null) continue;
        if ((before[column] ?? null) === (value ?? null)) continue;
        set[column] = value;
        changes[key] = { from: before[column] ?? null, to: value ?? null };
      }
      if (Object.keys(set).length === 0) return this.present(trx, before);
      await this.assertFree(
        trx,
        {
          name: (set.name as string | undefined) ?? undefined,
          code: set.code as string | undefined,
          gstin: set.gstin as string | undefined,
        },
        supplierId,
      );
      const after = await trx
        .updateTable('suppliers')
        .set(set)
        .where('id', '=', supplierId)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.ledger.audit(
        trx,
        actor,
        changes.status
          ? after.status === 'inactive'
            ? 'supplier.deactivated'
            : 'supplier.reactivated'
          : 'supplier.updated',
        { supplierId, name: after.name, changes },
      );
      return this.present(trx, after);
    });
  }

  /** Only a supplier nothing was ever bought from can be deleted. */
  async remove(actor: AuthContext, supplierId: string): Promise<void> {
    await this.tenantDb.run(async (trx) => {
      const row = await this.find(trx, supplierId, true);
      if ((await this.documents(trx, supplierId)) > 0) {
        throw new ApiException(
          409,
          'SUPPLIER_HAS_RECORDS',
          `${row.name} has purchase records, so it cannot be deleted. Switch it off instead: it then stays in history and reports but cannot be chosen for a new order.`,
        );
      }
      await trx.deleteFrom('suppliers').where('id', '=', supplierId).execute();
      await this.ledger.audit(trx, actor, 'supplier.deleted', {
        supplierId,
        name: row.name,
        code: row.code,
      });
    });
  }

  // --- Contacts ---------------------------------------------------------------

  async addContact(
    actor: AuthContext,
    supplierId: string,
    input: ContactInput,
  ): Promise<Supplier> {
    return this.tenantDb.run(async (trx) => {
      const supplier = await this.find(trx, supplierId, true);
      const existing = await this.contacts(trx, supplierId);
      // The first person entered is the one to call and to send orders to.
      const first = existing.length === 0;
      const isPrimary = input.isPrimary || first;
      const receivesOrders = input.receivesOrders || first;
      await this.clearFlags(trx, supplierId, isPrimary, receivesOrders);
      await trx
        .insertInto('supplier_contacts')
        .values({
          tenant_id: actor.tenantId,
          supplier_id: supplierId,
          name: input.name,
          role: input.role ?? null,
          phone: input.phone ?? null,
          whatsapp: input.whatsapp ?? null,
          email: input.email ?? null,
          is_primary: isPrimary,
          receives_orders: receivesOrders,
        })
        .execute();
      await this.ledger.audit(trx, actor, 'supplier.contact_added', {
        supplierId,
        supplier: supplier.name,
        contact: input.name,
      });
      return this.present(trx, supplier);
    });
  }

  async updateContact(
    actor: AuthContext,
    supplierId: string,
    contactId: string,
    input: UpdateContactInput,
  ): Promise<Supplier> {
    return this.tenantDb.run(async (trx) => {
      const supplier = await this.find(trx, supplierId, true);
      const contact = await this.contact(trx, supplierId, contactId);
      await this.clearFlags(
        trx,
        supplierId,
        input.isPrimary === true && !contact.is_primary,
        input.receivesOrders === true && !contact.receives_orders,
      );
      await trx
        .updateTable('supplier_contacts')
        .set({
          name: input.name,
          role: input.role,
          phone: input.phone,
          whatsapp: input.whatsapp,
          email: input.email,
          // Someone is always the one to call: the mark moves, it is not removed.
          is_primary: input.isPrimary === true ? true : undefined,
          receives_orders: input.receivesOrders,
        })
        .where('id', '=', contactId)
        .execute();
      await this.ledger.audit(trx, actor, 'supplier.contact_updated', {
        supplierId,
        supplier: supplier.name,
        contact: input.name ?? contact.name,
      });
      return this.present(trx, supplier);
    });
  }

  async removeContact(
    actor: AuthContext,
    supplierId: string,
    contactId: string,
  ): Promise<Supplier> {
    return this.tenantDb.run(async (trx) => {
      const supplier = await this.find(trx, supplierId, true);
      const contact = await this.contact(trx, supplierId, contactId);
      await trx
        .deleteFrom('supplier_contacts')
        .where('id', '=', contactId)
        .execute();
      if (contact.is_primary) {
        // The mark passes to whoever was entered next.
        const next = await trx
          .selectFrom('supplier_contacts')
          .select('id')
          .where('supplier_id', '=', supplierId)
          .orderBy('created_at')
          .limit(1)
          .executeTakeFirst();
        if (next) {
          await trx
            .updateTable('supplier_contacts')
            .set({ is_primary: true })
            .where('id', '=', next.id)
            .execute();
        }
      }
      await this.ledger.audit(trx, actor, 'supplier.contact_removed', {
        supplierId,
        supplier: supplier.name,
        contact: contact.name,
      });
      return this.present(trx, supplier);
    });
  }

  // --- For other services -----------------------------------------------------

  /** A supplier an order can be placed with. */
  async active(trx: Trx, supplierId: string, field = 'supplierId') {
    const row = await trx
      .selectFrom('suppliers')
      .selectAll()
      .where('id', '=', supplierId)
      .executeTakeFirst();
    const problem = (message: string) =>
      new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
        { field, message },
      ]);
    if (!row) throw problem('This supplier does not exist.');
    if (row.status !== 'active') {
      throw problem(`${row.name} is switched off. Choose another supplier.`);
    }
    return row;
  }

  contacts(trx: Trx, supplierId: string): Promise<ContactRow[]> {
    return trx
      .selectFrom('supplier_contacts')
      .selectAll()
      .where('supplier_id', '=', supplierId)
      .orderBy('is_primary', 'desc')
      .orderBy('created_at')
      .execute();
  }

  // --- Internals --------------------------------------------------------------

  private async clearFlags(
    trx: Trx,
    supplierId: string,
    primary: boolean,
    orders: boolean,
  ) {
    if (primary) {
      await trx
        .updateTable('supplier_contacts')
        .set({ is_primary: false })
        .where('supplier_id', '=', supplierId)
        .where('is_primary', '=', true)
        .execute();
    }
    if (orders) {
      await trx
        .updateTable('supplier_contacts')
        .set({ receives_orders: false })
        .where('supplier_id', '=', supplierId)
        .where('receives_orders', '=', true)
        .execute();
    }
  }

  private async contact(trx: Trx, supplierId: string, contactId: string) {
    const contact = await trx
      .selectFrom('supplier_contacts')
      .selectAll()
      .where('id', '=', contactId)
      .where('supplier_id', '=', supplierId)
      .executeTakeFirst();
    if (!contact) throw notFound('Contact');
    return contact;
  }

  private async find(trx: Trx, supplierId: string, lock = false) {
    let query = trx
      .selectFrom('suppliers')
      .selectAll()
      .where('id', '=', supplierId);
    if (lock) query = query.forUpdate();
    const row = await query.executeTakeFirst();
    if (!row) throw notFound();
    return row;
  }

  private async nextCode(trx: Trx): Promise<string> {
    const rows = await trx
      .selectFrom('suppliers')
      .select('code')
      .where('code', '~', '^S[0-9]+$')
      .execute();
    const highest = rows.reduce(
      (max, row) => Math.max(max, Number(row.code.slice(1))),
      0,
    );
    return `S${String(highest + 1).padStart(3, '0')}`;
  }

  private async assertFree(
    trx: Trx,
    input: { name?: string; code?: string | null; gstin?: string | null },
    exceptId?: string,
  ) {
    const other = (column: 'name' | 'code' | 'gstin', value: string) => {
      let query = trx
        .selectFrom('suppliers')
        .select('name')
        .where(sql`lower(${sql.ref(column)})`, '=', value.toLowerCase());
      if (exceptId) query = query.where('id', '<>', exceptId);
      return query.executeTakeFirst();
    };
    if (input.code) {
      const taken = await other('code', input.code);
      if (taken) {
        throw duplicate(
          'code',
          `${taken.name} already has the code ${input.code}.`,
        );
      }
    }
    if (input.gstin) {
      const taken = await other('gstin', input.gstin);
      if (taken) {
        throw duplicate('gstin', `${taken.name} already has this GSTIN.`);
      }
    }
  }

  private async documents(trx: Trx, supplierId: string): Promise<number> {
    const [purchases, orders] = await Promise.all([
      trx
        .selectFrom('purchases')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('supplier_id', '=', supplierId)
        .executeTakeFirstOrThrow(),
      trx
        .selectFrom('purchase_orders')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('supplier_id', '=', supplierId)
        .executeTakeFirstOrThrow(),
    ]);
    return Number(purchases.n) + Number(orders.n);
  }

  private async present(trx: Trx, row: SupplierRow): Promise<Supplier> {
    const contacts = await this.contacts(trx, row.id);
    return {
      id: row.id,
      name: row.name,
      code: row.code,
      gstin: row.gstin,
      pan: row.pan,
      addressLine1: row.address_line1,
      addressLine2: row.address_line2,
      city: row.city,
      state: row.state_code,
      pinCode: row.pin_code,
      paymentTermsDays: row.payment_terms_days,
      note: row.note,
      status: row.status,
      createdAt: row.created_at.toISOString(),
      contacts: contacts.map((c) => ({
        id: c.id,
        name: c.name,
        role: c.role,
        phone: c.phone,
        whatsapp: c.whatsapp,
        email: c.email,
        isPrimary: c.is_primary,
        receivesOrders: c.receives_orders,
      })),
      documents: await this.documents(trx, row.id),
    };
  }
}
