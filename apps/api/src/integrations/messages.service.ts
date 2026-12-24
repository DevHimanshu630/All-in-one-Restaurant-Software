import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import { sql } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import {
  type Paginated,
  paginated,
  toLimitOffset,
} from '../common/pagination.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type { IntegrationMessageStatus } from '../database/types.js';
import { RequestContext } from '../logging/request-context.js';
import {
  MonitoringService,
  safeError,
} from '../platform/monitoring.service.js';
import { PROVIDER_NAMES } from './providers.js';

/** How long to wait before each new try: 1 minute, 5, 15, an hour, six hours. After the last one it gives up. */
export const RETRY_DELAYS_MS = [
  60_000,
  5 * 60_000,
  15 * 60_000,
  3_600_000,
  6 * 3_600_000,
];
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
/** This many failures of one service for one restaurant within the window raise an alert. */
export const ALERT_FAILURES = 5;
export const ALERT_WINDOW_MS = 15 * 60_000;
/** Messages older than this are removed. */
export const KEEP_DAYS = 30;
const EVERY_MS = 5000;

/**
 * Thrown by a sender when trying again cannot help: the other side said the
 * request itself is wrong (bad number, rejected key). Anything else (a
 * timeout, their server failing) is tried again.
 */
export class PermanentFailure extends Error {}

/** Thrown by a sender when the message must not go out at all, for example a message type that is switched off. */
export class Blocked extends Error {}

export interface OutgoingMessage {
  id: string;
  tenantId: string;
  outletId: string | null;
  kind: string;
  /** The same for every attempt: pass it on to the other side. */
  idempotencyKey: string | null;
  payload: Record<string, unknown>;
  attempt: number;
}

/** What a sender reports back when a message went out. */
export interface Sent {
  /** A line for the log. */
  summary?: string;
  /** The id the other side gave the message, to match its later reports to. */
  externalId?: string;
  /** The first delivery state, for services that report on delivery. */
  delivery?: string;
}

/**
 * Sends one kind of message. Returns a line for the log (or more, as `Sent`),
 * or throws. It must not write to the message's own row: the queue holds
 * that row locked while the sender runs, and stores what is returned.
 */
export type Sender = (
  message: OutgoingMessage,
) => Promise<string | Sent | void>;

export interface MessageView {
  id: string;
  provider: string;
  providerName: string;
  direction: 'in' | 'out';
  kind: string;
  status: IntegrationMessageStatus;
  summary: string | null;
  error: string | null;
  attempts: number;
  nextAttemptAt: string | null;
  createdAt: string;
  finishedAt: string | null;
  /** True when a person may send it again. */
  canRetry: boolean;
}

export interface AlertView {
  id: string;
  provider: string;
  providerName: string;
  failures: number;
  lastError: string | null;
  openedAt: string;
}

export interface MessageQuery {
  page: number;
  pageSize: number;
  provider?: string;
  status?: IntegrationMessageStatus;
  from?: string;
  to?: string;
}

/**
 * The record of everything that goes to or comes from an outside service,
 * and the queue that sends what goes out.
 *
 * Nothing is sent inside a person's request. What must go out is written
 * down here (`send`) and sent a moment later by `work`, which tries again
 * when the other side is slow or down and gives up after a fixed number of
 * tries. A message is written down once however often it is asked for, and
 * every try carries the same key, so the other side can recognise a repeat
 * too. A failure here never fails the order or the payment that caused it.
 */
