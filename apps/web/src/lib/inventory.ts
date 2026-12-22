import { api } from "./api";
import type { Page } from "./bills";
import { groupIndian } from "./money";

export type BaseUnit = "g" | "ml" | "pc";
export type ItemType = "raw" | "semi_finished" | "finished" | "packaging" | "other";
export type MovementType = "opening" | "purchase" | "sale" | "wastage" | "adjustment" | "transfer_out" | "transfer_in" | "production_in" | "production_out" | "count";
type Active = "active" | "inactive";

export interface Category {
  id: string;
  name: string;
  parentId: string | null;
  parentName: string | null;
  status: Active;
  itemCount: number;
}
export interface UnitOption {
  /** What to send to the API as `unit`. */
  value: string;
  label: string;
  /** Base units in one of this unit. */
  factor: number;
}
export interface PackUnit {
  id: string;
  name: string;
  factor: number;
  status: Active;
  used: boolean;
}
export interface Item {
  id: string;
  name: string;
  code: string;
  categoryId: string;
  categoryName: string;
  itemType: ItemType;
  baseUnit: BaseUnit;
  purchaseUnit: UnitOption | null;
  trackBatches: boolean;
  trackExpiry: boolean;
  status: Active;
  packUnits: PackUnit[];
  units: UnitOption[];
  hasMovements: boolean;
}
export interface WastageReason {
  id: string;
  name: string;
  status: Active;
  builtIn: boolean;
}
export interface StockRow {
  itemId: string;
  name: string;
  code: string;
  categoryId: string;
  categoryName: string;
  baseUnit: BaseUnit;
  quantity: number;
  purchaseUnit: UnitOption | null;
  purchaseQuantity: number | null;
  units: UnitOption[];
  minLevel: number | null;
  reorderQuantity: number | null;
  low: boolean;
  trackBatches: boolean;
  trackExpiry: boolean;
  unitCostPaise: number | null;
  valuePaise: number | null;
}
export interface Batch {
  id: string;
  itemId: string;
  itemName: string;
  baseUnit: BaseUnit;
  batchNumber: string;
  receivedOn: string;
  expiryOn: string | null;
  manufacturedOn: string | null;
  quantity: number;
  daysLeft: number | null;
  state: "ok" | "expiring" | "expired";
  valuePaise: number | null;
}
export interface StockDetail extends StockRow {
  batches: Batch[];
  looseQuantity: number;
  prices: { at: string; pricePaise: number; unit: string; supplierName: string | null }[];
}
export interface Movement {
  id: string;
  at: string;
  businessDate: string;
  itemId: string;
  itemName: string;
  baseUnit: BaseUnit;
  type: MovementType;
  quantity: number;
  balanceAfter: number;
  enteredQuantity: number | null;
  enteredUnit: string | null;
  batchNumber: string | null;
  sourceType: string;
  sourceId: string;
  sourceRef: string | null;
  reversal: boolean;
  reason: string | null;
  note: string | null;
  by: string | null;
  unitCostPaise: number | null;
  valuePaise: number | null;
}
export interface Alerts {
  lowStock: { itemId: string; name: string; code: string; baseUnit: BaseUnit; quantity: number; minLevel: number; reorderQuantity: number | null; since: string }[];
  expiringSoon: number;
  expired: number;
  warningDays: number;
}
export interface OpeningLine {
  id: string;
  itemId: string;
  itemName: string;
  itemCode: string;
  baseUnit: BaseUnit;
  quantity: number;
  enteredQuantity: number;
  enteredUnit: string;
  unitCostPaise: number;
  valuePaise: number;
  batchNumber: string | null;
  expiryOn: string | null;
}
export interface Opening {
  outletId: string;
  finalisedAt: string | null;
  finalisedBy: string | null;
  lines: OpeningLine[];
  totalPaise: number;
}
export interface OpeningInputLine {
  itemId?: string;
  itemCode?: string;
  quantity: number | string;
  unit?: string;
  unitCostPaise?: number | string;
  batchNumber?: string;
  expiryOn?: string;
}
export interface OpeningResult {
  saved: number;
  errors: { row: number; item: string; message: string }[];
  opening: Opening;
}
export interface PurchaseLine {
  id: string;
  itemId: string;
  itemName: string;
  baseUnit: BaseUnit;
  quantity: number;
  enteredQuantity: number;
  enteredUnit: string;
  pricePaise: number;
  amountPaise: number;
  gstRate: number;
  taxPaise: number;
  batchNumber: string | null;
  expiryOn: string | null;
}
export interface Purchase {
  id: string;
  outletId: string;
  number: number;
  supplierName: string | null;
  supplierGstin: string | null;
  billNumber: string | null;
  billDate: string;
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  status: "posted" | "cancelled";
  note: string | null;
  lineCount: number;
  createdAt: string;
  createdBy: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  lines?: PurchaseLine[];
}
export interface PurchaseInput {
  /** A supplier from the list. Its name and GSTIN are then taken from it. */
  supplierId?: string;
  supplierName?: string;
  supplierGstin?: string;
  billNumber?: string;
  billDate: string;
  note?: string;
  lines: { itemId: string; quantity: number; unit: string; pricePaise: number; gstRate: number; batchNumber?: string; expiryOn?: string }[];
}
export interface StockEntry {
  id: string;
  outletId: string;
  number: number;
  kind: "wastage" | "adjustment";
  itemId: string;
  itemName: string;
  baseUnit: BaseUnit;
  quantity: number;
  enteredQuantity: number;
  enteredUnit: string;
  reasonId: string | null;
  reason: string;
  note: string | null;
  quantityBefore: number;
  quantityAfter: number;
  valuePaise: number | null;
  status: "posted" | "reversed";
  batchNumber: string | null;
  createdAt: string;
  createdBy: string | null;
  reversedAt: string | null;
  reversedBy: string | null;
  reverseReason: string | null;
}
export type CountStatus = "draft" | "in_progress" | "submitted" | "approved" | "rejected";
export interface CountLine {
  itemId: string;
  itemName: string;
  itemCode: string;
  categoryName: string;
  baseUnit: BaseUnit;
  units: UnitOption[];
  /** The unit to offer for this line. */
  unit: string;
  countedQuantity: number | null;
  enteredQuantity: number | null;
  enteredUnit: string | null;
  systemQuantity: number | null;
  variance: number | null;
  varianceValuePaise: number | null;
}
export interface StockCount {
  id: string;
  outletId: string;
  number: number;
  status: CountStatus;
  categoryId: string | null;
  categoryName: string | null;
  note: string | null;
  itemCount: number;
  countedCount: number;
  startedAt: string;
  startedBy: string | null;
  submittedAt: string | null;
  submittedBy: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionComment: string | null;
  showsSystem: boolean;
  varianceValuePaise: number | null;
  lines?: CountLine[];
}
export type TransferStatus = "draft" | "dispatched" | "received" | "cancelled";
export interface TransferLine {
  itemId: string;
  itemName: string;
  baseUnit: BaseUnit;
  quantity: number;
  enteredQuantity: number;
  enteredUnit: string;
  receivedQuantity: number | null;
  shortQuantity: number | null;
  unitCostPaise: number | null;
  valuePaise: number | null;
}
export interface Transfer {
  id: string;
  number: number;
  from: { id: string; name: string };
  to: { id: string; name: string };
  status: TransferStatus;
  note: string | null;
  lineCount: number;
  createdAt: string;
  createdBy: string | null;
  dispatchedAt: string | null;
  dispatchedBy: string | null;
  receivedAt: string | null;
  receivedBy: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  canDispatch: boolean;
  canReceive: boolean;
  canCancel: boolean;
  valuePaise: number | null;
  lines?: TransferLine[];
}
export interface Valuation {
  date: string | null;
  rows: { outletId: string; outletName: string; itemId: string; name: string; code: string; categoryId: string; categoryName: string; baseUnit: BaseUnit; quantity: number; unitCostPaise: number; valuePaise: number }[];
  categories: { categoryId: string; name: string; valuePaise: number }[];
  outlets: { outletId: string; name: string; valuePaise: number }[];
  totalPaise: number;
}
export interface StockSummary {
  rows: { itemId: string; name: string; code: string; categoryName: string; baseUnit: BaseUnit; opening: number; inward: number; outward: number; closing: number; closingValuePaise: number | null }[];
  closingValuePaise: number | null;
}
export interface MovementReport {
  rows: { type: MovementType; itemId: string; name: string; code: string; baseUnit: BaseUnit; quantity: number; movements: number; valuePaise: number | null }[];
  types: { type: MovementType; items: number; movements: number; valuePaise: number | null }[];
}
export interface WastageReport {
  rows: { reason: string; itemId: string; name: string; code: string; baseUnit: BaseUnit; quantity: number; entries: number; valuePaise: number | null }[];
  reasons: { reason: string; entries: number; valuePaise: number | null }[];
  totalPaise: number | null;
}
export interface VarianceReport {
  rows: { countNumber: number; approvedAt: string | null; outletName: string; itemId: string; name: string; code: string; baseUnit: BaseUnit; systemQuantity: number; countedQuantity: number; variance: number; valuePaise: number | null }[];
  totalPaise: number | null;
}

