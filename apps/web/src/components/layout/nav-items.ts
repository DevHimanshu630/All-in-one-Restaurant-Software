export type NavIcon =
  | "dashboard"
  | "pos"
  | "orders"
  | "kitchen"
  | "tables"
  | "menu"
  | "inventory"
  | "reports"
  | "settings"
  | "restaurants"
  | "subscriptions"
  | "system";

export interface NavItem {
  label: string;
  icon: NavIcon;
  /** Leave out until the screen exists; the item then shows as "Soon". */
  href?: string;
}

/** Sidebar of the restaurant (tenant) area. Add `href` as each module ships. */
export const TENANT_NAV: NavItem[] = [
  { label: "Dashboard", icon: "dashboard", href: "/dashboard" },
  { label: "POS & Billing", icon: "pos" },
  { label: "Orders", icon: "orders" },
  { label: "Kitchen", icon: "kitchen" },
  { label: "Tables", icon: "tables" },
  { label: "Menu", icon: "menu" },
  { label: "Inventory", icon: "inventory" },
  { label: "Reports", icon: "reports" },
  { label: "Settings", icon: "settings" },
];

/** Sidebar of the platform (super admin) area. */
export const PLATFORM_NAV: NavItem[] = [
  { label: "Overview", icon: "dashboard", href: "/platform" },
  { label: "Restaurants", icon: "restaurants" },
  { label: "Subscriptions", icon: "subscriptions" },
  { label: "System", icon: "system" },
];
