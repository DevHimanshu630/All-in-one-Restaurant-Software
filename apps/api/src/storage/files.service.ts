import { Inject, Injectable, Optional } from '@nestjs/common';
import type { StorageDisk } from '@nestjs/storage';
import { ENV, type Env } from '../config/env.js';
import { MonitoringService } from '../platform/monitoring.service.js';

export const FILES_DISK = Symbol('FILES_DISK');

/** The path under which the API itself hands out stored files. */
export const FILES_ROUTE = 'files';

/**
 * Stored files. Keys always start with `tenants/<tenant id>/`, so one
 * restaurant's files are kept apart from another's and can be found, moved
 * or removed together.
 */
@Injectable()
export class FilesService {
  constructor(
    @Inject(FILES_DISK) readonly disk: StorageDisk,
    @Inject(ENV) private readonly env: Env,
    @Optional() private readonly monitoring?: MonitoringService,
  ) {}

  async put(
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<{ key: string; size: number }> {
    const started = Date.now();
    try {
      const stored = await this.store(key, body, contentType);
      await this.monitoring?.integration('storage', true, {
        durationMs: Date.now() - started,
      });
      return stored;
    } catch (error) {
      // Shown on the platform's integration health screen.
      await this.monitoring?.integration('storage', false, {
        error,
        durationMs: Date.now() - started,
      });
      throw error;
    }
  }

  private store(
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<{ key: string; size: number }> {
    // A key is never reused for different content, so copies can be kept forever.
    return this.disk.put(key, body, {
      contentType,
      cacheControl: 'public, max-age=31536000, immutable',
    });
  }

  /** Removes files. A file that is already gone is not an error. */
  async remove(keys: string[]): Promise<void> {
    if (keys.length > 0) await this.disk.delete(keys);
  }

  /**
   * The address a browser loads the file from. With a public base URL (a
   * bucket or CDN) that is used; otherwise the API serves the file itself and
   * the address is a path on the API.
   */
  url(key: string): string {
    const path = key.split('/').map(encodeURIComponent).join('/');
    return this.env.STORAGE_PUBLIC_URL
      ? `${this.env.STORAGE_PUBLIC_URL}/${path}`
      : `/api/v1/${FILES_ROUTE}/${path}`;
  }
}