type Query = Record<string, string | number | boolean | undefined>;
const at = (outletId: string) => `/outlets/${outletId}/inventory`;
const post = <T>(path: string, body?: unknown) => api<T>(path, { method: "POST", body: body ?? {} });

// --- What the restaurant stocks ---------------------------------------------

export const listCategories = (signal?: AbortSignal) => api<Category[]>("/inventory/categories", { signal });
export const createCategory = (input: { name: string; parentId?: string | null }) => post<Category>("/inventory/categories", input);
export const updateCategory = (id: string, input: { name?: string; parentId?: string | null; status?: Active }) => api<Category>(`/inventory/categories/${id}`, { method: "PATCH", body: input });
export const deleteCategory = (id: string) => api<void>(`/inventory/categories/${id}`, { method: "DELETE" });

export interface ItemInput {
  name: string;
  code?: string;
  categoryId: string;
  itemType: ItemType;
  baseUnit: BaseUnit;
  purchaseUnit?: string | null;
  trackBatches: boolean;
  trackExpiry: boolean;
  packUnits?: { name: string; factor: number; unit?: string }[];
}
export const listItems = (query: { page?: number; pageSize?: number; search?: string; categoryId?: string; status?: Active }, signal?: AbortSignal) =>
  api<Page<Item>>("/inventory/items", { signal, query: { page: query.page ?? 1, pageSize: query.pageSize ?? 20, search: query.search || undefined, categoryId: query.categoryId || undefined, status: query.status } });
