import type { SubscriptionStatus } from '../database/types.js';

/**
 * What a plan can include. This list is fixed in code: a plan stores a value
 * for each key, and a key that is not here cannot be stored.
 *
 * A feature is a part of the product that is on or off. A limit is how many
 * of something a restaurant may have; null means no limit.
 */
export const FEATURES = {
  kitchen_display: {
    label: 'Kitchen screen',
    about: 'Tickets on a screen in the kitchen, with stations.',
  },
  inventory: {
    label: 'Inventory',
    about: 'Stock, purchases, wastage, counts and transfers.',
  },
  recipes: {
    label: 'Recipes and costing',
    about: 'Recipes, food cost and stock taken off as dishes sell.',
  },
  purchasing: {
    label: 'Purchasing',
    about: 'Suppliers, purchase requests and purchase orders.',
  },
} as const;
export type FeatureKey = keyof typeof FEATURES;
export const FEATURE_KEYS = Object.keys(FEATURES) as FeatureKey[];

export const LIMITS = {
  outlets: { label: 'Outlets', one: 'outlet', about: 'Active outlets.' },
  staff: {
    label: 'Staff accounts',
    one: 'staff account',
    about: 'People who can sign in, the owner included.',
  },
  menu_items: {
    label: 'Menu items',
    one: 'menu item',
    about: 'Items on the menu that are not archived.',
  },
} as const;
export type LimitKey = keyof typeof LIMITS;
export const LIMIT_KEYS = Object.keys(LIMITS) as LimitKey[];

export type EntitlementKey = FeatureKey | LimitKey;
export const ENTITLEMENT_KEYS: EntitlementKey[] = [
  ...FEATURE_KEYS,
  ...LIMIT_KEYS,
];

export type Features = Record<FeatureKey, boolean>;
export type Limits = Record<LimitKey, number | null>;

/**
 * How much of the product a restaurant can use right now.
 * - full: everything in its plan.
 * - read_only: it can sign in, read and export its data, and pay. It cannot
 *   add or change anything. Nothing is ever deleted.
 */
export type Access = 'full' | 'read_only';

/** A restaurant keeps working through a trial, a paid period and the grace period. */
export function accessFor(status: SubscriptionStatus): Access {
  return status === 'trial' || status === 'active' || status === 'grace'
    ? 'full'
    : 'read_only';
}

export interface Entitlements {
  status: SubscriptionStatus;
  access: Access;
  plan: { code: string; name: string };
  features: Features;
  limits: Limits;
}

/** Turns the stored rows of a plan into features and limits. A missing value is "off" or "none allowed". */
export function readEntitlements(rows: { key: string; value: unknown }[]): {
  features: Features;
  limits: Limits;
  missing: EntitlementKey[];
} {
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  const missing = ENTITLEMENT_KEYS.filter((key) => !stored.has(key));
  const features = Object.fromEntries(
    FEATURE_KEYS.map((key) => [key, stored.get(key) === true]),
  ) as Features;
  const limits = Object.fromEntries(
    LIMIT_KEYS.map((key) => {
      const value = stored.get(key);
      // Stored as JSON null for "no limit". A key with no row at all allows none.
      if (stored.has(key) && value === null) return [key, null];
      return [key, typeof value === 'number' ? value : 0];
    }),
  ) as Limits;
  return { features, limits, missing };
}

/**
 * The statuses a subscription can be in, and where each may go.
 *
 * trial      → active (paid), restricted (trial ended), cancelled
 * pending    → active (paid), cancelled
 * active     → grace (renewal not paid), cancelled (period ended after cancelling), active (renewed)
 * grace      → active (paid), restricted (grace ended), cancelled
 * restricted → active (paid), cancelled
 * cancelled  → active (subscribed again and paid)
 */
export const STATUS_CHANGES: Record<
  SubscriptionStatus,
  readonly SubscriptionStatus[]
> = {
  trial: ['active', 'restricted', 'cancelled', 'trial'],
  pending: ['active', 'cancelled'],
  active: ['active', 'grace', 'cancelled'],
  grace: ['active', 'restricted', 'cancelled', 'grace'],
  restricted: ['active', 'cancelled', 'trial', 'grace'],
  cancelled: ['active'],
};

export function canChange(
  from: SubscriptionStatus,
  to: SubscriptionStatus,
): boolean {
  return STATUS_CHANGES[from].includes(to);
}
