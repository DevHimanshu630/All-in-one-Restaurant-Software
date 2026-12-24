import { api } from "./api";
import type { Channel, FoodType } from "./menu";

export type OrderStatus = "open" | "confirmed" | "preparing" | "ready" | "served" | "completed" | "cancelled" | "merged";

export interface OrderItem {
  id: string;
  itemId: string;
  variantId: string | null;
  name: string;
  variantName: string | null;
  foodType: FoodType;
  modifiers: { groupName: string; name: string; pricePaise: number }[];
  unitPricePaise: number;
  quantity: number;
  note: string | null;
  status: "active" | "cancelled";
  cancelReason: string | null;
  sent: boolean;
  kotNumber: number | null;
  amountPaise: number;
}
export type KotStatus = "new" | "accepted" | "preparing" | "ready" | "served" | "cancelled";
export interface Kot {
  id: string;
  /** 1, 2, 3… within the order. */
  number: number;
  /** The ticket number of the day at the outlet, as the kitchen says it. */
  dayNumber: number;
  kind: "new" | "cancel";
  status: KotStatus;
  printCount: number;
  reason: string | null;
  createdAt: string;
  createdByName: string;
  items: { id: string; name: string; detail: string | null; note: string | null; quantity: number; cancelledQuantity: number; status: KotStatus; station: string | null }[];
}
export interface OrderEvent {
  type: string;
  at: string;
  byName: string;
  detail: Record<string, unknown>;
}
export interface OrderSummary {
  id: string;
  outletId: string;
  number: number;
  businessDate: string;
  orderType: Channel;
  /** The delivery app the order came from, with the app's own order number; null when staff took it. */
  source: { key: string; name: string; ref: string } | null;
  status: OrderStatus;
  priority: "normal" | "urgent";
  table: { id: string; name: string } | null;
  guests: number | null;
  waiter: { id: string; name: string } | null;
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  itemCount: number;
  unsentCount: number;
  totalPaise: number;
  bill: { id: string; status: string; invoiceNumber: string | null; totalPaise: number; duePaise: number } | null;
  createdAt: string;
  createdByName: string;
}
export interface Order extends OrderSummary {
  deliveryAddress: string | null;
  deliveryNotes: string | null;
  notes: string | null;
  items: OrderItem[];
  kots: Kot[];
  amounts: { grossPaise: number; serviceChargePaise: number; chargePaise: number; taxPaise: number; roundOffPaise: number; totalPaise: number };
  mergedInto: { id: string; number: number } | null;
  splitFrom: { id: string; number: number } | null;
  cancelReason: string | null;
  cancelledAt: string | null;
  cancelledByName: string | null;
  events: OrderEvent[];
}
export interface OrderItemInput {
  itemId: string;
  variantId?: string | null;
  modifiers?: { groupId: string; optionIds: string[] }[];
  quantity?: number;
  note?: string;
}
export interface OrderHeaderInput {
  tableId?: string | null;
  guests?: number | null;
  waiterId?: string | null;
  customerId?: string | null;
  customerName?: string;
  customerPhone?: string;
  deliveryAddress?: string;
  deliveryNotes?: string;
  notes?: string;
}
export interface DiningTable {
  id: string;
  outletId: string;
  name: string;
  area: string | null;
  seats: number;
  status: "active" | "inactive";
  orders: { id: string; number: number; status: OrderStatus; guests: number | null; createdAt: string }[];
}
export interface Customer {
  id: string;
  name: string;
  phone: string;
  address: string | null;
  /** For receipts by email; null when the customer has not given one. */
  email: string | null;
}

export const listLiveOrders = (outletId: string, signal?: AbortSignal) => api<OrderSummary[]>(`/outlets/${outletId}/orders`, { signal });
export const createOrder = (outletId: string, input: OrderHeaderInput & { orderType: Channel; items?: OrderItemInput[] }) =>
  api<Order>(`/outlets/${outletId}/orders`, { method: "POST", body: input });
export const getOrder = (id: string, signal?: AbortSignal) => api<Order>(`/orders/${id}`, { signal });
export const updateOrder = (id: string, input: OrderHeaderInput) => api<Order>(`/orders/${id}`, { method: "PATCH", body: input });
export const addOrderItems = (id: string, items: OrderItemInput[]) => api<Order>(`/orders/${id}/items`, { method: "POST", body: { items } });
export const updateOrderItem = (id: string, itemId: string, input: { quantity?: number; note?: string; reason?: string }) =>
  api<Order>(`/orders/${id}/items/${itemId}`, { method: "PATCH", body: input });
