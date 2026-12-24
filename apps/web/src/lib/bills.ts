import { api } from "./api";
import type { Channel, FoodType } from "./menu";
import { formatInr } from "./money";
import type { OutletMenuItem } from "./outlet-menu";

export type DiscountType = "percent" | "amount";
/** `value`: hundredths of a percent for `percent` (1000 is 10%), paise for `amount`. */
export interface Discount {
  type: DiscountType;
  value: number;
  reason: string | null;
}
export interface DiscountInput {
  type: DiscountType;
  value: number;
  reason: string;
}

export interface BillLine {
  id: string;
  itemId: string;
  variantId: string | null;
  name: string;
  variantName: string | null;
  code: string | null;
  hsnCode: string | null;
  foodType: FoodType;
  modifiers: { groupName: string; name: string; pricePaise: number }[];
  unitPricePaise: number;
  quantity: number;
  taxRateBps: number;
  discount: Discount | null;
  status: "active" | "void";
  voidReason: string | null;
  sentToKitchen: boolean;
  grossPaise: number;
  itemDiscountPaise: number;
  totalPaise: number;
}

export type BillStatus = "draft" | "finalised" | "partially_paid" | "paid" | "cancelled";

export interface Bill {
  id: string;
  outletId: string;
  status: BillStatus;
  orderType: Channel;
  tableLabel: string | null;
  customerName: string | null;
  customerPhone: string | null;
  customerGstin: string | null;
  notes: string | null;
  lines: BillLine[];
  discount: Discount | null;
  serviceCharge: { rateBps: number; removed: boolean; removedReason: string | null };
  /** A fixed charge of the outlet: packaging for takeaway, delivery for delivery. */
  charge: { label: string; amountPaise: number; taxRateBps: number } | null;
  pricesIncludeTax: boolean;
  chargeTax: boolean;
  amounts: {
    grossPaise: number;
    itemDiscountPaise: number;
    billDiscountPaise: number;
    serviceChargePaise: number;
    chargePaise: number;
    taxablePaise: number;
    cgstPaise: number;
    sgstPaise: number;
    roundOffPaise: number;
    totalPaise: number;
    paidPaise: number;
    duePaise: number;
    refundedPaise: number;
  };
  taxGroups: { rateBps: number; taxablePaise: number; cgstPaise: number; sgstPaise: number }[];
  invoiceNumber: string | null;
  /** The order this bill was made from; its items are changed on the order. */
  order: { id: string; number: number } | null;
  documentType: "tax_invoice" | "bill_of_supply" | "bill" | null;
  seller: Seller | null;
  businessDate: string | null;
  issuedAt: string | null;
  issuedByName: string | null;
  payments: Payment[];
  refunds: Refund[];
  /** What can still be refunded, by the way it was paid. */
  refundable: Record<ReceivedMethod, number>;
  printCount: number;
  events: BillEvent[];
  cancelReason: string | null;
  cancelledAt: string | null;
  cancelledByName: string | null;
  createdAt: string;
  createdByName: string;
}

/** What a cashier records at the counter. */
export type PaymentMethod = "cash" | "card" | "upi";
/** How money on a bill was received: at the counter, or by the customer paying online through a payment link. Nobody records "online" by hand. */
export type ReceivedMethod = PaymentMethod | "online";
export interface Payment {
  id: string;
  method: ReceivedMethod;
  amountPaise: number;
  tenderedPaise: number | null;
  changePaise: number;
  reference: string | null;
  cardLast4: string | null;
  createdAt: string;
  createdByName: string;
}
/** The seller's details as printed on an issued bill. */
export interface Seller {
  restaurantName: string;
  legalName: string | null;
  outletName: string;
  addressLines: string[];
  stateCode: string | null;
  phone: string | null;
  gstin: string | null;
  fssaiNumber: string | null;
  header: string;
  footer: string;
}
export interface Refund {
  id: string;
  method: ReceivedMethod;
  amountPaise: number;
  reason: string;
  items: { name: string; quantity: number }[];
  createdAt: string;
  createdByName: string;
}
export interface BillEvent {
  type: "created" | "issued" | "payment" | "refund" | "printed" | "cancelled";
  at: string;
  byName: string;
  detail: string | null;
  amountPaise: number | null;
}
export interface RefundInput {
  idempotencyKey: string;
  method: PaymentMethod;
  amountPaise?: number;
  items?: { lineId: string; quantity: number }[];
  reason: string;
}
export interface BillHistoryRow extends BillSummary {
  paidPaise: number;
  refundedPaise: number;
  at: string;
  cashierName: string;
  methods: ReceivedMethod[];
  cancelReason: string | null;
}
export type HistoryStatus = "draft" | "unpaid" | "part_paid" | "paid" | "refunded" | "cancelled";
export interface HistoryFilters {
  from?: string;
  to?: string;
  status?: HistoryStatus;
  method?: ReceivedMethod;
  cashierId?: string;
  q?: string;
  page: number;
  pageSize?: number;
}
export interface Page<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

