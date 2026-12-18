import { formatInr } from "./money";
import { api } from "./api";
import { ROLE_LABELS, type Role } from "./auth";
import type { Page } from "./staff";

export interface ActivityEntry {
  id: string;
  action: string;
  user: { id: string; name: string } | null;
  details: Record<string, unknown>;
  ip: string | null;
  device: string;
  createdAt: string;
}

export type ActivityType = "sign_in" | "changes";

export const listActivity = (
  query: { type: ActivityType; page: number; userId?: string; from?: string; to?: string },
  signal?: AbortSignal,
) =>
  api<Page<ActivityEntry>>("/audit-logs", {
    signal,
    query: {
      type: query.type,
      page: query.page,
      pageSize: 20,
      userId: query.userId || undefined,
      from: query.from || undefined,
      to: query.to || undefined,
    },
  });

export interface ActivityText {
  title: string;
  detail?: string;
  tone: "neutral" | "success" | "danger" | "warning";
}

const FAILED_REASONS: Record<string, string> = {
  wrong_password: "Wrong password",
  wrong_password_locked: "Wrong password. Sign-in paused for 15 minutes",
  locked: "Tried while sign-in was paused",
  user_deactivated: "The account is deactivated",
  tenant_not_active: "The restaurant is not active",
  unknown_account: "No such account",
};

const RESET_REASONS: Record<string, string> = {
  too_many_requests: "Not sent: too many requests",
  account_not_active: "Not sent: the account is not active",
};

const FIELD_LABELS: Record<string, string> = {
  name: "name",
  legalName: "legal name",
  businessDayStart: "business day start",
  pricePaise: "price",
  availableFrom: "served from",
  availableTo: "served until",
  foodType: "food type",
  categoryId: "category",
  taxRateId: "GST rate",
  hsnCode: "HSN code",
  description: "description",
  status: "status",
  rateBps: "rate",
  isDefault: "default",
  timezone: "timezone",
  currency: "currency",
  orderTypes: "order types",
  paymentMethods: "payment methods",
  billPrefix: "bill number prefix",
  billHeader: "bill header",
  billFooter: "bill footer",
  rounding: "rounding",
  serviceChargePercent: "service charge",
  serviceChargeOrderTypes: "order types with a service charge",
  printAfterPayment: "printing after payment",
  packagingChargePaise: "packaging charge",
  deliveryChargePaise: "delivery charge",
  code: "code",
  phone: "phone",
  email: "email",
  addressLine1: "address",
  addressLine2: "address line 2",
  area: "area",
  city: "city",
  state: "state",
  pinCode: "PIN code",
  pricesIncludeTax: "tax preference",
  gstType: "GST type",
  gstin: "GSTIN",
  fssaiNumber: "FSSAI number",
  fssaiExpiry: "FSSAI expiry",
};

/** "Full: ₹249 → ₹269" for each price an outlet changed. */
function priceChanges(prices: unknown): string | undefined {
  if (!Array.isArray(prices)) return undefined;
  const money = (value: unknown) => (typeof value === "number" ? formatInr(value, { trim: true }) : "menu price");
  return prices
    .map((p: { variant?: string | null; channel?: string | null; from?: unknown; to?: unknown }) => `${[p.variant, p.channel?.replace("_", "-")].filter(Boolean).join(", ") || "Price"}: ${money(p.from)} → ${money(p.to)}`)
    .join("; ");
}

/** "Changed: phone, city" from the recorded old and new values. */
function changedFields(changes: unknown): string | undefined {
  if (typeof changes !== "object" || changes === null) return undefined;
  const names = Object.keys(changes).map((key) => FIELD_LABELS[key] ?? key);
  return names.length > 0 ? `Changed: ${names.join(", ")}` : undefined;
}

const role = (value: unknown) => ROLE_LABELS[value as Role] ?? String(value ?? "");

