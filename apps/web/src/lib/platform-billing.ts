import { api } from "./api";
import { env } from "./env";
import type { BillingCycle, FeatureKey, LimitKey, Plan, PlanCatalogue, SubscriptionStatus } from "./subscription";

// The platform team's side of subscriptions: the plans, each restaurant's subscription, and the numbers.

const P = "/platform";

export const listPlans = (signal?: AbortSignal) => api<PlanCatalogue>(`${P}/plans`, { signal });
export const createPlan = (input: { code: string; name: string; description: string; displayOrder: number }) =>
  api<Plan>(`${P}/plans`, { method: "POST", body: input });
export const updatePlan = (id: string, input: { name: string; description: string; displayOrder: number }) =>
  api<Plan>(`${P}/plans/${id}`, { method: "PATCH", body: input });
export const setPlanStatus = (id: string, status: "active" | "archived") =>
  api<Plan>(`${P}/plans/${id}/status`, { method: "PUT", body: { status } });
export const deletePlan = (id: string) => api<void>(`${P}/plans/${id}`, { method: "DELETE" });
export const setPlanPrice = (id: string, cycle: BillingCycle, amountPaise: number) =>
  api<Plan>(`${P}/plans/${id}/price`, { method: "PUT", body: { cycle, amountPaise } });
export const setPlanContents = (id: string, values: Partial<Record<FeatureKey | LimitKey, boolean | number | null>>) =>
  api<Plan>(`${P}/plans/${id}/contents`, { method: "PUT", body: values });
export const planPriceHistory = (id: string, signal?: AbortSignal) =>
  api<{ data: { cycle: BillingCycle; amountPaise: number; from: string }[] }>(`${P}/plans/${id}/prices`, { signal }).then((r) => r.data);

export const PLAN_STATUS: Record<Plan["status"], { label: string; tone: "success" | "warning" | "neutral" }> = {
  active: { label: "On offer", tone: "success" },
  draft: { label: "Draft", tone: "warning" },
  archived: { label: "Archived", tone: "neutral" },
};

// ── One restaurant ────────────────────────────────────────────────────────

export interface RestaurantSubscription {
  status: SubscriptionStatus;
  plan: { code: string; name: string };
  cycle: BillingCycle;
  pricePaise: number;
  trialEndsAt: string | null;
  periodEnd: string | null;
  graceEndsAt: string | null;
  endsAtPeriodEnd: boolean;
  changeAtRenewal: string | null;
  invoices: { id: string; number: string; date: string; kind: string; plan: string; totalPaise: number; status: "issued" | "paid" | "void"; payment: string | null }[];
  history: { type: string; who: string; at: string }[];
}
export const getRestaurantSubscription = (id: string, signal?: AbortSignal) =>
  api<{ data: RestaurantSubscription | null }>(`${P}/restaurants/${id}/subscription`, { signal }).then((r) => r.data);

export const PAYMENT_METHODS = [
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "upi", label: "UPI" },
  { value: "cheque", label: "Cheque" },
  { value: "cash", label: "Cash" },
  { value: "other", label: "Other" },
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]["value"];

export const activateManually = (id: string, input: { planCode: string; cycle: BillingCycle; method: PaymentMethod; reference: string; reason: string }) =>
  api<void>(`${P}/restaurants/${id}/subscription/activate`, { method: "POST", body: { ...input, reference: input.reference.trim() || undefined } });
export const recordPayment = (id: string, input: { invoiceId: string; method: PaymentMethod; reference: string; reason: string }) =>
  api<void>(`${P}/restaurants/${id}/subscription/record-payment`, { method: "POST", body: { ...input, reference: input.reference.trim() || undefined } });
export const extendTrial = (id: string, days: number, reason: string) =>
  api<{ until: string }>(`${P}/restaurants/${id}/subscription/extend-trial`, { method: "POST", body: { days, reason } });
export const extendGrace = (id: string, days: number, reason: string) =>
  api<{ until: string }>(`${P}/restaurants/${id}/subscription/extend-grace`, { method: "POST", body: { days, reason } });

