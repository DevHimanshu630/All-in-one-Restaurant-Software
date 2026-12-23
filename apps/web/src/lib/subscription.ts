import { api } from "./api";
import { ApiError } from "./api-client";
import { env } from "./env";
import { formatInr } from "./money";
import type { Page } from "./staff";

// A restaurant's subscription to RMS: its plan, what the plan includes, and what it pays.

export type SubscriptionStatus = "trial" | "pending" | "active" | "grace" | "restricted" | "cancelled";
export type BillingCycle = "monthly" | "yearly";
export type FeatureKey = "kitchen_display" | "inventory" | "recipes" | "purchasing";
export type LimitKey = "outlets" | "staff" | "menu_items";
export type Features = Record<FeatureKey, boolean>;
export type Limits = Record<LimitKey, number | null>;

export interface Entitlements {
  status: SubscriptionStatus;
  access: "full" | "read_only";
  plan: { code: string; name: string };
  features: Features;
  limits: Limits;
}

export interface Plan {
  id: string;
  code: string;
  name: string;
  description: string;
  status: "draft" | "active" | "archived";
  displayOrder: number;
  prices: Record<BillingCycle, number | null>;
  features: Features;
  limits: Limits;
  missing: string[];
  subscribers: number;
}
export interface PlanCatalogue {
  data: Plan[];
  features: Record<FeatureKey, { label: string; about: string }>;
  limits: Record<LimitKey, { label: string; one: string; about: string }>;
}

export interface BillingDetails {
  legalName: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  pinCode: string;
  gstin: string;
}

export interface Subscription {
  status: SubscriptionStatus;
  access: "full" | "read_only";
  plan: { code: string; name: string };
  cycle: BillingCycle;
  pricePaise: number;
  trial: { endsAt: string; daysLeft: number } | null;
  period: { start: string; end: string } | null;
  grace: { endsAt: string; daysLeft: number } | null;
  endsAtPeriodEnd: boolean;
  cancelledAt: string | null;
  changeAtRenewal: { plan: { code: string; name: string }; cycle: BillingCycle } | null;
  renewal: { on: string; totalPaise: number | null } | null;
  openInvoice: { id: string; number: string; kind: string; totalPaise: number; dueAt: string } | null;
  billing: BillingDetails;
  features: Features;
  limits: Limits;
  usage: Record<LimitKey, number>;
  payment: { provider: string; online: boolean };
}

export interface ChangePreview {
  plan: { code: string; name: string };
  cycle: BillingCycle;
  when: "now" | "at_renewal";
  charge: { taxablePaise: number; gstPaise: number; totalPaise: number } | null;
  appliesOn: string | null;
  overLimit: { key: LimitKey; label: string; have: number; allowed: number }[];
  featuresLost: { key: FeatureKey; label: string }[];
}

export interface Checkout {
  invoiceId: string;
  invoiceNumber: string;
  amountPaise: number;
  provider: string;
  online: boolean;
  checkout: { orderId: string; amountPaise: number } | null;
}

export interface Invoice {
  id: string;
  number: string;
  date: string;
  kind: "first" | "renewal" | "upgrade";
  plan: string;
  cycle: BillingCycle;
  period: { start: string; end: string };
  taxablePaise: number;
  gstPaise: number;
  totalPaise: number;
  status: "issued" | "paid" | "void";
  payment: { status: string; method: string | null; at: string } | null;
}

/** What the signed-in person's restaurant may use. Null when it could not be read: nothing is hidden then, and the server still decides. */
export async function fetchEntitlements(signal?: AbortSignal): Promise<Entitlements | null> {
  try {
    return await api<Entitlements>("/entitlements", { signal });
  } catch (error) {
    if (error instanceof ApiError) return null;
    throw error;
  }
}

