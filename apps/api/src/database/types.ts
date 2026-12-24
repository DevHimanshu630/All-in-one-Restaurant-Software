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

/** A JSON column: read as parsed JSON, written as a JSON string. */
type Json = ColumnType<unknown, string | undefined, string>;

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
  /** Outlet settings changed from the built-in defaults. */
  outlet_defaults: Json;
  /** Steps of the setup wizard finished so far, 0 to 3. */
  onboarding_step: Generated<number>;
  onboarding_completed_at: NullableTimestamp;
  suspended_at: NullableTimestamp;
  suspension_reason: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export type UserRole =
  'owner' | 'manager' | 'cashier' | 'waiter' | 'kitchen' | 'storekeeper';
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
  timezone: Generated<string>;
  currency: Generated<string>;
  /** `HH:MM`, outlet time. */
  business_day_start: Generated<string>;
  /** Weekly opening hours; null until they are set. */
  opening_hours: ColumnType<unknown, string | null | undefined, string | null>;
  /** Settings this outlet changed from the restaurant's defaults. */
  settings: Json;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface OutletSpecialDaysTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  /** A calendar date, `YYYY-MM-DD`. */
  date: string;
  slots: Json;
  note: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface UserOutletsTable {
  tenant_id: string;
  user_id: string;
  outlet_id: string;
  created_at: Timestamp;
}

export type RecordStatus = 'active' | 'inactive';

export interface TaxRatesTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  /** Hundredths of a percent: 5% is 500. */
  rate_bps: number;
  is_default: Generated<boolean>;
  status: Generated<RecordStatus>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface MenuCategoriesTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  description: string | null;
  position: Generated<number>;
  tax_rate_id: string | null;
  status: Generated<RecordStatus>;
  archived_at: NullableTimestamp;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export type FoodType = 'veg' | 'non_veg' | 'egg';

