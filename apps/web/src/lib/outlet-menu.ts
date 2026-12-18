import { api } from "./api";
import type { AppliedTax, Channel, FoodType } from "./menu";

export const CHANNEL_LABELS: Record<Channel, string> = { dine_in: "Dine-in", takeaway: "Takeaway", delivery: "Delivery" };

export interface SetupItem {
  id: string;
  categoryId: string;
  name: string;
  code: string | null;
  foodType: FoodType;
  /** Switched on at this level: the outlet, or the chosen order type. */
  on: boolean;
  /** For an order type: true when the whole outlet does not sell it. */
  offForOutlet: boolean;
  pricePaise: number;
  ownPricePaise: number | null;
  variants: { id: string; name: string; pricePaise: number; ownPricePaise: number | null }[];
  unavailable: { until: string | null } | null;
}
export interface OutletMenuSetup {
  outletId: string;
  outletName: string;
  orderTypes: Channel[];
  channel: Channel | null;
  categories: { id: string; name: string; on: boolean; offForOutlet: boolean }[];
  items: SetupItem[];
}

export interface OutletMenuItem {
  id: string;
  name: string;
  code: string | null;
  description: string | null;
  foodType: FoodType;
  pricePaise: number;
  tax: AppliedTax;
  /** Addresses of the photo, if the item has one. */
  image?: { url: string; thumbUrl: string } | null;
  variants: { id: string; name: string; pricePaise: number; isDefault: boolean }[];
  /** The add-on groups offered with the item, with only the choices on sale. */
  modifierGroups?: OutletMenuGroup[];
  available: boolean;
  unavailableReason: "sold_out" | "not_served_now" | null;
  availableAgainAt: string | null;
}
export interface OutletMenuGroup {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  options: { id: string; name: string; pricePaise: number; foodType: FoodType | null }[];
}
export interface OutletMenu {
  outletId: string;
  channel: Channel | null;
  categories: { id: string; name: string; description: string | null; items: OutletMenuItem[] }[];
}

const channelQuery = (channel: Channel | null) => ({ channel: channel ?? undefined });

export const getOutletMenuSetup = (outletId: string, channel: Channel | null, signal?: AbortSignal) =>
  api<OutletMenuSetup>(`/outlets/${outletId}/menu-setup`, { signal, query: channelQuery(channel) });

export const setOutletMenuSwitches = (outletId: string, input: { channel: Channel | null; categories?: { id: string; on: boolean }[]; items?: { id: string; on: boolean }[] }) =>
  api<OutletMenuSetup>(`/outlets/${outletId}/menu-setup`, { method: "PUT", body: input });

export const copyOutletMenu = (outletId: string, fromOutletId: string) =>
  api<OutletMenuSetup>(`/outlets/${outletId}/menu-setup/copy`, { method: "POST", body: { fromOutletId } });

export const copyChannelMenu = (outletId: string, from: Channel | null, to: Channel) =>
  api<OutletMenuSetup>(`/outlets/${outletId}/menu-setup/copy-channel`, { method: "POST", body: { from, to } });

export const setChannelPrices = (itemId: string, outletId: string, prices: { variantId: string | null; channel: Channel; pricePaise: number | null }[]) =>
  api<unknown>(`/menu/items/${itemId}/prices/${outletId}`, { method: "PUT", body: { prices } });

export const getOutletMenu = (outletId: string, signal?: AbortSignal, channel: Channel | null = null) =>
  api<OutletMenu>(`/outlets/${outletId}/menu`, { signal, query: channelQuery(channel) });

export const setItemAvailability = (outletId: string, itemId: string, available: boolean, untilEndOfDay = false) =>
  api<{ itemId: string; available: boolean; until: string | null }>(`/outlets/${outletId}/availability/${itemId}`, {
    method: "PUT",
    body: { available, until: !available && untilEndOfDay ? "end_of_day" : null },
  });

const TIME = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });

/** "Sold out · back at 4:00 am" or "Sold out until switched back". */
export function soldOutText(until: string | null, now = new Date()): string {
  if (!until) return "Sold out until switched back";
  const back = new Date(until);
  const time = TIME.format(back).toLowerCase();
  return DAY.format(back) === DAY.format(now) ? `Sold out · back at ${time}` : `Sold out · back tomorrow at ${time}`;
}
