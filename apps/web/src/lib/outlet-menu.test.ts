import { describe, expect, it } from "vitest";
import { soldOutText } from "./outlet-menu";

describe("sold out text", () => {
  // 22:00 in India on 17 December 2026.
  const now = new Date("2026-12-17T16:30:00Z");
  it("says when the item comes back", () => {
    expect(soldOutText(null, now)).toBe("Sold out until switched back");
    expect(soldOutText("2026-12-17T18:00:00.000Z", now)).toBe("Sold out · back at 11:30 pm");
    expect(soldOutText("2026-12-17T22:30:00.000Z", now)).toBe("Sold out · back tomorrow at 4:00 am");
  });
});