export interface MenuItemsTable {
  id: Generated<string>;
  tenant_id: string;
  category_id: string;
  name: string;
  code: string | null;
  description: string | null;
  food_type: FoodType;
  /** Whole paise. */
  price_paise: number;
  tax_rate_id: string | null;
  hsn_code: string | null;
  /** Hours the item is served, `HH:MM` outlet time; both null for all day. */
  available_from: string | null;
  available_to: string | null;
  /** Where the photo is in file storage, without the size suffix. */
  image_key: string | null;
  position: Generated<number>;
  status: Generated<RecordStatus>;
  archived_at: NullableTimestamp;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface MenuItemVariantsTable {
  id: Generated<string>;
  tenant_id: string;
  item_id: string;
  name: string;
  price_paise: number;
  position: Generated<number>;
  is_default: Generated<boolean>;
  status: Generated<RecordStatus>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface ModifierGroupsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  min_select: Generated<number>;
  max_select: Generated<number>;
  status: Generated<RecordStatus>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface ModifierOptionsTable {
  id: Generated<string>;
  tenant_id: string;
  group_id: string;
  name: string;
  price_paise: Generated<number>;
  food_type: FoodType | null;
  position: Generated<number>;
  status: Generated<RecordStatus>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface MenuItemModifierGroupsTable {
  tenant_id: string;
  item_id: string;
  group_id: string;
  position: Generated<number>;
}

export type OrderChannel = 'dine_in' | 'takeaway' | 'delivery';

export interface MenuPricesTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  item_id: string;
  variant_id: string | null;
  channel: OrderChannel | null;
  price_paise: number;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface OutletMenuOffTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  category_id: string | null;
  item_id: string | null;
  channel: OrderChannel | null;
  created_at: Timestamp;
}

export interface OutletItemUnavailableTable {
  tenant_id: string;
  outlet_id: string;
  item_id: string;
  until: NullableTimestamp;
  set_by: string | null;
  created_at: Timestamp;
}

export type BillStatus =
  'draft' | 'finalised' | 'partially_paid' | 'paid' | 'cancelled';
export type BillDiscountType = 'percent' | 'amount';
export type DocumentType = 'tax_invoice' | 'bill_of_supply' | 'bill';

export interface BillsTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  status: Generated<BillStatus>;
  order_type: OrderChannel;
  table_label: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  customer_gstin: string | null;
  notes: string | null;
  discount_type: BillDiscountType | null;
  discount_value: number | null;
  discount_reason: string | null;
  discount_by: string | null;
  service_charge_bps: Generated<number>;
  service_charge_removed: Generated<boolean>;
  service_charge_removed_reason: string | null;
  prices_include_tax: Generated<boolean>;
  charge_tax: Generated<boolean>;
  round_to_rupee: Generated<boolean>;
  gross_paise: Generated<number>;
  item_discount_paise: Generated<number>;
  bill_discount_paise: Generated<number>;
  service_charge_paise: Generated<number>;
  taxable_paise: Generated<number>;
  cgst_paise: Generated<number>;
  sgst_paise: Generated<number>;
  round_off_paise: Generated<number>;
  total_paise: Generated<number>;
  paid_paise: Generated<number>;
  refunded_paise: Generated<number>;
  invoice_number: string | null;
  invoice_fy: string | null;
  invoice_seq: number | null;
  document_type: DocumentType | null;
  seller: ColumnType<unknown, string | null | undefined, string | null>;
  business_date: ColumnType<
    string | null,
    string | null | undefined,
    string | null
  >;
  finalised_at: NullableTimestamp;
  finalised_by: string | null;
  cancelled_at: NullableTimestamp;
  cancelled_by: string | null;
  cancel_reason: string | null;
  charge_label: string | null;
  charge_paise: Generated<number>;
  charge_tax_bps: Generated<number>;
  charge_taxable_paise: Generated<number>;
  charge_cgst_paise: Generated<number>;
  charge_sgst_paise: Generated<number>;
  order_id: string | null;
  created_by: string;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface BillLinesTable {
  id: Generated<string>;
  tenant_id: string;
  bill_id: string;
  item_id: string;
  variant_id: string | null;
  name: string;
  variant_name: string | null;
  code: string | null;
  food_type: FoodType;
  hsn_code: string | null;
  tax_rate_bps: number;
  tax_name: string;
  modifiers: Json;
  merge_key: string;
  unit_price_paise: number;
  quantity: number;
  discount_type: BillDiscountType | null;
  discount_value: number | null;
  discount_reason: string | null;
  discount_by: string | null;
  status: Generated<'active' | 'void'>;
  void_reason: string | null;
  voided_by: string | null;
  voided_at: NullableTimestamp;
  kot_sent_at: NullableTimestamp;
  position: Generated<number>;
  gross_paise: Generated<number>;
  item_discount_paise: Generated<number>;
  bill_discount_paise: Generated<number>;
  service_charge_paise: Generated<number>;
  taxable_paise: Generated<number>;
  cgst_paise: Generated<number>;
  sgst_paise: Generated<number>;
  total_paise: Generated<number>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface InvoiceSequencesTable {
  tenant_id: string;
  outlet_id: string;
  fy: string;
  last_seq: Generated<number>;
}

export type PaymentMethod = 'cash' | 'card' | 'upi' | 'online';

export interface CashSessionsTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  status: Generated<'open' | 'closed'>;
  opening_paise: number;
  opened_by: string;
  opened_at: Generated<Date>;
  expected_paise: number | null;
  counted_paise: number | null;
  difference_paise: number | null;
  close_note: string | null;
  closed_by: string | null;
  closed_at: NullableTimestamp;
}

export interface CashMovementsTable {
  id: Generated<string>;
  tenant_id: string;
  session_id: string;
  type: 'in' | 'out';
  amount_paise: number;
  reason: string;
  created_by: string;
  created_at: Generated<Date>;
}

export interface PaymentsTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  bill_id: string;
  method: PaymentMethod;
  amount_paise: number;
  tendered_paise: number | null;
  change_paise: Generated<number>;
  reference: string | null;
  card_last4: string | null;
  cash_session_id: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: Generated<Date>;
}

export interface ExternalOrdersTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  platform: string;
  platform_order_id: string;
  order_id: string | null;
  status: Generated<'received' | 'cancelled'>;
  customer_name: string | null;
  items: Json;
  subtotal_paise: Generated<number>;
  discount_paise: Generated<number>;
  tax_paise: Generated<number>;
  charges_paise: Generated<number>;
  total_paise: Generated<number>;
  needs_attention: Generated<boolean>;
  attention_note: string | null;
  cancel_reason: string | null;
  payload: Json;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
export interface ExternalOrderEventsTable {
  id: Generated<string>;
  tenant_id: string;
  platform: string;
  event_id: string;
  external_order_id: string | null;
  type: string;
  result: string;
  payload: Json;
  created_at: Generated<Date>;
}
export interface ExternalItemLinksTable {
  id: Generated<string>;
  tenant_id: string;
  platform: string;
  platform_item_id: string;
  name: string;
  item_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
export type OnlinePaymentStatus =
  | 'pending'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'expired';
export interface OnlinePaymentsTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  bill_id: string;
  amount_paise: number;
  status: Generated<OnlinePaymentStatus>;
  gateway: string;
  gateway_order_id: string;
  gateway_payment_id: string | null;
  method: string | null;
  failure_reason: string | null;
  idempotency_key: string;
  token: string;
  needs_review: Generated<boolean>;
  review_note: string | null;
  expires_at: Timestamp;
  last_checked_at: NullableTimestamp;
  payment_id: string | null;
  created_by: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  finished_at: NullableTimestamp;
}
export interface OnlinePaymentEventsTable {
  id: Generated<string>;
  tenant_id: string;
  gateway: string;
  event_id: string;
  online_payment_id: string | null;
  type: string;
  result: string;
  payload: Json;
  created_at: Generated<Date>;
}
export interface OnlineRefundsTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  bill_id: string;
  online_payment_id: string;
  amount_paise: number;
  reason: string;
  status: Generated<'pending' | 'succeeded' | 'failed'>;
  gateway_refund_id: string | null;
  failure_reason: string | null;
  idempotency_key: string;
  last_checked_at: NullableTimestamp;
  refund_id: string | null;
  created_by: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  finished_at: NullableTimestamp;
}
export interface RefundsTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  bill_id: string;
  method: PaymentMethod;
  amount_paise: number;
  reason: string;
  items: ColumnType<unknown, string | undefined, string>;
  cash_session_id: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: Generated<Date>;
}

export interface BillPrintsTable {
  id: Generated<string>;
  tenant_id: string;
  bill_id: string;
  duplicate: boolean;
  printed_by: string;
  printed_at: Generated<Date>;
}

export type PrinterPurpose = 'receipt' | 'kitchen';
export type PaperWidth = '58mm' | '80mm' | 'a4';

export interface PrintersTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  name: string;
  purpose: PrinterPurpose;
  paper_width: PaperWidth;
  is_default: Generated<boolean>;
  status: Generated<'active' | 'inactive'>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface DiningTablesTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  name: string;
  area: string | null;
  seats: Generated<number>;
  status: Generated<'active' | 'inactive'>;
  position: Generated<number>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface CustomersTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  phone: string;
  address: string | null;
  email: Generated<string | null>;
  created_by: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export type OrderStatus =
  | 'open'
  | 'confirmed'
  | 'preparing'
  | 'ready'
  | 'served'
  | 'completed'
  | 'cancelled'
  | 'merged';
