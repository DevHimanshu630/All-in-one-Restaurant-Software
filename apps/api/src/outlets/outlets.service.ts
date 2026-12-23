import { Injectable, Optional } from '@nestjs/common';
import type { Selectable, Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { diff } from '../common/changes.js';
import { type StateCode, stateName } from '../common/india.js';
import {
  type Paginated,
  paginated,
  toLimitOffset,
} from '../common/pagination.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import { EntitlementsService } from '../subscriptions/entitlements.service.js';
import type { Database, OutletsTable } from '../database/types.js';
import { RequestContext } from '../logging/request-context.js';
import type {
  CreateOutletInput,
  ListOutletsQuery,
  Outlet,
  UpdateOutletInput,
} from './outlets.schemas.js';

type Trx = Transaction<Database>;
type Row = Selectable<OutletsTable>;

const COLUMNS = {
  name: 'name',
  code: 'code',
  phone: 'phone',
  addressLine1: 'address_line1',
  addressLine2: 'address_line2',
  area: 'area',
  city: 'city',
  state: 'state_code',
  pinCode: 'pin_code',
  gstType: 'gst_type',
  gstin: 'gstin',
  fssaiNumber: 'fssai_number',
  fssaiExpiry: 'fssai_expiry',
  timezone: 'timezone',
  currency: 'currency',
  businessDayStart: 'business_day_start',
} as const satisfies Record<keyof UpdateOutletInput, keyof Row>;

function toOutlet(row: Row): Outlet {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    phone: row.phone,
    addressLine1: row.address_line1,
    addressLine2: row.address_line2,
    area: row.area,
    city: row.city,
    state: row.state_code as StateCode | null,
    pinCode: row.pin_code,
    gstType: row.gst_type,
    gstin: row.gstin,
    fssaiNumber: row.fssai_number,
    fssaiExpiry: row.fssai_expiry,
    timezone: row.timezone,
    currency: row.currency,
    businessDayStart: row.business_day_start,
    status: row.status,
    deactivatedAt: row.deactivated_at?.toISOString() ?? null,
    deactivationReason: row.deactivation_reason,
    createdAt: row.created_at.toISOString(),
  };
}

/** Outlet fields a manager can see but only an owner can change. */
const OWNER_ONLY_FIELDS = ['code', 'gstType', 'gstin'] as const;

const fieldError = (field: string, message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { field, message },
  ]);

/**
 * GST rules that involve more than one field. A registered outlet needs a
 * GSTIN issued in the state of its address; an unregistered one has none.
 */
function checkGst(
  gstType: string,
  gstin: string | null,
  state: string | null,
): void {
  if (gstType === 'unregistered') {
    if (gstin)
      throw fieldError(
        'gstin',
        'Remove the GSTIN, or choose a registered GST type.',
      );
    return;
  }
  if (!gstin) throw fieldError('gstin', 'Enter the GSTIN of this outlet.');
  if (state && gstin.slice(0, 2) !== state) {
    throw fieldError(
      'gstin',
      `This GSTIN belongs to ${stateName(gstin.slice(0, 2)) ?? 'another state'}, but the address is in ${stateName(state)}.`,
    );
  }
}

function rethrowDuplicate(error: unknown): never {
  const e = error as { code?: string; constraint?: string };
  if (e.code === '23505' && e.constraint === 'outlets_tenant_name_key') {
    throw new ApiException(
      409,
      'OUTLET_NAME_TAKEN',
      'Another outlet already has this name.',
      [{ field: 'name', message: 'Another outlet already has this name.' }],
    );
  }
  if (e.code === '23505' && e.constraint === 'outlets_tenant_code_key') {
    throw new ApiException(
      409,
      'OUTLET_CODE_TAKEN',
      'Another outlet already has this code.',
      [{ field: 'code', message: 'Another outlet already has this code.' }],
    );
  }
  throw error;
}

