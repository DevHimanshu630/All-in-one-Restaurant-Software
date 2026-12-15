import { Inject, Injectable } from '@nestjs/common';
import type { Kysely } from 'kysely';
import { PLATFORM_DB } from './database.constants.js';
import type { Database } from './types.js';

/**
 * Database access that is NOT limited to one tenant. Only platform code may
 * use it: creating a tenant at sign-up, super admin screens, background jobs
 * that work across tenants. Never inject it into a tenant-facing module, and
 * record sensitive use in the audit log.
 */
@Injectable()
export class PlatformDbService {
  constructor(@Inject(PLATFORM_DB) readonly db: Kysely<Database>) {}
}