export type OrderPriority = 'normal' | 'urgent';

export interface OrdersTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  /** A calendar date, `YYYY-MM-DD`. */
  business_date: ColumnType<string, string, string>;
  seq: number;
  order_type: OrderChannel;
  status: Generated<OrderStatus>;
  priority: Generated<OrderPriority>;
  table_id: string | null;
  table_name: string | null;
  guests: number | null;
  waiter_id: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  delivery_address: string | null;
  delivery_notes: string | null;
  notes: string | null;
  bill_id: string | null;
  merged_into: string | null;
  split_from: string | null;
  cancelled_at: NullableTimestamp;
  cancelled_by: string | null;
  cancel_reason: string | null;
  completed_at: NullableTimestamp;
  /** The delivery app the order came from; null when staff took it. */
  source: Generated<string | null>;
  /** The app's own number of the order. */
  external_ref: Generated<string | null>;
  created_by: string;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface OrderSequencesTable {
  tenant_id: string;
  outlet_id: string;
  business_date: ColumnType<string, string, string>;
  last_seq: Generated<number>;
}

export interface KotsTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  order_id: string;
  number: number;
  kind: 'new' | 'cancel';
  reason: string | null;
  /** A calendar date, `YYYY-MM-DD`. */
  business_date: ColumnType<string, string, string>;
  /** The ticket number of the day at this outlet. */
  seq: number;
  status: Generated<KotStatus>;
  cancelled_at: NullableTimestamp;
  print_count: Generated<number>;
  accepted_at: NullableTimestamp;
  accepted_by: string | null;
  preparing_at: NullableTimestamp;
  preparing_by: string | null;
  ready_at: NullableTimestamp;
  ready_by: string | null;
  served_at: NullableTimestamp;
  served_by: string | null;
  created_by: string;
  created_at: Generated<Date>;
}

export type KotStatus =
  'new' | 'accepted' | 'preparing' | 'ready' | 'served' | 'cancelled';

export interface KitchenStationsTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  name: string;
  is_default: Generated<boolean>;
  status: Generated<'active' | 'inactive'>;
  target_minutes: number | null;
  position: Generated<number>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface KitchenRoutesTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  station_id: string;
  category_id: string | null;
  item_id: string | null;
}

export interface KotSequencesTable {
  tenant_id: string;
  outlet_id: string;
  business_date: ColumnType<string, string, string>;
  last_seq: Generated<number>;
}

export interface RolePermissionsTable {
  tenant_id: string;
  role: UserRole;
  permissions: ColumnType<unknown, string, string>;
  updated_by: string | null;
  updated_at: Generated<Date>;
}

export interface OrderItemsTable {
  id: Generated<string>;
  tenant_id: string;
  order_id: string;
  item_id: string;
  variant_id: string | null;
  name: string;
  variant_name: string | null;
  code: string | null;
  food_type: FoodType;
  hsn_code: string | null;
  tax_rate_bps: number;
  tax_name: string;
  modifiers: Json;
  merge_key: string;
  unit_price_paise: number;
  quantity: number;
  note: string | null;
  status: Generated<'active' | 'cancelled'>;
  cancel_reason: string | null;
  cancelled_by: string | null;
  cancelled_at: NullableTimestamp;
  kot_id: string | null;
  sent_at: NullableTimestamp;
  position: Generated<number>;
  added_by: string;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface KotItemsTable {
  id: Generated<string>;
  tenant_id: string;
  kot_id: string;
  order_item_id: string | null;
  name: string;
  detail: string | null;
  note: string | null;
  quantity: number;
  station_id: string | null;
  station_name: string | null;
  status: Generated<KotStatus>;
  cancelled_quantity: Generated<number>;
  cancelled_at: NullableTimestamp;
  cancel_reason: string | null;
  was_status: KotStatus | null;
  seen_at: NullableTimestamp;
  seen_by: string | null;
  wasted: boolean | null;
  position: Generated<number>;
  accepted_at: NullableTimestamp;
  accepted_by: string | null;
  preparing_at: NullableTimestamp;
  preparing_by: string | null;
  ready_at: NullableTimestamp;
  ready_by: string | null;
  served_at: NullableTimestamp;
  served_by: string | null;
}

export interface OrderEventsTable {
  id: Generated<string>;
  tenant_id: string;
  order_id: string;
  type: string;
  detail: ColumnType<unknown, string | undefined, string>;
  created_by: string;
  created_at: Generated<Date>;
}

/** Every table the API can query. Add a table here when a migration creates it. */
// --- Inventory --------------------------------------------------------------

/** A quantity or cost: exact decimal, read as text. */
type Numeric = ColumnType<string, string | number, string | number>;
type NullableNumeric = ColumnType<
  string | null,
  string | number | null | undefined,
  string | number | null
>;
/** A calendar date, read as `YYYY-MM-DD`. */
type DateText = ColumnType<string, string, string>;
type NullableDateText = ColumnType<
  string | null,
  string | null | undefined,
  string | null
>;
/** A whole number too large for a 32-bit integer (money in paise). */
type BigIntColumn = ColumnType<string, string | number, string | number>;
/** The same, filled in by the database when left out. */
type BigIntDefault = ColumnType<
  string,
  string | number | undefined,
  string | number
>;

export type ActiveStatus = 'active' | 'inactive';
export type BaseUnit = 'g' | 'ml' | 'pc';
export type InventoryItemType =
  'raw' | 'semi_finished' | 'finished' | 'packaging' | 'other';
export type MovementType =
  | 'opening'
  | 'purchase'
  | 'sale'
  | 'wastage'
  | 'adjustment'
  | 'transfer_out'
  | 'transfer_in'
  | 'count'
  | 'production_in'
  | 'production_out';

export interface InventoryCategoriesTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  parent_id: string | null;
  status: Generated<ActiveStatus>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface InventoryItemsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  code: string;
  category_id: string;
  item_type: Generated<InventoryItemType>;
  base_unit: BaseUnit;
  purchase_unit: string | null;
  purchase_pack_id: string | null;
  track_batches: Generated<boolean>;
  track_expiry: Generated<boolean>;
  status: Generated<ActiveStatus>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface InventoryPackUnitsTable {
  id: Generated<string>;
  tenant_id: string;
  item_id: string;
  name: string;
  factor: Numeric;
  status: Generated<ActiveStatus>;
  created_at: Timestamp;
}

export interface StockBalancesTable {
  tenant_id: string;
  outlet_id: string;
  item_id: string;
  quantity: Generated<string>;
  avg_cost: Generated<string>;
  min_level: NullableNumeric;
  reorder_quantity: NullableNumeric;
  updated_at: Timestamp;
}

export interface InventoryBatchesTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  item_id: string;
  batch_number: string;
  received_on: DateText;
  expiry_on: NullableDateText;
  manufactured_on: NullableDateText;
  quantity: Generated<string>;
  unit_cost: Generated<string>;
  source_type: string;
  source_id: string;
  created_at: Timestamp;
}