const EVENTS: Record<string, string> = {
  trial_started: "Trial started",
  created: "Signed up, waiting for the first payment",
  trial_converted: "Paid during the trial",
  activated: "Subscription activated",
  resubscribed: "Subscribed again",
  renewed: "Renewed",
  renewed_on_new_plan: "Renewed on a different plan",
  upgraded: "Upgraded",
  change_at_renewal_booked: "Booked a change of plan for the renewal",
  change_at_renewal_cancelled: "Dropped the change booked for the renewal",
  cancellation_requested: "Cancelled, to end with the paid period",
  cancellation_withdrawn: "Took the cancellation back",
  cancelled: "Subscription ended",
  trial_ended: "Trial ended without a payment",
  trial_extended: "Trial extended",
  renewal_missed: "Renewal not paid: grace period started",
  grace_extended: "Grace period extended",
  restricted: "Became read-only",
  payment_failed: "A payment failed",
  payment_needs_review: "A payment needs to be checked",
};
export const eventLabel = (type: string) => EVENTS[type] ?? type;

// ── Renewals ──────────────────────────────────────────────────────────────

export interface Renewals {
  upcoming: { id: string; name: string; plan: string; cycle: BillingCycle; pricePaise: number; renewsOn: string; invoice: string | null }[];
  failed: {
    id: string;
    name: string;
    plan: string;
    status: SubscriptionStatus;
    dueSince: string;
    graceEndsAt: string | null;
    invoice: string | null;
    totalPaise: number | null;
    lastFailure: string | null;
  }[];
}
export const getRenewals = (days: number, signal?: AbortSignal) => api<Renewals>(`${P}/subscriptions/renewals`, { signal, query: { days } });

// ── Numbers ───────────────────────────────────────────────────────────────

export interface SubscriptionStats {
  from: string;
  to: string;
  byStatus: Record<SubscriptionStatus, number>;
  byPlan: { code: string; name: string; restaurants: number; paying: number }[];
  period: {
    trialsStarted: number;
    trialsConverted: number;
    trialConversionPercent: number | null;
    newPaying: number;
    upgrades: number;
    downgrades: number;
    cancellations: number;
    churnPercent: number | null;
  };
  daily: { day: string; trialsStarted: number; newPaying: number; cancellations: number }[];
}
export type StatsKind = "trials" | "new_paying" | "upgrades" | "downgrades" | "cancellations";
export const getStats = (from: string, to: string, signal?: AbortSignal) =>
  api<SubscriptionStats>(`${P}/subscriptions/stats`, { signal, query: { from, to } });
export const getStatsList = (kind: StatsKind, from: string, to: string, signal?: AbortSignal) =>
  api<{ data: { id: string; name: string; plan: string | null; at: string; reason: string | null }[] }>(`${P}/subscriptions/stats/list`, {
    signal,
    query: { kind, from, to },
  }).then((r) => r.data);

export interface Money {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
}
export interface RevenueReport {
  from: string;
  to: string;
  totals: Money & { invoices: number };
  byPlan: (Money & { plan: string; invoices: number })[];
  byMonth: (Money & { month: string; invoices: number })[];
  byRestaurant: (Money & { id: string; name: string; invoices: number })[];
  unpaid: { id: string; number: string; restaurant: string; totalPaise: number; dueAt: string }[];
  failedPayments: { restaurant: string; invoice: string; reason: string | null; at: string }[];
  needsReview: { restaurant: string; invoice: string; reason: string | null; at: string }[];
}
export const getRevenue = (from: string, to: string, signal?: AbortSignal) => api<RevenueReport>(`${P}/revenue`, { signal, query: { from, to } });
export const revenueExportUrl = (from: string, to: string) => `${env.NEXT_PUBLIC_API_URL}/api/v1${P}/revenue/export?from=${from}&to=${to}`;

/** The first day of the month `monthsBack` months before the given India date, and that date: a sensible default range. */
export function defaultRange(today: string, monthsBack = 0): { from: string; to: string } {
  const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - monthsBack);
  return { from: d.toISOString().slice(0, 10), to: today };
}

/** "2026-12" → "Dec 2026". */
export function monthLabel(month: string): string {
  return new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
}