export const removeOrderItem = (id: string, itemId: string, reason?: string) => api<Order>(`/orders/${id}/items/${itemId}`, { method: "DELETE", body: { reason } });
export const sendOrder = (id: string) => api<Order>(`/orders/${id}/send`, { method: "POST" });
export const setOrderStatus = (id: string, status: OrderStatus) => api<Order>(`/orders/${id}/status`, { method: "POST", body: { status } });
export const setOrderPriority = (id: string, priority: "normal" | "urgent") => api<Order>(`/orders/${id}/priority`, { method: "POST", body: { priority } });
export const cancelOrder = (id: string, reason: string) => api<Order>(`/orders/${id}/cancel`, { method: "POST", body: { reason } });
export const transferOrder = (id: string, tableId: string) => api<Order>(`/orders/${id}/transfer`, { method: "POST", body: { tableId } });
export const mergeOrders = (id: string, sourceIds: string[]) => api<Order>(`/orders/${id}/merge`, { method: "POST", body: { sourceIds } });
/** Moves items to a new order and returns that new order. */
export const splitOrder = (id: string, items: { itemId: string; quantity: number }[]) => api<Order>(`/orders/${id}/split`, { method: "POST", body: { items } });
export interface OrderHistoryFilters {
  from?: string;
  to?: string;
  status?: OrderStatus;
  orderType?: Channel;
  staffId?: string;
  q?: string;
  page: number;
  pageSize?: number;
}
export const listOrderHistory = (outletId: string, filters: OrderHistoryFilters, signal?: AbortSignal) =>
  api<{ data: OrderSummary[]; meta: { page: number; pageSize: number; total: number; totalPages: number } }>(`/outlets/${outletId}/orders/history`, { signal, query: { ...filters, q: filters.q || undefined } });
export const billOrder = (id: string) => api<Order>(`/orders/${id}/bill`, { method: "POST" });
export interface OrderSetup {
  orderTypes: Channel[];
  waiters: { id: string; name: string }[];
  /** Print a paper ticket for the kitchen when an order is sent. */
  kotPrinting: boolean;
  kitchenPaper: "58mm" | "80mm" | "a4";
}
export const getOrderSetup = (outletId: string, signal?: AbortSignal) => api<OrderSetup>(`/outlets/${outletId}/orders/setup`, { signal });

export const listTables = (outletId: string, signal?: AbortSignal) => api<DiningTable[]>(`/outlets/${outletId}/tables`, { signal });
export const createTable = (outletId: string, input: { name: string; seats?: number; area?: string }) => api<DiningTable>(`/outlets/${outletId}/tables`, { method: "POST", body: input });
export const updateTable = (id: string, input: Partial<{ name: string; seats: number; area: string; status: "active" | "inactive" }>) =>
  api<DiningTable>(`/tables/${id}`, { method: "PATCH", body: input });

export const searchCustomers = (q: string, signal?: AbortSignal) => api<Customer[]>("/customers", { signal, query: { q } });
export const saveCustomer = (input: { name: string; phone: string; address?: string; email?: string }) => api<Customer>("/customers", { method: "POST", body: input });

export const STATUS_LABELS: Record<OrderStatus, string> = {
  open: "Not sent yet",
  confirmed: "In the kitchen",
  preparing: "Being prepared",
  ready: "Ready",
  served: "Served",
  completed: "Completed",
  cancelled: "Cancelled",
  merged: "Merged",
};
export const STATUS_TONES: Record<OrderStatus, "neutral" | "success" | "danger" | "warning"> = {
  open: "neutral",
  confirmed: "warning",
  preparing: "warning",
  ready: "success",
  served: "success",
  completed: "neutral",
  cancelled: "danger",
  merged: "neutral",
};
/** The words for an order's status. Food that leaves is "handed over" or "sent out", not "served". */
export function statusLabel(order: Pick<OrderSummary, "status" | "orderType">): string {
  if (order.status === "served" && order.orderType !== "dine_in") return order.orderType === "delivery" ? "Sent out" : "Handed over";
  return STATUS_LABELS[order.status];
}
export const LIVE: OrderStatus[] = ["open", "confirmed", "preparing", "ready", "served"];

/** The step a person can take next on an order, with the words for its button; nothing when there is none. */
export function nextStep(order: Pick<OrderSummary, "status" | "orderType" | "bill"> & { source?: OrderSummary["source"] }): { status: OrderStatus; label: string } | undefined {
  // An order from a delivery app was paid on the app.
  const paid = order.bill?.status === "paid" || Boolean(order.source);
  switch (order.status) {
    case "confirmed":
      return { status: "preparing", label: "Mark as being prepared" };
    case "preparing":
      return { status: "ready", label: "Mark as ready" };
    case "ready":
      if (order.orderType === "dine_in") return { status: "served", label: "Mark as served" };
      // Paid for: handing it over finishes the order. Not paid yet: it is handed over, and stays open until it is paid.
      return { status: paid ? "completed" : "served", label: order.orderType === "delivery" ? "Mark as sent out" : "Mark as handed over" };
    case "served":
      return paid ? { status: "completed", label: "Complete the order" } : undefined;
    default:
      return undefined;
  }
}

