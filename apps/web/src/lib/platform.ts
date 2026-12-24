import { api } from "./api";
import { ApiError } from "./api-client";
import type { Page } from "./staff";

// The platform administrator area: the people who run RMS itself. Nothing
// here is for a restaurant's own staff.

export type PlatformRole = "owner" | "support" | "finance";
export type PlatformPermission =
  | "restaurants.view"
  | "restaurants.activate"
  | "restaurants.suspend"
  | "team.manage"
  | "settings.view"
  | "settings.manage"
  | "audit.view"
  | "announcements.manage"
  | "usage.view"
  | "health.view"
  | "plans.view"
  | "plans.manage"
  | "subscriptions.manage"
  | "reports.view";

export interface PlatformUser {
  id: string;
  name: string;
  email: string;
  role: PlatformRole;
  permissions: PlatformPermission[];
}

export const PLATFORM_ROLES: { value: PlatformRole; label: string; does: string }[] = [
  { value: "owner", label: "Owner", does: "Everything, including plans and prices, the team, the settings and the audit log." },
  { value: "support", label: "Support", does: "Looks after restaurants: activate, suspend, announcements, usage and health." },
  { value: "finance", label: "Finance", does: "Subscriptions and money: records payments, extends trials and grace periods, reads revenue. Cannot change plans." },
];
export const roleLabel = (role: PlatformRole) => PLATFORM_ROLES.find((r) => r.value === role)?.label ?? role;

const P = "/platform";

// ── Sign-in ───────────────────────────────────────────────────────────────

export const platformLogin = (email: string, password: string) =>
  api<{ challengeId: string }>(`${P}/auth/login`, { method: "POST", body: { email, password } });
export const platformVerify = (challengeId: string, code: string) =>
  api<PlatformUser>(`${P}/auth/verify`, { method: "POST", body: { challengeId, code } });
export const platformLogout = () => api<void>(`${P}/auth/logout`, { method: "POST" });
export const checkPasswordLink = (token: string) =>
  api<{ name: string; email: string }>(`${P}/auth/set-password/check`, { method: "POST", body: { token } });
export const setPlatformPassword = (token: string, password: string) =>
  api<void>(`${P}/auth/set-password`, { method: "POST", body: { token, password } });

/** The signed-in platform user, or null when nobody (or only a restaurant user) is signed in. */
export async function fetchPlatformUser(signal?: AbortSignal): Promise<PlatformUser | null> {
  try {
    return await api<PlatformUser>(`${P}/auth/me`, { signal });
  } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) return null;
    throw error;
  }
}

// ── Overview ──────────────────────────────────────────────────────────────

export interface Dashboard {
  restaurants: {
    total: number;
    active: number;
    suspended: number;
    cancelled: number;
    newLast7Days: number;
    newLast30Days: number;
    setupNotFinished: number;
    inactive: number;
  };
  subscriptions: { trial: number; paying: number; grace: number; readOnly: number; cancelled: number; trialsEndingSoon: number };
  inactiveAfterDays: number;
  latestSignUps: { id: string; name: string; city: string | null; signedUpAt: string }[];
  suspended: { id: string; name: string; suspendedAt: string | null; reason: string | null }[];
  recentActions: { id: string; action: string; who: string; restaurant: string | null; at: string }[];
}
export const getDashboard = (signal?: AbortSignal) => api<Dashboard>(`${P}/dashboard`, { signal });

// ── Restaurants ───────────────────────────────────────────────────────────

export type RestaurantStatus = "active" | "suspended" | "cancelled";
export interface RestaurantRow {
  id: string;
  name: string;
  city: string | null;
  status: RestaurantStatus;
  owner: { name: string; email: string | null; mobile: string | null } | null;
  outlets: number;
  plan: { code: string; name: string } | null;
  subscription: "trial" | "pending" | "active" | "grace" | "restricted" | "cancelled" | null;
  setupFinished: boolean;
  signedUpAt: string;
}
export interface RestaurantDetail extends RestaurantRow {
  legalName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  state: string | null;
  suspendedAt: string | null;
  suspensionReason: string | null;
  outletList: { id: string; name: string; city: string | null; status: "active" | "inactive" }[];
  usage: {
    activeStaff: number;
    activeOutlets: number;
    billsLast30Days: number;
    ordersLast30Days: number;
    lastActiveOn: string | null;
  };
  /** What the platform team did to this account, newest first. Opening the page is left out. */
  history: { id: string; action: string; who: string; note: string | null; at: string }[];
}
export interface StatusChange {
  changed: boolean;
  message: string;
  status: RestaurantStatus;
}
export interface RestaurantFilters {
  page: number;
  q?: string;
  status?: RestaurantStatus | "";
  inactive?: boolean;
  newWithinDays?: number;
  plan?: string;
  subscription?: string;
  sort?: string;
  pageSize?: number;
}

