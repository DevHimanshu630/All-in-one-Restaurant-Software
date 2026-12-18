import { describe, expect, it } from "vitest";
import { elapsed, eventText, itemChoices, nextStep, orderPlace, statusLabel } from "./orders";

describe("order words", () => {
  it("says where an order is for", () => {
    expect(orderPlace({ orderType: "dine_in", table: { id: "t", name: "4" }, customerName: "Meera" })).toBe("Table 4");
    expect(orderPlace({ orderType: "dine_in", table: { id: "t", name: "Garden 2" }, customerName: null })).toBe("Garden 2");
    expect(orderPlace({ orderType: "takeaway", table: null, customerName: "Meera" })).toBe("Meera");
    expect(orderPlace({ orderType: "delivery", table: null, customerName: null })).toBe("Delivery");
    expect(orderPlace({ orderType: "dine_in", table: null, customerName: null })).toBe("No table");
  });
  it("says how long ago", () => {
    const now = Date.parse("2026-12-18T10:00:00Z");
    expect(elapsed("2026-12-18T09:59:40Z", now)).toBe("just now");
    expect(elapsed("2026-12-18T09:48:00Z", now)).toBe("12 min");
    expect(elapsed("2026-12-18T08:55:00Z", now)).toBe("1 h 05 min");
  });
  it("puts the size and add-ons of an item on one row", () => {
    expect(itemChoices({ variantName: "Full", modifiers: [{ groupName: "Bread", name: "Naan", pricePaise: 3000 }] })).toBe("Full · Naan");
    expect(itemChoices({ variantName: null, modifiers: [] })).toBe("");
  });
});

describe("nextStep", () => {
  const bill = (status: string) => ({ id: "b", status, invoiceNumber: null, totalPaise: 100, duePaise: 0 });
  it("walks a dine-in order to served, and completes it only when paid", () => {
    expect(nextStep({ status: "open", orderType: "dine_in", bill: null })).toBeUndefined();
    expect(nextStep({ status: "confirmed", orderType: "dine_in", bill: null })?.status).toBe("preparing");
    expect(nextStep({ status: "preparing", orderType: "dine_in", bill: null })?.status).toBe("ready");
    expect(nextStep({ status: "ready", orderType: "dine_in", bill: null })).toEqual({ status: "served", label: "Mark as served" });
    expect(nextStep({ status: "served", orderType: "dine_in", bill: bill("draft") })).toBeUndefined();
    expect(nextStep({ status: "served", orderType: "dine_in", bill: bill("paid") })?.status).toBe("completed");
  });
  it("hands a takeaway order over when it is ready: that finishes it when paid, and leaves it open when not", () => {
    expect(nextStep({ status: "ready", orderType: "takeaway", bill: null })).toEqual({ status: "served", label: "Mark as handed over" });
    expect(nextStep({ status: "served", orderType: "takeaway", bill: null })).toBeUndefined();
    expect(nextStep({ status: "ready", orderType: "takeaway", bill: bill("paid") })).toEqual({ status: "completed", label: "Mark as handed over" });
    expect(nextStep({ status: "ready", orderType: "delivery", bill: bill("paid") })?.label).toBe("Mark as sent out");
  });
});

describe("statusLabel", () => {
  it("says handed over or sent out for food that leaves", () => {
    expect(statusLabel({ status: "served", orderType: "dine_in" })).toBe("Served");
    expect(statusLabel({ status: "served", orderType: "takeaway" })).toBe("Handed over");
    expect(statusLabel({ status: "served", orderType: "delivery" })).toBe("Sent out");
    expect(statusLabel({ status: "ready", orderType: "takeaway" })).toBe("Ready");
  });
});

describe("eventText", () => {
  it("tells the timeline in words", () => {
    expect(eventText({ type: "items_added", detail: { items: [{ name: "Tea", quantity: 2 }, { name: "Cake", quantity: 1 }] } })).toEqual({ title: "Items added", detail: "2 × Tea, 1 × Cake" });
    expect(eventText({ type: "sent_to_kitchen", detail: { ticket: 2, items: [{ name: "Tea", quantity: 1 }] } })).toEqual({ title: "Sent to the kitchen · ticket 2", detail: "1 × Tea" });
    expect(eventText({ type: "item_cancelled", detail: { item: "Tea", quantity: 1, reason: "Spilt" } }).detail).toBe("1 × Tea · Spilt");
    expect(eventText({ type: "status_changed", detail: { from: "confirmed", to: "ready" } })).toEqual({ title: "Status: Ready", detail: "Was: In the kitchen" });
    expect(eventText({ type: "table_transferred", detail: { from: "4", to: "9" } })).toEqual({ title: "Moved to table 9", detail: "From table 4" });
    expect(eventText({ type: "kitchen_ready", detail: { ticket: 12, items: [{ name: "Tea", quantity: 2 }] } })).toEqual({ title: "Ready in the kitchen · ticket 12", detail: "2 × Tea" });
    expect(eventText({ type: "something_new", detail: {} }).title).toBe("something_new");
  });
});