export interface PaymentInput {
  idempotencyKey: string;
  method: PaymentMethod;
  amountPaise?: number;
  tenderedPaise?: number;
  reference?: string;
  cardLast4?: string;
}

export interface BillSummary {
  id: string;
  status: BillStatus;
  orderType: Channel;
  tableLabel: string | null;
  customerName: string | null;
  invoiceNumber: string | null;
  itemCount: number;
  totalPaise: number;
  duePaise: number;
  createdAt: string;
  createdByName: string;
}

export interface BillingSetup {
  orderTypes: Channel[];
  serviceChargeBps: number;
  serviceChargeOrderTypes: Channel[];
  pricesIncludeTax: boolean;
  chargeTax: boolean;
  /** The most this person may discount a bill by; null for no limit. */
  discountLimitBps: number | null;
  paymentMethods: PaymentMethod[];
  /** The paper of the outlet's default receipt printer; 80 mm when none is set up. */
  receiptPaper: "58mm" | "80mm" | "a4";
  printAfterPayment: boolean;
}

export interface CustomerInput {
  customerName: string;
  customerPhone: string;
  customerGstin: string;
  notes: string;
}

export const getBillingSetup = (outletId: string, signal?: AbortSignal) => api<BillingSetup>(`/outlets/${outletId}/bills/setup`, { signal });
export const listOpenBills = (outletId: string, signal?: AbortSignal) => api<BillSummary[]>(`/outlets/${outletId}/bills`, { signal });
export const createBill = (outletId: string, input: { orderType: Channel; tableLabel?: string }) =>
  api<Bill>(`/outlets/${outletId}/bills`, { method: "POST", body: input });
export const getBill = (id: string, signal?: AbortSignal) => api<Bill>(`/bills/${id}`, { signal });
export const updateBill = (id: string, input: Partial<CustomerInput & { orderType: Channel; tableLabel: string }>) =>
  api<Bill>(`/bills/${id}`, { method: "PATCH", body: input });
export const addBillLine = (id: string, input: { itemId: string; variantId?: string | null; modifiers?: { groupId: string; optionIds: string[] }[]; quantity?: number }) =>
  api<Bill>(`/bills/${id}/lines`, { method: "POST", body: input });
export const updateBillLine = (id: string, lineId: string, input: { quantity?: number; discount?: DiscountInput | null; reason?: string }) =>
  api<Bill>(`/bills/${id}/lines/${lineId}`, { method: "PATCH", body: input });
export const removeBillLine = (id: string, lineId: string, reason?: string) =>
  api<Bill>(`/bills/${id}/lines/${lineId}`, { method: "DELETE", body: { reason } });
export const setBillDiscount = (id: string, discount: DiscountInput | null) =>
  discount ? api<Bill>(`/bills/${id}/discount`, { method: "PUT", body: discount }) : api<Bill>(`/bills/${id}/discount`, { method: "DELETE" });
export const setBillServiceCharge = (id: string, apply: boolean, reason?: string) =>
  api<Bill>(`/bills/${id}/service-charge`, { method: "PUT", body: { apply, reason } });
export const cancelBill = (id: string, reason: string) => api<Bill>(`/bills/${id}/cancel`, { method: "POST", body: { reason } });

