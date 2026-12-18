import type { UserRole } from '../database/types.js';

/**
 * Everything a user can be allowed to do. Endpoints check a permission,
 * never a role name, so roles can change (or become custom) without touching
 * the endpoints. Add a permission here when a module needs one.
 */
export const PERMISSIONS = [
  'dashboard.view',
  'staff.manage',
  'audit.view',
  'restaurant.manage',
  'business.manage',
  'billing.use',
  'billing.manage',
  'orders.manage',
  'orders.override',
  'kitchen.use',
  'menu.manage',
  'menu.availability',
  'reports.view',
  'subscription.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  owner: PERMISSIONS,
  // A manager runs the restaurant day to day, but the record of who did what
  // (which includes the manager's own actions) is for owners.
  //
  // `business.manage` is the shape of the business itself: its legal and tax
  // identity, which outlets exist, and the defaults every outlet follows. It
  // is the owner's. A manager runs the outlets they are assigned to
  // (`restaurant.manage`): details, opening hours and settings.
  manager: PERMISSIONS.filter(
    (p) =>
      p !== 'subscription.manage' &&
      p !== 'audit.view' &&
      p !== 'business.manage',
  ),
  // Marking a dish as run out is done by whoever notices first: the
  // counter or the kitchen.
  // `orders.override` is for what should not be done casually once the
  // kitchen has started: taking back an item that was sent, cancelling an
  // order in progress, merging orders. Managers and owners have it.
  cashier: [
    'dashboard.view',
    'billing.use',
    'orders.manage',
    'menu.availability',
  ],
  waiter: ['orders.manage'],
  kitchen: ['kitchen.use', 'menu.availability'],
};

export function permissionsFor(role: UserRole): readonly Permission[] {
  return ROLE_PERMISSIONS[role];
}

export const ROLES: readonly UserRole[] = [
  'owner',
  'manager',
  'cashier',
  'waiter',
  'kitchen',
];
