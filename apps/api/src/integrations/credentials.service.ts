import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { ENV, type Env } from '../config/env.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import { RequestContext } from '../logging/request-context.js';
import { type ProviderDefinition, providerOf, PROVIDERS } from './providers.js';
import { hint, SecretBox } from './secret-box.js';

export interface CredentialView {
  id: string;
  provider: string;
  outletId: string | null;
  status: 'active' | 'disabled';
  /** Plain settings, as saved. */
  settings: Record<string, string>;
  /** For each secret field, its last four characters only. */
  hints: Record<string, string>;
  updatedAt: string;
}

export interface ProviderView extends ProviderDefinition {
  connections: CredentialView[];
}

export interface Credentials {
  id: string;
  outletId: string | null;
  settings: Record<string, string>;
  secrets: Record<string, string>;
}

/**
 * Where a restaurant's keys for outside services are kept.
 *
 * A secret goes in once and never comes out to a person again: what is
 * stored is encrypted with a key that is not in the database, and what is
 * shown afterwards is its last four characters. Only the integration
 * adapters, inside this server, get the real value, at the moment they call
 * the service.
 */
@Injectable()
export class CredentialsService {
  private readonly box?: SecretBox;

  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly platform: PlatformDbService,
    @Inject(ENV) env: Env,
  ) {
    if (env.CREDENTIALS_KEY)
      this.box = new SecretBox(Buffer.from(env.CREDENTIALS_KEY, 'base64'));
    // On a developer's machine and in tests a fixed key will do: the "keys"
    // stored there open nothing real. Production must be given its own.
    else if (env.NODE_ENV !== 'production')
      this.box = new SecretBox(Buffer.alloc(32, 'rms-development-only-key'));
  }

  private get secrets(): SecretBox {
    if (!this.box)
      throw new ApiException(
        503,
        'CREDENTIALS_KEY_MISSING',
        'Keys cannot be stored yet: this server has no encryption key set. Please contact support.',
      );
    return this.box;
  }

  async list(): Promise<ProviderView[]> {
    const rows = await this.tenantDb.run((trx) =>
      trx
        .selectFrom('integration_credentials')
        .select([
          'id',
          'provider',
          'outlet_id',
          'status',
          'settings',
          'hints',
          'updated_at',
        ])
        .orderBy('created_at')
        .execute(),
    );
    return PROVIDERS.map((provider) => ({
      ...provider,
      connections: rows
        .filter((row) => row.provider === provider.key)
        .map(toView),
    }));
  }

  /**
   * Adds the keys of a service, or replaces them. A secret field left empty
   * when replacing keeps the value it had, so changing a sender name does
   * not mean typing the API key again.
   */
  async save(
    actor: AuthContext,
    input: {
      provider: string;
      outletId: string | null;
      values: Record<string, string>;
    },
  ): Promise<CredentialView> {
    const definition = providerOf(input.provider);
    if (!definition)
      throw new ApiException(404, 'NOT_FOUND', 'This service is not known.');
    if (!definition.available)
      throw new ApiException(
        409,
        'PROVIDER_NOT_AVAILABLE',
        `${definition.name} cannot be connected yet.`,
      );
    if (input.outletId && !definition.perOutlet)
      throw new ApiException(
        400,
        'VALIDATION_FAILED',
        `${definition.name} is set up once for the whole restaurant.`,
        [{ field: 'outletId', message: 'Leave the outlet empty.' }],
      );
    const unknown = Object.keys(input.values).filter(
      (key) => !definition.fields.some((field) => field.key === key),
    );
    if (unknown.length > 0)
      throw new ApiException(
        400,
        'VALIDATION_FAILED',
        'Check the fields.',
        unknown.map((field) => ({
          field,
          message: 'This is not a field of this service.',
        })),
      );

    return this.tenantDb.run(async (trx) => {
      if (input.outletId) {
        const outlet = await trx
          .selectFrom('outlets')
          .select('id')
          .where('id', '=', input.outletId)
          .executeTakeFirst();
        if (!outlet)
          throw new ApiException(
            400,
            'VALIDATION_FAILED',
            'Check the outlet.',
            [{ field: 'outletId', message: 'Choose one of your outlets.' }],
          );
      }
      let query = trx
        .selectFrom('integration_credentials')
        .selectAll()
        .where('provider', '=', definition.key);
      query = input.outletId
        ? query.where('outlet_id', '=', input.outletId)
        : query.where('outlet_id', 'is', null);
      const existing = await query.forUpdate().executeTakeFirst();
      const before = existing
        ? (JSON.parse(this.secrets.open(existing.secret)) as Record<
            string,
            string
          >)
        : {};

      const secrets: Record<string, string> = {};
      const settings: Record<string, string> = {};
      const problems: { field: string; message: string }[] = [];
      for (const field of definition.fields) {
        const typed = (input.values[field.key] ?? '').trim();
        if (field.secret) {
          const value = typed || before[field.key] || '';
          if (!value && !field.optional)
            problems.push({
              field: field.key,
              message: `Enter the ${field.label.toLowerCase()}.`,
            });
          if (value.length > 500)
            problems.push({
              field: field.key,
              message: 'This is too long to be a key.',
            });
          if (value) secrets[field.key] = value;
        } else {
          if (!typed && !field.optional)
            problems.push({
              field: field.key,
              message: `Enter the ${field.label.toLowerCase()}.`,
            });
          if (typed.length > 200)
            problems.push({
              field: field.key,
              message: 'Use at most 200 characters.',
            });
          if (typed) settings[field.key] = typed;
        }
      }
      if (problems.length > 0)
        throw new ApiException(
          400,
          'VALIDATION_FAILED',
          'Check the marked fields.',
          problems,
        );

      const values = {
        secret: this.secrets.seal(JSON.stringify(secrets)),
        hints: JSON.stringify(
          Object.fromEntries(
            Object.entries(secrets).map(([key, value]) => [key, hint(value)]),
          ),
        ),
        settings: JSON.stringify(settings),
        updated_by: actor.userId,
      };
      const row = existing
        ? await trx
            .updateTable('integration_credentials')
            .set({ ...values, status: 'active' })
            .where('id', '=', existing.id)
            .returningAll()
            .executeTakeFirstOrThrow()
        : await trx
            .insertInto('integration_credentials')
            .values({
              tenant_id: actor.tenantId,
              outlet_id: input.outletId,
              provider: definition.key,
              created_by: actor.userId,
              ...values,
            })
            .returningAll()
            .executeTakeFirstOrThrow();
      // Which fields changed is recorded. What they hold never is.
      await this.audit(
        trx,
        actor,
        existing ? 'integration.keys_replaced' : 'integration.keys_added',
        {
          provider: definition.key,
          outletId: input.outletId,
          secretsChanged: definition.fields
            .filter((f) => f.secret && (input.values[f.key] ?? '').trim())
            .map((f) => f.key),
          settings,
        },
      );
      return toView(row);
    });
  }

  async setStatus(
    actor: AuthContext,
    id: string,
    status: 'active' | 'disabled',
  ): Promise<CredentialView> {
    return this.tenantDb.run(async (trx) => {
      const row = await trx
        .updateTable('integration_credentials')
        .set({ status, updated_by: actor.userId })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirst();
      if (!row)
        throw new ApiException(404, 'NOT_FOUND', 'Connection not found.');
      await this.audit(
        trx,
        actor,
        status === 'active'
          ? 'integration.keys_enabled'
          : 'integration.keys_disabled',
        {
          provider: row.provider,
          outletId: row.outlet_id,
        },
      );
      return toView(row);
    });
  }

  async remove(actor: AuthContext, id: string): Promise<void> {
    await this.tenantDb.run(async (trx) => {
      const row = await trx
        .deleteFrom('integration_credentials')
        .where('id', '=', id)
        .returning(['provider', 'outlet_id'])
        .executeTakeFirst();
      if (!row)
        throw new ApiException(404, 'NOT_FOUND', 'Connection not found.');
      await this.audit(trx, actor, 'integration.keys_removed', {
        provider: row.provider,
        outletId: row.outlet_id,
      });
    });
  }

  /**
   * For adapters only: the real keys of a service for a restaurant, read at
   * the moment of the call so a replaced key is used at once. An outlet's own
   * keys win over the restaurant's. Nothing when it is not connected or is
   * switched off.
   */
  async use(
    tenantId: string,
    provider: string,
    outletId?: string | null,
  ): Promise<Credentials | undefined> {
    const rows = await this.platform.db
      .selectFrom('integration_credentials')
      .select(['id', 'outlet_id', 'secret', 'settings', 'status'])
      .where('tenant_id', '=', tenantId)
      .where('provider', '=', provider)
      .where('status', '=', 'active')
      .execute();
    const row =
      (outletId && rows.find((r) => r.outlet_id === outletId)) ||
      rows.find((r) => r.outlet_id === null);
    if (!row) return undefined;
    return {
      id: row.id,
      outletId: row.outlet_id,
      settings: (row.settings ?? {}) as Record<string, string>,
      secrets: JSON.parse(this.secrets.open(row.secret)) as Record<
        string,
        string
      >,
    };
  }

  /** For incoming messages: which restaurant and outlet a setting value (such as an id at a delivery app) belongs to. */
  async findBySetting(
    provider: string,
    key: string,
    value: string,
  ): Promise<(Credentials & { tenantId: string }) | undefined> {
    const row = await this.platform.db
      .selectFrom('integration_credentials')
      .select(['id', 'tenant_id', 'outlet_id', 'secret', 'settings'])
      .where('provider', '=', provider)
      .where('status', '=', 'active')
      .where(sql<boolean>`settings ->> ${key} = ${value}`)
      .executeTakeFirst();
    if (!row) return undefined;
    return {
      id: row.id,
      tenantId: row.tenant_id,
      outletId: row.outlet_id,
      settings: (row.settings ?? {}) as Record<string, string>,
      secrets: JSON.parse(this.secrets.open(row.secret)) as Record<
        string,
        string
      >,
    };
  }

  private async audit(
    trx: Parameters<Parameters<TenantDbService['run']>[0]>[0],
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

function toView(row: {
  id: string;
  provider: string;
  outlet_id: string | null;
  status: 'active' | 'disabled';
  settings: unknown;
  hints: unknown;
  updated_at: Date;
}): CredentialView {
  return {
    id: row.id,
    provider: row.provider,
    outletId: row.outlet_id,
    status: row.status,
    settings: (row.settings ?? {}) as Record<string, string>,
    hints: (row.hints ?? {}) as Record<string, string>,
    updatedAt: row.updated_at.toISOString(),
  };
}
