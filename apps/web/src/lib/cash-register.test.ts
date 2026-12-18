import { describe, expect, it } from "vitest";
import { differenceText, whenText } from "./cash-register";

describe("cash register words", () => {
  it("says whether a count matches, is short or is over", () => {
    expect(differenceText(0)).toBe("Matches");
    expect(differenceText(-500)).toBe("₹5.00 short");
    expect(differenceText(125000)).toBe("₹1,250.00 over");
  });
  it("writes a time in Indian time", () => {
    expect(whenText("2026-12-18T05:12:00.000Z")).toBe("18 Dec, 10:42 am");
  });
});