export const getItem = (id: string, signal?: AbortSignal) => api<Item>(`/inventory/items/${id}`, { signal });
export const createItem = (input: ItemInput) => post<Item>("/inventory/items", input);
export const updateItem = (id: string, input: Partial<Omit<ItemInput, "packUnits">> & { status?: Active; confirmRecipes?: boolean }) => api<Item>(`/inventory/items/${id}`, { method: "PATCH", body: input });
export const deleteItem = (id: string) => api<void>(`/inventory/items/${id}`, { method: "DELETE" });
export const createPack = (itemId: string, input: { name: string; factor: number; unit?: string }) => post<Item>(`/inventory/items/${itemId}/packs`, input);
export const updatePack = (packId: string, input: { name?: string; factor?: number; unit?: string; status?: Active }) => api<Item>(`/inventory/packs/${packId}`, { method: "PATCH", body: input });

export const listReasons = (signal?: AbortSignal) => api<WastageReason[]>("/inventory/wastage-reasons", { signal });
export const createReason = (name: string) => post<WastageReason[]>("/inventory/wastage-reasons", { name });
export const updateReason = (id: string, input: { name?: string; status?: Active }) => api<WastageReason[]>(`/inventory/wastage-reasons/${id}`, { method: "PATCH", body: input });
export const listTransferOutlets = (signal?: AbortSignal) => api<{ id: string; name: string }[]>("/inventory/outlets", { signal });

// --- Stock at an outlet ------------------------------------------------------

export const listStock = (outletId: string, query: { page: number; pageSize?: number; search?: string; categoryId?: string; low?: boolean; sort?: string }, signal?: AbortSignal) =>
  api<Page<StockRow>>(`${at(outletId)}/stock`, { signal, query: { page: query.page, pageSize: query.pageSize ?? 25, search: query.search || undefined, categoryId: query.categoryId || undefined, low: query.low || undefined, sort: query.sort } });
