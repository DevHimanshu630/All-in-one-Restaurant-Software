import type { ColumnType, Generated } from 'kysely';

type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;

export type TenantStatus = 'active' | 'suspended' | 'cancelled';

export interface TenantsTable {
  id: Generated<string>;
  name: string;
  slug: string;
  status: Generated<TenantStatus>;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

/** Every table the API can query. Add a table here when a migration creates it. */
export interface Database {
  tenants: TenantsTable;
}