/** The outlets (branches) of one restaurant. */
@Injectable()
export class OutletsService {
  constructor(
    private readonly tenantDb: TenantDbService,
    // Absent in tests that put the app together without subscriptions.
    @Optional() private readonly entitlements?: EntitlementsService,
  ) {}

  /** The outlets the person may work with: all of them for an owner. */
  async list(
    actor: AuthContext,
    query: ListOutletsQuery,
  ): Promise<Paginated<Outlet>> {
    const column = { name: 'name', code: 'code', createdAt: 'created_at' }[
      query.sort.field
    ] as 'name' | 'code' | 'created_at';
    const { limit, offset } = toLimitOffset(query);
    const like = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

    return this.tenantDb.run(async (trx) => {
      let base = trx.selectFrom('outlets');
      if (actor.role !== 'owner') {
        base = base.where('id', 'in', (eb) =>
          eb
            .selectFrom('user_outlets')
            .select('outlet_id')
            .where('user_id', '=', actor.userId),
        );
      }
      if (query.status) base = base.where('status', '=', query.status);
      if (query.city) base = base.where('city', 'ilike', like(query.city));
      if (query.q) {
        const text = like(query.q);
        base = base.where((eb) =>
          eb.or([eb('name', 'ilike', text), eb('code', 'ilike', text)]),
        );
      }
      const [{ total }, rows] = await Promise.all([
        base
          .select((eb) => eb.fn.countAll<string>().as('total'))
          .executeTakeFirstOrThrow(),
        base
          .selectAll()
          .orderBy(column, query.sort.direction)
          .orderBy('id')
          .limit(limit)
          .offset(offset)
          .execute(),
      ]);
      return paginated(rows.map(toOutlet), Number(total), query);
    });
  }

  async get(id: string): Promise<Outlet> {
    return this.tenantDb.run(async (trx) => toOutlet(await this.find(trx, id)));
  }

  async create(actor: AuthContext, input: CreateOutletInput): Promise<Outlet> {
    checkGst(input.gstType, input.gstin ?? null, input.state);
    try {
      return await this.tenantDb.run(async (trx) => {
        // The plan says how many the restaurant may have.
        await this.entitlements?.assertRoomFor(trx, actor.tenantId, 'outlets');
        // A new branch starts with the hours and business day of the first
        // one, which most branches of a restaurant share.
        const first = await trx
          .selectFrom('outlets')
          .select(['timezone', 'business_day_start', 'opening_hours'])
          .orderBy('created_at')
          .orderBy('id')
          .limit(1)
          .executeTakeFirst();
        const row = await trx
          .insertInto('outlets')
          .values({
            tenant_id: actor.tenantId,
            name: input.name,
            code: input.code,
            phone: input.phone ?? null,
            address_line1: input.addressLine1,
            address_line2: input.addressLine2 ?? null,
            area: input.area ?? null,
            city: input.city,
            state_code: input.state,
            pin_code: input.pinCode,
            gst_type: input.gstType,
            gstin: input.gstin ?? null,
            fssai_number: input.fssaiNumber ?? null,
            fssai_expiry: input.fssaiExpiry ?? null,
            timezone: input.timezone ?? first?.timezone,
            currency: input.currency,
            business_day_start:
              input.businessDayStart ?? first?.business_day_start,
            opening_hours: first?.opening_hours
              ? JSON.stringify(first.opening_hours)
              : null,
          })
          .returningAll()
          .executeTakeFirstOrThrow();
        await this.audit(trx, actor, 'outlet.created', {
          outletId: row.id,
          name: row.name,
          code: row.code,
        });
        return toOutlet(row);
      });
    } catch (error) {
      rethrowDuplicate(error);
    }
  }