export const getStock = (outletId: string, itemId: string, signal?: AbortSignal) => api<StockDetail>(`${at(outletId)}/stock/${itemId}`, { signal });
export const listMovements = (outletId: string, query: Query, signal?: AbortSignal) => api<Page<Movement>>(`${at(outletId)}/movements`, { signal, query });
export const setLevels = (outletId: string, levels: { itemId: string; minLevel: number | null; reorderQuantity?: number | null; unit?: string }[]) => api<{ updated: number }>(`${at(outletId)}/levels`, { method: "PUT", body: { levels } });
export const getAlerts = (outletId: string, signal?: AbortSignal) => api<Alerts>(`${at(outletId)}/alerts`, { signal });
export const listBatches = (outletId: string, query: { state?: "all" | "expiring" | "expired"; itemId?: string }, signal?: AbortSignal) => api<Batch[]>(`${at(outletId)}/batches`, { signal, query });
export const writeOffBatch = (batchId: string) => post<StockEntry>(`/inventory/batches/${batchId}/write-off`);

export const getOpening = (outletId: string, signal?: AbortSignal) => api<Opening>(`${at(outletId)}/opening`, { signal });
export const saveOpening = (outletId: string, lines: OpeningInputLine[]) => post<OpeningResult>(`${at(outletId)}/opening`, { lines });
export const removeOpening = (outletId: string, itemId: string) => api<Opening>(`${at(outletId)}/opening/${itemId}`, { method: "DELETE" });
export const finaliseOpening = (outletId: string) => post<Opening>(`${at(outletId)}/opening/finalise`);

export const listPurchases = (outletId: string, query: Query, signal?: AbortSignal) => api<Page<Purchase>>(`${at(outletId)}/purchases`, { signal, query });
export const getPurchase = (id: string, signal?: AbortSignal) => api<Purchase>(`/inventory/purchases/${id}`, { signal });
export const createPurchase = (outletId: string, input: PurchaseInput) => post<Purchase>(`${at(outletId)}/purchases`, input);
export const cancelPurchase = (id: string, reason: string) => post<Purchase>(`/inventory/purchases/${id}/cancel`, { reason });

export const listEntries = (outletId: string, kind: "wastage" | "adjustment", query: Query, signal?: AbortSignal) => api<Page<StockEntry>>(`${at(outletId)}/${kind === "wastage" ? "wastage" : "adjustments"}`, { signal, query });
export const createWastage = (outletId: string, input: { itemId: string; quantity: number; unit: string; reasonId: string; note?: string; batchId?: string | null }) => post<StockEntry>(`${at(outletId)}/wastage`, input);
export const reverseWastage = (id: string, reason: string) => post<StockEntry>(`/inventory/wastage/${id}/reverse`, { reason });
export const createAdjustment = (outletId: string, input: { itemId: string; direction: "add" | "remove"; quantity: number; unit: string; reason: string; note: string; batchId?: string | null }) => post<StockEntry>(`${at(outletId)}/adjustments`, input);

export const listCounts = (outletId: string, page: number, signal?: AbortSignal) => api<Page<StockCount>>(`${at(outletId)}/counts`, { signal, query: { page, pageSize: 20 } });
export const startCount = (outletId: string, input: { categoryId?: string | null; note?: string }) => post<StockCount>(`${at(outletId)}/counts`, input);
export const getCount = (id: string, signal?: AbortSignal) => api<StockCount>(`/inventory/counts/${id}`, { signal });
export const saveCountLines = (id: string, lines: { itemId: string; quantity: number | null; unit?: string }[]) => api<StockCount>(`/inventory/counts/${id}/lines`, { method: "PUT", body: { lines } });
export const countAction = (id: string, action: "submit" | "approve" | "reject" | "recount", comment?: string) => post<StockCount>(`/inventory/counts/${id}/${action}`, comment ? { comment } : {});
export const discardCount = (id: string) => api<void>(`/inventory/counts/${id}`, { method: "DELETE" });

export interface TransferInput {
  fromOutletId: string;
  toOutletId: string;
  note?: string;
  lines: { itemId: string; quantity: number; unit: string }[];
  dispatch?: boolean;
}
export const listTransfers = (query: Query, signal?: AbortSignal) => api<Page<Transfer>>("/inventory/transfers", { signal, query });
export const getTransfer = (id: string, signal?: AbortSignal) => api<Transfer>(`/inventory/transfers/${id}`, { signal });
export const createTransfer = (input: TransferInput) => post<Transfer>("/inventory/transfers", input);
export const dispatchTransfer = (id: string) => post<Transfer>(`/inventory/transfers/${id}/dispatch`);
export const receiveTransfer = (id: string, lines: { itemId: string; receivedQuantity: number }[]) => post<Transfer>(`/inventory/transfers/${id}/receive`, { lines });
export const cancelTransfer = (id: string, reason: string) => post<Transfer>(`/inventory/transfers/${id}/cancel`, { reason });