export const listRestaurants = (f: RestaurantFilters, signal?: AbortSignal) =>
  api<Page<RestaurantRow>>(`${P}/restaurants`, {
    signal,
    query: {
      page: f.page,
      pageSize: f.pageSize ?? 20,
      q: f.q?.trim() || undefined,
      status: f.status || undefined,
      inactive: f.inactive ? "yes" : undefined,
      newWithinDays: f.newWithinDays,
      plan: f.plan || undefined,
      subscription: f.subscription || undefined,
      sort: f.sort,
    },
  });
export const getRestaurant = (id: string, signal?: AbortSignal) =>
  api<RestaurantDetail>(`${P}/restaurants/${id}`, { signal });
export const activateRestaurant = (id: string, note: string) =>
  api<StatusChange>(`${P}/restaurants/${id}/activate`, { method: "POST", body: { note: note.trim() || undefined } });
export const suspendRestaurant = (id: string, reason: string) =>
  api<StatusChange>(`${P}/restaurants/${id}/suspend`, { method: "POST", body: { reason } });

export const STATUS_LABELS: Record<RestaurantStatus, string> = {
  active: "Active",
  suspended: "Suspended",
  cancelled: "Closed",
};
export const statusTone = (status: RestaurantStatus) =>
  status === "active" ? "success" : status === "suspended" ? "danger" : "neutral";

// ── Team ──────────────────────────────────────────────────────────────────

export interface Member {
  id: string;
  name: string;
  email: string;
  role: PlatformRole;
  status: "invited" | "active" | "deactivated";
  lastSignInAt: string | null;
  createdAt: string;
  you: boolean;
}
export const listTeam = (signal?: AbortSignal) => api<{ data: Member[] }>(`${P}/team`, { signal }).then((r) => r.data);
export const inviteMember = (input: { name: string; email: string; role: PlatformRole }) =>
  api<Member>(`${P}/team`, { method: "POST", body: input });
export const updateMember = (id: string, input: { name?: string; role?: PlatformRole }) =>
  api<Member>(`${P}/team/${id}`, { method: "PATCH", body: input });
export const deactivateMember = (id: string) => api<Member>(`${P}/team/${id}/deactivate`, { method: "POST" });
export const reactivateMember = (id: string) => api<Member>(`${P}/team/${id}/reactivate`, { method: "POST" });
export const sendMemberLink = (id: string) => api<void>(`${P}/team/${id}/send-link`, { method: "POST" });

// ── Settings and automatic messages ───────────────────────────────────────

export interface PlatformSettings {
  billing: {
    legalName: string;
    addressLine1: string;
    addressLine2: string;
    city: string;
    stateCode: string;
    pinCode: string;
    gstin: string;
  };
  support: { email: string; phone: string };
  subscription: { trialDays: number; graceDays: number; trialPlanCode: string; gstRateBps: number; sac: string; pricesIncludeGst: boolean };
  maintenance: { on: boolean; message: string };
}
export const getSettings = (signal?: AbortSignal) => api<PlatformSettings>(`${P}/settings`, { signal });
export const saveSetting = <K extends keyof PlatformSettings>(key: K, value: PlatformSettings[K]) =>
  api<PlatformSettings[K]>(`${P}/settings/${key}`, { method: "PUT", body: value });

export interface Template {
  key: string;
  name: string;
  sentWhen: string;
  placeholders: { name: string; meaning: string; required: boolean }[];
  subject: string;
  body: string;
  customised: boolean;
}
export const listTemplates = (signal?: AbortSignal) =>
  api<{ data: Template[] }>(`${P}/templates`, { signal }).then((r) => r.data);
export const saveTemplate = (key: string, input: { subject: string; body: string }) =>
  api<Template>(`${P}/templates/${key}`, { method: "PUT", body: input });
export const resetTemplate = (key: string) => api<Template>(`${P}/templates/${key}`, { method: "DELETE" });

// ── Announcements ─────────────────────────────────────────────────────────

export type AnnouncementLevel = "info" | "warning" | "critical";
export interface Announcement {
  id: string;
  title: string;
  body: string;
  level: AnnouncementLevel;
  audience: "all" | "selected";
  restaurants: { id: string; name: string }[];
  startsAt: string;
  endsAt: string;
  state: "scheduled" | "live" | "ended" | "cancelled";
  createdBy: string | null;
  createdAt: string;
}
export interface AnnouncementInput {
  title: string;
  body: string;
  level: AnnouncementLevel;
  audience: "all" | "selected";
  restaurantIds: string[];
  startsAt: string;
  endsAt: string;
}
export const listAnnouncements = (signal?: AbortSignal) =>
  api<{ data: Announcement[] }>(`${P}/announcements`, { signal }).then((r) => r.data);
