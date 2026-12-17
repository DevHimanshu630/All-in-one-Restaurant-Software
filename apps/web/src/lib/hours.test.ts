import { describe, expect, it } from "vitest";
import { DAYS, describeStatus, endsNextDay, formatDate, formatSlot, formatTime, slotsProblem, type WeeklyHours, weeklyProblems } from "./hours";

const week = (slots: WeeklyHours["monday"]) => Object.fromEntries(DAYS.map((d) => [d, slots])) as WeeklyHours;

describe("opening hours", () => {
  it("shows times on a 12-hour clock", () => {
    expect(formatTime("00:30")).toBe("12:30 am");
    expect(formatTime("11:00")).toBe("11:00 am");
    expect(formatTime("12:00")).toBe("12:00 pm");
    expect(formatTime("23:05")).toBe("11:05 pm");
  });

  it("marks a slot that ends after midnight", () => {
    expect(endsNextDay({ opens: "18:00", closes: "01:00" })).toBe(true);
    expect(endsNextDay({ opens: "11:00", closes: "15:00" })).toBe(false);
    expect(formatSlot({ opens: "18:00", closes: "01:00" })).toBe("6:00 pm – 1:00 am (next day)");
  });

  it("formats a date for India", () => {
    expect(formatDate("2026-12-25")).toBe("Fri, 25 Dec 2026");
  });

  it("finds overlapping and unfinished slots", () => {
    expect(slotsProblem([{ opens: "11:00", closes: "15:00" }, { opens: "18:00", closes: "23:00" }])).toBeUndefined();
    expect(slotsProblem([{ opens: "11:00", closes: "15:00" }, { opens: "14:00", closes: "18:00" }])).toMatch(/overlap/);
    expect(slotsProblem([{ opens: "11:00", closes: "" }])).toMatch(/both/);
  });

  it("checks a late slot against the next day", () => {
    const weekly = week([{ opens: "18:00", closes: "02:00" }]);
    expect(weeklyProblems(weekly)).toEqual({});
    weekly.wednesday = [{ opens: "01:00", closes: "05:00" }];
    expect(Object.keys(weeklyProblems(weekly))).toEqual(["tuesday"]);
  });

  it("describes open and closed", () => {
    const base = { hoursSet: true, localDate: "2026-12-17", localTime: "12:30", businessDate: "2026-12-17" };
    expect(describeStatus({ ...base, open: true, closesAt: "15:00", opensAt: null })).toBe("Open now · closes 3:00 pm");
    expect(describeStatus({ ...base, open: false, closesAt: null, opensAt: { date: "2026-12-17", time: "18:00" } })).toBe("Closed now · opens 6:00 pm");
    expect(describeStatus({ ...base, open: false, closesAt: null, opensAt: { date: "2026-12-18", time: "11:00" } })).toBe("Closed now · opens Fri 11:00 am");
    expect(describeStatus({ ...base, hoursSet: false, open: true, closesAt: null, opensAt: null })).toBe("Hours not set");
  });
});
