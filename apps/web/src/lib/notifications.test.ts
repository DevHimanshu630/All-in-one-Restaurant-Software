import { describe, expect, it } from "vitest";
import { countMarks, isEmail, placeRuleErrors, ruleProblems, type Rules, rulesToSave } from "./notifications";

const types = [{ key: "order_ready" as const, values: 3 }];

describe("a switched-on message", () => {
  it("needs nothing when it is off, and nothing more for email", () => {
    expect(ruleProblems("sms", { on: false }, 3)).toEqual({});
    expect(ruleProblems("email", { on: true }, 3)).toEqual({});
  });

  it("needs a numeric DLT template ID and the right number of marks for SMS", () => {
    expect(ruleProblems("sms", { on: true }, 3)).toHaveProperty("templateId");
    expect(ruleProblems("sms", { on: true, templateId: "abc", text: "x" }, 3).templateId).toMatch(/number/);
    const short = ruleProblems("sms", { on: true, templateId: "1107160000000012345", text: "Dear {#var#}, order {#var#} is ready." }, 3);
    expect(short).toEqual({ text: "This message has 3 values, so the template needs {#var#} 3 times. It has 2." });
    expect(ruleProblems("sms", { on: true, templateId: "1107160000000012345", text: "{#var#} {#var#} {#var#}" }, 3)).toEqual({});
    expect(countMarks("no marks")).toBe(0);
  });

  it("needs an approved template name for WhatsApp", () => {
    expect(ruleProblems("whatsapp", { on: true }, 3)).toHaveProperty("template");
    expect(ruleProblems("whatsapp", { on: true, template: "Order Ready" }, 3)).toHaveProperty("template");
    expect(ruleProblems("whatsapp", { on: true, template: "order_ready" }, 3)).toEqual({});
  });
});

describe("the server's messages", () => {
  const rules: Rules = {
    email: {},
    sms: { order_ready: { on: true, templateId: "1107160000000012345", text: "Ready." } },
    whatsapp: { order_ready: { on: true, template: "" } },
  };

  it("are put next to the input they are about", () => {
    const placed = placeRuleErrors(
      [
        { field: "rules.sms.order_ready", message: "Needs {#var#} 3 times." },
        { field: "rules.whatsapp.order_ready", message: "Enter the name." },
        { field: "replyTo", message: "Enter a valid email address." },
      ],
      rules,
      types,
    );
    expect(placed).toEqual({
      "rules.sms.order_ready.text": "Needs {#var#} 3 times.",
      "rules.whatsapp.order_ready.template": "Enter the name.",
      replyTo: "Enter a valid email address.",
    });
  });
});

describe("what is saved", () => {
  it("has every message for every channel, trimmed, with English as the WhatsApp language", () => {
    const saved = rulesToSave({ email: { order_ready: { on: true } }, sms: {}, whatsapp: { order_ready: { on: true, template: " order_ready " } } }, types);
    expect(saved).toEqual({
      email: { order_ready: { on: true } },
      sms: { order_ready: { on: false, templateId: "", text: "" } },
      whatsapp: { order_ready: { on: true, template: "order_ready", language: "en" } },
    });
  });

  it("knows an email address", () => {
    expect(isEmail(" owner@example.com ")).toBe(true);
    expect(isEmail("owner@")).toBe(false);
  });
});
