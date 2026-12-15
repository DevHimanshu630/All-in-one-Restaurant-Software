export interface NavItem {
  label: string;
  /** Leave out until the screen exists; the item then shows as "Soon". */
  href?: string;
}

/** Sidebar of the restaurant (tenant) area. Add `href` as each module ships. */
export const TENANT_NAV: NavItem[] = [
  { label: "Dashboard", href: "/dashboard" },
  { label: "POS & Billing" },
  { label: "Orders" },
  { label: "Kitchen" },
  { label: "Tables" },
  { label: "Menu" },
  { label: "Inventory" },
  { label: "Reports" },
  { label: "Settings" },
];

/** Sidebar of the platform (super admin) area. */
export const PLATFORM_NAV: NavItem[] = [
  { label: "Overview", href: "/platform" },
  { label: "Restaurants" },
  { label: "Subscriptions" },
  { label: "System" },
];
