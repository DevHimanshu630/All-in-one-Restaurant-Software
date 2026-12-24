import { describe, expect, it } from "vitest";
import { countdownText, hasOpenOnline, isOpenLink, isPayToken, msLeft, onlineAttempts, onlineRefundStatus, onlineReviews, onlineStatus, openOnlineRefunds, refundableOnline } from "./online-payments";

const refund = (status: "pending" | "succeeded" | "failed", id = status) => ({ id, amountPaise: 5000, reason: "Guest complaint", status, failureReason: null, createdAt: "", finishedAt: null, createdByName: "Asha" });
const payment = (status: "pending" | "succeeded" | "failed" | "cancelled" | "expired", extra: { refundablePaise?: number; needsReview?: boolean; refunds?: ReturnType<typeof refund>[] } = {}) => ({ id: status, status, refundablePaise: 0, needsReview: false, refunds: [], ...extra });

describe("payment links", () => {
  it("knows what a link's key looks like", () => {
    expect(isPayToken("abcdefghijklmnopqrstuvwx")).toBe(true);
    expect(isPayToken("abc_DEF-0123456789abcdef")).toBe(true);
    expect(isPayToken("short")).toBe(false);
    expect(isPayToken("abcdefghijklmnopqrst/../x")).toBe(false);
    expect(isPayToken(null)).toBe(false);
  });
  it("counts down in minutes and seconds", () => {
    expect(countdownText(15 * 60_000)).toBe("15:00");
    expect(countdownText(754_000)).toBe("12:34");
    expect(countdownText(9_001)).toBe("0:10");
    expect(countdownText(0)).toBe("0:00");
    expect(countdownText(-5)).toBe("0:00");
  });
  it("is open only while pending and in time", () => {
    const now = Date.parse("2026-12-24T10:00:00.000Z");
    expect(msLeft("2026-12-24T10:01:00.000Z", now)).toBe(60_000);
    expect(msLeft("2026-12-24T09:59:00.000Z", now)).toBe(0);
    expect(isOpenLink({ status: "pending", expiresAt: "2026-12-24T10:01:00.000Z" }, now)).toBe(true);
    expect(isOpenLink({ status: "pending", expiresAt: "2026-12-24T09:59:00.000Z" }, now)).toBe(false);
    expect(isOpenLink({ status: "failed", expiresAt: "2026-12-24T10:01:00.000Z" }, now)).toBe(false);
  });
  it("names where a payment and a refund stand", () => {
    expect(onlineStatus("pending")).toEqual({ label: "Waiting for payment", tone: "warning" });
    expect(onlineStatus("succeeded").label).toBe("Paid");
    expect(onlineStatus("failed").tone).toBe("danger");
    expect(onlineRefundStatus("pending").label).toBe("On its way back");
    expect(onlineRefundStatus("failed").tone).toBe("danger");
  });
});

describe("online payments on a bill", () => {
  const all = [payment("pending"), payment("succeeded", { refundablePaise: 41000, refunds: [refund("succeeded"), refund("pending"), refund("failed")] }), payment("succeeded"), payment("failed", { needsReview: true }), payment("cancelled"), payment("expired")];
  it("lists the tries that did not become a payment", () => {
    expect(onlineAttempts(all).map((p) => p.status)).toEqual(["pending", "failed", "cancelled", "expired"]);
  });
  it("finds what needs a person and what can be refunded", () => {
    expect(onlineReviews(all).map((p) => p.status)).toEqual(["failed"]);
    expect(refundableOnline(all).map((p) => p.refundablePaise)).toEqual([41000]);
  });
  it("lists refunds the gateway has not confirmed", () => {
    expect(openOnlineRefunds(all).map((r) => [r.paymentId, r.status])).toEqual([
      ["succeeded", "pending"],
      ["succeeded", "failed"],
    ]);
  });
  it("keeps asking while something is waiting", () => {
    expect(hasOpenOnline(all)).toBe(true);
    expect(hasOpenOnline([payment("succeeded", { refunds: [refund("pending")] })])).toBe(true);
    expect(hasOpenOnline([payment("succeeded", { refunds: [refund("failed")] }), payment("expired")])).toBe(false);
  });
});