@Injectable()
export class IntegrationMessagesService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger('Integrations');
  private readonly senders = new Map<string, Sender>();
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly platform: PlatformDbService,
    private readonly tenantDb: TenantDbService,
    @Optional() private readonly monitoring?: MonitoringService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.tick(), EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.work();
      await this.monitoring?.job('integration_messages', true);
    } catch (error) {
      this.logger.error(
        'Outgoing messages could not be worked',
        error instanceof Error ? error.stack : String(error),
      );
      await this.monitoring?.job('integration_messages', false, error);
    } finally {
      this.running = false;
    }
  }

  /** Says how messages of a kind are sent. Each integration registers its own when the app starts. */
  register(provider: string, kind: string, sender: Sender): void {
    this.senders.set(`${provider}:${kind}`, sender);
  }

  /**
   * Writes down something to send. Returns at once. Asking again with the
   * same key does nothing, so a double tap or a retried request sends once.
   * `payload` must hold what is needed to send it again, and no secrets.
   */
  async send(message: {
    tenantId: string;
    outletId?: string | null;
    provider: string;
    kind: string;
    summary: string;
    payload: Record<string, unknown>;
    idempotencyKey?: string;
    subject?: { type: string; id: string };
  }): Promise<{ id: string; fresh: boolean }> {
    const row = await this.platform.db
      .insertInto('integration_messages')
      .values({
        tenant_id: message.tenantId,
        outlet_id: message.outletId ?? null,
        provider: message.provider,
        direction: 'out',
        kind: message.kind,
        status: 'queued',
        summary: message.summary.slice(0, 300),
        next_attempt_at: new Date(),
        idempotency_key: message.idempotencyKey ?? null,
        payload: JSON.stringify(message.payload),
        subject_type: message.subject?.type ?? null,
        subject_id: message.subject?.id ?? null,
      })
      .onConflict((oc) => oc.doNothing())
      .returning('id')
      .executeTakeFirst();
    if (row) return { id: row.id, fresh: true };
    const existing = await this.platform.db
      .selectFrom('integration_messages')
      .select('id')
      .where('tenant_id', '=', message.tenantId)
      .where('provider', '=', message.provider)
      .where('kind', '=', message.kind)
      .where('idempotency_key', '=', message.idempotencyKey!)
      .executeTakeFirstOrThrow();
    return { id: existing.id, fresh: false };
  }

  /** Writes down something that was not sent on purpose, with the reason, so it can be found later. */
  async blocked(message: {
    tenantId: string;
    outletId?: string | null;
    provider: string;
    kind: string;
    summary: string;
    reason: string;
  }): Promise<void> {
    await this.platform.db
      .insertInto('integration_messages')
      .values({
        tenant_id: message.tenantId,
        outlet_id: message.outletId ?? null,
        provider: message.provider,
        direction: 'out',
        kind: message.kind,
        status: 'blocked',
        summary: message.summary.slice(0, 300),
        error: message.reason.slice(0, 300),
        finished_at: new Date(),
      })
      .execute();
  }

  /**
   * Writes down a message that came in from an outside service, and how it
   * went. A failure counts towards the alert for that service.
   */
  async received(message: {
    tenantId: string;
    outletId?: string | null;
    provider: string;
    kind: string;
    status: 'succeeded' | 'failed' | 'ignored';
    summary: string;
    error?: unknown;
    payload?: Record<string, unknown>;
    subject?: { type: string; id: string };
  }): Promise<void> {
    await this.platform.db
      .insertInto('integration_messages')
      .values({
        tenant_id: message.tenantId,
        outlet_id: message.outletId ?? null,
        provider: message.provider,
        direction: 'in',
        kind: message.kind,
        // Something that came in and failed is not ours to try again.
        status: message.status === 'failed' ? 'gave_up' : message.status,
        summary: message.summary.slice(0, 300),
        error: message.error === undefined ? null : safeError(message.error),
        attempts: 1,
        payload: JSON.stringify(message.payload ?? {}),
        subject_type: message.subject?.type ?? null,
        subject_id: message.subject?.id ?? null,
        finished_at: new Date(),
      })
      .execute();
    if (message.status === 'failed')
      await this.checkAlert(message.tenantId, message.provider, message.error);
  }

  /**
   * Sends what is due. One message at a time is taken with a lock that other
   * workers skip, so two API processes never send the same message together.
   */
  async work(limit = 50, now = new Date()): Promise<number> {
    let done = 0;
    for (let i = 0; i < limit; i += 1) {
      const handled = await this.platform.db
        .transaction()
        .execute(async (trx) => {
          const row = await trx
            .selectFrom('integration_messages')
            .selectAll()
            .where('direction', '=', 'out')
            .where('status', 'in', ['queued', 'failed'])
            .where('next_attempt_at', '<=', now)
            .orderBy('next_attempt_at')
            .limit(1)
            .forUpdate()
            .skipLocked()
            .executeTakeFirst();
          if (!row) return undefined;
          const attempt = row.attempts + 1;
          const sender = this.senders.get(`${row.provider}:${row.kind}`);
          let outcome: {
            status: IntegrationMessageStatus;
            error: string | null;
            next: Date | null;
            sent?: Sent;
          };
          try {
            if (!sender)
              throw new PermanentFailure(
                'Nothing is set up to send this kind of message.',
              );
            const line = await sender({
              id: row.id,
              tenantId: row.tenant_id,
              outletId: row.outlet_id,
              kind: row.kind,
              idempotencyKey: row.idempotency_key,
              payload: (row.payload ?? {}) as Record<string, unknown>,
              attempt,
            });
            outcome = {
              status: 'succeeded',
              error: null,
              next: null,
              sent: typeof line === 'string' ? { summary: line } : (line ?? {}),
            };
          } catch (error) {
            if (error instanceof Blocked)
              outcome = {
                status: 'blocked',
                error: safeError(error),
                next: null,
              };
            else if (
              error instanceof PermanentFailure ||
              attempt >= MAX_ATTEMPTS
            )
              outcome = {
                status: 'gave_up',
                error: safeError(error),
                next: null,
              };
            else
              outcome = {
                status: 'failed',
                error: safeError(error),
                next: new Date(now.getTime() + RETRY_DELAYS_MS[attempt - 1]),
              };
          }
          await trx
            .updateTable('integration_messages')
            .set({
              status: outcome.status,
              error: outcome.error,
              attempts: attempt,
              next_attempt_at: outcome.next,
              finished_at: outcome.next ? null : now,
              ...(outcome.sent?.summary
                ? { summary: outcome.sent.summary.slice(0, 300) }
                : {}),
              ...(outcome.sent?.externalId
                ? { external_id: outcome.sent.externalId }
                : {}),
              ...(outcome.sent?.delivery
                ? { delivery: outcome.sent.delivery }
                : {}),
            })
            .where('id', '=', row.id)
            .execute();
          return { row, outcome };
        });
      if (!handled) break;
      done += 1;
      const { row, outcome } = handled;
      const failed =
        outcome.status === 'failed' || outcome.status === 'gave_up';
      await this.monitoring?.integration(row.provider, !failed, {
        error: outcome.error ?? undefined,
      });
      if (failed)
        await this.checkAlert(row.tenant_id, row.provider, outcome.error);
      else if (outcome.status === 'succeeded')
        await this.closeAlert(row.tenant_id, row.provider);
    }
    return done;
  }

  /** Raises an alert when a service has failed too often in a short time. One alert stays open until it works again. */
  private async checkAlert(
    tenantId: string,
    provider: string,
    error: unknown,
  ): Promise<void> {
    const db = this.platform.db;
    const since = new Date(Date.now() - ALERT_WINDOW_MS);
    const recent = await db
      .selectFrom('integration_messages')
      // Every failed try counts, so one message that keeps failing is enough.
      .select((eb) =>
        eb.fn.coalesce(eb.fn.sum<string>('attempts'), sql<string>`0`).as('n'),
      )
      .where('tenant_id', '=', tenantId)
      .where('provider', '=', provider)
      .where('status', 'in', ['failed', 'gave_up'])
      .where('updated_at', '>=', since)
      .executeTakeFirstOrThrow();
    const failures = Number(recent.n);
    if (failures < ALERT_FAILURES) return;
    await sql`
      insert into integration_alerts (tenant_id, provider, failures, last_error)
      values (${tenantId}, ${provider}, ${failures}, ${error === undefined || error === null ? null : safeError(error)})
      on conflict (tenant_id, provider) where closed_at is null
      do update set failures = excluded.failures, last_error = excluded.last_error
    `.execute(db);
  }

  private async closeAlert(tenantId: string, provider: string): Promise<void> {
    await this.platform.db
      .updateTable('integration_alerts')
      .set({ closed_at: new Date() })
      .where('tenant_id', '=', tenantId)
      .where('provider', '=', provider)
      .where('closed_at', 'is', null)
      .execute();
  }

  /** Removes old messages. Called once a day by the usage job's housekeeping. */
  async prune(): Promise<void> {
    await this.platform.db
      .deleteFrom('integration_messages')
      .where('created_at', '<', new Date(Date.now() - KEEP_DAYS * 86_400_000))
      .where('status', 'not in', ['queued', 'failed'])
      .execute();
  }

  // ── For the restaurant's own screen ──────────────────────────────────────

  async list(query: MessageQuery): Promise<Paginated<MessageView>> {
    const { limit, offset } = toLimitOffset(query);
    return this.tenantDb.run(async (trx) => {
      let base = trx.selectFrom('integration_messages');
      if (query.provider) base = base.where('provider', '=', query.provider);
      if (query.status) base = base.where('status', '=', query.status);
      if (query.from)
        base = base.where(
          'created_at',
          '>=',
          new Date(`${query.from}T00:00:00+05:30`),
        );
      if (query.to)
        base = base.where(
          'created_at',
          '<',
          new Date(
            new Date(`${query.to}T00:00:00+05:30`).getTime() + 86_400_000,
          ),
        );
      const [{ total }, rows] = await Promise.all([
        base
          .select((eb) => eb.fn.countAll<string>().as('total'))
          .executeTakeFirstOrThrow(),
        base
          .selectAll()
          .orderBy('created_at', 'desc')
          .orderBy('id')
          .limit(limit)
          .offset(offset)
          .execute(),
      ]);
      return paginated(rows.map(toView), Number(total), query);
    });
  }

  async alerts(): Promise<AlertView[]> {
    const rows = await this.tenantDb.run((trx) =>
      trx
        .selectFrom('integration_alerts')
        .selectAll()
        .where('closed_at', 'is', null)
        .orderBy('opened_at', 'desc')
        .execute(),
    );
    return rows.map((row) => ({
      id: row.id,
      provider: row.provider,
      providerName: PROVIDER_NAMES[row.provider] ?? row.provider,
      failures: row.failures,
      lastError: row.last_error,
      openedAt: row.opened_at.toISOString(),
    }));
  }

  /**
   * A person asks to send a failed message again. It goes back in the queue
   * with the same key it always had, so if the other side did receive it the
   * first time, it recognises the repeat. Only an outgoing message that
   * failed or was given up on can be sent again.
   */
  async retry(actor: AuthContext, id: string): Promise<MessageView> {
    const request = RequestContext.get();
    const row = await this.platform.db.transaction().execute(async (trx) => {
      const found = await trx
        .selectFrom('integration_messages')
        .selectAll()
        .where('id', '=', id)
        // Another restaurant's message is "not found".
        .where('tenant_id', '=', actor.tenantId)
        .forUpdate()
        .executeTakeFirst();
      if (!found)
        throw new ApiException(404, 'NOT_FOUND', 'Message not found.');
      if (
        found.direction !== 'out' ||
        !(found.status === 'failed' || found.status === 'gave_up')
      )
        throw new ApiException(
          409,
          'CANNOT_RETRY',
          found.status === 'succeeded'
            ? 'This was already sent.'
            : 'This cannot be sent again.',
        );
      const updated = await trx
        .updateTable('integration_messages')
        .set({
          status: 'queued',
          next_attempt_at: new Date(),
          finished_at: null,
          // Counted from the start again, so it gets the full number of tries.
          attempts: 0,
        })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await trx
        .insertInto('audit_logs')
        .values({
          tenant_id: actor.tenantId,
          user_id: actor.userId,
          action: 'integration.message_retried',
          ip: request?.ip ?? null,
          user_agent: request?.userAgent ?? null,
          metadata: JSON.stringify({
            provider: found.provider,
            kind: found.kind,
            summary: found.summary,
          }),
        })
        .execute();
      return updated;
    });
    return toView(row);
  }

  // ── For the platform team ────────────────────────────────────────────────

  /** Failures across every restaurant, newest first, with the restaurant's name. */
  async failuresEverywhere(limit = 100) {
    const rows = await this.platform.db
      .selectFrom('integration_messages')
      .innerJoin('tenants', 'tenants.id', 'integration_messages.tenant_id')
      .select([
        'integration_messages.id',
        'integration_messages.provider',
        'integration_messages.direction',
        'integration_messages.kind',
        'integration_messages.status',
        'integration_messages.error',
        'integration_messages.attempts',
        'integration_messages.created_at',
        'tenants.id as tenant_id',
        'tenants.name as tenant_name',
      ])
      .where('integration_messages.status', 'in', ['failed', 'gave_up'])
      .orderBy('integration_messages.created_at', 'desc')
      .limit(limit)
      .execute();
    const alerts = await this.platform.db
      .selectFrom('integration_alerts')
      .innerJoin('tenants', 'tenants.id', 'integration_alerts.tenant_id')
      .select([
        'integration_alerts.provider',
        'integration_alerts.failures',
        'integration_alerts.opened_at',
        'integration_alerts.last_error',
        'tenants.id as tenant_id',
        'tenants.name as tenant_name',
      ])
      .where('integration_alerts.closed_at', 'is', null)
      .orderBy('integration_alerts.opened_at', 'desc')
      .execute();
    return {
      alerts: alerts.map((a) => ({
        restaurant: { id: a.tenant_id, name: a.tenant_name },
        provider: PROVIDER_NAMES[a.provider] ?? a.provider,
        failures: a.failures,
        lastError: a.last_error,
        openedAt: a.opened_at.toISOString(),
      })),
      failures: rows.map((row) => ({
        id: row.id,
        restaurant: { id: row.tenant_id, name: row.tenant_name },
        provider: PROVIDER_NAMES[row.provider] ?? row.provider,
        direction: row.direction,
        kind: row.kind,
        status: row.status,
        error: row.error,
        attempts: row.attempts,
        at: row.created_at.toISOString(),
      })),
    };
  }
}

function toView(row: {
  id: string;
  provider: string;
  direction: 'in' | 'out';
  kind: string;
  status: IntegrationMessageStatus;
  summary: string | null;
  error: string | null;
  attempts: number;
  next_attempt_at: Date | null;
  created_at: Date;
  finished_at: Date | null;
}): MessageView {
  return {
    id: row.id,
    provider: row.provider,
    providerName: PROVIDER_NAMES[row.provider] ?? row.provider,
    direction: row.direction,
    kind: row.kind,
    status: row.status,
    summary: row.summary,
    error: row.error,
    attempts: row.attempts,
    nextAttemptAt: row.next_attempt_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    finishedAt: row.finished_at?.toISOString() ?? null,
    canRetry:
      row.direction === 'out' &&
      (row.status === 'failed' || row.status === 'gave_up'),
  };
}
