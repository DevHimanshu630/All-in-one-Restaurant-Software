import { Injectable } from '@nestjs/common';
import { PlatformDbService } from '../database/platform-db.service.js';
import { PlatformAuditService } from './platform-audit.service.js';
import {
  SETTING_KEYS,
  SETTING_SHAPES,
  type SettingKey,
  type Settings,
} from './platform.schemas.js';
import type { PlatformAuth } from './platform.types.js';

/** How long one API process may answer from memory before reading again. */
const FRESH_MS = 10_000;

/**
 * Settings for the whole platform, changed from the screen and used without
 * a restart. Every process re-reads them at most every ten seconds; the one
 * that saved a change uses it at once.
 */
@Injectable()
export class PlatformSettingsService {
  private cached?: { at: number; value: Settings };

  constructor(
    private readonly platform: PlatformDbService,
    private readonly audit: PlatformAuditService,
  ) {}

  async all(): Promise<Settings> {
    if (this.cached && Date.now() - this.cached.at < FRESH_MS)
      return this.cached.value;
    const rows = await this.platform.db
      .selectFrom('platform_settings')
      .select(['key', 'value'])
      .execute();
    const stored = new Map(rows.map((row) => [row.key, row.value]));
    const value = Object.fromEntries(
      SETTING_KEYS.map((key) => {
        // A stored value that no longer fits (the shape changed) falls back
        // to the defaults instead of breaking every request.
        const parsed = SETTING_SHAPES[key].safeParse(stored.get(key) ?? {});
        return [
          key,
          parsed.success ? parsed.data : SETTING_SHAPES[key].parse({}),
        ];
      }),
    ) as Settings;
    this.cached = { at: Date.now(), value };
    return value;
  }

  async get<K extends SettingKey>(key: K): Promise<Settings[K]> {
    return (await this.all())[key];
  }

  /** `value` must already be checked against the key's shape. */
  async save<K extends SettingKey>(
    actor: PlatformAuth,
    key: K,
    value: Settings[K],
  ): Promise<Settings[K]> {
    const before = await this.get(key);
    await this.platform.db.transaction().execute(async (trx) => {
      await trx
        .insertInto('platform_settings')
        .values({
          key,
          value: JSON.stringify(value),
          updated_by: actor.userId,
        })
        .onConflict((oc) =>
          oc.column('key').doUpdateSet({
            value: JSON.stringify(value),
            updated_by: actor.userId,
            updated_at: new Date(),
          }),
        )
        .execute();
      await this.audit.record(trx, {
        actor,
        action: 'settings.changed',
        target: key,
        oldValues: before as Record<string, unknown>,
        newValues: value as Record<string, unknown>,
      });
    });
    this.cached = undefined;
    return value;
  }

  /** For tests and for the process that just saved. */
  forget(): void {
    this.cached = undefined;
  }
}
