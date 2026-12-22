import { api } from "./api";

export type OrderType = "dine_in" | "takeaway" | "delivery";
export type PaymentMethod = "cash" | "card" | "upi";
export type Rounding = "none" | "nearest_rupee";

export interface SharedSettings {
  orderTypes: OrderType[];
  paymentMethods: PaymentMethod[];
  billHeader: string;
  billFooter: string;
  rounding: Rounding;
  /** 0 means no service charge. */
  serviceChargePercent: number;
  /** The order types the service charge is added to. */
  serviceChargeOrderTypes: OrderType[];
  /** Open the print window for the receipt as soon as a bill is paid. */
  printAfterPayment: boolean;
  /** Added once to every takeaway bill, in paise. 0 for none. */
  packagingChargePaise: number;
  /** Added once to every delivery bill, in paise. 0 for none. */
  deliveryChargePaise: number;
  /** The kitchen confirms each ticket before it starts cooking. */
  kitchenAcceptStep: boolean;
  /** Minutes a ticket should take from sent to ready. 0 for no target. */
  kitchenTargetMinutes: number;
  /** Print a paper ticket for the kitchen when an order is sent. */
  kotPrinting: boolean;
  /** Days before its expiry date that stock shows as expiring soon. */
  expiryWarningDays: number;
  /** A dish whose ingredients cost more than this share of its price is marked. */
  foodCostTargetPercent: number;
  /** The largest purchase order a manager may approve, in paise. 0 for no limit. */
  purchaseApprovalLimitPaise: number;
}
export interface OutletSettings extends SharedSettings {
  billPrefix: string;
}
export type SettingKey = keyof OutletSettings;

export interface OutletSettingsResponse {
  settings: OutletSettings;
  defaults: OutletSettings;
  overridden: SettingKey[];
}
export interface DefaultsResponse {
  settings: SharedSettings;
  changed: string[];
}

/** `null` puts a setting back to its default. */
export type SettingsUpdate = { [K in SettingKey]?: OutletSettings[K] | null };

export const getOutletSettings = (outletId: string, signal?: AbortSignal) =>
  api<OutletSettingsResponse>(`/outlets/${outletId}/settings`, { signal });

export const updateOutletSettings = (outletId: string, input: SettingsUpdate) =>
  api<OutletSettingsResponse>(`/outlets/${outletId}/settings`, { method: "PATCH", body: input });

export const getOutletDefaults = (signal?: AbortSignal) => api<DefaultsResponse>("/restaurant/outlet-defaults", { signal });

export const updateOutletDefaults = (input: SettingsUpdate) =>
  api<DefaultsResponse>("/restaurant/outlet-defaults", { method: "PATCH", body: input });

export const ORDER_TYPES: { value: OrderType; label: string; description: string }[] = [
  { value: "dine_in", label: "Dine-in", description: "Guests eat at a table." },
  { value: "takeaway", label: "Takeaway", description: "Guests collect the order at the counter." },
  { value: "delivery", label: "Delivery", description: "The order is sent to the guest's address." },
];

export const PAYMENT_METHODS: { value: PaymentMethod; label: string; description: string }[] = [
  { value: "cash", label: "Cash", description: "Notes and coins at the counter." },
  { value: "card", label: "Card", description: "Debit and credit cards on your card machine." },
  { value: "upi", label: "UPI", description: "Google Pay, PhonePe, Paytm and other UPI apps." },
];

export const ROUNDING: { value: Rounding; label: string; description: string }[] = [
  { value: "nearest_rupee", label: "Round to the nearest rupee", description: "₹248.60 becomes ₹249. The difference is shown on the bill." },
  { value: "none", label: "Do not round", description: "The bill total keeps its paise: ₹248.60." },
];

/** What is wrong with a service charge typed into the form, or nothing. */
export function serviceChargeProblem(value: string): string | undefined {
  const text = value.trim();
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(text)) return "Enter a percentage such as 5 or 7.5.";
  const percent = Number(text);
  if (percent <= 0) return "Enter more than 0, or turn the service charge off.";
  if (percent > 20) return "Enter 20 or less.";
  return undefined;
}

export function billPrefixProblem(value: string): string | undefined {
  return /^[A-Za-z0-9]{1,5}$/.test(value.trim()) ? undefined : "Use 1 to 5 letters or digits.";
}
