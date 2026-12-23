import { describe, expect, it } from "vitest";
import { defaultRange, eventLabel, monthLabel } from "./platform-billing";

describe("report dates", () => {
  it("start at the first of the month, this one or an earlier one", () => {
    expect(defaultRange("2026-12-23")).toEqual({ from: "2026-12-01", to: "2026-12-23" });
    expect(defaultRange("2026-12-23", 2)).toEqual({ from: "2026-10-01", to: "2026-12-23" });
    expect(defaultRange("2027-01-05", 2)).toEqual({ from: "2026-11-01", to: "2027-01-05" });
  });

  it("name a month", () => {
    expect(monthLabel("2026-12")).toBe("Dec 2026");
  });
});

describe("subscription history", () => {
  it("reads as words, and shows an unknown kind as it is", () => {
    expect(eventLabel("renewal_missed")).toBe("Renewal not paid: grace period started");
    expect(eventLabel("something_new")).toBe("something_new");
  });
});
