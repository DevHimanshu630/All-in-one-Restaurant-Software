import { api } from "./api";
import type { ApiErrorDetail } from "./api-client";

// The messages a restaurant sends its customers, and by which channel.

export type Channel = "email" | "sms" | "whatsapp";
export type MessageType = "order_confirmation" | "order_ready" | "payment_receipt";

export interface Rule {
  on: boolean;
  /** SMS: the DLT template ID. */
  templateId?: string;
  /** SMS: the registered text, with {#var#} where a value goes. */
  text?: string;
  /** WhatsApp: the name of the approved template. */
  template?: string;
  /** WhatsApp: the template's language code, for example "en". */
  language?: string;
}

export type Rules = Record<Channel, Record<string, Rule>>;

export interface MessageTypeInfo {
  key: MessageType;
  label: string;
  when: string;
  /** How many values the message carries: the number of {#var#} marks an SMS template needs. */
  values: number;
  smsExample: string;
}

export interface NotificationSettings {
  senderName: string;
  replyTo: string;
  rules: Rules;
  channels: Record<Channel, { ready: boolean; note: string }>;
  types: MessageTypeInfo[];
}

export const CHANNELS: { key: Channel; label: string }[] = [
  { key: "email", label: "Email" },
  { key: "sms", label: "SMS" },
  { key: "whatsapp", label: "WhatsApp" },
];

export const getNotificationSettings = (signal?: AbortSignal) => api<NotificationSettings>("/notifications/settings", { signal });

export const saveNotificationSettings = (input: { senderName: string; replyTo: string; rules: Rules }) =>
  api<NotificationSettings>("/notifications/settings", { method: "PUT", body: input });

export const sendTestEmail = (to: string) => api<{ queued: true }>("/notifications/test-email", { method: "POST", body: { to } });

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isEmail = (text: string) => EMAIL.test(text.trim());

/** How many {#var#} marks a template text has. */
export const countMarks = (text: string) => (text.match(/\{#var#\}/g) ?? []).length;

/**
 * What is wrong with one switched-on message, by input, so the mistake shows
 * next to the right field before anything is sent. The server checks the same.
 */
export function ruleProblems(channel: Channel, rule: Rule, values: number): Partial<Record<"templateId" | "text" | "template", string>> {
  if (!rule.on) return {};
  const problems: Partial<Record<"templateId" | "text" | "template", string>> = {};
  if (channel === "sms") {
    const id = rule.templateId?.trim() ?? "";
    if (!id) problems.templateId = "Enter the DLT template ID. Without it the message cannot be sent.";
    else if (!/^\d{6,25}$/.test(id)) problems.templateId = "A DLT template ID is a number of 6 to 25 digits.";
    const text = rule.text?.trim() ?? "";
    const marks = countMarks(text);
    if (!text) problems.text = "Paste the text of the registered template.";
    else if (marks !== values) problems.text = `This message has ${values} values, so the template needs {#var#} ${values} times. It has ${marks}.`;
  }
  if (channel === "whatsapp") {
    const name = rule.template?.trim() ?? "";
    if (!name) problems.template = "Enter the name of the approved template.";
    else if (!/^[a-z0-9_]{1,100}$/.test(name)) problems.template = "A template name has small letters, digits and underscores only.";
  }
  return problems;
}

/**
 * Puts each of the server's messages next to the right input. A rule's error
 * comes back for the whole rule ("rules.sms.order_ready"); which input it is
 * about is read from what the rule holds.
 */
export function placeRuleErrors(details: ApiErrorDetail[], rules: Rules, types: Pick<MessageTypeInfo, "key" | "values">[]): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const detail of details) {
    const [root, channel, type] = detail.field.split(".");
    if (root !== "rules" || !channel || !type) {
      errors[detail.field] ??= detail.message;
      continue;
    }
    const rule = rules[channel as Channel]?.[type];
    const values = types.find((t) => t.key === type)?.values ?? 0;
    const local = rule ? ruleProblems(channel as Channel, rule, values) : {};
    const input = local.templateId ? "templateId" : local.text ? "text" : local.template ? "template" : channel === "whatsapp" ? "template" : "templateId";
    errors[`${detail.field}.${input}`] ??= detail.message;
  }
  return errors;
}

/** The rules to save: what the screen holds, without the texts of a channel that cannot send. */
export function rulesToSave(rules: Rules, types: Pick<MessageTypeInfo, "key">[]): Rules {
  const out: Rules = { email: {}, sms: {}, whatsapp: {} };
  for (const type of types) {
    out.email[type.key] = { on: Boolean(rules.email[type.key]?.on) };
    const sms = rules.sms[type.key];
    out.sms[type.key] = { on: Boolean(sms?.on), templateId: sms?.templateId?.trim() ?? "", text: sms?.text?.trim() ?? "" };
    const whatsapp = rules.whatsapp[type.key];
    out.whatsapp[type.key] = { on: Boolean(whatsapp?.on), template: whatsapp?.template?.trim() ?? "", language: whatsapp?.language?.trim() || "en" };
  }
  return out;
}
