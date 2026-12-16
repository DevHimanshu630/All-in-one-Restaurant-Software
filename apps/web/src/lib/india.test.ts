import { describe, expect, it } from "vitest";
import { addressProblems, EMPTY_ADDRESS, formatPhone, fssaiProblem, gstinProblem, INDIAN_STATES, phoneProblem, pinProblem } from "./india";

describe("Indian formats", () => {
  it("lists 36 states and union territories", () => {
    expect(INDIAN_STATES).toHaveLength(36);
  });

  it("checks a GSTIN's shape, check character and state", () => {
    expect(gstinProblem("27AAPFU0939F1ZV")).toBeUndefined();
    expect(gstinProblem(" 27aapfu0939f1zv ", "27")).toBeUndefined();
    expect(gstinProblem("")).toMatch(/Enter the GSTIN/);
    expect(gstinProblem("27AAPFU0939F1Z")).toMatch(/15 characters/);
    expect(gstinProblem("27AAPFU0939F1ZX")).toMatch(/not valid/);
    expect(gstinProblem("27AAPFU0939F1ZV", "29")).toBe(
      "This GSTIN belongs to Maharashtra, but the address is in Karnataka.",
    );
  });

  it("checks PIN, FSSAI and phone", () => {
    expect(pinProblem("400050")).toBeUndefined();
    expect(pinProblem("4000")).toMatch(/6-digit/);
    expect(fssaiProblem("10012345000123")).toBeUndefined();
    expect(fssaiProblem("123")).toMatch(/14 digits/);
    expect(phoneProblem("022 2345 6789")).toBeUndefined();
    expect(phoneProblem("98765 43210")).toBeUndefined();
    expect(phoneProblem("12345")).toMatch(/10-digit/);
  });

  it("formats a stored phone number for reading", () => {
    expect(formatPhone("+919876543210")).toBe("+91 98765 43210");
    expect(formatPhone(null)).toBe("");
  });

  it("lists every missing address field", () => {
    expect(Object.keys(addressProblems(EMPTY_ADDRESS)).sort()).toEqual(["addressLine1", "city", "pinCode", "state"]);
    expect(addressProblems({ ...EMPTY_ADDRESS, addressLine1: "14 Linking Road", city: "Mumbai", state: "27", pinCode: "400050" })).toEqual({});
  });
});