export const getValuation = (query: Query, signal?: AbortSignal) => api<Valuation>("/inventory/valuation", { signal, query });
export const getStockSummary = (query: Query, signal?: AbortSignal) => api<StockSummary>("/inventory/reports/stock-summary", { signal, query });
export const getMovementReport = (query: Query, signal?: AbortSignal) => api<MovementReport>("/inventory/reports/movements", { signal, query });
export const getWastageReport = (query: Query, signal?: AbortSignal) => api<WastageReport>("/inventory/reports/wastage", { signal, query });
export const getVarianceReport = (query: Query, signal?: AbortSignal) => api<VarianceReport>("/inventory/reports/variance", { signal, query });

// --- Words and numbers -------------------------------------------------------

export const ITEM_TYPES: { value: ItemType; label: string }[] = [
  { value: "raw", label: "Raw material" },
  { value: "semi_finished", label: "Prepared in the kitchen" },
  { value: "finished", label: "Ready to sell" },
  { value: "packaging", label: "Packaging" },
  { value: "other", label: "Other" },
];
export const BASE_UNITS: { value: BaseUnit; label: string; hint: string }[] = [
  { value: "g", label: "By weight", hint: "Kept in grams. Enter it in g or kg." },
  { value: "ml", label: "By volume", hint: "Kept in millilitres. Enter it in ml or L." },
  { value: "pc", label: "By count", hint: "Kept in pieces." },
];
export const MOVEMENT_LABELS: Record<MovementType, string> = {
  opening: "Opening stock",
  purchase: "Purchase",
  sale: "Sale",
  wastage: "Wastage",
  adjustment: "Adjustment",
  transfer_out: "Transfer out",
  transfer_in: "Transfer in",
  production_in: "Made in kitchen",
  production_out: "Used in a preparation",
  count: "Stock count",
};
export const COUNT_LABELS: Record<CountStatus, string> = { draft: "Not started", in_progress: "Counting", submitted: "Waiting for approval", approved: "Approved", rejected: "Rejected" };
export const COUNT_TONES: Record<CountStatus, "neutral" | "success" | "danger" | "warning"> = { draft: "neutral", in_progress: "warning", submitted: "warning", approved: "success", rejected: "danger" };
export const TRANSFER_LABELS: Record<TransferStatus, string> = { draft: "Draft", dispatched: "On the way", received: "Received", cancelled: "Cancelled" };
export const TRANSFER_TONES: Record<TransferStatus, "neutral" | "success" | "danger" | "warning"> = { draft: "neutral", dispatched: "warning", received: "success", cancelled: "danger" };

/** A standard unit as it is written beside a number. A capital L: a small one is read as the digit 1. */
export const unitName = (code: string) => (code === "l" ? "L" : code);

/** The larger everyday unit of a base unit, and how many base units it holds. */
export const BIG_UNIT: Record<BaseUnit, { label: string; factor: number }> = { g: { label: "kg", factor: 1000 }, ml: { label: "L", factor: 1000 }, pc: { label: "pc", factor: 1 } };

/** 2500 → "2,500", 0.125 → "0.125": a quantity with at most three decimals and Indian digit grouping. */
export function plainNumber(value: number): string {
  const fixed = Math.abs(value).toFixed(3).replace(/\.?0+$/, "");
  const [whole, fraction] = fixed.split(".");
  return `${value < 0 && Number(fixed) !== 0 ? "-" : ""}${groupIndian(whole)}${fraction ? `.${fraction}` : ""}`;
}

/** A quantity in its base unit: "2,500 g". */
export const baseText = (quantity: number, unit: BaseUnit) => `${plainNumber(quantity)} ${unit}`;

/** The same quantity the way people say it: "2.5 kg", "750 g", "12 pc". */
export function friendlyText(quantity: number, unit: BaseUnit): string {
  const big = BIG_UNIT[unit];
  return big.factor > 1 && Math.abs(quantity) >= big.factor ? `${plainNumber(quantity / big.factor)} ${big.label}` : baseText(quantity, unit);
}