export interface StockMovementsTable {
  id: Generated<string>;
  seq: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  item_id: string;
  batch_id: string | null;
  type: MovementType;
  quantity: Numeric;
  unit_cost: Numeric;
  value_paise: BigIntDefault;
  balance_after: Numeric;
  avg_cost_after: Numeric;
  source_type: string;
  source_id: string;
  source_line_id: string | null;
  source_ref: string | null;
  reverses_id: string | null;
  entered_quantity: NullableNumeric;
  entered_unit: string | null;
  pack_unit_id: string | null;
  reason: string | null;
  note: string | null;
  business_date: DateText;
  created_by: string | null;
  created_at: Timestamp;
}

export interface StockAlertsTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  item_id: string;
  status: Generated<'open' | 'resolved'>;
  quantity: Numeric;
  min_level: Numeric;
  opened_at: Timestamp;
  resolved_at: NullableTimestamp;
}

export interface InventorySequencesTable {
  tenant_id: string;
  outlet_id: string;
  kind: string;
  last_number: number;
}

export interface WastageReasonsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  system_key: string | null;
  status: Generated<ActiveStatus>;
  created_at: Timestamp;
}

export interface StockOpeningsTable {
  outlet_id: string;
  tenant_id: string;
  finalised_at: NullableTimestamp;
  finalised_by: string | null;
}

export interface StockOpeningLinesTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  item_id: string;
  quantity: Numeric;
  entered_quantity: Numeric;
  entered_unit: string;
  unit_cost: Numeric;
  batch_id: string | null;
  status: Generated<'active' | 'removed'>;
  created_by: string | null;
  created_at: Timestamp;
  removed_by: string | null;
  removed_at: NullableTimestamp;
}

export interface PurchasesTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  number: number;
  supplier_name: string | null;
  supplier_gstin: string | null;
  bill_number: string | null;
  bill_date: DateText;
  subtotal_paise: BigIntDefault;
  tax_paise: BigIntDefault;
  total_paise: BigIntDefault;
  status: Generated<'posted' | 'cancelled'>;
  note: string | null;
  created_by: string | null;
  created_at: Timestamp;
  cancelled_by: string | null;
  cancelled_at: NullableTimestamp;
  cancel_reason: string | null;
  supplier_id: string | null;
}

export interface PurchaseLinesTable {
  id: Generated<string>;
  tenant_id: string;
  purchase_id: string;
  item_id: string;
  position: number;
  quantity: Numeric;
  entered_quantity: Numeric;
  entered_unit: string;
  pack_unit_id: string | null;
  price_paise: BigIntColumn;
  amount_paise: BigIntColumn;
  gst_rate: Numeric;
  tax_paise: BigIntDefault;
  batch_id: string | null;
}

export interface InventoryPriceHistoryTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  item_id: string;
  purchase_id: string | null;
  unit_cost: Numeric;
  price_paise: BigIntColumn;
  unit: string;
  supplier_name: string | null;
  created_at: Timestamp;
}

export interface StockEntriesTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  number: number;
  kind: 'wastage' | 'adjustment';
  item_id: string;
  batch_id: string | null;
  quantity: Numeric;
  entered_quantity: Numeric;
  entered_unit: string;
  reason_id: string | null;
  reason: string;
  note: string | null;
  quantity_before: Numeric;
  quantity_after: Numeric;
  value_paise: BigIntDefault;
  status: Generated<'posted' | 'reversed'>;
  origin_type: string | null;
  origin_id: string | null;
  created_by: string | null;
  created_at: Timestamp;
  reversed_by: string | null;
  reversed_at: NullableTimestamp;
  reverse_reason: string | null;
}

export type StockCountStatus =
  'draft' | 'in_progress' | 'submitted' | 'approved' | 'rejected' | 'discarded';

