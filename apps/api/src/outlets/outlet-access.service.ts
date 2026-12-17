import { Injectable } from '@nestjs/common';
import type { Transaction } from 'kysely';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import type { Database } from '../database/types.js';

type Trx = Transaction<Database>;

/**
 * Who may work with which outlet. An owner has every outlet of the
 * restaurant; everyone else has the outlets they are assigned to. What a
 * person may do there is decided by their role, as everywhere else.
 */
@Injectable()
export class OutletAccessService {
  constructor(private readonly tenantDb: TenantDbService) {}

  /** The outlets a person may work with, or `'all'` for an owner. */
  async outletIds(trx: Trx, auth: AuthContext): Promise<string[] | 'all'> {
    if (auth.role === 'owner') return 'all';
    const rows = await trx
      .selectFrom('user_outlets')
      .select('outlet_id')
      .where('user_id', '=', auth.userId)
      .execute();
    return rows.map((r) => r.outlet_id);
  }

  /**
   * Stops the request unless the person may work with this outlet: 404 when
   * the restaurant has no such outlet, 403 when it does but the person is not
   * assigned to it.
   */
  async assert(auth: AuthContext, outletId: string): Promise<void> {
    await this.tenantDb.run((trx) => this.assertIn(trx, auth, outletId));
  }

  async assertIn(trx: Trx, auth: AuthContext, outletId: string): Promise<void> {
    const outlet = await trx
      .selectFrom('outlets')
      .select('id')
      .where('id', '=', outletId)
      .executeTakeFirst();
    if (!outlet) throw new ApiException(404, 'NOT_FOUND', 'Outlet not found.');
    if (auth.role === 'owner') return;
    const assigned = await trx
      .selectFrom('user_outlets')
      .select('outlet_id')
      .where('user_id', '=', auth.userId)
      .where('outlet_id', '=', outletId)
      .executeTakeFirst();
    if (!assigned) {
      throw new ApiException(
        403,
        'OUTLET_FORBIDDEN',
        'You are not assigned to this outlet.',
      );
    }
  }
}