const atOutlet = (d: Record<string, unknown>) => (typeof d.outletName === "string" && d.outletName ? ` at ${d.outletName}` : "");
const reasonOf = (d: Record<string, unknown>) => (typeof d.reason === "string" && d.reason ? `Reason: ${d.reason}` : undefined);
/** "10% off" or "₹50.00 off", from a recorded discount. */
const billDiscount = (d: Record<string, unknown>) => {
  const value = Number(d.value) || 0;
  return d.type === "percent" ? `${value / 100}% off` : `${formatInr(value)} off`;
};

/**
 * Turns a stored action such as `staff.role_changed` into words. `nameOf`
 * looks up a staff member's name from their id.
 */
export function describeActivity(
  entry: ActivityEntry,
  nameOf: (id: string) => string | undefined,
): ActivityText {
  const d = entry.details;
  const staff = typeof d.staffId === "string" ? (nameOf(d.staffId) ?? "a staff member") : "a staff member";

  switch (entry.action) {
    case "auth.login":
      return { title: "Signed in", tone: "success" };
    case "auth.logout":
      return { title: "Signed out", tone: "neutral" };
    case "auth.login_failed":
      return { title: "Sign-in failed", detail: FAILED_REASONS[String(d.reason)] ?? undefined, tone: "danger" };
    case "tenant.created":
      return { title: "Created the restaurant", tone: "neutral" };
    case "user.registered":
      return { title: "Created their account", tone: "neutral" };
    case "auth.password_changed":
      return { title: "Changed their password", tone: "neutral" };
    case "auth.password_reset_requested":
      return {
        title: "Asked for a password reset email",
        detail: d.sent === false ? RESET_REASONS[String(d.reason)] : undefined,
        tone: d.sent === false ? "warning" : "neutral",
      };
    case "auth.password_reset_completed":
      return { title: "Reset their password by email", tone: "warning" };
    case "auth.email_verified":
      return { title: "Confirmed their email", tone: "success" };
    case "auth.session_ended":
      return { title: "Signed out one of their devices", tone: "neutral" };
    case "auth.other_sessions_ended":
      return { title: `Signed out ${Number(d.count)} other device${Number(d.count) === 1 ? "" : "s"}`, tone: "neutral" };
    case "staff.created":
      return { title: `Added ${staff}`, detail: `Role: ${role(d.role)}`, tone: "success" };
    case "staff.role_changed":
      return { title: `Changed the role of ${staff}`, detail: `${role(d.from)} → ${role(d.to)}`, tone: "warning" };
    case "staff.deactivated":
      return { title: `Deactivated ${staff}`, detail: d.reason ? `Reason: ${String(d.reason)}` : undefined, tone: "danger" };
    case "staff.reactivated":
      return { title: `Reactivated ${staff}`, tone: "success" };
    case "staff.password_reset":
      return { title: `Gave ${staff} a new temporary password`, tone: "warning" };
    case "staff.outlets_changed": {
      const count = (value: unknown) => (Array.isArray(value) ? value.length : 0);
      const parts = [count(d.added) > 0 ? `added to ${count(d.added)}` : "", count(d.removed) > 0 ? `removed from ${count(d.removed)}` : ""].filter(Boolean);
      return { title: `Changed the outlets of ${staff}`, detail: parts.length > 0 ? `Outlets: ${parts.join(", ")}` : undefined, tone: "warning" };
    }
    case "staff.signed_out":
      return { title: `Signed ${staff} out on every device`, tone: "warning" };
    case "restaurant.profile_created":
      return { title: "Completed the restaurant profile", tone: "success" };
    case "restaurant.updated":
      return { title: "Updated the restaurant profile", detail: changedFields(d.changes), tone: "neutral" };
    case "outlet.created":
      return { title: `Added outlet ${String(d.name ?? "")}`.trim(), detail: d.code ? `Code: ${String(d.code)}` : undefined, tone: "success" };
    case "outlet.updated":
      return { title: `Updated outlet ${String(d.name ?? "")}`.trim(), detail: changedFields(d.changes), tone: "neutral" };
    case "outlet.deactivated":
      return { title: `Deactivated outlet ${String(d.name ?? "")}`.trim(), detail: d.reason ? `Reason: ${String(d.reason)}` : undefined, tone: "danger" };
    case "outlet.activated":
      return { title: `Reactivated outlet ${String(d.name ?? "")}`.trim(), tone: "success" };
    case "outlet.settings_updated":
      return { title: `Changed the settings of outlet ${String(d.name ?? "")}`.trim(), detail: changedFields(d.changes), tone: "neutral" };
    case "outlet.hours_updated":
      return { title: `Changed the opening hours of outlet ${String(d.name ?? "")}`.trim(), tone: "neutral" };
    case "outlet.special_day_set":
      return {
        title: `Set special hours for outlet ${String(d.name ?? "")}`.trim(),
        detail: `${String(d.date ?? "")}: ${Array.isArray(d.slots) && d.slots.length === 0 ? "closed" : "different hours"}`,
        tone: "neutral",
      };
    case "outlet.special_day_removed":
      return { title: `Removed special hours for outlet ${String(d.name ?? "")}`.trim(), detail: String(d.date ?? ""), tone: "neutral" };
    case "menu.category_created":
      return { title: `Added menu category ${String(d.name ?? "")}`.trim(), tone: "success" };
    case "menu.category_updated":
      return { title: `Changed menu category ${String(d.name ?? "")}`.trim(), detail: changedFields(d.changes), tone: "neutral" };
    case "menu.category_archived":
      return { title: `Archived menu category ${String(d.name ?? "")}`.trim(), tone: "warning" };
    case "menu.category_restored":
      return { title: `Restored menu category ${String(d.name ?? "")}`.trim(), tone: "success" };
    case "menu.category_deleted":
      return { title: `Deleted menu category ${String(d.name ?? "")}`.trim(), tone: "danger" };
    case "menu.categories_reordered":
      return { title: "Changed the order of the menu categories", tone: "neutral" };
    case "menu.item_created":
      return { title: `Added menu item ${String(d.name ?? "")}`.trim(), tone: "success" };
    case "menu.item_updated":
      return { title: `Changed menu item ${String(d.name ?? "")}`.trim(), detail: changedFields(d.changes), tone: "neutral" };
    case "menu.item_archived":
      return { title: `Archived menu item ${String(d.name ?? "")}`.trim(), tone: "warning" };
    case "menu.item_restored":
      return { title: `Restored menu item ${String(d.name ?? "")}`.trim(), tone: "success" };
    case "menu.item_variants_changed":
      return { title: `Changed the sizes of menu item ${String(d.name ?? "")}`.trim(), tone: "neutral" };
    case "menu.item_addons_changed":
      return { title: `Changed the add-ons of menu item ${String(d.name ?? "")}`.trim(), tone: "neutral" };
    case "menu.addon_group_created":
      return { title: `Added add-on group ${String(d.name ?? "")}`.trim(), tone: "success" };
    case "menu.addon_group_updated":
      return { title: `Changed add-on group ${String(d.name ?? "")}`.trim(), tone: "neutral" };
    case "menu.addon_group_deleted":
      return { title: `Deleted add-on group ${String(d.name ?? "")}`.trim(), tone: "danger" };
    case "menu.outlet_price_changed":
      return { title: `Changed the price of ${String(d.name ?? "")} at ${String(d.outletName ?? "an outlet")}`, detail: priceChanges(d.prices), tone: "warning" };
    case "menu.outlet_menu_changed": {
      const channel = typeof d.channel === "string" ? ` for ${d.channel.replace("_", "-")} orders` : "";
      const parts = [Number(d.switchedOff) > 0 ? `${String(d.switchedOff)} switched off` : "", Number(d.switchedOn) > 0 ? `${String(d.switchedOn)} switched on` : ""].filter(Boolean);
      return { title: `Changed what ${String(d.outletName ?? "an outlet")} sells${channel}`, detail: parts.join(", ") || undefined, tone: "neutral" };
    }
    case "menu.outlet_menu_copied":
      return { title: `Copied the menu of ${String(d.fromOutletName ?? "an outlet")} to ${String(d.outletName ?? "an outlet")}`, tone: "warning" };
    case "menu.channel_menu_copied":
      return { title: `Copied an order type's menu at ${String(d.outletName ?? "an outlet")}`, detail: `${typeof d.from === "string" ? d.from.replace("_", "-") : "all order types"} → ${String(d.to ?? "").replace("_", "-")}`, tone: "neutral" };
    case "menu.item_unavailable":
      return { title: `Marked ${String(d.name ?? "an item")} sold out at ${String(d.outletName ?? "an outlet")}`, detail: d.until ? "For today" : "Until switched back", tone: "warning" };
    case "menu.item_available":
      return { title: `Marked ${String(d.name ?? "an item")} back in stock at ${String(d.outletName ?? "an outlet")}`, tone: "success" };
    case "menu.item_image_added":
      return { title: `Added a photo to menu item ${String(d.name ?? "")}`.trim(), tone: "neutral" };
    case "menu.item_image_replaced":
      return { title: `Replaced the photo of menu item ${String(d.name ?? "")}`.trim(), tone: "neutral" };
    case "menu.item_image_removed":
      return { title: `Removed the photo of menu item ${String(d.name ?? "")}`.trim(), tone: "neutral" };
    case "menu.tax_rate_created":
      return { title: `Added GST rate ${String(d.name ?? "")}`.trim(), tone: "success" };
    case "menu.tax_rate_updated":
      return { title: `Changed GST rate ${String(d.name ?? "")}`.trim(), detail: changedFields(d.changes), tone: "warning" };
    case "bill.line_discount_applied":
      return { title: `Gave ${billDiscount(d)} on ${String(d.item ?? "an item")}${atOutlet(d)}`, detail: reasonOf(d), tone: "warning" };
    case "bill.line_discount_removed":
      return { title: `Removed the discount on ${String(d.item ?? "an item")}${atOutlet(d)}`, tone: "neutral" };
    case "bill.discount_applied":
      return { title: `Gave ${billDiscount(d)} on a bill${atOutlet(d)}`, detail: reasonOf(d), tone: "warning" };
    case "bill.discount_removed":
      return { title: `Removed the discount on a bill${atOutlet(d)}`, tone: "neutral" };
    case "bill.service_charge_removed":
      return { title: `Took the service charge off a bill${atOutlet(d)}`, detail: reasonOf(d), tone: "warning" };
    case "bill.service_charge_restored":
      return { title: `Put the service charge back on a bill${atOutlet(d)}`, tone: "neutral" };
    case "bill.line_voided":
      return { title: `Voided ${Number(d.quantity) || 1} × ${String(d.item ?? "an item")} sent to the kitchen${atOutlet(d)}`, detail: reasonOf(d), tone: "danger" };
    case "bill.line_quantity_reduced":
      return { title: `Reduced ${String(d.item ?? "an item")} sent to the kitchen from ${String(d.from ?? "")} to ${String(d.to ?? "")}${atOutlet(d)}`, detail: reasonOf(d), tone: "danger" };
    case "bill.cancelled":
      return { title: `Cancelled ${typeof d.invoiceNumber === "string" && d.invoiceNumber ? `bill ${d.invoiceNumber}` : "a bill"}${typeof d.totalPaise === "number" && d.totalPaise > 0 ? ` of ${formatInr(d.totalPaise)}` : ""}${atOutlet(d)}`, detail: reasonOf(d), tone: "danger" };
    case "order.cancelled":
      return { title: `Cancelled order #${Number(d.orderNumber) || ""}${d.afterKitchen ? " after it went to the kitchen" : ""}${atOutlet(d)}`, detail: reasonOf(d), tone: "danger" };
    case "order.item_cancelled":
      return { title: `Cancelled ${Number(d.quantity) || 1} × ${String(d.item ?? "an item")} sent to the kitchen on order #${Number(d.orderNumber) || ""}${atOutlet(d)}`, detail: reasonOf(d), tone: "danger" };
    case "order.item_reduced":
      return { title: `Reduced ${String(d.item ?? "an item")} sent to the kitchen from ${String(d.from ?? "")} to ${String(d.to ?? "")} on order #${Number(d.orderNumber) || ""}${atOutlet(d)}`, detail: reasonOf(d), tone: "danger" };
    case "order.merged":
      return { title: `Merged order #${Number(d.orderNumber) || ""} into order #${Number(d.into) || ""}${atOutlet(d)}`, tone: "warning" };
    case "order.split":
      return { title: `Split order #${Number(d.orderNumber) || ""}: some items moved to order #${Number(d.into) || ""}${atOutlet(d)}`, tone: "warning" };
    case "bill.printed":
      return { title: `Printed bill ${String(d.invoiceNumber ?? "")}${atOutlet(d)}`, tone: "neutral" };
    case "bill.reprinted":
      return { title: `Printed a duplicate of bill ${String(d.invoiceNumber ?? "")}${atOutlet(d)}`, detail: `Copy ${Number(d.copy) || 2}`, tone: "warning" };
    case "printer.added":
      return { title: `Added printer ${String(d.name ?? "")}${atOutlet(d)}`, tone: "success" };
    case "printer.updated":
      return { title: `Changed printer ${String(d.name ?? "")}${atOutlet(d)}`, tone: "neutral" };
    case "printer.deactivated":
      return { title: `Switched off printer ${String(d.name ?? "")}${atOutlet(d)}`, tone: "warning" };
    case "printer.reactivated":
      return { title: `Switched on printer ${String(d.name ?? "")}${atOutlet(d)}`, tone: "success" };
    case "bill.refunded":
      return {
        title: `Refunded ${formatInr(Number(d.amountPaise) || 0)} by ${d.method === "upi" ? "UPI" : String(d.method ?? "")} on bill ${String(d.invoiceNumber ?? "")}${atOutlet(d)}`,
        detail: [reasonOf(d), d.full ? "Everything paid is now refunded" : ""].filter(Boolean).join(" · "),
        tone: "danger",
      };
    case "bill.issued":
      return { title: `Issued bill ${String(d.invoiceNumber ?? "")}${typeof d.totalPaise === "number" ? ` for ${formatInr(d.totalPaise)}` : ""}${atOutlet(d)}`, tone: "neutral" };
    case "bill.payment_recorded":
      return {
        title: `Took ${formatInr(Number(d.amountPaise) || 0)} by ${d.method === "upi" ? "UPI" : String(d.method ?? "")} for bill ${String(d.invoiceNumber ?? "")}${atOutlet(d)}`,
        detail: [d.paidInFull ? "Paid in full" : "Part payment", typeof d.reference === "string" && d.reference ? `Reference: ${d.reference}` : ""].filter(Boolean).join(" · "),
        tone: "success",
      };
    case "cash.register_opened":
      return { title: `Opened the cash register${atOutlet(d)}`, detail: `Opening cash: ${formatInr(Number(d.openingPaise) || 0)}`, tone: "neutral" };
    case "cash.added":
      return { title: `Put ${formatInr(Number(d.amountPaise) || 0)} into the cash drawer${atOutlet(d)}`, detail: reasonOf(d), tone: "neutral" };
    case "cash.taken_out":
      return { title: `Took ${formatInr(Number(d.amountPaise) || 0)} out of the cash drawer${atOutlet(d)}`, detail: reasonOf(d), tone: "warning" };
    case "cash.register_closed": {
      const difference = Number(d.differencePaise) || 0;
      const note = typeof d.note === "string" && d.note ? ` · Note: ${d.note}` : "";
      return {
        title: `Closed the cash register${atOutlet(d)}`,
        detail: `Counted ${formatInr(Number(d.countedPaise) || 0)}, expected ${formatInr(Number(d.expectedPaise) || 0)}: ${difference === 0 ? "matches" : `${formatInr(Math.abs(difference))} ${difference < 0 ? "short" : "over"}`}${note}`,
        tone: difference === 0 ? "success" : "danger",
      };
    }
    case "restaurant.onboarding_completed":
      return { title: "Finished setting up the restaurant", tone: "success" };
    case "restaurant.outlet_defaults_updated":
      return { title: "Changed the default outlet settings", detail: changedFields(d.changes), tone: "neutral" };
    default:
      return { title: entry.action, tone: "neutral" };
  }
}