  async update(
    actor: AuthContext,
    id: string,
    input: UpdateOutletInput,
  ): Promise<Outlet> {
    try {
      return await this.tenantDb.run(async (trx) => {
        const before = await this.find(trx, id, true);

        const values: Record<string, unknown> = {};
        const beforeFields: Record<string, unknown> = {};
        for (const [field, column] of Object.entries(COLUMNS) as [
          keyof UpdateOutletInput,
          keyof Row,
        ][]) {
          if (input[field] === undefined) continue;
          values[column] = input[field];
          beforeFields[field] = before[column];
        }
        const changes = diff(beforeFields, input);
        if (Object.keys(changes).length === 0) return toOutlet(before);

        // The code is printed on every bill and the GST details are the
        // outlet's tax identity: a manager edits the rest, an owner these.
        const ownerOnly = OWNER_ONLY_FIELDS.filter((field) => field in changes);
        if (
          ownerOnly.length > 0 &&
          !actor.permissions.includes('business.manage')
        ) {
          throw new ApiException(
            403,
            'FORBIDDEN',
            'Only an owner can change the outlet code or GST details.',
            ownerOnly.map((field) => ({
              field,
              message: 'Only an owner can change this.',
            })),
          );
        }

        // Check GST against the values as they will be after this save.
        checkGst(
          input.gstType ?? before.gst_type,
          input.gstin === undefined ? before.gstin : input.gstin,
          input.state ?? before.state_code,
        );

        const after = await trx
          .updateTable('outlets')
          .set(values)
          .where('id', '=', id)
          .returningAll()
          .executeTakeFirstOrThrow();
        await this.audit(trx, actor, 'outlet.updated', {
          outletId: id,
          name: after.name,
          changes,
        });
        return toOutlet(after);
      });
    } catch (error) {
      rethrowDuplicate(error);
    }
  }

  /** Closes an outlet without deleting anything. A restaurant keeps at least one active outlet. */
  async deactivate(
    actor: AuthContext,
    id: string,
    reason: string,
  ): Promise<Outlet> {
    return this.tenantDb.run(async (trx) => {
      const target = await this.find(trx, id, true);
      if (target.status === 'inactive') return toOutlet(target);

      const active = await trx
        .selectFrom('outlets')
        .select('id')
        .where('status', '=', 'active')
        .forUpdate()
        .execute();
      if (active.length <= 1) {
        throw new ApiException(
          409,
          'LAST_OUTLET',
          'A restaurant must keep at least one active outlet.',
        );
      }
      const updated = await trx
        .updateTable('outlets')
        .set({
          status: 'inactive',
          deactivated_at: new Date(),
          deactivation_reason: reason,
        })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.audit(trx, actor, 'outlet.deactivated', {
        outletId: id,
        name: updated.name,
        reason,
      });
      return toOutlet(updated);
    });
  }

  async activate(actor: AuthContext, id: string): Promise<Outlet> {
    return this.tenantDb.run(async (trx) => {
      const target = await this.find(trx, id, true);
      if (target.status === 'active') return toOutlet(target);
      const updated = await trx
        .updateTable('outlets')
        .set({
          status: 'active',
          deactivated_at: null,
          deactivation_reason: null,
        })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.audit(trx, actor, 'outlet.activated', {
        outletId: id,
        name: updated.name,
      });
      return toOutlet(updated);
    });
  }

  private async find(trx: Trx, id: string, lock = false): Promise<Row> {
    let query = trx.selectFrom('outlets').selectAll().where('id', '=', id);
    if (lock) query = query.forUpdate();
    const row = await query.executeTakeFirst();
    // An outlet of another restaurant is invisible here, so this is also the
    // answer for "exists, but not yours".
    if (!row) throw new ApiException(404, 'NOT_FOUND', 'Outlet not found.');
    return row;
  }

  private async audit(
    trx: Trx,
    actor: AuthContext,
    action: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    const request = RequestContext.get();
    await trx
      .insertInto('audit_logs')
      .values({
        tenant_id: actor.tenantId,
        user_id: actor.userId,
        action,
        ip: request?.ip ?? null,
        user_agent: request?.userAgent ?? null,
        metadata: JSON.stringify(metadata),
      })
      .execute();
  }
}
