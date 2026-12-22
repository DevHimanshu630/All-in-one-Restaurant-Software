import { describe, expect, it } from "vitest";
import { changeText, costText, grossOf, kitchenUnit, parsePercent, percentText, type RecipeTarget, targetState, unitValue } from "./recipes";

const target = (over: Partial<RecipeTarget>): RecipeTarget => ({ kind: "dish", menuItemId: "m", variantId: null, optionId: null, itemId: null, name: "Chai", detail: null, group: "Drinks", base: false, pricePaise: 2000, netPricePaise: 2000, recipe: null, inherits: false, cost: null, ...over });
const units = [
  { value: "g", label: "g", factor: 1 },
  { value: "kg", label: "kg", factor: 1000 },
  { value: "pack-1", label: "Bag", factor: 25000 },
];

describe("recipes", () => {
  it("says how a dish stands for its recipe", () => {
    expect(targetState(target({}))).toBe("none");
    expect(targetState(target({ inherits: true }))).toBe("inherits");
    expect(targetState(target({ recipe: { id: "r", status: "draft", version: 1, multiplier: null } }))).toBe("draft");
    expect(targetState(target({ recipe: { id: "r", status: "archived", version: 1, multiplier: null } }))).toBe("archived");
    // Its own recipe in use wins over the one it would otherwise share.
    expect(targetState(target({ inherits: true, recipe: { id: "r", status: "active", version: 2, multiplier: 0.5 } }))).toBe("active");
  });

  it("reads a percentage of at most two decimals", () => {
    expect(parsePercent("")).toBe(0);
    expect(parsePercent("12.5")).toBe(12.5);
    expect(parsePercent("90")).toBe(90);
    expect(parsePercent("91")).toBeUndefined();
    expect(parsePercent("12.345")).toBeUndefined();
    expect(parsePercent("-5")).toBeUndefined();
    expect(parsePercent("100", 100)).toBe(100);
  });

  it("works out what leaves the stock for a trimmed quantity", () => {
    expect(grossOf(400, 20)).toBe(500);
    expect(grossOf(100, 0)).toBe(100);
    expect(grossOf(100, 10)).toBe(111.111);
  });

  it("offers the small unit to a cook and finds a saved unit by its label", () => {
    expect(kitchenUnit({ units, baseUnit: "g" })).toBe("g");
    expect(unitValue({ units, baseUnit: "g" }, "kg")).toBe("kg");
    expect(unitValue({ units, baseUnit: "g" }, "bag")).toBe("pack-1");
    expect(unitValue({ units, baseUnit: "g" }, "Crate")).toBe("g");
  });

  it("writes costs and their change as money", () => {
    expect(costText(840.4)).toBe("₹8.40");
    expect(costText(5625)).toBe("₹56.25");
    expect(percentText(42)).toBe("42%");
    expect(percentText(41.88)).toBe("41.88%");
    expect(percentText(42.5)).toBe("42.5%");
    expect(changeText(840, 1050)).toBe("+₹2.10 (+25%)");
    expect(changeText(1000, 900)).toBe("−₹1.00 (−10%)");
    expect(changeText(null, 900)).toBe("");
  });
});
