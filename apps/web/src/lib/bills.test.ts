import { describe, expect, it } from "vitest";
import { billState, billTitle, istDate, lineShare, cashSuggestions, paymentText, discountText, discountValueText, lineChoices, needsChoices, parseDiscountValue, priceLabel, rateText, searchItems, unitsOn } from "./bills";

describe("discount values", () => {
  it("reads a percentage in hundredths of a percent", () => {
    expect(parseDiscountValue("percent", "10")).toBe(1000);
    expect(parseDiscountValue("percent", " 12.5% ")).toBe(1250);
    expect(parseDiscountValue("percent", "100")).toBe(10000);
    expect(parseDiscountValue("percent", "100.01")).toBeUndefined();
  });
  it("reads an amount in paise", () => {
    expect(parseDiscountValue("amount", "₹49.50")).toBe(4950);
    expect(parseDiscountValue("amount", "1,250")).toBe(125000);
  });
  it("refuses what is not a usable number", () => {
    for (const text of ["", "0", "0.00", "-5", "abc", "1.234", "1e3"]) expect(parseDiscountValue("amount", text)).toBeUndefined();
  });
  it("writes a stored value back as text", () => {
    expect(discountValueText(1000)).toBe("10");
    expect(discountValueText(1250)).toBe("12.5");
    expect(discountValueText(4955)).toBe("49.55");
    expect(discountText({ type: "percent", value: 750 })).toBe("7.5% off");
    expect(discountText({ type: "amount", value: 5000 })).toBe("₹50 off");
    expect(rateText(250)).toBe("2.5%");
  });
});

describe("bill words", () => {
  it("names a bill by its table, then its customer, then its order type", () => {
    expect(billTitle({ orderType: "dine_in", tableLabel: "4", customerName: "Meera" })).toBe("Table 4");
    expect(billTitle({ orderType: "dine_in", tableLabel: "Garden 2", customerName: null })).toBe("Garden 2");
    expect(billTitle({ orderType: "takeaway", tableLabel: null, customerName: "Meera" })).toBe("Meera");
    expect(billTitle({ orderType: "takeaway", tableLabel: null, customerName: null })).toBe("Takeaway");
  });
  it("puts the size and add-ons of a line on one row", () => {
    const naan = { groupName: "Bread", name: "Naan", pricePaise: 3000 };
    const cheese = { groupName: "Extras", name: "Extra cheese", pricePaise: 4000 };
    expect(lineChoices({ variantName: "Full", modifiers: [naan, cheese] })).toBe("Full · Naan, Extra cheese");
    expect(lineChoices({ variantName: null, modifiers: [naan] })).toBe("Naan");
    expect(lineChoices({ variantName: null, modifiers: [] })).toBe("");
  });
  it("counts units without voided lines", () => {
    expect(unitsOn({ lines: [{ status: "active", quantity: 2 }, { status: "void", quantity: 5 }, { status: "active", quantity: 1 }] as never })).toBe(3);
  });
});

describe("menu on the billing screen", () => {
  const group = (options: number) => ({ id: "g", name: "Bread", minSelect: 0, maxSelect: 1, options: Array.from({ length: options }, (_, i) => ({ id: String(i), name: "x", pricePaise: 0, foodType: null })) });
  it("asks only when there is something to choose", () => {
    expect(needsChoices({ variants: [], modifierGroups: [] })).toBe(false);
    expect(needsChoices({ variants: [], modifierGroups: [group(0)] })).toBe(false);
    expect(needsChoices({ variants: [], modifierGroups: [group(2)] })).toBe(true);
    expect(needsChoices({ variants: [{ id: "v", name: "Half", pricePaise: 1, isDefault: true }] })).toBe(true);
  });
  it("shows the lowest price of an item with sizes", () => {
    expect(priceLabel({ pricePaise: 24900, variants: [] })).toBe("₹249");
    expect(priceLabel({ pricePaise: 24900, variants: [{ id: "a", name: "Full", pricePaise: 24900, isDefault: true }, { id: "b", name: "Half", pricePaise: 14950, isDefault: false }] })).toBe("from ₹149.50");
  });
  it("finds items by short code first, then by name", () => {
    const items = [
      { name: "Paneer tikka", code: "PT" },
      { name: "Tea", code: "T1" },
      { name: "Butter naan", code: "TE" },
      { name: "Iced tea", code: null },
    ];
    expect(searchItems(items, " te ").map((i) => i.name)).toEqual(["Butter naan", "Tea", "Iced tea"]);
    expect(searchItems(items, "t").map((i) => i.name)).toEqual(["Tea", "Butter naan", "Paneer tikka", "Iced tea"]);
    expect(searchItems(items, "")).toBe(items);
    expect(searchItems(items, "zzz")).toEqual([]);
  });
});

describe("payments", () => {
  it("suggests the exact amount and the next round notes", () => {
    expect(cashSuggestions(41000)).toEqual([41000, 45000, 50000, 60000]);
    expect(cashSuggestions(4200)).toEqual([4200, 5000, 10000, 20000]);
    expect(cashSuggestions(50000)).toEqual([50000, 60000, 200000]);
    expect(cashSuggestions(199950)).toEqual([199950, 200000]);
  });
  it("describes a payment in a line", () => {
    expect(paymentText({ method: "cash", reference: null, cardLast4: null })).toBe("Cash");
    expect(paymentText({ method: "upi", reference: "434512345678", cardLast4: null })).toBe("UPI · 434512345678");
    expect(paymentText({ method: "card", reference: "A1B2C3", cardLast4: "4242" })).toBe("Card · A1B2C3 · ending 4242");
  });
});

describe("history words", () => {
  it("names how a bill stands", () => {
    const state = (status: string, paidPaise = 0, refundedPaise = 0) => billState({ status: status as never, paidPaise, refundedPaise }).label;
    expect(state("draft")).toBe("Open");
    expect(state("finalised")).toBe("Unpaid");
    expect(state("partially_paid", 500)).toBe("Part paid");
    expect(state("paid", 1000)).toBe("Paid");
    expect(state("paid", 1000, 400)).toBe("Part refunded");
    expect(state("paid", 1000, 1000)).toBe("Refunded");
    expect(state("cancelled", 1000, 1000)).toBe("Cancelled");
  });
  it("works out the share of a line for some of its units", () => {
    expect(lineShare({ quantity: 4, totalPaise: 8400 }, 1)).toBe(2100);
    expect(lineShare({ quantity: 3, totalPaise: 10000 }, 1)).toBe(3333);
    expect(lineShare({ quantity: 3, totalPaise: 10000 }, 3)).toBe(10000);
  });
  it("gives the date in India", () => {
    const lateEvening = new Date("2026-12-18T19:00:00Z"); // 00:30 on the 19th in India
    expect(istDate(0, lateEvening)).toBe("2026-12-19");
    expect(istDate(-1, lateEvening)).toBe("2026-12-18");
    expect(istDate(-6, lateEvening)).toBe("2026-12-13");
  });
});
