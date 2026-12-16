import { describe, expect, it } from "vitest";
import { type ActivityEntry, describeActivity } from "./activity";

const entry = (action: string, details: Record<string, unknown> = {}): ActivityEntry => ({
  id: "1",
  action,
  user: null,
  details,
  ip: null,
  device: "Chrome on Windows",
  createdAt: "2026-12-16T09:00:00.000Z",
});
const nameOf = (id: string) => (id === "s1" ? "Ravi Kumar" : undefined);

describe("describeActivity", () => {
  it("explains a failed sign-in with its reason", () => {
    expect(describeActivity(entry("auth.login_failed", { reason: "wrong_password" }), nameOf)).toEqual({
      title: "Sign-in failed",
      detail: "Wrong password",
      tone: "danger",
    });
  });

  it("names the staff member and shows old and new role", () => {
    expect(describeActivity(entry("staff.role_changed", { staffId: "s1", from: "cashier", to: "manager" }), nameOf)).toEqual({
      title: "Changed the role of Ravi Kumar",
      detail: "Cashier → Manager",
      tone: "warning",
    });
  });

  it("falls back to 'a staff member' when the name is not known", () => {
    expect(describeActivity(entry("staff.deactivated", { staffId: "gone", reason: "Left" }), nameOf)).toMatchObject({
      title: "Deactivated a staff member",
      detail: "Reason: Left",
    });
  });

  it("counts devices with the right plural", () => {
    expect(describeActivity(entry("auth.other_sessions_ended", { count: 1 }), nameOf).title).toBe("Signed out 1 other device");
    expect(describeActivity(entry("auth.other_sessions_ended", { count: 3 }), nameOf).title).toBe("Signed out 3 other devices");
  });

  it("lists which fields of the profile or an outlet changed", () => {
    expect(
      describeActivity(entry("outlet.updated", { name: "Bandra", changes: { phone: { from: "a", to: "b" }, pinCode: { from: "1", to: "2" } } }), nameOf),
    ).toEqual({ title: "Updated outlet Bandra", detail: "Changed: phone, PIN code", tone: "neutral" });
    expect(describeActivity(entry("outlet.deactivated", { name: "Bandra", reason: "Renovation" }), nameOf)).toMatchObject({
      title: "Deactivated outlet Bandra",
      detail: "Reason: Renovation",
    });
  });

  it("shows an action it does not know as it is stored", () => {
    expect(describeActivity(entry("billing.refunded"), nameOf).title).toBe("billing.refunded");
  });
});