export const getPlans = (signal?: AbortSignal) => api<PlanCatalogue>("/plans", { signal });
export const getSubscription = (signal?: AbortSignal) => api<Subscription>("/subscription", { signal });
export const saveBillingDetails = (input: BillingDetails) =>
  api<BillingDetails>("/subscription/billing-details", { method: "PUT", body: input });
export const previewChange = (planCode: string, cycle: BillingCycle) =>
  api<ChangePreview>("/subscription/preview", { method: "POST", body: { planCode, cycle } });
export const startCheckout = (planCode: string, cycle: BillingCycle) =>
  api<Checkout>("/subscription/checkout", { method: "POST", body: { planCode, cycle } });
export const payInvoice = (invoiceId: string) =>
  api<Checkout>("/subscription/pay", { method: "POST", body: { invoiceId } });
export const changeAtRenewal = (planCode: string, cycle: BillingCycle) =>
  api<void>("/subscription/change-at-renewal", { method: "POST", body: { planCode, cycle } });
export const keepCurrentPlan = () => api<void>("/subscription/change-at-renewal", { method: "DELETE" });
export const cancelSubscription = (reason: string) =>
  api<void>("/subscription/cancel", { method: "POST", body: { reason: reason.trim() || undefined } });
export const keepSubscription = () => api<void>("/subscription/keep", { method: "POST" });
export const testPayment = (orderId: string, outcome: "success" | "failure" | "wrong_amount") =>
  api<{ outcome: string }>("/subscription/test-payment", { method: "POST", body: { orderId, outcome } });
export const listInvoices = (
  query: { page: number; status?: string; from?: string; to?: string },
  signal?: AbortSignal,
) =>
  api<Page<Invoice>>("/subscription/invoices", {
    signal,
    query: { page: query.page, pageSize: 20, status: query.status || undefined, from: query.from || undefined, to: query.to || undefined },
  });
export const invoicePdfUrl = (id: string) => `${env.NEXT_PUBLIC_API_URL}/api/v1/subscription/invoices/${id}/pdf`;

// ── Words ─────────────────────────────────────────────────────────────────

export const STATUS_WORDS: Record<SubscriptionStatus, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  trial: { label: "Free trial", tone: "warning" },
  pending: { label: "Waiting for first payment", tone: "warning" },
  active: { label: "Active", tone: "success" },
  grace: { label: "Payment due", tone: "danger" },
  restricted: { label: "Read-only", tone: "danger" },
  cancelled: { label: "Ended", tone: "neutral" },
};

export const CYCLE_WORDS: Record<BillingCycle, { label: string; per: string }> = {
  monthly: { label: "Monthly", per: "month" },
  yearly: { label: "Yearly", per: "year" },
};

export const KIND_WORDS: Record<Invoice["kind"], string> = {
  first: "First payment",
  renewal: "Renewal",
  upgrade: "Upgrade",
};

const METHODS: Record<string, string> = {
  upi: "UPI",
  card: "Card",
  netbanking: "Net banking",
  bank_transfer: "Bank transfer",
  cheque: "Cheque",
  cash: "Cash",
  other: "Other",
};
export const methodLabel = (method: string | null) => (method ? (METHODS[method] ?? method) : "");

/** How a row of the billing history stands, in words. */
export function invoiceState(invoice: Pick<Invoice, "status" | "payment">): { label: string; tone: "success" | "warning" | "danger" | "neutral" } {
  if (invoice.status === "paid") return { label: "Paid", tone: "success" };
  if (invoice.status === "void") return { label: "Cancelled", tone: "neutral" };
  if (invoice.payment?.status === "failed") return { label: "Payment failed", tone: "danger" };
  if (invoice.payment?.status === "review") return { label: "Being checked", tone: "warning" };
  if (invoice.payment?.status === "refunded") return { label: "Refunded", tone: "neutral" };
  return { label: "To pay", tone: "warning" };
}

