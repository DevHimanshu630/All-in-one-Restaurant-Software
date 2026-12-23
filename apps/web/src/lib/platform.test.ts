import { describe, expect, it } from "vitest";
import { auditExportUrl, describeAction, fieldLabel, fillDays, formatDay, indiaToday, showValue } from "./platform";

describe("audit entries as sentences", () => {
  it("names the action and what it was about", () => {
    expect(describeAction({ action: "restaurant.suspended", target: null })).toBe("Suspended the restaurant");
    expect(describeAction({ action: "team.invited", target: "Meera Nair" })).toBe("Invited a team member: Meera Nair");
    expect(describeAction({ action: "settings.changed", target: "maintenance" })).toBe("Changed a setting: Maintenance mode");
  });

  it("shows an action it does not know as it is, never nothing", () => {
    expect(describeAction({ action: "coupon.created", target: null })).toBe("coupon.created");
  });

  it("turns field names and values into words", () => {
    expect(fieldLabel("trialDays")).toBe("Trial days");
    expect(fieldLabel("sessions_ended")).toBe("Sessions ended");
    expect(showValue(true)).toBe("Yes");
    expect(showValue("")).toBe("Empty");
    expect(showValue(null)).toBe("Empty");
    expect(showValue(14)).toBe("14");
  });
});

describe("audit export address", () => {
  it("carries only the filters that are set", () => {
    expect(auditExportUrl("http://localhost:3000", { area: "restaurant", from: "2026-12-01", actorId: "" })).toBe(
      "http://localhost:3000/api/v1/platform/audit-logs/export?area=restaurant&from=2026-12-01",
    );
  });
});

describe("usage days", () => {
  it("fills days with nothing recorded with zeros, oldest first", () => {
    const filled = fillDays([{ day: "2026-12-22", activeRestaurants: 2, activeUsers: 5, bills: 40, orders: 38 }], 3, "2026-12-23");
    expect(filled.map((d) => [d.day, d.bills])).toEqual([
      ["2026-12-21", 0],
      ["2026-12-22", 40],
      ["2026-12-23", 0],
    ]);
  });

  it("uses the day in India", () => {
    expect(indiaToday(new Date("2026-12-23T18:29:00Z"))).toBe("2026-12-23");
    expect(indiaToday(new Date("2026-12-23T18:30:00Z"))).toBe("2026-12-24");
    expect(formatDay("2026-12-23")).toBe("23 Dec");
    expect(formatDay(null)).toBe("Never");
  });
});