export const finaliseBill = (id: string) => api<Bill>(`/bills/${id}/finalise`, { method: "POST" });
export const payBill = (id: string, input: PaymentInput) => api<Bill>(`/bills/${id}/payments`, { method: "POST", body: input });

/** Tells the server a bill is being printed. Every print after the first comes back as a duplicate. */
export const recordPrint = (id: string) => api<{ duplicate: boolean; copy: number; bill: Bill }>(`/bills/${id}/prints`, { method: "POST" });
export const refundBill = (id: string, input: RefundInput) => api<Bill>(`/bills/${id}/refunds`, { method: "POST", body: input });
export const listBillHistory = (outletId: string, filters: HistoryFilters, signal?: AbortSignal) =>
  api<Page<BillHistoryRow>>(`/outlets/${outletId}/bills/history`, { signal, query: { ...filters, q: filters.q || undefined } });
export const listCashiers = (outletId: string, signal?: AbortSignal) => api<{ id: string; name: string }[]>(`/outlets/${outletId}/bills/cashiers`, { signal });

/** How a bill stands, in a word or two, with the colour to show it in. */
export function billState(bill: { status: BillStatus; paidPaise: number; refundedPaise: number }): { label: string; tone: "neutral" | "success" | "danger" | "warning" } {
  if (bill.status === "cancelled") return { label: "Cancelled", tone: "danger" };
  if (bill.refundedPaise > 0) return { label: bill.refundedPaise >= bill.paidPaise ? "Refunded" : "Part refunded", tone: "warning" };
  if (bill.status === "paid") return { label: "Paid", tone: "success" };
  if (bill.status === "partially_paid") return { label: "Part paid", tone: "warning" };
  if (bill.status === "finalised") return { label: "Unpaid", tone: "danger" };
  return { label: "Open", tone: "neutral" };
}

/** The share of a line, GST included, for some of its units: what a refund by items comes to. */
export function lineShare(line: Pick<BillLine, "quantity"> & { totalPaise: number }, quantity: number): number {
  return Math.floor((line.totalPaise * quantity + Math.floor(line.quantity / 2)) / line.quantity);
}

const IST_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });
/** Today's date in India as `YYYY-MM-DD`, moved by a number of days. */
export function istDate(offsetDays = 0, now = new Date()): string {
  return IST_DAY.format(new Date(now.getTime() + offsetDays * 86_400_000));
}

export const DOCUMENT_TITLES = { tax_invoice: "Tax invoice", bill_of_supply: "Bill of supply", bill: "Bill" } as const;

const BILL_TIME = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
/** "18 Dec 2026, 10:42 am": the date and time printed on a bill. */
export const billTime = (iso: string) => BILL_TIME.format(new Date(iso)).replace("AM", "am").replace("PM", "pm");

const EVENT_WORDS: Record<BillEvent["type"], string> = { created: "Bill started", issued: "Bill issued", payment: "Payment received", refund: "Refund given", printed: "Printed", cancelled: "Cancelled" };
/** "Payment received", "Bill issued"...: what a timeline entry is called. */
export const eventTitle = (event: Pick<BillEvent, "type">) => EVENT_WORDS[event.type];

export const METHOD_LABELS: Record<ReceivedMethod, string> = { cash: "Cash", upi: "UPI", card: "Card", online: "Online" };
/** Every way money can have been received, in the order it is listed. */
export const RECEIVED_METHODS: ReceivedMethod[] = ["cash", "upi", "card", "online"];
/** "cash", "UPI", "card", "online": a method inside a sentence. */
export const methodWord = (method: ReceivedMethod) => (method === "upi" ? "UPI" : METHOD_LABELS[method].toLowerCase());

/** "Cash", "UPI · 434512345678", "Card · A1B2C3 · ending 4242". */
export function paymentText(payment: Pick<Payment, "method" | "reference" | "cardLast4">): string {
  return [METHOD_LABELS[payment.method], payment.reference, payment.cardLast4 ? `ending ${payment.cardLast4}` : null].filter(Boolean).join(" · ");
}

/** What a cashier is likely to be handed for an amount: the exact sum, then the next round notes. */
export function cashSuggestions(duePaise: number): number[] {
  const steps = [1000, 5000, 10000, 20000, 50000, 200000];
  const ups = steps.map((step) => Math.ceil(duePaise / step) * step).filter((amount) => amount > duePaise);
  return [duePaise, ...new Set(ups)].slice(0, 4);
}

