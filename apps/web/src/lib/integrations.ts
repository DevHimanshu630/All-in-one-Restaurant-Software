import { api } from "./api";
import type { Page } from "./staff";

// The outside services a restaurant connects (payments, SMS, WhatsApp, delivery apps),
// what went to and came from them, and how delivery-app items match the menu.

export interface ProviderField {
  key: string;
  label: string;
  /** A secret is typed once and never shown again, only its last four characters. */
  secret: boolean;
  hint?: string;
  optional?: boolean;
}

export interface Connection {
  id: string;
  provider: string;
  outletId: string | null;
  status: "active" | "disabled";
  /** Plain settings, as saved. */
  settings: Record<string, string>;
  /** For each secret, a mask ending in its last four characters. */
  hints: Record<string, string>;
  updatedAt: string;
}

export interface Provider {
  key: string;
  name: string;
  about: string;
  /** True when each outlet has its own keys. */
  perOutlet: boolean;
  /** False while we wait for the partner: listed, but cannot be connected yet. */
  available: boolean;
  fields: ProviderField[];
  connections: Connection[];
}

export type MessageStatus = "queued" | "succeeded" | "failed" | "gave_up" | "blocked" | "ignored";

export interface Message {
  id: string;
  provider: string;
  providerName: string;
  direction: "in" | "out";
  kind: string;
  status: MessageStatus;
  summary: string | null;
  error: string | null;
  attempts: number;
  nextAttemptAt: string | null;
  createdAt: string;
  finishedAt: string | null;
  canRetry: boolean;
}

export interface ServiceAlert {
  id: string;
  provider: string;
  providerName: string;
  failures: number;
  lastError: string | null;
  openedAt: string;
}

export interface ItemLink {
  id: string;
  platform: string;
  platformName: string;
  platformItemId: string;
  /** The item's name at the delivery app. */
  name: string;
  itemId: string | null;
  itemName: string | null;
}

export type DemoOrderResult = "created" | "updated" | "cancelled" | "duplicate" | "unknown" | "bad_signature";

export const DEMO_DELIVERY = "demo_delivery";

export const listProviders = (signal?: AbortSignal) => api<{ data: Provider[] }>("/integrations/providers", { signal }).then((r) => r.data);

export const saveConnection = (input: { provider: string; outletId: string | null; values: Record<string, string> }) =>
  api<Connection>("/integrations/credentials", { method: "PUT", body: input });

export const switchConnection = (id: string, on: boolean) => api<Connection>(`/integrations/credentials/${id}/${on ? "enable" : "disable"}`, { method: "POST" });

export const removeConnection = (id: string) => api<void>(`/integrations/credentials/${id}`, { method: "DELETE" });

export const listMessages = (query: { page: number; provider?: string; status?: string; from?: string; to?: string }, signal?: AbortSignal) =>
  api<Page<Message>>("/integrations/messages", {
    signal,
    query: { page: query.page, pageSize: 25, provider: query.provider || undefined, status: query.status || undefined, from: query.from || undefined, to: query.to || undefined },
  });

export const retryMessage = (id: string) => api<Message>(`/integrations/messages/${id}/retry`, { method: "POST" });

export const listAlerts = (signal?: AbortSignal) => api<{ data: ServiceAlert[] }>("/integrations/alerts", { signal }).then((r) => r.data);

// Delivery apps
export const listItemLinks = (signal?: AbortSignal) => api<{ data: ItemLink[] }>("/delivery/item-links", { signal }).then((r) => r.data);

export const setItemLink = (id: string, itemId: string | null) => api<ItemLink>(`/delivery/item-links/${id}`, { method: "PUT", body: { itemId } });

export const sendDemoOrder = (outletId: string) =>
  api<{ platformOrderId: string; result: DemoOrderResult }>(`/outlets/${outletId}/delivery-orders/demo`, { method: "POST" });

// ── Words ───────────────────────────────────────────────────────────────────

type Tone = "neutral" | "success" | "danger" | "warning";

/** The services whose messages can be filtered, for people who may not see the list of connections. */
export const SERVICE_NAMES: { key: string; name: string }[] = [
  { key: "email", name: "Email" },
  { key: "payment_gateway", name: "Payment gateway" },
  { key: "sms", name: "SMS" },
  { key: "whatsapp", name: "WhatsApp Business" },
  { key: DEMO_DELIVERY, name: "Demo delivery app" },
];

export const MESSAGE_STATUS_WORDS: Record<MessageStatus, { label: string; tone: Tone }> = {
  queued: { label: "Waiting", tone: "neutral" },
  succeeded: { label: "Done", tone: "success" },
  failed: { label: "Failed, trying again", tone: "warning" },
  gave_up: { label: "Failed", tone: "danger" },
  blocked: { label: "Not sent", tone: "neutral" },
  ignored: { label: "Ignored", tone: "neutral" },
};

/** Where one service stands: connected, switched off, or not set up. */
export function providerState(provider: Pick<Provider, "available" | "connections">): { label: string; tone: Tone } {
  if (!provider.available) return { label: "Waiting for partner access", tone: "neutral" };
  if (provider.connections.some((c) => c.status === "active")) return { label: "Connected", tone: "success" };
  if (provider.connections.length > 0) return { label: "Switched off", tone: "warning" };
  return { label: "Not connected", tone: "neutral" };
}

const KIND_WORDS: Record<string, string> = {
  order_confirmation: "Order confirmation",
  order_ready: "Order ready",
  payment_receipt: "Payment receipt",
  test: "Test message",
  "delivery.status": "Order update to the delivery app",
  "delivery.message": "Message from the delivery app",
};

/** What a message was, in plain words: its own line when it has one, otherwise its kind. */
export function messageTitle(message: Pick<Message, "summary" | "kind">): string {
  if (message.summary?.trim()) return message.summary.trim();
  const known = KIND_WORDS[message.kind];
  if (known) return known;
  const words = message.kind.replace(/[._-]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "Message";
}

/** The values to send when saving keys: trimmed, and an empty secret left out so the stored one is kept. */
export function connectionValues(fields: ProviderField[], typed: Record<string, string>): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of fields) {
    const value = (typed[field.key] ?? "").trim();
    if (value || !field.secret) values[field.key] = value;
  }
  return values;
}

/** What is missing before the keys can be saved. When replacing, a secret may stay empty: the stored one is kept. */
export function connectionProblems(fields: ProviderField[], typed: Record<string, string>, existing?: Pick<Connection, "hints">): Record<string, string> {
  const problems: Record<string, string> = {};
  for (const field of fields) {
    if (field.optional || (typed[field.key] ?? "").trim()) continue;
    if (field.secret && existing?.hints[field.key]) continue;
    problems[field.key] = `Enter the ${field.label.toLowerCase()}.`;
  }
  return problems;
}

/** What happened to a test order, for the person who sent it. */
export function demoOrderResult(result: DemoOrderResult, orderId: string): { ok: boolean; message: string } {
  if (result === "created") return { ok: true, message: `Test order ${orderId} arrived and went to the kitchen. Find it under Orders.` };
  if (result === "duplicate" || result === "updated") return { ok: true, message: `Test order ${orderId} was already received.` };
  return { ok: false, message: "The test order was not accepted. Replace the keys of the demo delivery app and try again." };
}

const DATE_TIME = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
/** "23 Dec, 4:05 pm", in India time. */
export const formatDateTime = (iso: string) => DATE_TIME.format(new Date(iso));
