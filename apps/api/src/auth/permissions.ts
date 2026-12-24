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
  'inventory.view',
  'inventory.manage',
  'inventory.wastage',
  'inventory.adjust',
  'inventory.reconcile',
  'inventory.costs',
  'recipes.view',
  'recipes.manage',
  'purchasing.request',
  'purchasing.manage',
  'purchasing.approve',
  'reports.view',
  'subscription.manage',
  'integrations.view',
  'integrations.credentials',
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
      p !== 'business.manage' &&
      // The keys of outside services open the restaurant's money and its
      // customers' phones: they are the owner's.
      p !== 'integrations.credentials',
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
  // The kitchen throws food away, so it records what it threw.
  // It also reads the recipes it cooks from, and asks for what is running out.
  kitchen: [
    'kitchen.use',
    'menu.availability',
    'inventory.wastage',
    'recipes.view',
    'purchasing.request',
  ],
  // A storekeeper keeps the stock: receives, counts, moves and writes off.
  // Correcting a quantity by hand, approving a count and seeing what the
  // stock is worth stay with managers.
  // They also prepare purchase orders; approving the spending is a manager's.
  storekeeper: [
    'inventory.view',
    'inventory.manage',
    'inventory.wastage',
    'purchasing.request',
    'purchasing.manage',
  ],
};

/** The built-in permissions of a role, before the owner changes anything. */
export function permissionsFor(role: UserRole): readonly Permission[] {
  return ROLE_PERMISSIONS[role];
}

/**
 * Permissions that stay with the owner: the business itself (its legal
 * identity, its outlets) and the subscription that pays for the software.
 */
export const OWNER_ONLY: readonly Permission[] = [
  'business.manage',
  'subscription.manage',
  'integrations.credentials',
];

/** The roles whose permissions an owner can change. The owner role always has everything. */
export const EDITABLE_ROLES = [
  'manager',
  'cashier',
  'waiter',
  'kitchen',
  'storekeeper',
] as const;
export type EditableRole = (typeof EDITABLE_ROLES)[number];

/**
 * What a role may do in one restaurant: the set its owner saved, or the
 * built-in set when nothing was saved. Names that no longer exist are dropped.
 */
export function effectivePermissions(
  role: UserRole,
  stored: unknown,
): Permission[] {
  if (role === 'owner' || !Array.isArray(stored)) {
    return [...ROLE_PERMISSIONS[role]];
  }
  return PERMISSIONS.filter(
    (permission) =>
      stored.includes(permission) && !OWNER_ONLY.includes(permission),
  );
}

