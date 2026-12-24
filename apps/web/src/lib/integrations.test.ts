import { describe, expect, it } from "vitest";
import { connectionProblems, connectionValues, demoOrderResult, messageTitle, type ProviderField, providerState } from "./integrations";

const fields: ProviderField[] = [
  { key: "keyId", label: "Key ID", secret: false },
  { key: "keySecret", label: "Key secret", secret: true },
];
const connection = { status: "active" as const, hints: { keySecret: "••••9f2c" } };

describe("the state of a service", () => {
  it("says whether it is connected, switched off, not set up or not yet on offer", () => {
    expect(providerState({ available: true, connections: [] }).label).toBe("Not connected");
    expect(providerState({ available: true, connections: [connection as never] }).label).toBe("Connected");
    expect(providerState({ available: true, connections: [{ ...connection, status: "disabled" } as never] }).label).toBe("Switched off");
    expect(providerState({ available: false, connections: [] }).label).toBe("Waiting for partner access");
  });
});

describe("saving keys", () => {
  it("asks for every field when connecting", () => {
    expect(connectionProblems(fields, { keyId: " ", keySecret: "" })).toEqual({ keyId: "Enter the key id.", keySecret: "Enter the key secret." });
  });

  it("lets a stored secret stay empty when replacing, and leaves it out of what is sent", () => {
    expect(connectionProblems(fields, { keyId: "rzp_1", keySecret: "" }, connection)).toEqual({});
    expect(connectionValues(fields, { keyId: " rzp_1 ", keySecret: "" })).toEqual({ keyId: "rzp_1" });
    expect(connectionValues(fields, { keyId: "rzp_1", keySecret: " new " })).toEqual({ keyId: "rzp_1", keySecret: "new" });
  });
});

describe("the activity list", () => {
  it("names a message by its own line, or by its kind in plain words", () => {
    expect(messageTitle({ summary: "Receipt to 98••••10", kind: "payment_receipt" })).toBe("Receipt to 98••••10");
    expect(messageTitle({ summary: null, kind: "order_ready" })).toBe("Order ready");
    expect(messageTitle({ summary: " ", kind: "payment.captured" })).toBe("Payment captured");
  });

  it("tells how a test order went", () => {
    expect(demoOrderResult("created", "DEMO-123456")).toMatchObject({ ok: true });
    expect(demoOrderResult("bad_signature", "DEMO-123456").ok).toBe(false);
  });
});
