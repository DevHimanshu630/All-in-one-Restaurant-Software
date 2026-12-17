import { Injectable } from '@nestjs/common';
import type { Selectable } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { diff } from '../common/changes.js';
import type { StateCode } from '../common/india.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type { TenantsTable } from '../database/types.js';
import { RequestContext } from '../logging/request-context.js';
import { ApiException } from '../common/api-error.js';
import {
  ONBOARDING_STEPS,
  type Onboarding,
  type Restaurant,
  type UpdateRestaurantInput,
} from './restaurant.schemas.js';

type Row = Selectable<TenantsTable>;

/** API field name → database column. */
const COLUMNS = {
  name: 'name',
  legalName: 'legal_name',
  phone: 'phone',
  email: 'email',
  addressLine1: 'address_line1',
  addressLine2: 'address_line2',
  area: 'area',
  city: 'city',
  state: 'state_code',
  pinCode: 'pin_code',
  pricesIncludeTax: 'prices_include_tax',
} as const satisfies Record<keyof UpdateRestaurantInput, keyof Row>;

const isComplete = (row: Row) =>
  Boolean(
    row.name &&
    row.legal_name &&
    row.phone &&
    row.address_line1 &&
    row.city &&
    row.state_code &&
    row.pin_code,
  );

function toRestaurant(row: Row): Restaurant {
  return {
    id: row.id,
    name: row.name,
    legalName: row.legal_name,
    phone: row.phone,
    email: row.email,
    addressLine1: row.address_line1,
    addressLine2: row.address_line2,
    area: row.area,
    city: row.city,
    state: row.state_code as StateCode | null,
    pinCode: row.pin_code,
    country: 'IN',
    currency: 'INR',
    pricesIncludeTax: row.prices_include_tax,
    profileComplete: isComplete(row),
  };
}

/**
 * The restaurant's own profile. A tenant has exactly one, which is its row
 * in `tenants`; row-level security means a request can only ever see its own.
 */
@Injectable()
export class RestaurantService {
  constructor(private readonly tenantDb: TenantDbService) {}

  async get(): Promise<Restaurant> {
    const row = await this.tenantDb.run((trx) =>
      trx.selectFrom('tenants').selectAll().executeTakeFirstOrThrow(),
    );
    return toRestaurant(row);
  }

  async update(
    actor: AuthContext,
    input: UpdateRestaurantInput,
  ): Promise<Restaurant> {
    return this.tenantDb.run(async (trx) => {
      const before = await trx
        .selectFrom('tenants')
        .selectAll()
        .forUpdate()
        .executeTakeFirstOrThrow();

      const values: Record<string, unknown> = {};
      const beforeFields: Record<string, unknown> = {};
      for (const [field, column] of Object.entries(COLUMNS) as [
        keyof UpdateRestaurantInput,
        keyof Row,
      ][]) {
        if (input[field] === undefined) continue;
        values[column] = input[field];
        beforeFields[field] = before[column];
      }
      const changes = diff(beforeFields, input);
      if (Object.keys(changes).length === 0) return toRestaurant(before);

      const after = await trx
        .updateTable('tenants')
        .set(values)
        .where('id', '=', before.id)
        .returningAll()
        .executeTakeFirstOrThrow();

      // The first time every required field is filled in counts as creating the profile.
      const firstCompletion = !before.profile_completed_at && isComplete(after);
      if (firstCompletion) {
        await trx
          .updateTable('tenants')
          .set({ profile_completed_at: new Date() })
          .where('id', '=', before.id)
          .execute();
      }

      const request = RequestContext.get();
      await trx
        .insertInto('audit_logs')
        .values({
          tenant_id: actor.tenantId,
          user_id: actor.userId,
          action: firstCompletion
            ? 'restaurant.profile_created'
            : 'restaurant.updated',
          ip: request?.ip ?? null,
          user_agent: request?.userAgent ?? null,
          metadata: JSON.stringify({ changes }),
        })
        .execute();
      return toRestaurant(after);
    });
  }

  // --- Setup wizard --------------------------------------------------------

  async onboarding(): Promise<Onboarding> {
    const row = await this.tenantDb.run((trx) =>
      trx
        .selectFrom('tenants')
        .select(['onboarding_step', 'onboarding_completed_at'])
        .executeTakeFirstOrThrow(),
    );
    return {
      step: row.onboarding_step,
      completed: row.onboarding_completed_at !== null,
    };
  }

  /** Remembers that a step is finished. Progress never goes backwards. */
  async finishOnboardingStep(step: number): Promise<Onboarding> {
    return this.tenantDb.run(async (trx) => {
      const before = await trx
        .selectFrom('tenants')
        .select(['id', 'onboarding_step', 'onboarding_completed_at'])
        .forUpdate()
        .executeTakeFirstOrThrow();
      const next = Math.max(before.onboarding_step, step);
      if (next !== before.onboarding_step) {
        await trx
          .updateTable('tenants')
          .set({ onboarding_step: next })
          .where('id', '=', before.id)
          .execute();
      }
      return {
        step: next,
        completed: before.onboarding_completed_at !== null,
      };
    });
  }

  /** Ends the wizard. The profile must be complete, since bills are printed from it. */
  async completeOnboarding(actor: AuthContext): Promise<Onboarding> {
    return this.tenantDb.run(async (trx) => {
      const row = await trx
        .selectFrom('tenants')
        .selectAll()
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (row.onboarding_completed_at) {
        return { step: ONBOARDING_STEPS, completed: true };
      }
      if (!isComplete(row)) {
        throw new ApiException(
          409,
          'ONBOARDING_INCOMPLETE',
          'Fill in the restaurant details first.',
        );
      }
      await trx
        .updateTable('tenants')
        .set({
          onboarding_step: ONBOARDING_STEPS,
          onboarding_completed_at: new Date(),
        })
        .where('id', '=', row.id)
        .execute();
      const request = RequestContext.get();
      await trx
        .insertInto('audit_logs')
        .values({
          tenant_id: actor.tenantId,
          user_id: actor.userId,
          action: 'restaurant.onboarding_completed',
          ip: request?.ip ?? null,
          user_agent: request?.userAgent ?? null,
        })
        .execute();
      return { step: ONBOARDING_STEPS, completed: true };
    });
  }
}
