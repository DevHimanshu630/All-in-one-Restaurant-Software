import { Injectable, Logger } from '@nestjs/common';
import { PlatformDbService } from '../database/platform-db.service.js';

/** Removes what must never reach the health screen: addresses and anything after a password-like word. */
export function safeError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[address]')
    .replace(/((pass(word)?|token|secret|key)\s*[=:]\s*)\S+/gi, '$1[hidden]')
    .slice(0, 300);
}

/**
 * Writes down how calls to outside services and background jobs went, for
 * the health screens. Recording must never break the work being recorded,
 * so every failure here is only logged.
 */
@Injectable()
export class MonitoringService {
  private readonly logger = new Logger('Monitoring');
  /** When each job's state was last written, and what it was. */
  private readonly jobs = new Map<string, { at: number; ok: boolean }>();

  constructor(private readonly platform: PlatformDbService) {}

  /** One call to an outside service (email, file storage…). */
  async integration(
    integration: string,
    ok: boolean,
    details: { error?: unknown; durationMs?: number } = {},
  ): Promise<void> {
    try {
      await this.platform.db
        .insertInto('integration_events')
        .values({
          integration,
          ok,
          error: ok ? null : safeError(details.error ?? 'Failed'),
          duration_ms:
            details.durationMs === undefined
              ? null
              : Math.round(details.durationMs),
        })
        .execute();
    } catch (error) {
      this.logger.warn(`Integration result not recorded: ${safeError(error)}`);
    }
  }

  /**
   * One run of a background job. A job that runs every few seconds writes at
   * most once a minute while its state stays the same; a change of state is
   * written at once, so a failure shows on the screen within moments.
   */
  async job(name: string, ok: boolean, error?: unknown): Promise<void> {
    const last = this.jobs.get(name);
    const now = Date.now();
    if (last && last.ok === ok && now - last.at < 60_000) return;
    this.jobs.set(name, { at: now, ok });
    const when = new Date(now);
    const values = ok
      ? { last_started_at: when, last_ok_at: when }
      : {
          last_started_at: when,
          last_failed_at: when,
          last_error: safeError(error ?? 'Failed'),
        };
    try {
      await this.platform.db
        .insertInto('job_status')
        .values({ name, ...values })
        .onConflict((oc) =>
          oc.column('name').doUpdateSet({ ...values, updated_at: when }),
        )
        .execute();
    } catch (failure) {
      this.logger.warn(`Job state not recorded: ${safeError(failure)}`);
    }
  }

  /** Keeps the table small: thirty days is enough to see a pattern. */
  async prune(): Promise<void> {
    await this.platform.db
      .deleteFrom('integration_events')
      .where('created_at', '<', new Date(Date.now() - 30 * 86_400_000))
      .execute();
  }
}