export const createAnnouncement = (input: AnnouncementInput) =>
  api<Announcement>(`${P}/announcements`, { method: "POST", body: input });
export const updateAnnouncement = (id: string, input: AnnouncementInput) =>
  api<Announcement>(`${P}/announcements/${id}`, { method: "PUT", body: input });
export const cancelAnnouncement = (id: string) =>
  api<Announcement>(`${P}/announcements/${id}/cancel`, { method: "POST" });

export const LEVEL_LABELS: Record<AnnouncementLevel, string> = {
  info: "Information",
  warning: "Warning",
  critical: "Urgent",
};

/** What a restaurant is shown: the restaurant side of announcements. */
export interface Notice {
  id: string;
  title: string;
  body: string;
  level: AnnouncementLevel;
  endsAt: string;
}
export const listNotices = (signal?: AbortSignal) =>
  api<{ data: Notice[] }>("/announcements", { signal }).then((r) => r.data);

// ── Audit log ─────────────────────────────────────────────────────────────

export interface AuditEntry {
  id: string;
  action: string;
  actor: { id: string | null; name: string };
  restaurant: { id: string; name: string } | null;
  target: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  note: string | null;
  ip: string | null;
  device: string;
  createdAt: string;
}
export interface AuditFilters {
  page: number;
  actorId?: string;
  restaurantId?: string;
  area?: string;
  from?: string;
  to?: string;
}
const auditQuery = (f: Omit<AuditFilters, "page">) => ({
  actorId: f.actorId || undefined,
  restaurantId: f.restaurantId || undefined,
  area: f.area || undefined,
  from: f.from || undefined,
  to: f.to || undefined,
});
export const listAudit = (f: AuditFilters, signal?: AbortSignal) =>
  api<Page<AuditEntry>>(`${P}/audit-logs`, { signal, query: { page: f.page, pageSize: 25, ...auditQuery(f) } });

/** The address of the CSV download with the same filters as the list. */
export function auditExportUrl(base: string, f: Omit<AuditFilters, "page">): string {
  const url = new URL(`${base}/api/v1${P}/audit-logs/export`);
  for (const [key, value] of Object.entries(auditQuery(f))) if (value) url.searchParams.set(key, value);
  return url.toString();
}

export const AUDIT_AREAS = [
  { value: "restaurant", label: "Restaurants" },
  { value: "team", label: "Team" },
  { value: "settings", label: "Settings" },
  { value: "template", label: "Automatic messages" },
  { value: "announcement", label: "Announcements" },
  { value: "plan", label: "Plans" },
  { value: "subscription", label: "Subscriptions" },
  { value: "report", label: "Reports" },
  { value: "auth", label: "Sign-ins" },
  { value: "audit", label: "Exports" },
];

const ACTIONS: Record<string, string> = {
  "restaurant.viewed": "Opened the restaurant's details",
  "restaurant.suspended": "Suspended the restaurant",
  "restaurant.activated": "Activated the restaurant",
  "team.invited": "Invited a team member",
  "team.invitation_resent": "Sent the invitation again",
  "team.invitation_accepted": "Accepted the invitation",
  "team.password_link_sent": "Sent a link to choose a new password",
  "team.role_changed": "Changed a team member's role",
  "team.changed": "Changed a team member's details",
  "team.deactivated": "Deactivated a team member",
  "team.reactivated": "Reactivated a team member",
  "team.owner_created": "Created a platform owner from the server",
  "settings.changed": "Changed a setting",
  "template.changed": "Changed an automatic message",
  "template.reset": "Put back the built-in wording of a message",
  "announcement.created": "Wrote an announcement",
  "announcement.changed": "Changed an announcement",
  "announcement.cancelled": "Cancelled an announcement",
  "auth.signed_in": "Signed in",
  "auth.signed_out": "Signed out",
  "auth.sign_in_failed": "Sign-in failed",
  "auth.password_chosen": "Chose a new password",
  "audit.exported": "Exported the audit log",
  "plan.created": "Created a plan",
  "plan.changed": "Changed a plan's details",
  "plan.activated": "Put a plan on offer",
  "plan.archived": "Archived a plan",
  "plan.deleted": "Deleted a plan",
  "plan.price_changed": "Changed a plan's price",
  "plan.contents_changed": "Changed what a plan includes",
  "subscription.activated_manually": "Activated a subscription for a payment recorded by hand",
  "subscription.payment_recorded": "Recorded a payment",
  "subscription.trial_extended": "Extended a trial",
  "subscription.grace_extended": "Gave more time to pay a renewal",
  "subscription.cancelled_by_restaurant": "The restaurant cancelled its subscription",
  "report.revenue_exported": "Exported the revenue report",
};
const SETTING_NAMES: Record<string, string> = {
  billing: "Billing identity",
  support: "Support contact",
  subscription: "Trial and grace period",
  maintenance: "Maintenance mode",
};

