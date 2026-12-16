import type { ColumnType, Generated } from 'kysely';

/** A timestamp the database fills in when it is left out. */
type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;
/** A timestamp that must be given on insert. */
type RequiredTimestamp = ColumnType<Date, Date | string, Date | string>;
/** A timestamp that may be empty. */
type NullableTimestamp = ColumnType<
  Date | null,
  Date | string | null | undefined,
  Date | string | null
>;

export type TenantStatus = 'active' | 'suspended' | 'cancelled';

export interface TenantsTable {
  id: Generated<string>;
  name: string;
  slug: string;
  status: Generated<TenantStatus>;
  legal_name: string | null;
  phone: string | null;
  email: string | null;
  address_line1: string | null;
  address_line2: string | null;
  area: string | null;
  city: string | null;
  state_code: string | null;
  pin_code: string | null;
  prices_include_tax: Generated<boolean>;
  profile_completed_at: NullableTimestamp;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export type UserRole = 'owner' | 'manager' | 'cashier' | 'waiter' | 'kitchen';
export type UserStatus = 'active' | 'deactivated';

export interface UsersTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  email: string | null;
  mobile: string | null;
  password_hash: string;
  role: UserRole;
  status: Generated<UserStatus>;
  email_verified_at: NullableTimestamp;
  mobile_verified_at: NullableTimestamp;
  failed_login_count: Generated<number>;
  locked_until: NullableTimestamp;
  last_login_at: NullableTimestamp;
  must_change_password: Generated<boolean>;
  deactivated_at: NullableTimestamp;
  deactivation_reason: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface SessionsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  token_hash: string;
  ip: string | null;
  user_agent: string | null;
  created_at: Timestamp;
  last_seen_at: Timestamp;
  expires_at: RequiredTimestamp;
  revoked_at: NullableTimestamp;
}

export interface AuditLogsTable {
  id: Generated<string>;
  tenant_id: string | null;
  user_id: string | null;
  action: string;
  ip: string | null;
  user_agent: string | null;
  metadata: ColumnType<unknown, string | undefined, string>;
  created_at: Timestamp;
}

export type AuthTokenPurpose = 'password_reset' | 'email_verification';

export interface AuthTokensTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  purpose: AuthTokenPurpose;
  token_hash: string;
  created_at: Timestamp;
  expires_at: RequiredTimestamp;
  used_at: NullableTimestamp;
}

export type OutletStatus = 'active' | 'inactive';
export type GstType = 'regular' | 'composition' | 'unregistered';

export interface OutletsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  code: string;
  phone: string | null;
  address_line1: string | null;
  address_line2: string | null;
  area: string | null;
  city: string | null;
  state_code: string | null;
  pin_code: string | null;
  gst_type: Generated<GstType>;
  gstin: string | null;
  fssai_number: string | null;
  /** A calendar date, `YYYY-MM-DD`. */
  fssai_expiry: ColumnType<
    string | null,
    string | null | undefined,
    string | null
  >;
  status: Generated<OutletStatus>;
  deactivated_at: NullableTimestamp;
  deactivation_reason: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

/** Every table the API can query. Add a table here when a migration creates it. */
export interface Database {
  tenants: TenantsTable;
  users: UsersTable;
  sessions: SessionsTable;
  audit_logs: AuditLogsTable;
  auth_tokens: AuthTokensTable;
  outlets: OutletsTable;
}