export interface StockCountsTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  number: number;
  status: Generated<StockCountStatus>;
  category_id: string | null;
  note: string | null;
  started_by: string | null;
  created_at: Timestamp;
  submitted_by: string | null;
  submitted_at: NullableTimestamp;
  decided_by: string | null;
  decided_at: NullableTimestamp;
  decision_comment: string | null;
}

export interface StockCountLinesTable {
  id: Generated<string>;
  tenant_id: string;
  count_id: string;
  item_id: string;
  counted_quantity: NullableNumeric;
  entered_quantity: NullableNumeric;
  entered_unit: string | null;
  system_quantity: NullableNumeric;
  unit_cost: NullableNumeric;
  updated_by: string | null;
  updated_at: NullableTimestamp;
}

export type StockTransferStatus =
  'draft' | 'dispatched' | 'received' | 'cancelled';

export interface StockTransfersTable {
  id: Generated<string>;
  tenant_id: string;
  number: number;
  from_outlet_id: string;
  to_outlet_id: string;
  status: Generated<StockTransferStatus>;
  note: string | null;
  created_by: string | null;
  created_at: Timestamp;
  dispatched_by: string | null;
  dispatched_at: NullableTimestamp;
  received_by: string | null;
  received_at: NullableTimestamp;
  cancelled_by: string | null;
  cancelled_at: NullableTimestamp;
  cancel_reason: string | null;
}

export interface StockTransferLinesTable {
  id: Generated<string>;
  tenant_id: string;
  transfer_id: string;
  item_id: string;
  position: number;
  quantity: Numeric;
  entered_quantity: Numeric;
  entered_unit: string;
  pack_unit_id: string | null;
  received_quantity: NullableNumeric;
  unit_cost: Generated<string>;
}

export interface StockDeductionsTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  bill_id: string;
  bill_line_id: string;
  ingredients: Json;
  status: Generated<'pending' | 'done' | 'failed' | 'reversed' | 'no_recipe'>;
  reverse_requested: Generated<boolean>;
  attempts: Generated<number>;
  last_error: string | null;
  created_by: string | null;
  created_at: Timestamp;
  processed_at: NullableTimestamp;
  reversed_at: NullableTimestamp;
  menu_item_id: string | null;
  variant_id: string | null;
  name: string | null;
  quantity: number | null;
  recipes: Json;
  cost_paise: ColumnType<
    string | null,
    string | number | null | undefined,
    string | number | null
  >;
  business_date: NullableDateText;
}

// --- Recipes and purchasing ---------------------------------------------------

export type RecipeKind = 'dish' | 'addon' | 'preparation';
export type RecipeStatus = 'draft' | 'active' | 'archived' | 'superseded';

export interface RecipesTable {
  id: Generated<string>;
  tenant_id: string;
  lineage_id: Generated<string>;
  version: Generated<number>;
  kind: RecipeKind;
  menu_item_id: string | null;
  variant_id: string | null;
  modifier_option_id: string | null;
  item_id: string | null;
  name: string;
  status: Generated<RecipeStatus>;
  multiplier: NullableNumeric;
  yield_quantity: Numeric;
  yield_entered: NullableNumeric;
  yield_unit: string | null;
  loss_pct: Numeric;
  made_to_order: Generated<boolean>;
  note: string | null;
  created_by: string | null;
  created_at: Timestamp;
  updated_by: string | null;
  updated_at: Timestamp;
}

export interface RecipeLinesTable {
  id: Generated<string>;
  tenant_id: string;
  recipe_id: string;
  position: number;
  item_id: string;
  quantity: Numeric;
  entered_quantity: Numeric;
  entered_unit: string;
  wastage_pct: Numeric;
  optional: Generated<boolean>;
}

export interface ItemSubstitutesTable {
  id: Generated<string>;
  tenant_id: string;
  item_id: string;
  substitute_item_id: string;
  ratio: Numeric;
  priority: Generated<number>;
  created_by: string | null;
  created_at: Timestamp;
}

export interface OutletSubstitutionsTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  item_id: string;
  substitute_item_id: string;
  ratio: Numeric;
  started_at: Timestamp;
  started_by: string | null;
  ends_at: NullableTimestamp;
  ended_at: NullableTimestamp;
  ended_by: string | null;
  note: string | null;
}

export interface RecipeCostHistoryTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  lineage_id: string;
  recipe_id: string;
  old_cost: NullableNumeric;
  new_cost: NullableNumeric;
  complete: boolean;
  cause: 'purchase' | 'recipe' | 'first';
  cause_item_id: string | null;
  price_paise: number | null;
  food_cost_pct: NullableNumeric;
  above_target: Generated<boolean>;
  created_at: Timestamp;
}

export interface RecipeCostQueueTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string | null;
  item_id: string | null;
  lineage_id: string | null;
  cause: string;
  attempts: Generated<number>;
  created_at: Timestamp;
}

export interface ProductionsTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  number: number;
  recipe_id: string;
  item_id: string;
  batches: Numeric;
  expected_quantity: Numeric;
  quantity: Numeric;
  cost_paise: BigIntDefault;
  status: Generated<'posted' | 'reversed'>;
  note: string | null;
  created_by: string | null;
  created_at: Timestamp;
  reversed_by: string | null;
  reversed_at: NullableTimestamp;
  reverse_reason: string | null;
}

export interface SuppliersTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  code: string;
  gstin: string | null;
  pan: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state_code: string | null;
  pin_code: string | null;
  payment_terms_days: number | null;
  note: string | null;
  status: Generated<ActiveStatus>;
  created_by: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface SupplierContactsTable {
  id: Generated<string>;
  tenant_id: string;
  supplier_id: string;
  name: string;
  role: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  is_primary: Generated<boolean>;
  receives_orders: Generated<boolean>;
  created_at: Timestamp;
}

