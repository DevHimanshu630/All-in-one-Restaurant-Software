import { api } from "./api";
import type { Channel } from "./menu";
import type { PaperWidth } from "./printers";

export type KotStatus = "new" | "accepted" | "preparing" | "ready" | "served" | "cancelled";

export interface Station {
  id: string;
  outletId: string;
  name: string;
  isDefault: boolean;
  status: "active" | "inactive";
  targetMinutes: number | null;
  categoryCount: number;
  itemCount: number;
}
export interface KitchenItem {
  id: string;
  name: string;
  detail: string | null;
  note: string | null;
  quantity: number;
  cancelledQuantity: number;
  status: KotStatus;
  station: { id: string | null; name: string } | null;
  cancelReason: string | null;
  wasStatus: KotStatus | null;
  seenAt: string | null;
  seenByName: string | null;
  wasted: boolean | null;
  acceptedAt: string | null;
  preparingAt: string | null;
  readyAt: string | null;
  servedAt: string | null;
}
export interface Step {
  at: string;
  byName: string;
}
export interface KitchenTicket {
  id: string;
  outletId: string;
  number: number;
  businessDate: string;
  kind: "new" | "cancel";
  status: KotStatus;
  reason: string | null;
  createdAt: string;
  createdByName: string;
  order: {
    id: string;
    number: number;
    orderType: Channel;
    /** The delivery app the order came from, by name; null otherwise. */
    source: string | null;
    tableName: string | null;
    priority: "normal" | "urgent";
    waiterId: string | null;
    waiterName: string | null;
    customerName: string | null;
    notes: string | null;
  };
  items: KitchenItem[];
  targetMinutes: number | null;
  accepted: Step | null;
  preparing: Step | null;
  ready: Step | null;
  served: Step | null;
  cancelledAt: string | null;
  printCount: number;
}
export interface Board {
  tickets: KitchenTicket[];
  ready: KitchenTicket[];
  cancellations: KitchenTicket[];
  stations: Station[];
  settings: { acceptStep: boolean; targetMinutes: number | null; kotPrinting: boolean; paperWidth: PaperWidth };
  serverTime: string;
}
export interface Routes {
  stations: Station[];
  categories: { id: string; name: string; stationId: string | null; items: { id: string; name: string; stationId: string | null }[] }[];
}
export interface Timing {
  tickets: number;
  avgWaitSeconds: number | null;
  avgPrepSeconds: number | null;
  avgTotalSeconds: number | null;
  late: number;
}
export interface Performance {
  from: string;
  to: string;
  summary: Timing;
  byDay: (Timing & { date: string })[];
  byHour: (Timing & { hour: number })[];
  byStation: (Timing & { stationId: string | null; name: string })[];
  lateTickets: { id: string; number: number; businessDate: string; orderNumber: number; station: string; createdAt: string; totalSeconds: number; targetMinutes: number }[];
}
export type TicketAction = "accept" | "start" | "ready" | "reopen" | "serve";

const base = (outletId: string) => `/outlets/${outletId}/kitchen`;
export const getBoard = (outletId: string, stationId?: string, signal?: AbortSignal) => api<Board>(`${base(outletId)}/board`, { signal, query: { stationId } });
export const listReady = (outletId: string, signal?: AbortSignal) => api<KitchenTicket[]>(`${base(outletId)}/ready`, { signal });
export const getTicket = (id: string, signal?: AbortSignal) => api<KitchenTicket>(`/kitchen/tickets/${id}`, { signal });
export const ticketAction = (id: string, action: TicketAction, only: { itemIds?: string[]; stationId?: string } = {}) => api<KitchenTicket>(`/kitchen/tickets/${id}/${action}`, { method: "POST", body: only });
export const markSeen = (id: string, input: { stationId?: string; wasted?: boolean }) => api<KitchenTicket>(`/kitchen/tickets/${id}/seen`, { method: "POST", body: input });
export const recordTicketPrint = (id: string) => api<{ duplicate: boolean; printCount: number }>(`/kitchen/tickets/${id}/prints`, { method: "POST" });

export interface KitchenHistoryFilters {
  from?: string;
  to?: string;
  stationId?: string;
  status?: "all" | "completed" | "cancelled";
  q?: string;
  page: number;
  pageSize?: number;
}
export const listKitchenHistory = (outletId: string, filters: KitchenHistoryFilters, signal?: AbortSignal) =>
  api<{ data: KitchenTicket[]; meta: { page: number; pageSize: number; total: number; totalPages: number } }>(`${base(outletId)}/history`, {
    signal,
    query: { ...filters, q: filters.q || undefined, stationId: filters.stationId || undefined },
  });