/** A quantity in one of the item's units, for a line of a document: "3 Bag". */
export const enteredText = (quantity: number, unit: string) => `${plainNumber(quantity)} ${unit}`;

/** Text typed into a quantity box → a number, or undefined when it is not a quantity with at most three decimals. */
export function parseQuantity(text: string): number | undefined {
  const clean = text.trim().replaceAll(",", "");
  if (!/^\d{1,8}(\.\d{1,3})?$|^\.\d{1,3}$/.test(clean)) return undefined;
  return Number(clean);
}

/** The unit to offer first for an item: what it is bought in, else its everyday unit. */
export function defaultUnit(item: { purchaseUnit: UnitOption | null; units: UnitOption[]; baseUnit: BaseUnit }): string {
  return item.purchaseUnit?.value ?? item.units.find((unit) => unit.label === BIG_UNIT[item.baseUnit].label)?.value ?? item.baseUnit;
}

/** "in 3 days", "today", "5 days ago". */
export function daysText(days: number): string {
  if (days === 0) return "today";
  const count = `${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"}`;
  return days > 0 ? `in ${count}` : `${count} ago`;
}

const DAY = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
/** "2026-01-05" → "5 Jan 2026". */
export const dateText = (date: string) => DAY.format(new Date(`${date}T00:00:00Z`));

// --- Files ---------------------------------------------------------------------

/** Rows as CSV text. Values that start a formula in a spreadsheet are made harmless. */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  const cell = (value: string | number | null | undefined) => {
    let text = value === null || value === undefined ? "" : String(value);
    if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return rows.map((row) => row.map(cell).join(",")).join("\r\n");
}

/** CSV text → rows of cells. Handles quotes, commas inside quotes and both kinds of line ending. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const source = text.replace(/^﻿/, "");
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += char;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((value) => value.trim() !== ""));
}

/**
 * The rows of an opening-stock file. The first row names the columns; `code`
 * and `quantity` are needed, `unit`, `cost`, `batch` and `expiry` are optional.
 */
export function openingRowsFromCsv(text: string): { lines: OpeningInputLine[]; problem?: string } {
  const rows = parseCsv(text);
  if (rows.length < 2) return { lines: [], problem: "The file has no rows under the heading row." };
  const heading = rows[0].map((name) => name.trim().toLowerCase());
  const column = (...names: string[]) => heading.findIndex((name) => names.includes(name));
  const code = column("code", "item code", "item");
  const quantity = column("quantity", "qty");
  if (code < 0 || quantity < 0) return { lines: [], problem: 'The first row must name the columns. "code" and "quantity" are needed.' };
  const unit = column("unit");
  const cost = column("cost", "unit cost", "cost per unit", "rate");
  const batch = column("batch", "batch number");
  const expiry = column("expiry", "expiry date");
  const lines = rows.slice(1).map((cells) => {
    const costText = cost >= 0 ? (cells[cost] ?? "").replaceAll(",", "").replace(/^₹/, "").trim() : "";
    return {
      itemCode: (cells[code] ?? "").trim(),
      quantity: (cells[quantity] ?? "").trim(),
      unit: unit >= 0 && cells[unit]?.trim() ? cells[unit].trim() : undefined,
      // Rupees in the file, paise to the server. Text that is not a number is sent as it is, to be reported.
      unitCostPaise: costText === "" ? undefined : Number.isFinite(Number(costText)) ? Math.round(Number(costText) * 100) : costText,
      batchNumber: batch >= 0 && cells[batch]?.trim() ? cells[batch].trim() : undefined,
      expiryOn: expiry >= 0 && cells[expiry]?.trim() ? cells[expiry].trim() : undefined,
    };
  });
  return { lines };
}

/** Saves text as a file from the browser. */
export function download(name: string, text: string, type = "text/csv;charset=utf-8"): void {
  // The mark at the start makes Excel read ₹ and other non-English letters correctly.
  const url = URL.createObjectURL(new Blob(["﻿", text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Paise as rupees for a spreadsheet cell: 12550 → "125.50". */
export const rupeesCell = (paise: number | null) => (paise === null ? "" : (paise / 100).toFixed(2));
