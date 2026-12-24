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
  | "availability"
  | "team"
  | "announcements"
  | "audit"
  | "usage"
  | "health"
  | "plans"
  | "revenue"
  | "connections"
  | "messages";

export interface NavItem {
  label: string;
  icon: NavIcon;
  /** Leave out until the screen exists; the item then shows as "Soon". */
  href?: string;
  /** Hidden from users whose role has none of these permissions. */
  permission?: string | string[];
  /** Not in the restaurant's plan: shown with a lock, leading to the upgrade page. */
  locked?: boolean;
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
  // The plan, what it costs and the invoices. The owner's alone.
  { label: "Subscription", icon: "subscriptions", href: "/settings/subscription", permission: "subscription.manage" },
  // Payments, SMS, WhatsApp and delivery apps. Managers see what was sent; only the owner changes keys.
  { label: "Connections", icon: "connections", href: "/settings/connections", permission: "integrations.view" },
  // Which messages customers get, and by which channel.
  { label: "Customer messages", icon: "messages", href: "/settings/customer-messages", permission: "integrations.view" },
];

/** Sidebar of the platform (super admin) area. */
/** Sidebar of the platform administrator area. `permission` here is a platform permission. */
export const PLATFORM_NAV: NavItem[] = [
  { label: "Overview", icon: "dashboard", href: "/platform/overview" },
  { label: "Restaurants", icon: "restaurants", href: "/platform/restaurants", permission: "restaurants.view" },
  { label: "Usage", icon: "usage", href: "/platform/usage", permission: "usage.view" },
  { label: "Notifications", icon: "announcements", href: "/platform/notifications", permission: "announcements.manage" },
  { label: "Health", icon: "health", href: "/platform/health", permission: "health.view" },
  { label: "Team", icon: "team", href: "/platform/team", permission: "team.manage" },
  { label: "Audit log", icon: "audit", href: "/platform/audit", permission: "audit.view" },
  { label: "Settings", icon: "settings", href: "/platform/settings", permission: ["settings.view", "settings.manage"] },
  { label: "Plans", icon: "plans", href: "/platform/plans", permission: ["plans.view", "plans.manage"] },
  { label: "Subscriptions", icon: "subscriptions", href: "/platform/subscriptions", permission: ["reports.view", "subscriptions.manage"] },
  { label: "Revenue", icon: "revenue", href: "/platform/revenue", permission: "reports.view" },
];
