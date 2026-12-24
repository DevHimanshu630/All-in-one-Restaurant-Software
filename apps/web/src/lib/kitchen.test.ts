import { describe, expect, it } from "vitest";
import { byStation, clock, duration, type KitchenItem, liveQuantity, nextKitchenStep, servedWord, ticketPlace, ticketSeconds, urgency } from "./kitchen";

const order = { id: "o", number: 7, orderType: "dine_in" as const, source: null, tableName: null, priority: "normal" as const, waiterId: null, waiterName: null, customerName: null, notes: null };

describe("clock", () => {
  it("shows minutes and seconds, and hours once there are any", () => {
    expect(clock(0)).toBe("00:00");
    expect(clock(275)).toBe("04:35");
    expect(clock(4325)).toBe("1:12:05");
    expect(clock(-5)).toBe("00:00");
  });
});

describe("duration", () => {
  it("uses the unit that fits", () => {
    expect(duration(null)).toBe("–");
    expect(duration(45)).toBe("45 s");
    expect(duration(720)).toBe("12 min");
    expect(duration(3900)).toBe("1 h 05 min");
  });
});

describe("urgency", () => {
  it("never warns without a target", () => {
    expect(urgency(99999, null)).toBe("ok");
    expect(urgency(99999, 0)).toBe("ok");
  });
  it("warns in the last fifth and is late at the target", () => {
    expect(urgency(11 * 60, 15)).toBe("ok");
    expect(urgency(12 * 60, 15)).toBe("soon");
    expect(urgency(15 * 60, 15)).toBe("late");
  });
});

describe("ticketSeconds", () => {
  const createdAt = "2026-12-18T10:00:00.000Z";
  const now = new Date("2026-12-18T10:05:00.000Z").getTime();
  it("runs until now while the ticket is open", () => {
    expect(ticketSeconds({ createdAt, ready: null, cancelledAt: null }, now)).toBe(300);
  });
  it("stops when the ticket is ready or cancelled", () => {
    expect(ticketSeconds({ createdAt, ready: { at: "2026-12-18T10:02:00.000Z", byName: "" }, cancelledAt: null }, now)).toBe(120);
    expect(ticketSeconds({ createdAt, ready: null, cancelledAt: "2026-12-18T10:01:00.000Z" }, now)).toBe(60);
  });
});

describe("nextKitchenStep", () => {
  it("asks for Accept first only when the outlet uses that step", () => {
    expect(nextKitchenStep("new", true)).toEqual({ action: "accept", label: "Accept" });
    expect(nextKitchenStep("new", false)).toEqual({ action: "start", label: "Start preparing" });
  });
  it("goes on to preparing and ready, then offers nothing", () => {
    expect(nextKitchenStep("accepted", true)?.action).toBe("start");
    expect(nextKitchenStep("preparing", false)?.action).toBe("ready");
    expect(nextKitchenStep("ready", false)).toBeUndefined();
    expect(nextKitchenStep("cancelled", false)).toBeUndefined();
  });
});

describe("ticketPlace", () => {
  it("names the table, or the kind of order and the guest", () => {
    expect(ticketPlace({ order: { ...order, tableName: "4" } })).toBe("Table 4");
    expect(ticketPlace({ order: { ...order, tableName: "Garden 2" } })).toBe("Garden 2");
    expect(ticketPlace({ order: { ...order, orderType: "takeaway", customerName: "Meera" } })).toBe("Takeaway · Meera");
    expect(ticketPlace({ order: { ...order, orderType: "delivery" } })).toBe("Delivery");
  });
});

describe("words and counts", () => {
  it("says handed over for food that leaves", () => {
    expect(servedWord("dine_in")).toBe("Served");
    expect(servedWord("takeaway")).toBe("Handed over");
    expect(servedWord("delivery")).toBe("Sent out");
  });
  it("counts what is still wanted of a line", () => {
    expect(liveQuantity({ quantity: 3, cancelledQuantity: 2 })).toBe(1);
  });
  it("groups items by station in the order stations appear", () => {
    const item = (name: string, station: string | null) => ({ name, station: station ? { id: null, name: station } : null }) as KitchenItem;
    expect(byStation([item("Tea", "Bar"), item("Naan", "Tandoor"), item("Lassi", "Bar"), item("Salad", null)]).map((g) => [g.station, g.items.map((i) => i.name)])).toEqual([
      ["Bar", ["Tea", "Lassi"]],
      ["Tandoor", ["Naan"]],
      ["Kitchen", ["Salad"]],
    ]);
  });
});
