import { api } from "./api";
import type { Page } from "./staff";

export type GstType = "regular" | "composition" | "unregistered";

export interface Outlet {
  id: string;
  name: string;
  code: string;
  phone: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  area: string | null;
  city: string | null;
  state: string | null;
  pinCode: string | null;
  gstType: GstType;
  gstin: string | null;
  fssaiNumber: string | null;
  fssaiExpiry: string | null;
  timezone: string;
  currency: string;
  /** Outlet time at which a new business day starts, `HH:MM`. */
  businessDayStart: string;
  status: "active" | "inactive";
  deactivatedAt: string | null;
  deactivationReason: string | null;
  createdAt: string;
}

export type OutletInput = Omit<
  Outlet,
  "id" | "status" | "deactivatedAt" | "deactivationReason" | "createdAt" | "timezone" | "currency" | "businessDayStart"
> & { businessDayStart?: string };

export const GST_TYPES: { value: GstType; label: string; description: string }[] = [
  { value: "regular", label: "Registered (regular)", description: "You charge GST on bills and show it on the invoice." },
  { value: "composition", label: "Composition scheme", description: "You pay GST at a fixed rate and do not charge it to customers." },
  { value: "unregistered", label: "Not registered", description: "This outlet has no GST number." },
];

export const GST_LABELS: Record<GstType, string> = {
  regular: "Registered",
  composition: "Composition",
  unregistered: "Not registered",
};

export const listOutlets = (
  query: { page: number; pageSize?: number; q?: string; status?: "active" | "inactive"; sort?: string },
  signal?: AbortSignal,
) =>
  api<Page<Outlet>>("/outlets", {
    signal,
    query: { page: query.page, pageSize: query.pageSize ?? 20, sort: query.sort ?? "name:asc", q: query.q || undefined, status: query.status },
  });

export const getOutlet = (id: string, signal?: AbortSignal) => api<Outlet>(`/outlets/${id}`, { signal });

export const createOutlet = (input: OutletInput) => api<Outlet>("/outlets", { method: "POST", body: input });

export const updateOutlet = (id: string, input: Partial<OutletInput>) =>
  api<Outlet>(`/outlets/${id}`, { method: "PATCH", body: input });

export const deactivateOutlet = (id: string, reason: string) =>
  api<Outlet>(`/outlets/${id}/deactivate`, { method: "POST", body: { reason } });

export const activateOutlet = (id: string) => api<Outlet>(`/outlets/${id}/activate`, { method: "POST" });

/** "Mumbai, Maharashtra" from whatever parts of the address are filled in. */
export function outletPlace(outlet: Pick<Outlet, "area" | "city">, state?: string): string {
  return [outlet.area, outlet.city, state].filter(Boolean).join(", ");
}

/** A short code suggested from the name: "Spice Garden Bandra" → "SGB". */
export function suggestCode(name: string): string {
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]/g, "").split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";
  const code = words.length === 1 ? words[0].slice(0, 3) : words.map((w) => w[0]).join("");
  return code.slice(0, 10);
}