/** "#27". */
export const orderNumber = (order: Pick<OrderSummary, "number">) => `#${order.number}`;

/** Who or where an order is for, in a few words: "Table 4", "Meera", "Takeaway". */
export function orderPlace(order: Pick<OrderSummary, "orderType" | "table" | "customerName">): string {
  if (order.table) return /^\d+$/.test(order.table.name) ? `Table ${order.table.name}` : order.table.name;
  if (order.customerName) return order.customerName;
  return order.orderType === "dine_in" ? "No table" : order.orderType === "takeaway" ? "Takeaway" : "Delivery";
}

/** "12 min", "1 h 05 min": how long ago something started. */
export function elapsed(since: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

/** The size and add-ons of an item on one row. */
export function itemChoices(item: Pick<OrderItem, "variantName" | "modifiers">): string {
  return [item.variantName, item.modifiers.map((m) => m.name).join(", ")].filter(Boolean).join(" · ");
}

const n = (value: unknown) => (typeof value === "number" ? value : Number(value) || 0);
const s = (value: unknown) => (typeof value === "string" ? value : "");
const list = (value: unknown) =>
  Array.isArray(value)
    ? value
        .map((entry) => `${n((entry as { quantity?: unknown }).quantity)} × ${s((entry as { name?: unknown }).name)}`)
        .join(", ")
    : "";

/** One line of an order's timeline, in words. */
export function eventText(event: Pick<OrderEvent, "type" | "detail">): { title: string; detail?: string } {
  const d = event.detail;
  switch (event.type) {
    case "created":
      return { title: "Order taken", detail: s(d.table) ? `Table ${s(d.table)}` : undefined };
    case "items_added":
      return { title: "Items added", detail: list(d.items) };
    case "item_removed":
      return { title: "Item removed", detail: `${n(d.quantity)} × ${s(d.item)}` };
    case "item_cancelled":
      return { title: "Item cancelled after it was sent", detail: `${n(d.quantity)} × ${s(d.item)} · ${s(d.reason)}` };
    case "quantity_changed":
      return { title: "Quantity changed", detail: `${s(d.item)}: ${n(d.from)} → ${n(d.to)}` };
    case "sent_to_kitchen":
      return { title: `Sent to the kitchen · ticket ${n(d.ticket)}`, detail: list(d.items) };
    case "status_changed":
      return { title: `Status: ${STATUS_LABELS[s(d.to) as OrderStatus] ?? s(d.to)}`, detail: `Was: ${STATUS_LABELS[s(d.from) as OrderStatus] ?? s(d.from)}` };
    case "priority_changed":
      return { title: d.to === "urgent" ? "Marked urgent" : "Back to normal priority" };
    case "table_assigned":
    case "table_transferred":
      return { title: s(d.to) ? `Moved to table ${s(d.to)}` : "Taken off its table", detail: s(d.from) ? `From table ${s(d.from)}` : undefined };
    case "customer_linked":
      return { title: s(d.customer) ? `Customer: ${s(d.customer)}` : "Customer removed" };
    case "billed":
      return { title: "Bill made" };
    case "paid":
      return { title: "Bill paid", detail: s(d.bill) ? `Bill ${s(d.bill)}` : undefined };
    case "merged_in":
      return { title: `Order #${n(d.from)} merged into this one`, detail: list(d.items) };
    case "merged":
      return { title: `Merged into order #${n(d.into)}` };
    case "split":
      return { title: `Split: items moved to order #${n(d.to)}`, detail: list(d.items) };
    case "split_from":
      return { title: `Made by splitting order #${n(d.from)}`, detail: list(d.items) };
    case "cancelled":
      return { title: "Order cancelled", detail: s(d.reason) };
    case "kitchen_accepted":
      return { title: `Kitchen accepted ticket ${n(d.ticket)}`, detail: list(d.items) };
    case "kitchen_preparing":
      return { title: `Kitchen started ticket ${n(d.ticket)}`, detail: list(d.items) };
    case "kitchen_ready":
      return { title: `Ready in the kitchen · ticket ${n(d.ticket)}`, detail: list(d.items) };
    case "kitchen_reopen":
      return { title: `Not ready after all · ticket ${n(d.ticket)}`, detail: list(d.items) };
    case "kitchen_served":
      return { title: `Served · ticket ${n(d.ticket)}`, detail: list(d.items) };
    default:
      return { title: event.type };
  }
}