/** "3 of 5" or "3, no limit". */
export function usageText(used: number, allowed: number | null): string {
  return allowed === null ? `${used}, no limit` : `${used} of ${allowed}`;
}
export const overLimit = (used: number, allowed: number | null) => allowed !== null && used > allowed;
export const atLimit = (used: number, allowed: number | null) => allowed !== null && used >= allowed;

/** "₹1,999 a month". A plan with no price for the cycle says so. */
export function priceText(paise: number | null, cycle: BillingCycle): string {
  return paise === null ? `Not sold ${CYCLE_WORDS[cycle].label.toLowerCase()}` : `${formatInr(paise, { trim: true })} a ${CYCLE_WORDS[cycle].per}`;
}

/** What a year costs less than twelve months, as a whole percent; 0 when it is not cheaper. */
export function yearlySaving(prices: Record<BillingCycle, number | null>): number {
  if (!prices.monthly || !prices.yearly) return 0;
  const saving = 1 - prices.yearly / (prices.monthly * 12);
  return saving > 0 ? Math.round(saving * 100) : 0;
}

/**
 * What choosing a plan would be, from where the subscription stands. The
 * server decides for real (in the preview); this only words the button.
 */
export function choiceLabel(
  current: Pick<Subscription, "status" | "plan" | "cycle" | "pricePaise" | "changeAtRenewal">,
  plan: Pick<Plan, "code" | "prices">,
  cycle: BillingCycle,
): { label: string; disabled: boolean } {
  const price = plan.prices[cycle];
  if (price === null) return { label: "Not available", disabled: true };
  if (current.status !== "active") return { label: current.plan.code === plan.code ? "Subscribe" : "Choose this plan", disabled: false };
  const same = current.plan.code === plan.code && current.cycle === cycle;
  if (current.changeAtRenewal && current.changeAtRenewal.plan.code === plan.code && current.changeAtRenewal.cycle === cycle)
    return { label: "Booked for renewal", disabled: true };
  if (same) return { label: "Your plan", disabled: true };
  if (cycle === current.cycle && price > current.pricePaise) return { label: "Upgrade", disabled: false };
  return { label: "Switch at renewal", disabled: false };
}

/** The one notice about the subscription to show above every page, if any. */
export function subscriptionNotice(
  e: Entitlements,
  s: Pick<Subscription, "trial" | "grace" | "endsAtPeriodEnd" | "period"> | null,
  isOwner: boolean,
): { tone: "info" | "warning" | "danger"; text: string; action: boolean } | null {
  const ask = isOwner ? "" : " Ask the owner.";
  if (e.access === "read_only")
    return {
      tone: "danger",
      text:
        e.status === "cancelled"
          ? `The RMS subscription has ended. You can see everything, but nothing can be changed.${isOwner ? " Subscribe again to carry on." : ask}`
          : e.status === "pending"
            ? `Choose a plan to start using RMS.${ask}`
            : `RMS is read-only until the subscription is paid. Your data is safe.${ask}`,
      action: isOwner,
    };
  if (e.status === "grace")
    return {
      tone: "danger",
      text: s?.grace
        ? `The renewal is not paid. RMS becomes read-only in ${days(s.grace.daysLeft)}.${ask}`
        : `The renewal is not paid. RMS will become read-only soon.${ask}`,
      action: isOwner,
    };
  // The trial matters to the person who pays; staff are not counted down at.
  if (e.status === "trial" && isOwner && s?.trial && s.trial.daysLeft <= 7)
    return {
      tone: s.trial.daysLeft <= 3 ? "warning" : "info",
      text: `Your free trial ends in ${days(s.trial.daysLeft)}. Choose a plan to carry on without a break.`,
      action: true,
    };
  return null;
}
const days = (n: number) => (n <= 0 ? "less than a day" : n === 1 ? "1 day" : `${n} days`);

const DATE = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
/** "23 Dec 2026", in India time. */
export const formatDate = (iso: string | null) => (iso ? DATE.format(new Date(iso)) : "");