export type PurchaseOrderStatus =
  'draft' | 'pending' | 'approved' | 'rejected' | 'sent' | 'cancelled';

export interface PurchaseOrdersTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  number: string;
  fy: string;
  seq: number;
  supplier_id: string;
  supplier: Json;
  status: Generated<PurchaseOrderStatus>;
  expected_on: NullableDateText;
  note: string | null;
  subtotal_paise: BigIntDefault;
  tax_paise: BigIntDefault;
  total_paise: BigIntDefault;
  created_by: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
  submitted_by: string | null;
  submitted_at: NullableTimestamp;
  decided_by: string | null;
  decided_at: NullableTimestamp;
  decision_note: string | null;
  sent_at: NullableTimestamp;
  sent_by: string | null;
  sent_to: string | null;
  cancelled_by: string | null;
  cancelled_at: NullableTimestamp;
  cancel_reason: string | null;
}

export interface PurchaseOrderLinesTable {
  id: Generated<string>;
  tenant_id: string;
  purchase_order_id: string;
  position: number;
  item_id: string;
  quantity: Numeric;
  entered_quantity: Numeric;
  entered_unit: string;
  pack_unit_id: string | null;
  price_paise: BigIntColumn;
  amount_paise: BigIntColumn;
  gst_rate: Numeric;
  tax_paise: BigIntDefault;
}

export interface PurchaseOrderSequencesTable {
  tenant_id: string;
  fy: string;
  last_seq: number;
}

export interface PurchaseOrderEventsTable {
  id: Generated<string>;
  tenant_id: string;
  purchase_order_id: string;
  type: string;
  detail: Json;
  created_by: string | null;
  created_at: Timestamp;
}

export type RequisitionStatus =
  'draft' | 'submitted' | 'approved' | 'rejected' | 'converted';

export interface PurchaseRequisitionsTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string;
  number: number;
  status: Generated<RequisitionStatus>;
  needed_on: NullableDateText;
  note: string | null;
  created_by: string | null;
  created_at: Timestamp;
  submitted_at: NullableTimestamp;
  decided_by: string | null;
  decided_at: NullableTimestamp;
  decision_note: string | null;
  purchase_order_id: string | null;
  converted_by: string | null;
  converted_at: NullableTimestamp;
}

export interface PurchaseRequisitionLinesTable {
  id: Generated<string>;
  tenant_id: string;
  requisition_id: string;
  position: number;
  item_id: string;
  quantity: Numeric;
  entered_quantity: Numeric;
  entered_unit: string;
  pack_unit_id: string | null;
  note: string | null;
}

export type PlatformRole = 'owner' | 'support' | 'finance';
export type PlatformUserStatus = 'invited' | 'active' | 'deactivated';

