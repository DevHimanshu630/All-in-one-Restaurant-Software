import { api } from "./api";
import type { Page } from "./bills";
import { env } from "./env";
import type { BaseUnit, Item } from "./inventory";
import { formatInr } from "./money";

type Active = "active" | "inactive";
type Query = Record<string, string | number | boolean | undefined>;
type Tone = "neutral" | "success" | "danger" | "warning";
const post = <T>(path: string, body?: unknown) => api<T>(path, { method: "POST", body: body ?? {} });
const at = (outletId: string) => `/outlets/${outletId}/purchasing`;

// --- Suppliers -------------------------------------------------------------------

export interface SupplierContact {
  id: string;
  name: string;
  role: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  isPrimary: boolean;
  receivesOrders: boolean;
}
export interface Supplier {
  id: string;
  name: string;
  code: string;
  gstin: string | null;
  pan: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  pinCode: string | null;
  paymentTermsDays: number | null;
  note: string | null;
  status: Active;
  createdAt: string;
  contacts: SupplierContact[];
  /** Purchases and purchase orders made with this supplier. */
  documents: number;
}
export interface SupplierInput {
  name: string;
  code?: string | null;
  gstin?: string | null;
  pan?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  state?: string | null;
  pinCode?: string | null;
  paymentTermsDays?: number | null;
  note?: string | null;
}
export interface ContactInput {
  name: string;
  role?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  isPrimary?: boolean;
  receivesOrders?: boolean;
}

export const listSuppliers = (query: { page?: number; pageSize?: number; search?: string; status?: Active; sort?: string }, signal?: AbortSignal) => api<Page<Supplier>>("/purchasing/suppliers", { signal, query });
/** Every supplier an order can be placed with, for a dropdown. */
export const listActiveSuppliers = (signal?: AbortSignal) => listSuppliers({ status: "active", pageSize: 100 }, signal).then((page) => page.data);
export const getSupplier = (id: string, signal?: AbortSignal) => api<Supplier>(`/purchasing/suppliers/${id}`, { signal });
export const createSupplier = (input: SupplierInput) => post<Supplier>("/purchasing/suppliers", input);
export const updateSupplier = (id: string, input: Partial<SupplierInput> & { status?: Active }) => api<Supplier>(`/purchasing/suppliers/${id}`, { method: "PATCH", body: input });
export const deleteSupplier = (id: string) => api<void>(`/purchasing/suppliers/${id}`, { method: "DELETE" });
export const addContact = (supplierId: string, input: ContactInput) => post<Supplier>(`/purchasing/suppliers/${supplierId}/contacts`, input);
export const updateContact = (supplierId: string, contactId: string, input: Partial<ContactInput>) => api<Supplier>(`/purchasing/suppliers/${supplierId}/contacts/${contactId}`, { method: "PATCH", body: input });
export const removeContact = (supplierId: string, contactId: string) => api<Supplier>(`/purchasing/suppliers/${supplierId}/contacts/${contactId}`, { method: "DELETE" });

// --- Purchase requests -----------------------------------------------------------

export type RequestStatus = "draft" | "submitted" | "approved" | "rejected" | "converted";
export interface RequestLine {
  id: string;
  itemId: string;
  itemName: string;
  baseUnit: BaseUnit;
  quantity: number;
  enteredQuantity: number;
  enteredUnit: string;
  note: string | null;
  /** Stock in hand at the outlet now, in the base unit. */
  inStock: number;
}
export interface PurchaseRequest {
  id: string;
  outletId: string;
  number: number;
  status: RequestStatus;
  neededOn: string | null;
  note: string | null;
  lineCount: number;
  createdAt: string;
  createdBy: string | null;
  createdById: string | null;
  submittedAt: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
  purchaseOrderId: string | null;
  purchaseOrderNumber: string | null;
  lines?: RequestLine[];
}
export interface Suggestion {
  itemId: string;
  itemName: string;
  baseUnit: BaseUnit;
  inStock: number;
  minLevel: number;
  quantity: number;
  unit: string;
}
export interface RequestInput {
  neededOn?: string | null;
  note?: string | null;
  lines: { itemId: string; quantity: number; unit: string; note?: string | null }[];
  submit?: boolean;
}

