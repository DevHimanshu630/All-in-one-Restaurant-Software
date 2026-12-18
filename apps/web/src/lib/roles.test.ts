import { describe, expect, it } from "vitest";
import { permissionChanges, samePermissions } from "./roles";

describe("permissionChanges", () => {
  const labels = { "orders.manage": "Take orders", "kitchen.use": "Use the kitchen screen" };
  it("names what is switched on and off", () => {
    expect(permissionChanges(["orders.manage"], ["kitchen.use"], labels)).toEqual({ added: ["Use the kitchen screen"], removed: ["Take orders"] });
  });
  it("falls back to the key for a permission without a label", () => {
    expect(permissionChanges([], ["new.thing"], labels).added).toEqual(["new.thing"]);
  });
  it("is empty when nothing changed", () => {
    expect(permissionChanges(["orders.manage"], ["orders.manage"], labels)).toEqual({ added: [], removed: [] });
  });
});

describe("samePermissions", () => {
  it("ignores the order", () => {
    expect(samePermissions(["a", "b"], ["b", "a"])).toBe(true);
    expect(samePermissions(["a"], ["a", "b"])).toBe(false);
  });
});
