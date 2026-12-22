import { Injectable } from '@nestjs/common';
import type { Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import {
  businessDate,
  localTime,
  openStatus,
  shiftDate,
  type Slot,
  type WeeklyHours,
} from '../common/business-time.js';
import type { Changes } from '../common/changes.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type { Database } from '../database/types.js';
import { RequestContext } from '../logging/request-context.js';
import {
  BUILT_IN_SETTINGS,
  type DefaultsResponse,
  type HoursResponse,
  OUTLET_KEYS,
  type OpenStatusResponse,
  type OutletSettings,
  type OutletSettingsResponse,
  type SetSpecialDayInput,
  SHARED_KEYS,
  type SharedSettings,
  type SpecialDay,
  type UpdateDefaultsInput,
  type UpdateOutletSettingsInput,
} from './outlet-settings.schemas.js';

type Trx = Transaction<Database>;
type Stored = Record<string, unknown>;

const asObject = (value: unknown): Stored =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Stored)
    : {};

/** `base` with the stored values laid over it, ignoring keys that no longer exist. */
function layer<T extends object>(base: T, stored: Stored): T {
  const result = { ...base };
  for (const key of Object.keys(base) as (keyof T & string)[]) {
    if (stored[key] !== undefined && stored[key] !== null) {
      result[key] = stored[key] as T[typeof key];
    }
  }
  return result;
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Applies an update to stored settings. `null` removes a stored value, so the
 * default applies again. Returns the new stored object and what changed in
 * the values that actually apply.
 */
function applyUpdate<T extends object>(
  stored: Stored,
  input: Record<string, unknown>,
  defaults: T,
  keys: readonly string[],
): { next: Stored; changes: Changes } {
  const next = { ...stored };
  for (const key of keys) {
    const value = input[key];
    if (value === undefined) continue;
    if (value === null) delete next[key];
    else next[key] = value;
  }
  const before = layer(defaults, stored) as Stored;
  const after = layer(defaults, next) as Stored;
  const changes: Changes = {};
  for (const key of keys) {
    if (!same(before[key], after[key])) {
      changes[key] = { from: before[key], to: after[key] };
    }
  }
  return { next, changes };
}

/** How each outlet works: its settings, opening hours and special days. */
@Injectable()
export class OutletSettingsService {
  constructor(private readonly tenantDb: TenantDbService) {}

  // --- Restaurant defaults -------------------------------------------------

  async getDefaults(): Promise<DefaultsResponse> {
    return this.tenantDb.run(async (trx) => {
      const stored = await this.storedDefaults(trx);
      return this.defaultsResponse(stored);
    });
  }

  async updateDefaults(
    actor: AuthContext,
    input: UpdateDefaultsInput,
  ): Promise<DefaultsResponse> {
    return this.tenantDb.run(async (trx) => {
      const stored = await this.storedDefaults(trx, true);
      const { next, changes } = applyUpdate(
        stored,
        input,
        BUILT_IN_SETTINGS,
        SHARED_KEYS,
      );
      if (Object.keys(changes).length > 0 || !same(stored, next)) {
        await trx
          .updateTable('tenants')
          .set({ outlet_defaults: JSON.stringify(next) })
          .execute();
      }
      if (Object.keys(changes).length > 0) {
        await this.audit(trx, actor, 'restaurant.outlet_defaults_updated', {
          changes,
        });
      }
      return this.defaultsResponse(next);
    });
  }

  // --- Outlet settings -----------------------------------------------------

  async getSettings(outletId: string): Promise<OutletSettingsResponse> {
    return this.tenantDb.run(async (trx) => {
      const outlet = await this.outlet(trx, outletId);
      const defaults = await this.outletDefaults(trx, outlet.code);
      return this.settingsResponse(defaults, asObject(outlet.settings));
    });
  }

  async updateSettings(
    actor: AuthContext,
    outletId: string,
    input: UpdateOutletSettingsInput,
  ): Promise<OutletSettingsResponse> {
    // How much a manager may approve is not for a manager to decide.
    if (
      input.purchaseApprovalLimitPaise !== undefined &&
      actor.role !== 'owner'
    ) {
      throw new ApiException(
        403,
        'FORBIDDEN',
        'Only the owner can change how much a manager may approve.',
      );
    }
    return this.tenantDb.run(async (trx) => {
      const outlet = await this.outlet(trx, outletId, true);
      const defaults = await this.outletDefaults(trx, outlet.code);
      const stored = asObject(outlet.settings);
      const { next, changes } = applyUpdate(
        stored,
        input,
        defaults,
        OUTLET_KEYS,
      );
      if (!same(stored, next)) {
        await trx
          .updateTable('outlets')
          .set({ settings: JSON.stringify(next) })
          .where('id', '=', outletId)
          .execute();
      }
      if (Object.keys(changes).length > 0) {
        await this.audit(trx, actor, 'outlet.settings_updated', {
          outletId,
          name: outlet.name,
          changes,
        });
      }
      return this.settingsResponse(defaults, next);
    });
  }

  // --- Opening hours -------------------------------------------------------

  async getHours(outletId: string): Promise<HoursResponse> {
    return this.tenantDb.run(async (trx) => {
      const outlet = await this.outlet(trx, outletId);
      const today = localTime(new Date(), outlet.timezone).date;
      const days = await trx
        .selectFrom('outlet_special_days')
        .select(['date', 'slots', 'note'])
        .where('outlet_id', '=', outletId)
        .where('date', '>=', today)
        .orderBy('date')
        .limit(100)
        .execute();
      return {
        timezone: outlet.timezone,
        businessDayStart: outlet.business_day_start,
        weekly: (outlet.opening_hours as WeeklyHours | null) ?? null,
        specialDays: days.map((d) => ({
          date: d.date,
          slots: d.slots as Slot[],
          note: d.note,
        })),
      };
    });
  }

  async setWeekly(
    actor: AuthContext,
    outletId: string,
    weekly: WeeklyHours | null,
  ): Promise<HoursResponse> {
    await this.tenantDb.run(async (trx) => {
      const outlet = await this.outlet(trx, outletId, true);
      const before = (outlet.opening_hours as WeeklyHours | null) ?? null;
      if (same(before, weekly)) return;
      await trx
        .updateTable('outlets')
        .set({ opening_hours: weekly ? JSON.stringify(weekly) : null })
        .where('id', '=', outletId)
        .execute();
      await this.audit(trx, actor, 'outlet.hours_updated', {
        outletId,
        name: outlet.name,
        changes: { weekly: { from: before, to: weekly } },
      });
    });
    return this.getHours(outletId);
  }

  async setSpecialDay(
    actor: AuthContext,
    outletId: string,
    date: string,
    input: SetSpecialDayInput,
  ): Promise<SpecialDay> {
    return this.tenantDb.run(async (trx) => {
      const outlet = await this.outlet(trx, outletId, true);
      if (date < shiftDate(localTime(new Date(), outlet.timezone).date, -1)) {
        throw new ApiException(
          400,
          'VALIDATION_FAILED',
          'Request validation failed',
          [{ field: 'date', message: 'Choose today or a later date.' }],
        );
      }
      const slots = JSON.stringify(input.slots);
      const note = input.note ?? null;
      const row = await trx
        .insertInto('outlet_special_days')
        .values({
          tenant_id: actor.tenantId,
          outlet_id: outletId,
          date,
          slots,
          note,
        })
        .onConflict((oc) =>
          oc.columns(['outlet_id', 'date']).doUpdateSet({ slots, note }),
        )
        .returning(['date', 'slots', 'note'])
        .executeTakeFirstOrThrow();
      await this.audit(trx, actor, 'outlet.special_day_set', {
        outletId,
        name: outlet.name,
        date,
        slots: input.slots,
        note,
      });
      return { date: row.date, slots: row.slots as Slot[], note: row.note };
    });
  }

  async removeSpecialDay(
    actor: AuthContext,
    outletId: string,
    date: string,
  ): Promise<void> {
    await this.tenantDb.run(async (trx) => {
      const outlet = await this.outlet(trx, outletId);
      const removed = await trx
        .deleteFrom('outlet_special_days')
        .where('outlet_id', '=', outletId)
        .where('date', '=', date)
        .returning('id')
        .executeTakeFirst();
      if (!removed) return;
      await this.audit(trx, actor, 'outlet.special_day_removed', {
        outletId,
        name: outlet.name,
        date,
      });
    });
  }

  async openStatus(
    outletId: string,
    now = new Date(),
  ): Promise<OpenStatusResponse> {
    return this.tenantDb.run(async (trx) => {
      const outlet = await this.outlet(trx, outletId);
      const local = localTime(now, outlet.timezone);
      const days = await trx
        .selectFrom('outlet_special_days')
        .select(['date', 'slots'])
        .where('outlet_id', '=', outletId)
        .where('date', '>=', shiftDate(local.date, -1))
        .where('date', '<=', shiftDate(local.date, 7))
        .execute();
      const status = openStatus(
        now,
        outlet.timezone,
        (outlet.opening_hours as WeeklyHours | null) ?? null,
        new Map(days.map((d) => [d.date, d.slots as Slot[]])),
      );
      return {
        ...status,
        localDate: local.date,
        localTime: local.time,
        businessDate: businessDate(
          now,
          outlet.timezone,
          outlet.business_day_start,
        ),
      };
    });
  }

  // --- Helpers -------------------------------------------------------------

  private defaultsResponse(stored: Stored): DefaultsResponse {
    const settings = layer(BUILT_IN_SETTINGS, stored);
    return {
      settings,
      changed: SHARED_KEYS.filter(
        (key) => !same(settings[key], BUILT_IN_SETTINGS[key]),
      ),
    };
  }

  private settingsResponse(
    defaults: OutletSettings,
    stored: Stored,
  ): OutletSettingsResponse {
    return {
      settings: layer(defaults, stored),
      defaults,
      overridden: OUTLET_KEYS.filter(
        (key) => stored[key] !== undefined && stored[key] !== null,
      ),
    };
  }

  private async storedDefaults(trx: Trx, lock = false): Promise<Stored> {
    let query = trx.selectFrom('tenants').select('outlet_defaults');
    if (lock) query = query.forUpdate();
    return asObject((await query.executeTakeFirstOrThrow()).outlet_defaults);
  }

  /** What an outlet uses for the settings it has not set itself. */
  private async outletDefaults(
    trx: Trx,
    code: string,
  ): Promise<OutletSettings> {
    const shared: SharedSettings = layer(
      BUILT_IN_SETTINGS,
      await this.storedDefaults(trx),
    );
    // A long outlet code is cut to what fits in an invoice number.
    return { ...shared, billPrefix: code.slice(0, 5) };
  }

  private async outlet(trx: Trx, id: string, lock = false) {
    let query = trx
      .selectFrom('outlets')
      .select([
        'id',
        'name',
        'code',
        'timezone',
        'business_day_start',
        'opening_hours',
        'settings',
      ])
      .where('id', '=', id);
    if (lock) query = query.forUpdate();
    const row = await query.executeTakeFirst();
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
