import { describe, expect, it } from "vitest";
import { nextPath } from "./auth";
import { formatMobile } from "./staff";
import { emailProblem, mobileProblem, passwordProblem } from "./validation";

describe("form validation", () => {
  it("checks emails", () => {
    expect(emailProblem("asha@spice.example")).toBeUndefined();
    expect(emailProblem("")).toMatch(/Enter your email/);
    expect(emailProblem("asha@spice")).toMatch(/valid email/);
  });

  it("accepts the usual ways of typing an Indian mobile number", () => {
    for (const ok of ["9876543210", "98765 43210", "+91 98765-43210", "09876543210"]) {
      expect(mobileProblem(ok)).toBeUndefined();
    }
    for (const bad of ["12345", "1234567890", "abcdefghij"]) {
      expect(mobileProblem(bad)).toMatch(/10-digit/);
    }
  });

  it("requires 8 characters in a password", () => {
    expect(passwordProblem("short")).toMatch(/at least 8/);
    expect(passwordProblem("long enough")).toBeUndefined();
  });
});

describe("nextPath", () => {
  it("returns the requested page when it is on this site", () => {
    expect(nextPath("?next=/orders")).toBe("/orders");
    expect(nextPath("?next=%2Fmenu%3Ftab%3Ditems")).toBe("/menu?tab=items");
  });

  it("falls back to the dashboard for anything else", () => {
    expect(nextPath("")).toBe("/dashboard");
    expect(nextPath("?next=https://evil.example")).toBe("/dashboard");
    expect(nextPath("?next=//evil.example")).toBe("/dashboard");
    expect(nextPath("?next=javascript:alert(1)")).toBe("/dashboard");
  });
});

describe("formatMobile", () => {
  it("groups an Indian mobile number for reading", () => {
    expect(formatMobile("+919876543210")).toBe("+91 98765 43210");
    expect(formatMobile("something else")).toBe("something else");
  });
});
