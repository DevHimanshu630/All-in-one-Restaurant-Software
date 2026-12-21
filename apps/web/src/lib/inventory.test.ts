import { describe, expect, it } from "vitest";
import { baseText, daysText, defaultUnit, friendlyText, openingRowsFromCsv, parseCsv, parseQuantity, plainNumber, toCsv } from "./inventory";

describe("stock quantities as text", () => {
  it("groups digits the Indian way and keeps at most three decimals", () => {
    expect(plainNumber(2500)).toBe("2,500");
    expect(plainNumber(1234567.5)).toBe("12,34,567.5");
    expect(plainNumber(0.125)).toBe("0.125");
    expect(plainNumber(-500)).toBe("-500");
    expect(plainNumber(-0.0001)).toBe("0");
  });

  it("shows the base unit, and the everyday unit when it reads better", () => {
    expect(baseText(2500, "g")).toBe("2,500 g");
    expect(friendlyText(2500, "g")).toBe("2.5 kg");
    expect(friendlyText(750, "g")).toBe("750 g");
    expect(friendlyText(1500, "ml")).toBe("1.5 L");
    expect(friendlyText(12, "pc")).toBe("12 pc");
    expect(friendlyText(-2500, "g")).toBe("-2.5 kg");
  });

  it("reads a typed quantity", () => {
    expect(parseQuantity("2.5")).toBe(2.5);
    expect(parseQuantity(" 1,250 ")).toBe(1250);
    expect(parseQuantity(".5")).toBe(0.5);
    expect(parseQuantity("0")).toBe(0);
    expect(parseQuantity("1.2345")).toBeUndefined();
    expect(parseQuantity("-1")).toBeUndefined();
    expect(parseQuantity("two")).toBeUndefined();
    expect(parseQuantity("")).toBeUndefined();
  });

  it("offers the purchase unit first, then the everyday unit", () => {
    const units = [
      { value: "kg", label: "kg", factor: 1000 },
      { value: "g", label: "g", factor: 1 },
      { value: "pack-id", label: "Bag", factor: 25000 },
    ];
    expect(defaultUnit({ purchaseUnit: units[2], units, baseUnit: "g" })).toBe("pack-id");
    expect(defaultUnit({ purchaseUnit: null, units, baseUnit: "g" })).toBe("kg");
    expect(defaultUnit({ purchaseUnit: null, units: [{ value: "pc", label: "pc", factor: 1 }], baseUnit: "pc" })).toBe("pc");
  });

  it("says how far away a day is", () => {
    expect(daysText(0)).toBe("today");
    expect(daysText(1)).toBe("in 1 day");
    expect(daysText(3)).toBe("in 3 days");
    expect(daysText(-2)).toBe("2 days ago");
  });
});

describe("CSV files", () => {
  it("writes cells with commas, quotes and line breaks safely", () => {
    expect(toCsv([["Item", "Qty"], ["Rice, basmati", 2.5], ['12" pan', null]])).toBe('Item,Qty\r\n"Rice, basmati",2.5\r\n"12"" pan",');
  });

  it("stops a spreadsheet from running a cell as a formula", () => {
    expect(toCsv([["=SUM(A1:A9)"], ["+91 98200"], ["@home"], [-5]])).toBe("'=SUM(A1:A9)\r\n'+91 98200\r\n'@home\r\n-5");
  });

  it("reads what it writes", () => {
    const rows = [["code", "note"], ["I0001", 'Bag, 25 kg "premium"'], ["I0002", "two\nlines"]];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
    expect(parseCsv("﻿a,b\r\n1,2\n\n3,4\n")).toEqual([["a", "b"], ["1", "2"], ["3", "4"]]);
  });

  it("turns an opening-stock file into rows for the server", () => {
    const { lines, problem } = openingRowsFromCsv("Code,Quantity,Unit,Cost,Batch,Expiry\nI0001,25,KG,62.50,,\nI0002,12,l,\"1,400\",B-102,2027-03-31\nI0003,abc,,free,,\n");
    expect(problem).toBeUndefined();
    expect(lines).toEqual([
      { itemCode: "I0001", quantity: "25", unit: "KG", unitCostPaise: 6250, batchNumber: undefined, expiryOn: undefined },
      { itemCode: "I0002", quantity: "12", unit: "l", unitCostPaise: 140000, batchNumber: "B-102", expiryOn: "2027-03-31" },
      // Left as typed, for the server to report against the row.
      { itemCode: "I0003", quantity: "abc", unit: undefined, unitCostPaise: "free", batchNumber: undefined, expiryOn: undefined },
    ]);
  });

  it("explains a file it cannot use", () => {
    expect(openingRowsFromCsv("code,quantity\n").problem).toMatch(/no rows/);
    expect(openingRowsFromCsv("name,amount\nRice,5\n").problem).toMatch(/"code" and "quantity"/);
  });
});
