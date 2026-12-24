import { api } from "./api";

export type OnlinePaymentStatus = "pending" | "succeeded" | "failed" | "cancelled" | "expired";

export interface OnlineRefund {
  id: string;
  amountPaise: number;
  reason: string;
  status: "pending" | "succeeded" | "failed";
  failureReason: string | null;
  createdAt: string;
  finishedAt: string | null;
  createdByName: string;
}

/** One try at paying a bill online: the link the customer opens, and what became of it. */
export interface OnlinePayment {
  id: string;
  billId: string;
  status: OnlinePaymentStatus;
  amountPaise: number;
  method: string | null;
  failureReason: string | null;
  /** True when a person has to look at it, for example money that arrived for a bill already paid. */
  needsReview: boolean;
  reviewNote: string | null;
  /** The link the customer opens to pay. */
  payUrl: string;
  expiresAt: string;
  createdAt: string;
  finishedAt: string | null;
  createdByName: string;
  /** Money sent back, or on its way back. */
  refundedPaise: number;
  refundablePaise: number;
  refunds: OnlineRefund[];
}

export interface OnlineAvailability {
  available: boolean;
  /** Why not, in plain words. */
  reason: string | null;
  /** True when the stand-in gateway is in use and no money moves. */
  pretend: boolean;
}

/** What the customer's pay page shows. Nothing here is secret. */
export interface PayPage {
  status: OnlinePaymentStatus;
  amountPaise: number;
  restaurantName: string;
  outletName: string;
  billNumber: string | null;
  failureReason: string | null;
  expiresAt: string;
  paidAt: string | null;
  canRetry: boolean;
  checkout: { gateway: string; keyId: string; orderId: string; amountPaise: number } | null;
  pretend: boolean;
}

export const getOnlineAvailability = (signal?: AbortSignal) => api<OnlineAvailability>("/online-payments/availability", { signal });
/** Starts a payment for what the bill still owes. A bill has one open link at a time: asking again returns it. */
export const startOnlinePayment = (billId: string, idempotencyKey: string) => api<OnlinePayment>(`/bills/${billId}/online-payments`, { method: "POST", body: { idempotencyKey } });
export const listOnlinePayments = (billId: string, signal?: AbortSignal) => api<{ data: OnlinePayment[] }>(`/bills/${billId}/online-payments`, { signal }).then((page) => page.data);
/** Asks the gateway where a payment, or a refund of it, stands. */
export const checkOnlinePayment = (id: string) => api<OnlinePayment>(`/online-payments/${id}/check`, { method: "POST" });
/** Closes an open link. If the money was already taken, the payment comes back as paid instead. */
export const cancelOnlinePayment = (id: string) => api<OnlinePayment>(`/online-payments/${id}/cancel`, { method: "POST" });
export const refundOnlinePayment = (id: string, input: { idempotencyKey: string; amountPaise?: number; reason: string }) => api<OnlinePayment>(`/online-payments/${id}/refunds`, { method: "POST", body: input });

// The customer's side: no sign-in, the link itself is the key.
export const getPayPage = (token: string, signal?: AbortSignal) => api<PayPage>(`/pay/${token}`, { signal });
export const retryPayPage = (token: string) => api<{ token: string }>(`/pay/${token}/retry`, { method: "POST" });
export const cancelPayPage = (token: string) => api<PayPage>(`/pay/${token}/cancel`, { method: "POST" });
/** Only with the stand-in gateway: plays the customer paying, or the payment failing. */
export const pretendPayPage = (token: string, outcome: "succeeded" | "failed") => api<PayPage>(`/pay/${token}/pretend`, { method: "POST", body: { outcome } });

/** What a payment link looks like; anything else is not sent to the server. */
export const isPayToken = (token: string | null | undefined): token is string => typeof token === "string" && /^[A-Za-z0-9_-]{20,64}$/.test(token);

type Tone = "neutral" | "success" | "danger" | "warning";
const STATUS_WORDS: Record<OnlinePaymentStatus, { label: string; tone: Tone }> = {
  pending: { label: "Waiting for payment", tone: "warning" },
  succeeded: { label: "Paid", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  expired: { label: "Expired", tone: "neutral" },
};
/** "Waiting for payment", "Paid", "Failed"...: where an online payment stands, with the colour to show it in. */
export const onlineStatus = (status: OnlinePaymentStatus) => STATUS_WORDS[status];

const REFUND_WORDS: Record<OnlineRefund["status"], { label: string; tone: Tone }> = {
  pending: { label: "On its way back", tone: "warning" },
  succeeded: { label: "Refunded", tone: "success" },
  failed: { label: "Refund failed", tone: "danger" },
};
export const onlineRefundStatus = (status: OnlineRefund["status"]) => REFUND_WORDS[status];

/** Milliseconds until a link stops working; never below zero. */
export const msLeft = (expiresAt: string, now: number) => Math.max(0, new Date(expiresAt).getTime() - now);

/** 754000 → "12:34": the time left on a link, in minutes and seconds. */
export function countdownText(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** True while the customer can still pay at the link: it is open and its time has not run out. */
export const isOpenLink = (payment: Pick<OnlinePayment, "status" | "expiresAt">, now: number) => payment.status === "pending" && msLeft(payment.expiresAt, now) > 0;

/** The tries that did not become a payment: still open, failed, cancelled or run out of time. Newest first, as the server sends them. */
export const onlineAttempts = <T extends Pick<OnlinePayment, "status">>(payments: T[]) => payments.filter((payment) => payment.status !== "succeeded");

/** The payments that need a person to look at them. */
export const onlineReviews = <T extends Pick<OnlinePayment, "needsReview">>(payments: T[]) => payments.filter((payment) => payment.needsReview);

/** The online payments money can still be sent back on. */
export const refundableOnline = <T extends Pick<OnlinePayment, "status" | "refundablePaise">>(payments: T[]) => payments.filter((payment) => payment.status === "succeeded" && payment.refundablePaise > 0);

/** Refunds the gateway has not confirmed: still on their way, or declined. Confirmed ones are on the bill itself. */
export function openOnlineRefunds<T extends Pick<OnlinePayment, "id" | "refunds">>(payments: T[]): (OnlineRefund & { paymentId: string })[] {
  return payments.flatMap((payment) => payment.refunds.filter((refund) => refund.status !== "succeeded").map((refund) => ({ ...refund, paymentId: payment.id })));
}

/** True when something is still waiting on the gateway, so the screen should keep asking. */
export const hasOpenOnline = <T extends Pick<OnlinePayment, "status" | "refunds">>(payments: T[]) => payments.some((payment) => payment.status === "pending" || payment.refunds.some((refund) => refund.status === "pending"));