export interface PlatformUsersTable {
  id: Generated<string>;
  name: string;
  email: string;
  password_hash: string | null;
  role: PlatformRole;
  status: Generated<PlatformUserStatus>;
  failed_login_count: Generated<number>;
  locked_until: NullableTimestamp;
  last_login_at: NullableTimestamp;
  invited_by: string | null;
  deactivated_at: NullableTimestamp;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface PlatformSessionsTable {
  id: Generated<string>;
  user_id: string;
  token_hash: string;
  ip: string | null;
  user_agent: string | null;
  created_at: Timestamp;
  last_seen_at: Timestamp;
  expires_at: RequiredTimestamp;
  revoked_at: NullableTimestamp;
}

export interface PlatformAuthTokensTable {
  id: Generated<string>;
  user_id: string;
  purpose: 'set_password' | 'login_code';
  token_hash: string;
  attempts: Generated<number>;
  created_at: Timestamp;
  expires_at: RequiredTimestamp;
  used_at: NullableTimestamp;
}

export interface PlatformAuditLogsTable {
  id: Generated<string>;
  actor_id: string | null;
  actor_name: string;
  action: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  target: string | null;
  old_values: ColumnType<unknown, string | null | undefined, never>;
  new_values: ColumnType<unknown, string | null | undefined, never>;
  note: string | null;
  ip: string | null;
  user_agent: string | null;
  created_at: Timestamp;
}

export interface PlatformSettingsTable {
  key: string;
  value: Json;
  updated_by: string | null;
  updated_at: Timestamp;
}

export interface PlatformTemplatesTable {
  key: string;
  subject: string;
  body: string;
  updated_by: string | null;
  updated_at: Timestamp;
}

export type AnnouncementLevel = 'info' | 'warning' | 'critical';
export type AnnouncementAudience = 'all' | 'selected';

export interface AnnouncementsTable {
  id: Generated<string>;
  title: string;
  body: string;
  level: Generated<AnnouncementLevel>;
  audience: Generated<AnnouncementAudience>;
  starts_at: RequiredTimestamp;
  ends_at: RequiredTimestamp;
  cancelled_at: NullableTimestamp;
  created_by: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface AnnouncementTenantsTable {
  announcement_id: string;
  tenant_id: string;
}

export interface TenantUsageDailyTable {
  tenant_id: string;
  /** A calendar date in India time, `YYYY-MM-DD`. */
  day: ColumnType<string, string, string>;
  active_users: Generated<number>;
  outlets: Generated<number>;
  bills: Generated<number>;
  orders: Generated<number>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface IntegrationEventsTable {
  id: Generated<string>;
  integration: string;
  ok: boolean;
  error: string | null;
  duration_ms: number | null;
  created_at: Timestamp;
}

export interface JobStatusTable {
  name: string;
  last_started_at: NullableTimestamp;
  last_ok_at: NullableTimestamp;
  last_failed_at: NullableTimestamp;
  last_error: string | null;
  updated_at: Timestamp;
}

export type PlanStatus = 'draft' | 'active' | 'archived';
export type BillingCycle = 'monthly' | 'yearly';
export type SubscriptionStatus =
  'trial' | 'pending' | 'active' | 'grace' | 'restricted' | 'cancelled';
/** A whole number of paise, in an integer column (up to about Rs 2 crore). */
type Paise = ColumnType<number, number, number>;

export interface SubscriptionPlansTable {
  id: Generated<string>;
  code: string;
  name: string;
  description: Generated<string>;
  status: Generated<PlanStatus>;
  display_order: Generated<number>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface PlanPricesTable {
  id: Generated<string>;
  plan_id: string;
  cycle: BillingCycle;
  amount_paise: Paise;
  effective_from: Timestamp;
  created_by: string | null;
  created_at: Timestamp;
}

export interface PlanEntitlementsTable {
  plan_id: string;
  key: string;
  /** true/false for a feature; a number or null ("no limit") for a limit. */
  value: ColumnType<boolean | number | null, string, string>;
}

export interface SubscriptionsTable {
  id: Generated<string>;
  tenant_id: string;
  plan_id: string;
  cycle: Generated<BillingCycle>;
  price_paise: Generated<number>;
  status: SubscriptionStatus;
  trial_started_at: NullableTimestamp;
  trial_ends_at: NullableTimestamp;
  current_period_start: NullableTimestamp;
  current_period_end: NullableTimestamp;
  grace_ends_at: NullableTimestamp;
  cancel_at_period_end: Generated<boolean>;
  cancelled_at: NullableTimestamp;
  cancel_reason: string | null;
  next_plan_id: string | null;
  next_cycle: BillingCycle | null;
  billing_legal_name: string | null;
  billing_address_line1: string | null;
  billing_address_line2: string | null;
  billing_city: string | null;
  billing_state_code: string | null;
  billing_pin_code: string | null;
  billing_gstin: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface SubscriptionEventsTable {
  id: Generated<string>;
  tenant_id: string;
  type: string;
  from_status: string | null;
  to_status: string | null;
  from_plan_id: string | null;
  to_plan_id: string | null;
  actor_kind: 'owner' | 'platform' | 'system';
  actor_id: string | null;
  actor_name: string | null;
  detail: Json;
  created_at: Timestamp;
}

export interface SubscriptionInvoiceSequencesTable {
  fy: string;
  last_seq: Generated<number>;
}

export type SubscriptionInvoiceKind = 'first' | 'renewal' | 'upgrade';
export type SubscriptionInvoiceStatus = 'issued' | 'paid' | 'void';

export interface SubscriptionInvoicesTable {
  id: Generated<string>;
  tenant_id: string;
  number: string;
  fy: string;
  seq: number;
  kind: SubscriptionInvoiceKind;
  plan_id: string;
  plan_name: string;
  cycle: BillingCycle;
  period_start: RequiredTimestamp;
  period_end: RequiredTimestamp;
  description: string;
  price_paise: Paise;
  taxable_paise: Paise;
  gst_rate_bps: number;
  cgst_paise: Generated<number>;
  sgst_paise: Generated<number>;
  igst_paise: Generated<number>;
  total_paise: Paise;
  sac: string;
  seller: Json;
  buyer: Json;
  status: Generated<SubscriptionInvoiceStatus>;
  issued_at: Timestamp;
  due_at: RequiredTimestamp;
  paid_at: NullableTimestamp;
  voided_at: NullableTimestamp;
  void_reason: string | null;
}

export type SubscriptionPaymentStatus =
  'created' | 'succeeded' | 'failed' | 'review' | 'refunded';

export interface SubscriptionPaymentsTable {
  id: Generated<string>;
  tenant_id: string;
  invoice_id: string;
  amount_paise: Paise;
  method: string | null;
  provider: string;
  provider_order_id: string | null;
  provider_payment_id: string | null;
  status: Generated<SubscriptionPaymentStatus>;
  failure_reason: string | null;
  recorded_by: string | null;
  note: string | null;
  created_at: Timestamp;
  confirmed_at: NullableTimestamp;
}

export interface PaymentWebhookEventsTable {
  id: Generated<string>;
  provider: string;
  event_id: string;
  event_type: string | null;
  signature_ok: boolean;
  outcome: string | null;
  received_at: Timestamp;
}

export interface SubscriptionRemindersTable {
  tenant_id: string;
  key: string;
  sent_at: Timestamp;
}

export type IntegrationMessageStatus =
  'queued' | 'succeeded' | 'failed' | 'gave_up' | 'blocked' | 'ignored';

export interface IntegrationCredentialsTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string | null;
  provider: string;
  secret: string;
  hints: Json;
  settings: Json;
  status: Generated<'active' | 'disabled'>;
  created_by: string | null;
  updated_by: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface IntegrationMessagesTable {
  id: Generated<string>;
  tenant_id: string;
  outlet_id: string | null;
  provider: string;
  direction: 'in' | 'out';
  kind: string;
  status: IntegrationMessageStatus;
  summary: string | null;
  error: string | null;
  attempts: Generated<number>;
  next_attempt_at: NullableTimestamp;
  idempotency_key: string | null;
  payload: Json;
  subject_type: string | null;
  subject_id: string | null;
  external_id: Generated<string | null>;
  delivery: Generated<string | null>;
  created_at: Timestamp;
  updated_at: Timestamp;
  finished_at: NullableTimestamp;
}

export interface IntegrationAlertsTable {
  id: Generated<string>;
  tenant_id: string;
  provider: string;
  failures: number;
  last_error: string | null;
  opened_at: Timestamp;
  closed_at: NullableTimestamp;
}

export interface NotificationSettingsTable {
  tenant_id: string;
  sender_name: string | null;
  reply_to: string | null;
  rules: Json;
  updated_by: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface Database {
  notification_settings: NotificationSettingsTable;
  integration_credentials: IntegrationCredentialsTable;
  integration_messages: IntegrationMessagesTable;
  integration_alerts: IntegrationAlertsTable;
  subscription_plans: SubscriptionPlansTable;
  plan_prices: PlanPricesTable;
  plan_entitlements: PlanEntitlementsTable;
  subscriptions: SubscriptionsTable;
  subscription_events: SubscriptionEventsTable;
  subscription_invoice_sequences: SubscriptionInvoiceSequencesTable;
  subscription_invoices: SubscriptionInvoicesTable;
  subscription_payments: SubscriptionPaymentsTable;
  payment_webhook_events: PaymentWebhookEventsTable;
  subscription_reminders: SubscriptionRemindersTable;
  platform_users: PlatformUsersTable;
  platform_sessions: PlatformSessionsTable;
  platform_auth_tokens: PlatformAuthTokensTable;
  platform_audit_logs: PlatformAuditLogsTable;
  platform_settings: PlatformSettingsTable;
  platform_templates: PlatformTemplatesTable;
  announcements: AnnouncementsTable;
  announcement_tenants: AnnouncementTenantsTable;
  tenant_usage_daily: TenantUsageDailyTable;
  integration_events: IntegrationEventsTable;
  job_status: JobStatusTable;
  tenants: TenantsTable;
  users: UsersTable;
  sessions: SessionsTable;
  audit_logs: AuditLogsTable;
  auth_tokens: AuthTokensTable;
  outlets: OutletsTable;
  outlet_special_days: OutletSpecialDaysTable;
  user_outlets: UserOutletsTable;
  tax_rates: TaxRatesTable;
  menu_categories: MenuCategoriesTable;
  menu_items: MenuItemsTable;
  menu_item_variants: MenuItemVariantsTable;
  modifier_groups: ModifierGroupsTable;
  modifier_options: ModifierOptionsTable;
  menu_item_modifier_groups: MenuItemModifierGroupsTable;
  menu_prices: MenuPricesTable;
  outlet_menu_off: OutletMenuOffTable;
  outlet_item_unavailable: OutletItemUnavailableTable;
  bills: BillsTable;
  bill_lines: BillLinesTable;
  invoice_sequences: InvoiceSequencesTable;
  cash_sessions: CashSessionsTable;
  cash_movements: CashMovementsTable;
  payments: PaymentsTable;
  refunds: RefundsTable;
  online_payments: OnlinePaymentsTable;
  online_payment_events: OnlinePaymentEventsTable;
  online_refunds: OnlineRefundsTable;
  external_orders: ExternalOrdersTable;
  external_order_events: ExternalOrderEventsTable;
  external_item_links: ExternalItemLinksTable;
  bill_prints: BillPrintsTable;
  printers: PrintersTable;
  dining_tables: DiningTablesTable;
  customers: CustomersTable;
  orders: OrdersTable;
  order_sequences: OrderSequencesTable;
  kots: KotsTable;
  order_items: OrderItemsTable;
  kot_items: KotItemsTable;
  order_events: OrderEventsTable;
  kitchen_stations: KitchenStationsTable;
  kitchen_routes: KitchenRoutesTable;
  kot_sequences: KotSequencesTable;
  role_permissions: RolePermissionsTable;
  inventory_categories: InventoryCategoriesTable;
  inventory_items: InventoryItemsTable;
  inventory_pack_units: InventoryPackUnitsTable;
  stock_balances: StockBalancesTable;
  inventory_batches: InventoryBatchesTable;
  stock_movements: StockMovementsTable;
  stock_alerts: StockAlertsTable;
  inventory_sequences: InventorySequencesTable;
  wastage_reasons: WastageReasonsTable;
  stock_openings: StockOpeningsTable;
  stock_opening_lines: StockOpeningLinesTable;
  purchases: PurchasesTable;
  purchase_lines: PurchaseLinesTable;
  inventory_price_history: InventoryPriceHistoryTable;
  stock_entries: StockEntriesTable;
  stock_counts: StockCountsTable;
  stock_count_lines: StockCountLinesTable;
  stock_transfers: StockTransfersTable;
  stock_transfer_lines: StockTransferLinesTable;
  stock_deductions: StockDeductionsTable;
  recipes: RecipesTable;
  recipe_lines: RecipeLinesTable;
  item_substitutes: ItemSubstitutesTable;
  outlet_substitutions: OutletSubstitutionsTable;
  recipe_cost_history: RecipeCostHistoryTable;
  recipe_cost_queue: RecipeCostQueueTable;
  productions: ProductionsTable;
  suppliers: SuppliersTable;
  supplier_contacts: SupplierContactsTable;
  purchase_orders: PurchaseOrdersTable;
  purchase_order_lines: PurchaseOrderLinesTable;
  purchase_order_sequences: PurchaseOrderSequencesTable;
  purchase_order_events: PurchaseOrderEventsTable;
  purchase_requisitions: PurchaseRequisitionsTable;
  purchase_requisition_lines: PurchaseRequisitionLinesTable;
}