export const listRequests = (outletId: string, query: Query, signal?: AbortSignal) => api<Page<PurchaseRequest>>(`${at(outletId)}/requests`, { signal, query });
export const getSuggestions = (outletId: string, signal?: AbortSignal) => api<Suggestion[]>(`${at(outletId)}/requests/suggestions`, { signal });
export const createRequest = (outletId: string, input: RequestInput) => post<PurchaseRequest>(`${at(outletId)}/requests`, input);
export const getRequest = (id: string, signal?: AbortSignal) => api<PurchaseRequest>(`/purchasing/requests/${id}`, { signal });
export const updateRequest = (id: string, input: RequestInput) => api<PurchaseRequest>(`/purchasing/requests/${id}`, { method: "PUT", body: input });
export const submitRequest = (id: string) => post<PurchaseRequest>(`/purchasing/requests/${id}/submit`);
export const approveRequest = (id: string, note?: string) => post<PurchaseRequest>(`/purchasing/requests/${id}/approve`, { note: note || undefined });
export const rejectRequest = (id: string, note: string) => post<PurchaseRequest>(`/purchasing/requests/${id}/reject`, { note });
export const convertRequest = (id: string, supplierId: string) => post<PurchaseRequest>(`/purchasing/requests/${id}/convert`, { supplierId });

export const REQUEST_LABELS: Record<RequestStatus, string> = { draft: "Draft", submitted: "Waiting for a decision", approved: "Approved", rejected: "Rejected", converted: "Made into an order" };
export const REQUEST_TONES: Record<RequestStatus, Tone> = { draft: "neutral", submitted: "warning", approved: "success", rejected: "danger", converted: "success" };

// --- Purchase orders -------------------------------------------------------------

export type OrderStatus = "draft" | "pending" | "approved" | "rejected" | "sent" | "cancelled";
export interface SupplierSnapshot {
  name: string;
  code: string;
  gstin: string | null;
  addressLines: string[];
  paymentTermsDays: number | null;
  contactName: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
}
export interface OrderLine {
  id: string;
  itemId: string;
  itemName: string;
  baseUnit: BaseUnit;
  quantity: number;
  enteredQuantity: number;
  enteredUnit: string;
  /** What to send back as `unit` when the order is edited. */
  unit: string;
  pricePaise: number;
  amountPaise: number;
  gstRate: number;
  taxPaise: number;
}
export interface OrderEvent {
  type: string;
  at: string;
  by: string | null;
  detail: Record<string, unknown>;
}
export interface PurchaseOrder {
  id: string;
  outletId: string;
  number: string;
  status: OrderStatus;
  supplierId: string;
  supplier: SupplierSnapshot;
  expectedOn: string | null;
  note: string | null;
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  lineCount: number;
  createdAt: string;
  createdBy: string | null;
  submittedAt: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
  sentAt: string | null;
  sentTo: string | null;
  cancelReason: string | null;
  canDecide: boolean;
  decideProblem: string | null;
  requisitionNumber: number | null;
  lines?: OrderLine[];
  history?: OrderEvent[];
}
export interface OrderInput {
  supplierId: string;
  expectedOn?: string | null;
  note?: string | null;
  lines: { itemId: string; quantity: number; unit: string; pricePaise: number; gstRate: number }[];
  submit?: boolean;
}