/** "Unpaid", "Part paid", "Paid"...: the state of a bill in a word or two. */
export const STATUS_LABELS: Record<BillStatus, string> = { draft: "Open", finalised: "Unpaid", partially_paid: "Part paid", paid: "Paid", cancelled: "Cancelled" };

/** "12.5" → 1250 for a percentage, "49.50" → 4950 paise for an amount; undefined when it is not a usable number. */
export function parseDiscountValue(type: DiscountType, text: string): number | undefined {
  const clean = text.trim().replace(/^₹/, "").replace(/%$/, "").replaceAll(",", "").trim();
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(clean)) return undefined;
  const [whole, fraction = ""] = clean.split(".");
  const value = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (value < 1) return undefined;
  if (type === "percent" && value > 10000) return undefined;
  return value;
}

/** 1000 → "10", 1250 → "12.5": a stored percentage or amount as the text to edit. */
export function discountValueText(value: number): string {
  const fraction = value % 100;
  const whole = Math.floor(value / 100);
  return fraction === 0 ? String(whole) : `${whole}.${String(fraction).padStart(2, "0").replace(/0$/, "")}`;
}

/** "10% off" or "₹50 off". */
export function discountText(discount: Pick<Discount, "type" | "value">): string {
  return discount.type === "percent" ? `${discountValueText(discount.value)}% off` : `${formatInr(discount.value, { trim: true })} off`;
}

/** 500 → "5%", 250 → "2.5%". */
export const rateText = (bps: number) => `${discountValueText(bps)}%`;

const ORDER_WORDS: Record<Channel, string> = { dine_in: "Dine-in", takeaway: "Takeaway", delivery: "Delivery" };

/** What a bill is called in the list of open bills: its table, its customer, or its order type. */
export function billTitle(bill: Pick<BillSummary, "orderType" | "tableLabel" | "customerName">): string {
  if (bill.tableLabel) return /^\d+$/.test(bill.tableLabel) ? `Table ${bill.tableLabel}` : bill.tableLabel;
  return bill.customerName ?? ORDER_WORDS[bill.orderType];
}

/** The size and add-ons of a line on one row: "Full · Naan, Extra cheese". */
export function lineChoices(line: Pick<BillLine, "variantName" | "modifiers">): string {
  return [line.variantName, line.modifiers.map((m) => m.name).join(", ")].filter(Boolean).join(" · ");
}

/** Units on the bill, voided lines left out. */
export const unitsOn = (bill: Pick<Bill, "lines">) => bill.lines.reduce((sum, line) => sum + (line.status === "active" ? line.quantity : 0), 0);

/** True when the item must be asked about before it can be added: it has sizes or add-ons. */
export const needsChoices = (item: Pick<OutletMenuItem, "variants" | "modifierGroups">) => item.variants.length > 0 || (item.modifierGroups ?? []).some((g) => g.options.length > 0);

/** The lowest price an item can be sold at, and whether it can cost more. */
export function priceLabel(item: Pick<OutletMenuItem, "pricePaise" | "variants">): string {
  if (item.variants.length === 0) return formatInr(item.pricePaise, { trim: true });
  const lowest = Math.min(...item.variants.map((v) => v.pricePaise));
  return `from ${formatInr(lowest, { trim: true })}`;
}

/** Items matching what was typed: an exact short code first, then names that start with it, then the rest. */
export function searchItems<T extends Pick<OutletMenuItem, "name" | "code">>(items: T[], text: string): T[] {
  const query = text.trim().toLowerCase();
  if (query === "") return items;
  const rank = (item: T) => {
    const code = (item.code ?? "").toLowerCase();
    const name = item.name.toLowerCase();
    if (code === query) return 0;
    if (name.startsWith(query)) return 1;
    if (code.startsWith(query)) return 2;
    if (name.includes(query)) return 3;
    return -1;
  };
  return items
    .map((item, index) => ({ item, index, rank: rank(item) }))
    .filter((entry) => entry.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.item);
}
