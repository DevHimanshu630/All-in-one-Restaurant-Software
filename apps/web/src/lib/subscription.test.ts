import { describe, expect, it } from "vitest";
import { atLimit, choiceLabel, type Entitlements, invoiceState, overLimit, priceText, subscriptionNotice, usageText, yearlySaving } from "./subscription";

const features = { kitchen_display: true, inventory: true, recipes: true, purchasing: false };
const limits = { outlets: 3, staff: 25, menu_items: 500 };
const entitlements = (status: Entitlements["status"]): Entitlements => ({
  status,
  access: status === "trial" || status === "active" || status === "grace" ? "full" : "read_only",
  plan: { code: "growth", name: "Growth" },
  features,
  limits,
});

describe("prices", () => {
  it("are written per month or per year, without paise when they are whole", () => {
    expect(priceText(199_900, "monthly")).toBe("₹1,999 a month");
    expect(priceText(1_999_050, "yearly")).toBe("₹19,990.50 a year");
    expect(priceText(null, "yearly")).toBe("Not sold yearly");
  });

  it("show what a year saves, and nothing when it saves nothing", () => {
    expect(yearlySaving({ monthly: 199_900, yearly: 1_999_000 })).toBe(17);
    expect(yearlySaving({ monthly: 100_000, yearly: 1_200_000 })).toBe(0);
    expect(yearlySaving({ monthly: 100_000, yearly: null })).toBe(0);
  });
});

describe("usage against a limit", () => {
  it("reads naturally with and without a limit", () => {
    expect(usageText(3, 5)).toBe("3 of 5");
    expect(usageText(12, null)).toBe("12, no limit");
    expect([atLimit(3, 3), atLimit(2, 3), atLimit(9, null)]).toEqual([true, false, false]);
    expect([overLimit(4, 3), overLimit(3, 3), overLimit(9, null)]).toEqual([true, false, false]);
  });
});

describe("the button on a plan", () => {
  const growth = { code: "growth", prices: { monthly: 199_900, yearly: 1_999_000 } };
  const pro = { code: "pro", prices: { monthly: 349_900, yearly: null } };
  const starter = { code: "starter", prices: { monthly: 99_900, yearly: 999_000 } };
  const active = { status: "active" as const, plan: { code: "growth", name: "Growth" }, cycle: "monthly" as const, pricePaise: 199_900, changeAtRenewal: null };

  it("says what the choice would be for a paying restaurant", () => {
    expect(choiceLabel(active, growth, "monthly")).toEqual({ label: "Your plan", disabled: true });
    expect(choiceLabel(active, pro, "monthly")).toEqual({ label: "Upgrade", disabled: false });
    expect(choiceLabel(active, starter, "monthly")).toEqual({ label: "Switch at renewal", disabled: false });
    expect(choiceLabel(active, growth, "yearly")).toEqual({ label: "Switch at renewal", disabled: false });
    expect(choiceLabel(active, pro, "yearly")).toEqual({ label: "Not available", disabled: true });
  });

  it("marks the change that is already booked", () => {
    const booked = { ...active, changeAtRenewal: { plan: { code: "starter", name: "Starter" }, cycle: "monthly" as const } };
    expect(choiceLabel(booked, starter, "monthly")).toEqual({ label: "Booked for renewal", disabled: true });
  });

  it("is a plain choice in a trial or after the subscription ended", () => {
    expect(choiceLabel({ ...active, status: "trial" }, growth, "monthly").label).toBe("Subscribe");
    expect(choiceLabel({ ...active, status: "cancelled" }, pro, "monthly").label).toBe("Choose this plan");
  });
});

describe("the notice above every page", () => {
  const none = { trial: null, grace: null, endsAtPeriodEnd: false, period: null };

  it("is absent for a paying restaurant", () => {
    expect(subscriptionNotice(entitlements("active"), none, true)).toBeNull();
  });

  it("counts the trial down for the owner only, in its last week", () => {
    const week = { ...none, trial: { endsAt: "2027-01-06T00:00:00Z", daysLeft: 6 } };
    expect(subscriptionNotice(entitlements("trial"), week, true)).toMatchObject({ tone: "info", action: true });
    expect(subscriptionNotice(entitlements("trial"), week, false)).toBeNull();
    expect(subscriptionNotice(entitlements("trial"), { ...none, trial: { endsAt: "", daysLeft: 12 } }, true)).toBeNull();
    expect(subscriptionNotice(entitlements("trial"), { ...none, trial: { endsAt: "", daysLeft: 1 } }, true)?.text).toContain("ends in 1 day.");
  });

  it("tells everyone when payment is due or RMS is read-only, and only the owner gets the button", () => {
    const grace = { ...none, grace: { endsAt: "", daysLeft: 4 } };
    expect(subscriptionNotice(entitlements("grace"), grace, true)).toMatchObject({ tone: "danger", action: true });
    expect(subscriptionNotice(entitlements("grace"), null, false)).toMatchObject({ action: false });
    expect(subscriptionNotice(entitlements("grace"), null, false)?.text).toContain("Ask the owner.");
    expect(subscriptionNotice(entitlements("restricted"), none, false)?.text).toContain("read-only");
    expect(subscriptionNotice(entitlements("cancelled"), none, true)?.text).toContain("Subscribe again");
  });
});

describe("a row of the billing history", () => {
  it("says how it stands", () => {
    expect(invoiceState({ status: "paid", payment: null }).label).toBe("Paid");
    expect(invoiceState({ status: "void", payment: null }).label).toBe("Cancelled");
    expect(invoiceState({ status: "issued", payment: { status: "failed", method: "upi", at: "" } }).label).toBe("Payment failed");
    expect(invoiceState({ status: "issued", payment: { status: "review", method: "upi", at: "" } }).label).toBe("Being checked");
    expect(invoiceState({ status: "issued", payment: null }).label).toBe("To pay");
  });
});