export const getPerformance = (outletId: string, filters: { from?: string; to?: string; stationId?: string }, signal?: AbortSignal) =>
  api<Performance>(`${base(outletId)}/performance`, { signal, query: { ...filters, stationId: filters.stationId || undefined } });

export const listStations = (outletId: string, signal?: AbortSignal) => api<Station[]>(`${base(outletId)}/stations`, { signal });
export const createStation = (outletId: string, input: { name: string; targetMinutes?: number | null }) => api<Station>(`${base(outletId)}/stations`, { method: "POST", body: input });
export const updateStation = (id: string, input: Partial<{ name: string; targetMinutes: number | null; status: "active" | "inactive"; isDefault: true }>) =>
  api<Station>(`/kitchen/stations/${id}`, { method: "PATCH", body: input });
export const getRoutes = (outletId: string, signal?: AbortSignal) => api<Routes>(`${base(outletId)}/routes`, { signal });
export const setRoutes = (outletId: string, input: { categories?: { categoryId: string; stationId: string | null }[]; items?: { itemId: string; stationId: string | null }[] }) =>
  api<Routes>(`${base(outletId)}/routes`, { method: "PUT", body: input });

export const KOT_STATUS_LABELS: Record<KotStatus, string> = {
  new: "New",
  accepted: "Accepted",
  preparing: "Preparing",
  ready: "Ready",
  served: "Served",
  cancelled: "Cancelled",
};
export const KOT_STATUS_TONES: Record<KotStatus, "neutral" | "success" | "danger" | "warning"> = {
  new: "neutral",
  accepted: "warning",
  preparing: "warning",
  ready: "success",
  served: "neutral",
  cancelled: "danger",
};

/** "Table 4", "Takeaway", "Delivery": where the food of a ticket goes. */
export function ticketPlace(ticket: Pick<KitchenTicket, "order">): string {
  const { tableName, orderType, customerName } = ticket.order;
  if (tableName) return /^\d+$/.test(tableName) ? `Table ${tableName}` : tableName;
  const kind = orderType === "dine_in" ? "Dine-in" : orderType === "takeaway" ? "Takeaway" : "Delivery";
  return customerName ? `${kind} · ${customerName}` : kind;
}

/** "Served" for food eaten here; "Handed over" for food that leaves. */
export const servedWord = (orderType: Channel) => (orderType === "dine_in" ? "Served" : orderType === "delivery" ? "Sent out" : "Handed over");

/** Units of a line still wanted, after cancellations. */
export const liveQuantity = (item: Pick<KitchenItem, "quantity" | "cancelledQuantity">) => item.quantity - item.cancelledQuantity;

/** "04:35", "1:12:05": a running timer. */
export function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${two(m)}:${two(s)}`;
}

/** "45 s", "12 min", "1 h 05 min": a length of time in a report. */
export function duration(seconds: number | null): string {
  if (seconds === null) return "–";
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

/**
 * How a ticket stands against its target: `late` once the target has passed,
 * `soon` in the last fifth before it, otherwise `ok`. With no target it is
 * always `ok`: the timer runs but nothing turns red.
 */
export function urgency(elapsedSeconds: number, targetMinutes: number | null): "ok" | "soon" | "late" {
  if (!targetMinutes) return "ok";
  const target = targetMinutes * 60;
  if (elapsedSeconds >= target) return "late";
  return elapsedSeconds >= target * 0.8 ? "soon" : "ok";
}

/** Seconds a ticket has been (or was) in the kitchen: until now while open, until it was ready or cancelled after that. */
export function ticketSeconds(ticket: Pick<KitchenTicket, "createdAt" | "ready" | "cancelledAt">, now: number): number {
  const end = ticket.ready?.at ?? ticket.cancelledAt;
  return Math.max(0, ((end ? new Date(end).getTime() : now) - new Date(ticket.createdAt).getTime()) / 1000);
}

/** The step a kitchen card offers next, given the outlet's choice about accepting. */
export function nextKitchenStep(status: KotStatus, acceptStep: boolean): { action: TicketAction; label: string } | undefined {
  if (status === "new") return acceptStep ? { action: "accept", label: "Accept" } : { action: "start", label: "Start preparing" };
  if (status === "accepted") return { action: "start", label: "Start preparing" };
  if (status === "preparing") return { action: "ready", label: "Ready" };
  return undefined;
}

/** A ticket's items grouped by station, in the order the stations first appear. */
export function byStation(items: KitchenItem[]): { station: string; items: KitchenItem[] }[] {
  const groups: { station: string; items: KitchenItem[] }[] = [];
  for (const item of items) {
    const name = item.station?.name ?? "Kitchen";
    const group = groups.find((g) => g.station === name);
    if (group) group.items.push(item);
    else groups.push({ station: name, items: [item] });
  }
  return groups;
}
