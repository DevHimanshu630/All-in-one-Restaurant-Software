import { describe, expect, it } from "vitest";
import { eventText, gstinText, termsText, unitOf, whatsappDigits, whatsappLink } from "./purchasing";

describe("purchase order history", () => {
  it("names each step and says what was said", () => {
    expect(eventText({ type: "created", detail: {} })).toEqual({ label: "Created", detail: undefined });
    expect(eventText({ type: "rejected", detail: { note: "Too dear" } })).toEqual({ label: "Rejected", detail: "Too dear" });
    expect(eventText({ type: "cancelled", detail: { reason: "Not needed" } })).toEqual({ label: "Cancelled", detail: "Not needed" });
    expect(eventText({ type: "approved", detail: { note: null } }).detail).toBeUndefined();
  });

  it("says how and where an order was sent", () => {
    expect(eventText({ type: "sent", detail: { channel: "email", to: "orders@gupta.example" } }).detail).toBe("By email to orders@gupta.example");
    expect(eventText({ type: "sent", detail: { channel: "other", to: "WhatsApp" } }).detail).toBe("WhatsApp");
    expect(eventText({ type: "send_failed", detail: { to: "a@b.example" } })).toEqual({ label: "Email could not be sent", detail: "To a@b.example" });
  });

  it("shows a step it does not know by its name", () => {
    expect(eventText({ type: "archived", detail: {} }).label).toBe("archived");
  });
});

describe("supplier details as text", () => {
  it("writes payment terms as people say them", () => {
    expect(termsText(null)).toBe("Not set");
    expect(termsText(0)).toBe("Payment on delivery");
    expect(termsText(1)).toBe("1 day to pay");
    expect(termsText(15)).toBe("15 days to pay");
  });

  it("says when a supplier has no GSTIN", () => {
    expect(gstinText(null)).toBe("Unregistered");
    expect(gstinText("27AAPFU0939F1ZV")).toBe("27AAPFU0939F1ZV");
  });
});

describe("WhatsApp", () => {
  it("turns a phone number into digits with the country code", () => {
    expect(whatsappDigits("+919820022222")).toBe("919820022222");
    expect(whatsappDigits("98200 22222")).toBe("919820022222");
    expect(whatsappDigits(null)).toBeUndefined();
    expect(whatsappDigits("12345")).toBeUndefined();
  });

  it("makes a link with a short message about the order", () => {
    const supplier = { name: "Gupta", code: "S001", gstin: null, addressLines: [], paymentTermsDays: null, contactName: null, phone: "+919820011111", whatsapp: null, email: null };
    const link = whatsappLink({ number: "PO/2627/0001", totalPaise: 393750, expectedOn: "2030-01-10", supplier }, "Chai Point", (date) => date);
    expect(link).toMatch(/^https:\/\/wa\.me\/919820011111\?text=/);
    const message = decodeURIComponent(link!.split("text=")[1]);
    expect(message).toContain("Purchase order PO/2627/0001 from Chai Point.");
    expect(message).toContain("Please deliver by 2030-01-10.");
    expect(whatsappLink({ number: "PO/2627/0001", totalPaise: 1, expectedOn: null, supplier: { ...supplier, phone: null } }, "Chai Point", (date) => date)).toBeUndefined();
  });
});

describe("the unit of a saved line", () => {
  const item = {
    units: [
      { value: "kg", label: "kg", factor: 1000 },
      { value: "l", label: "L", factor: 1000 },
      { value: "9d1c", label: "Bag", factor: 25000 },
    ],
  };
  it("is found by its code, its label or a pack's id or name", () => {
    expect(unitOf(item, "kg")).toBe("kg");
    expect(unitOf(item, "L")).toBe("l");
    expect(unitOf(item, "bag")).toBe("9d1c");
    expect(unitOf(item, "9D1C")).toBe("9d1c");
    expect(unitOf(item, "crate")).toBeUndefined();
  });
});
