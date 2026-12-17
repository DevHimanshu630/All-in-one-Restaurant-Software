import { describe, expect, it } from "vitest";
import { formatRate, parseRate, parseRupees, priceProblem, priceWithTax, rupeesText, taxLine } from "./menu";

describe("menu helpers", () => {
  it("shows rates as percentages", () => {
    expect(formatRate(500)).toBe("5%");
    expect(formatRate(250)).toBe("2.5%");
    expect(formatRate(1225)).toBe("12.25%");
    expect(formatRate(0)).toBe("0%");
  });

  it("reads a typed percentage", () => {
    expect(parseRate("5")).toBe(500);
    expect(parseRate(" 2.5 % ")).toBe(250);
    expect(parseRate("12.25")).toBe(1225);
    expect(parseRate("100")).toBe(10000);
    expect(parseRate("101")).toBeUndefined();
    expect(parseRate("5.555")).toBeUndefined();
    expect(parseRate("five")).toBeUndefined();
    expect(parseRate("")).toBeUndefined();
  });

  it("reads a typed price without decimal mistakes", () => {
    expect(parseRupees("249")).toBe(24900);
    expect(parseRupees("249.5")).toBe(24950);
    expect(parseRupees("₹ 1,249.50")).toBe(124950);
    expect(parseRupees("0")).toBe(0);
    expect(parseRupees("0.07")).toBe(7);
    expect(parseRupees("19.99")).toBe(1999);
    expect(parseRupees("249.555")).toBeUndefined();
    expect(parseRupees("-5")).toBeUndefined();
    expect(parseRupees("abc")).toBeUndefined();
  });

  it("puts a price back into a field", () => {
    expect(rupeesText(24900)).toBe("249");
    expect(rupeesText(24950)).toBe("249.50");
    expect(rupeesText(5)).toBe("0.05");
    expect(rupeesText(0)).toBe("0");
  });

  it("explains a wrong price", () => {
    expect(priceProblem("")).toMatch(/Enter a price/);
    expect(priceProblem("12.345")).toMatch(/such as/);
    expect(priceProblem("0")).toBeUndefined();
  });

  it("says where an item's GST comes from", () => {
    expect(taxLine({ id: "x", name: "GST 5%", rateBps: 500, source: "default" })).toBe("GST 5% · restaurant default");
    expect(taxLine({ id: "x", name: "GST 18%", rateBps: 1800, source: "category" })).toBe("GST 18% · from its category");
  });

  it("works out what the guest pays", () => {
    expect(priceWithTax(10000, 500, false)).toBe("The guest pays ₹105.00 with GST at 5%.");
    expect(priceWithTax(10500, 500, true)).toBe("Includes ₹5.00 GST at 5%.");
    expect(priceWithTax(10000, 0, false)).toBe("No GST is charged on this item.");
  });
});
