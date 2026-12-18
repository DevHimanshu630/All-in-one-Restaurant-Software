import { describe, expect, it } from "vitest";
import { type ActivityEntry, describeActivity } from "./activity";

const entry = (action: string, details: Record<string, unknown> = {}): ActivityEntry => ({
  id: "1",
  action,
  user: null,
  details,
  ip: null,
  device: "Chrome on Windows",
  createdAt: "2026-12-16T09:00:00.000Z",
});
const nameOf = (id: string) => (id === "s1" ? "Ravi Kumar" : undefined);

describe("describeActivity", () => {
  it("explains a failed sign-in with its reason", () => {
    expect(describeActivity(entry("auth.login_failed", { reason: "wrong_password" }), nameOf)).toEqual({
      title: "Sign-in failed",
      detail: "Wrong password",
      tone: "danger",
    });
  });

  it("names the staff member and shows old and new role", () => {
    expect(describeActivity(entry("staff.role_changed", { staffId: "s1", from: "cashier", to: "manager" }), nameOf)).toEqual({
      title: "Changed the role of Ravi Kumar",
      detail: "Cashier → Manager",
      tone: "warning",
    });
  });

  it("falls back to 'a staff member' when the name is not known", () => {
    expect(describeActivity(entry("staff.deactivated", { staffId: "gone", reason: "Left" }), nameOf)).toMatchObject({
      title: "Deactivated a staff member",
      detail: "Reason: Left",
    });
  });

  it("counts devices with the right plural", () => {
    expect(describeActivity(entry("auth.other_sessions_ended", { count: 1 }), nameOf).title).toBe("Signed out 1 other device");
    expect(describeActivity(entry("auth.other_sessions_ended", { count: 3 }), nameOf).title).toBe("Signed out 3 other devices");
  });

  it("lists which fields of the profile or an outlet changed", () => {
    expect(
      describeActivity(entry("outlet.updated", { name: "Bandra", changes: { phone: { from: "a", to: "b" }, pinCode: { from: "1", to: "2" } } }), nameOf),
    ).toEqual({ title: "Updated outlet Bandra", detail: "Changed: phone, PIN code", tone: "neutral" });
    expect(describeActivity(entry("outlet.deactivated", { name: "Bandra", reason: "Renovation" }), nameOf)).toMatchObject({
      title: "Deactivated outlet Bandra",
      detail: "Reason: Renovation",
    });
  });

  it("puts billing actions in words, with the outlet and the reason", () => {
    const at = { outletName: "Andheri" };
    expect(describeActivity(entry("bill.line_discount_applied", { ...at, item: "Masala Tea", type: "percent", value: 1250, reason: "Regular guest" }), nameOf)).toEqual({
      title: "Gave 12.5% off on Masala Tea at Andheri",
      detail: "Reason: Regular guest",
      tone: "warning",
    });
    expect(describeActivity(entry("bill.discount_applied", { type: "amount", value: 5000, reason: "Offer" }), nameOf).title).toBe("Gave ₹50.00 off on a bill");
    expect(describeActivity(entry("bill.service_charge_removed", { ...at, reason: "Guest asked" }), nameOf)).toMatchObject({ title: "Took the service charge off a bill at Andheri", detail: "Reason: Guest asked" });
    expect(describeActivity(entry("bill.line_voided", { ...at, item: "Dal", quantity: 2, reason: "Guest left" }), nameOf)).toMatchObject({ title: "Voided 2 × Dal sent to the kitchen at Andheri", tone: "danger" });
    expect(describeActivity(entry("bill.cancelled", { ...at, totalPaise: 6300, reason: "Wrong order" }), nameOf)).toEqual({ title: "Cancelled a bill of ₹63.00 at Andheri", detail: "Reason: Wrong order", tone: "danger" });
    expect(describeActivity(entry("bill.cancelled", { totalPaise: 0, reason: "Empty bill" }), nameOf).title).toBe("Cancelled a bill");
  });

  it("puts payments and the cash register in words", () => {
    const at = { outletName: "Andheri" };
    expect(describeActivity(entry("bill.issued", { ...at, invoiceNumber: "AND-2627-000012", totalPaise: 41000 }), nameOf).title).toBe("Issued bill AND-2627-000012 for ₹410.00 at Andheri");
    expect(describeActivity(entry("bill.payment_recorded", { ...at, invoiceNumber: "AND-2627-000012", method: "upi", amountPaise: 41000, reference: "4345", paidInFull: true }), nameOf)).toEqual({
      title: "Took ₹410.00 by UPI for bill AND-2627-000012 at Andheri",
      detail: "Paid in full · Reference: 4345",
      tone: "success",
    });
    expect(describeActivity(entry("cash.taken_out", { ...at, amountPaise: 12000, reason: "Milk supplier" }), nameOf)).toMatchObject({ title: "Took ₹120.00 out of the cash drawer at Andheri", detail: "Reason: Milk supplier" });
    expect(describeActivity(entry("cash.register_closed", { ...at, expectedPaise: 251900, countedPaise: 251400, differencePaise: -500, note: "Coins" }), nameOf)).toEqual({
      title: "Closed the cash register at Andheri",
      detail: "Counted ₹2,514.00, expected ₹2,519.00: ₹5.00 short · Note: Coins",
      tone: "danger",
    });
    expect(describeActivity(entry("cash.register_closed", { expectedPaise: 100, countedPaise: 100, differencePaise: 0 }), nameOf)).toMatchObject({ detail: "Counted ₹1.00, expected ₹1.00: matches", tone: "success" });
  });

  it("puts refunds and the cancelling of issued bills in words", () => {
    expect(describeActivity(entry("bill.refunded", { outletName: "Andheri", invoiceNumber: "AND-2627-000012", method: "cash", amountPaise: 2000, reason: "Cold tea", full: false }), nameOf)).toEqual({
      title: "Refunded ₹20.00 by cash on bill AND-2627-000012 at Andheri",
      detail: "Reason: Cold tea",
      tone: "danger",
    });
    expect(describeActivity(entry("bill.cancelled", { invoiceNumber: "AND-2627-000012", totalPaise: 4200, reason: "Guest left" }), nameOf).title).toBe("Cancelled bill AND-2627-000012 of ₹42.00");
  });

  it("puts printing and printers in words", () => {
    expect(describeActivity(entry("bill.printed", { outletName: "Andheri", invoiceNumber: "AND-2627-000012", copy: 1 }), nameOf).title).toBe("Printed bill AND-2627-000012 at Andheri");
    expect(describeActivity(entry("bill.reprinted", { invoiceNumber: "AND-2627-000012", copy: 3 }), nameOf)).toEqual({ title: "Printed a duplicate of bill AND-2627-000012", detail: "Copy 3", tone: "warning" });
    expect(describeActivity(entry("printer.deactivated", { outletName: "Andheri", name: "Counter printer" }), nameOf).title).toBe("Switched off printer Counter printer at Andheri");
  });

  it("puts order actions in words", () => {
    expect(describeActivity(entry("order.cancelled", { outletName: "Andheri", orderNumber: 12, afterKitchen: true, reason: "Guests left" }), nameOf)).toEqual({ title: "Cancelled order #12 after it went to the kitchen at Andheri", detail: "Reason: Guests left", tone: "danger" });
    expect(describeActivity(entry("order.item_cancelled", { orderNumber: 12, item: "Tea", quantity: 2, reason: "Spilt" }), nameOf).title).toBe("Cancelled 2 × Tea sent to the kitchen on order #12");
    expect(describeActivity(entry("order.merged", { orderNumber: 13, into: 12 }), nameOf).title).toBe("Merged order #13 into order #12");
    expect(describeActivity(entry("order.split", { orderNumber: 12, into: 14 }), nameOf).title).toBe("Split order #12: some items moved to order #14");
  });

  it("shows an action it does not know as it is stored", () => {
    expect(describeActivity(entry("billing.refunded"), nameOf).title).toBe("billing.refunded");
  });
});