export const listOrders = (outletId: string, query: Query, signal?: AbortSignal) => api<Page<PurchaseOrder> & { awaiting: number }>(`${at(outletId)}/orders`, { signal, query });
export const getLastPrice = (outletId: string, itemId: string, unit: string, signal?: AbortSignal) => api<{ pricePaise: number }>(`${at(outletId)}/orders/last-price`, { signal, query: { itemId, unit } });
export const createOrder = (outletId: string, input: OrderInput) => post<PurchaseOrder>(`${at(outletId)}/orders`, input);
export const getOrder = (id: string, signal?: AbortSignal) => api<PurchaseOrder>(`/purchasing/orders/${id}`, { signal });
export const updateOrder = (id: string, input: OrderInput) => api<PurchaseOrder>(`/purchasing/orders/${id}`, { method: "PUT", body: input });
export const submitOrder = (id: string) => post<PurchaseOrder>(`/purchasing/orders/${id}/submit`);
export const approveOrder = (id: string, note?: string) => post<PurchaseOrder>(`/purchasing/orders/${id}/approve`, { note: note || undefined });
export const rejectOrder = (id: string, note: string) => post<PurchaseOrder>(`/purchasing/orders/${id}/reject`, { note });
export const reopenOrder = (id: string) => post<PurchaseOrder>(`/purchasing/orders/${id}/reopen`);
export const cancelOrder = (id: string, reason: string) => post<PurchaseOrder>(`/purchasing/orders/${id}/cancel`, { reason });
export const sendOrder = (id: string, input: { channel: "email"; email?: string } | { channel: "other"; how?: string }) => post<PurchaseOrder>(`/purchasing/orders/${id}/send`, input);
/** Where the browser opens the order as a PDF. The sign-in cookie goes with it. */
export const orderPdfUrl = (id: string) => `${env.NEXT_PUBLIC_API_URL}/api/v1/purchasing/orders/${id}/pdf`;

export const ORDER_LABELS: Record<OrderStatus, string> = { draft: "Draft", pending: "Waiting for approval", approved: "Approved", rejected: "Rejected", sent: "Sent", cancelled: "Cancelled" };
export const ORDER_TONES: Record<OrderStatus, Tone> = { draft: "neutral", pending: "warning", approved: "success", rejected: "danger", sent: "success", cancelled: "danger" };

const EVENT_LABELS: Record<string, string> = {
  created: "Created",
  edited: "Changed",
  submitted: "Sent for approval",
  approved: "Approved",
  rejected: "Rejected",
  reopened: "Taken back to draft",
  sent: "Sent to the supplier",
  send_failed: "Email could not be sent",
  cancelled: "Cancelled",
};
const text = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined);

/** One step of an order's history as a heading and, when there is one, what was said. */
export function eventText(event: Pick<OrderEvent, "type" | "detail">): { label: string; detail?: string } {
  const label = EVENT_LABELS[event.type] ?? event.type;
  const to = text(event.detail.to);
  if (event.type === "sent") return { label, detail: to ? (event.detail.channel === "email" ? `By email to ${to}` : to) : undefined };
  if (event.type === "send_failed") return { label, detail: to ? `To ${to}` : undefined };
  return { label, detail: text(event.detail.note) ?? text(event.detail.reason) };
}

/** Payment terms as people say them. */
export function termsText(days: number | null): string {
  if (days === null) return "Not set";
  if (days === 0) return "Payment on delivery";
  return `${days} day${days === 1 ? "" : "s"} to pay`;
}

/** A phone number as wa.me wants it: digits only, with the country code. */
export function whatsappDigits(phone: string | null | undefined): string | undefined {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  return digits.length >= 11 ? digits : undefined;
}

/** A link that opens WhatsApp with a short message about the order, or nothing without a number. */
export function whatsappLink(order: Pick<PurchaseOrder, "number" | "totalPaise" | "expectedOn" | "supplier">, buyer: string, dateText: (date: string) => string): string | undefined {
  const digits = whatsappDigits(order.supplier.whatsapp ?? order.supplier.phone);
  if (!digits) return undefined;
  const message = [`Purchase order ${order.number} from ${buyer}.`, `Total ${formatInr(order.totalPaise)}.`, order.expectedOn ? `Please deliver by ${dateText(order.expectedOn)}.` : undefined, "The order document follows."].filter(Boolean).join(" ");
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

/**
 * The unit of an item that a saved line was entered in. A saved line carries
 * the unit as people read it ("kg", "L", a pack's name) or a pack's id.
 */
export function unitOf(item: Pick<Item, "units">, saved: string): string | undefined {
  const wanted = saved.trim().toLowerCase();
  return item.units.find((unit) => unit.value.toLowerCase() === wanted || unit.label.toLowerCase() === wanted)?.value;
}

/** The supplier's GSTIN, or that it has none. */
export const gstinText = (gstin: string | null) => gstin ?? "Unregistered";
