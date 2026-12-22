export type NavIcon =
  | "dashboard"
  | "pos"
  | "orders"
  | "kitchen"
  | "tables"
  | "menu"
  | "inventory"
  | "recipes"
  | "purchasing"
  | "reports"
  | "settings"
  | "restaurants"
  | "subscriptions"
  | "system"
  | "staff"
  | "activity"
  | "availability";

export interface NavItem {
  label: string;
  icon: NavIcon;
  /** Leave out until the screen exists; the item then shows as "Soon". */
  href?: string;
  /** Hidden from users whose role has none of these permissions. */
  permission?: string | string[];
}

/** Sidebar of the restaurant (tenant) area. Add `href` as each module ships. */
export const TENANT_NAV: NavItem[] = [
  { label: "Dashboard", icon: "dashboard", href: "/dashboard", permission: "dashboard.view" },
  { label: "POS & Billing", icon: "pos", href: "/pos", permission: "billing.use" },
  { label: "Orders", icon: "orders", href: "/orders", permission: "orders.manage" },
  { label: "Kitchen", icon: "kitchen", href: "/kitchen", permission: "kitchen.use" },
  { label: "Tables", icon: "tables", href: "/tables", permission: "orders.manage" },
  { label: "Menu", icon: "menu", href: "/menu", permission: "menu.manage" },
  // What has run out today, at the outlet the person is working at.
  { label: "Availability", icon: "availability", href: "/availability", permission: "menu.availability" },
  // The kitchen gets in to record wastage; everyone else to see the stock.
  { label: "Inventory", icon: "inventory", href: "/inventory", permission: ["inventory.view", "inventory.wastage"] },
  // What each dish is made of. The kitchen reads; managers write and see costs.
  { label: "Recipes", icon: "recipes", href: "/recipes", permission: ["recipes.view", "recipes.manage"] },
  // Suppliers, requests from the kitchen and purchase orders.
  { label: "Purchasing", icon: "purchasing", href: "/purchasing", permission: ["purchasing.request", "purchasing.manage", "purchasing.approve"] },
  { label: "Reports", icon: "reports", permission: "reports.view" },
  { label: "Outlets", icon: "restaurants", href: "/outlets", permission: "restaurant.manage" },
  { label: "Staff", icon: "staff", href: "/staff", permission: "staff.manage" },
  { label: "Activity", icon: "activity", href: "/activity", permission: "audit.view" },
  // The business profile and the defaults for every outlet are the owner's.
  { label: "Settings", icon: "settings", href: "/settings/restaurant", permission: "business.manage" },
];

/** Sidebar of the platform (super admin) area. */
export const PLATFORM_NAV: NavItem[] = [
  { label: "Overview", icon: "dashboard", href: "/platform" },
  { label: "Restaurants", icon: "restaurants" },
  { label: "Subscriptions", icon: "subscriptions" },
  { label: "System", icon: "system" },
];
