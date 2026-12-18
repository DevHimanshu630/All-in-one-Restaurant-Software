import { describe, expect, it } from "vitest";
import { formatInr, groupIndian, parseRupees, rupeesInput } from "./money";

describe("money", () => {
  it("groups digits in lakhs and crores", () => {
    expect(groupIndian("999")).toBe("999");
    expect(groupIndian("1000")).toBe("1,000");
    expect(groupIndian("100000")).toBe("1,00,000");
    expect(groupIndian("12345678")).toBe("1,23,45,678");
  });

  it("formats paise as rupees", () => {
    expect(formatInr(12550)).toBe("₹125.50");
    expect(formatInr(1234567850)).toBe("₹1,23,45,678.50");
    expect(formatInr(5)).toBe("₹0.05");
    expect(formatInr(-24900)).toBe("-₹249.00");
    expect(formatInr(24900, { trim: true })).toBe("₹249");
    expect(formatInr(24950, { trim: true })).toBe("₹249.50");
    expect(formatInr(12.5)).toBe("—");
  });
});

describe("parseRupees", () => {
  it("reads rupees as paise without decimal arithmetic", () => {
    expect(parseRupees("410")).toBe(41000);
    expect(parseRupees(" ₹1,250.5 ")).toBe(125050);
    expect(parseRupees("0.07")).toBe(7);
    expect(parseRupees("0")).toBe(0);
    expect(parseRupees("19.99")).toBe(1999);
  });
  it("refuses what is not an amount", () => {
    for (const text of ["", "abc", "-5", "1.234", "1e3", "12."]) expect(parseRupees(text)).toBeUndefined();
  });
  it("writes paise back as the text to edit", () => {
    expect(rupeesInput(41000)).toBe("410");
    expect(rupeesInput(125050)).toBe("1250.50");
    expect(rupeesInput(7)).toBe("0.07");
  });
});