/** The permissions as an owner reads them, grouped by the part of the software they belong to. */
export const PERMISSION_GROUPS: {
  name: string;
  permissions: { key: Permission; label: string; description: string }[];
}[] = [
  {
    name: 'Orders',
    permissions: [
      {
        key: 'orders.manage',
        label: 'Take orders',
        description:
          'Start orders, add items, send them to the kitchen and mark food served.',
      },
      {
        key: 'orders.override',
        label: 'Cancel after the kitchen has started',
        description:
          'Cancel or reduce items that were sent to the kitchen, cancel an order in progress, merge and split orders.',
      },
    ],
  },
  {
    name: 'Billing',
    permissions: [
      {
        key: 'billing.use',
        label: 'Make bills and take payments',
        description:
          'Use the billing screen, take payments, print receipts and run the cash register.',
      },
      {
        key: 'billing.manage',
        label: 'Refunds and large discounts',
        description:
          'Refund a bill, cancel an issued bill and give a discount above 10%.',
      },
    ],
  },
  {
    name: 'Kitchen',
    permissions: [
      {
        key: 'kitchen.use',
        label: 'Use the kitchen screen',
        description:
          'See kitchen tickets, mark them accepted, preparing and ready, and see kitchen history.',
      },
    ],
  },
  {
    name: 'Menu',
    permissions: [
      {
        key: 'menu.manage',
        label: 'Edit the menu',
        description:
          'Add and change categories, items, sizes, add-ons and prices.',
      },
      {
        key: 'menu.availability',
        label: 'Mark items as run out',
        description:
          'Switch an item off for today when it runs out, and back on.',
      },
    ],
  },
  {
    name: 'Inventory',
    permissions: [
      {
        key: 'inventory.view',
        label: 'See the stock',
        description:
          'Stock in hand, stock movements, low-stock and expiry lists, and inventory reports.',
      },
      {
        key: 'inventory.manage',
        label: 'Keep the stock',
        description:
          'Items and units, opening stock, purchases, minimum levels, stock counts and transfers between outlets.',
      },
      {
        key: 'inventory.wastage',
        label: 'Record wastage',
        description:
          'Record stock that was spoiled, spilled, damaged or expired.',
      },
      {
        key: 'inventory.adjust',
        label: 'Correct stock by hand',
        description:
          'Add or remove stock with a reason, cancel a purchase and take back a wastage entry.',
      },
      {
        key: 'inventory.reconcile',
        label: 'Approve stock counts',
        description:
          'See the difference between counted and system stock, and approve or reject the count.',
      },
      {
        key: 'inventory.costs',
        label: 'See stock costs',
        description:
          'Cost prices, the value of stock in hand and the cost of wastage.',
      },
    ],
  },
  {
    name: 'Recipes',
    permissions: [
      {
        key: 'recipes.view',
        label: 'See recipes',
        description:
          'Read the recipe of every dish and preparation. Costs need "See stock costs" as well.',
      },
      {
        key: 'recipes.manage',
        label: 'Edit recipes',
        description:
          'Create and change recipes, record preparations made in the kitchen and switch ingredient substitutes on and off.',
      },
    ],
  },
  {
    name: 'Purchasing',
    permissions: [
      {
        key: 'purchasing.request',
        label: 'Ask for items to be bought',
        description: 'Create purchase requests for their outlet.',
      },
      {
        key: 'purchasing.manage',
        label: 'Suppliers and purchase orders',
        description:
          'Keep the supplier list, decide purchase requests, and create and send purchase orders.',
      },
      {
        key: 'purchasing.approve',
        label: 'Approve purchase orders',
        description:
          'Approve or reject a purchase order before it goes to the supplier. Orders above the outlet limit need the owner.',
      },
    ],
  },
  {
    name: 'Management',
    permissions: [
      {
        key: 'dashboard.view',
        label: 'See the dashboard',
        description: 'Open the home dashboard of the outlets they work at.',
      },
      {
        key: 'reports.view',
        label: 'See reports',
        description: 'Sales, bill history of every cashier and kitchen timing.',
      },
      {
        key: 'staff.manage',
        label: 'Manage staff',
        description:
          'Add staff, reset their passwords and choose their outlets.',
      },
      {
        key: 'restaurant.manage',
        label: 'Manage outlets',
        description:
          'Outlet details, opening hours, settings, tables, printers and kitchen stations.',
      },
      {
        key: 'audit.view',
        label: 'See the activity log',
        description: 'Who signed in and who changed what.',
      },
    ],
  },
  {
    name: 'Connections',
    permissions: [
      {
        key: 'integrations.view',
        label: 'Messages and outside services',
        description:
          'Choose which messages customers get, see what failed to send, and send it again.',
      },
    ],
  },
  {
    name: 'Owner only',
    permissions: [
      {
        key: 'business.manage',
        label: 'Manage the business',
        description:
          'Legal and tax details, adding and closing outlets, and what staff roles may do.',
      },
      {
        key: 'subscription.manage',
        label: 'Manage the subscription',
        description: 'The plan and its payments.',
      },
      {
        key: 'integrations.credentials',
        label: 'Keys of outside services',
        description:
          'Add, replace and remove the keys for the payment gateway, messaging and delivery apps.',
      },
    ],
  },
];

export const ROLES: readonly UserRole[] = [
  'owner',
  'manager',
  'cashier',
  'waiter',
  'kitchen',
  'storekeeper',
];