/** An audit entry as a sentence, with the thing it was about when there is one. */
export function describeAction(entry: Pick<AuditEntry, "action" | "target">): string {
  const text = ACTIONS[entry.action] ?? entry.action;
  if (!entry.target) return text;
  const about = entry.action.startsWith("settings.") ? (SETTING_NAMES[entry.target] ?? entry.target) : entry.target;
  return `${text}: ${about}`;
}

/** Field names from the log, as words. */
export function fieldLabel(key: string): string {
  const spaced = key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function showValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "Empty";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

// ── Usage and health ──────────────────────────────────────────────────────

export interface UsageReport {
  days: number;
  inactiveAfterDays: number;
  updatedAt: string | null;
  totals: { day: string; activeRestaurants: number; activeUsers: number; bills: number; orders: number }[];
  restaurants: {
    id: string;
    name: string;
    status: RestaurantStatus;
    outlets: number;
    peakUsers: number;
    bills: number;
    orders: number;
    lastActiveOn: string | null;
    inactive: boolean;
  }[];
}
export const getUsage = (days: number, signal?: AbortSignal) =>
  api<UsageReport>(`${P}/usage`, { signal, query: { days } });
export const refreshUsage = () => api<{ rows: number }>(`${P}/usage/refresh`, { method: "POST" });

/** Every day of the period, with zeros where nothing was recorded, so the chart has no holes. */
export function fillDays(totals: UsageReport["totals"], days: number, today: string): UsageReport["totals"] {
  const byDay = new Map(totals.map((t) => [t.day, t]));
  const end = new Date(`${today}T00:00:00Z`);
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(end);
    d.setUTCDate(end.getUTCDate() - (days - 1 - i));
    const day = d.toISOString().slice(0, 10);
    return byDay.get(day) ?? { day, activeRestaurants: 0, activeUsers: 0, bills: 0, orders: 0 };
  });
}

/** Today's date in India, YYYY-MM-DD. */
export const indiaToday = (now = new Date()) => new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);

const DAY = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
/** "2026-12-23" → "23 Dec". */
export const formatDay = (day: string | null) => (day ? DAY.format(new Date(`${day}T00:00:00Z`)) : "Never");

export interface SystemHealth {
  status: "ok" | "problem";
  api: { state: "up"; environment: string; version: string; startedAt: string };
  database: { state: "up" | "down"; responseMs: number | null };
  redis: { state: "up" | "down" };
  jobs: {
    name: string;
    label: string;
    every: string;
    state: "ok" | "failed" | "late" | "waiting";
    lastOkAt: string | null;
    lastFailedAt: string | null;
    lastError: string | null;
  }[];
  queues: { name: string; label: string; waiting: number; failed: number }[];
  checkedAt: string;
}
export interface IntegrationHealth {
  key: string;
  name: string;
  setup: string;
  state: "ok" | "failing" | "not_used_yet" | "not_set_up";
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  errorRatePercent: number | null;
  callsLast24Hours: number;
  recentFailures: { at: string; error: string }[];
}
/** Failed calls to outside services across all restaurants: open alerts and the latest failures. */
export interface IntegrationFailures {
  alerts: { restaurant: { id: string; name: string }; provider: string; failures: number; lastError: string | null; openedAt: string }[];
  failures: { id: string; restaurant: { id: string; name: string }; provider: string; direction: "in" | "out"; kind: string; status: string; error: string | null; attempts: number; at: string }[];
}
export const getIntegrationFailures = (signal?: AbortSignal) => api<IntegrationFailures>(`${P}/integration-failures`, { signal });
export const getSystemHealth = (signal?: AbortSignal) => api<SystemHealth>(`${P}/health`, { signal });
export const getIntegrations = (signal?: AbortSignal) =>
  api<{ data: IntegrationHealth[] }>(`${P}/integrations`, { signal }).then((r) => r.data);

export interface PlatformStatus {
  maintenance: { on: boolean; message: string };
  support: { email: string; phone: string };
}
export const getPlatformStatus = (signal?: AbortSignal) => api<PlatformStatus>("/platform-status", { signal });

/** A local date-time field value ("2026-12-23T14:30") for an instant, in the device's own time. */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
