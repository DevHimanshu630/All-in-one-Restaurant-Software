/**
 * The messages a restaurant can send its customers. The list is fixed: each
 * kind has the values that can be put into it, in a fixed order. For SMS that
 * order is the order of the `{#var#}` marks in the DLT-registered template;
 * for WhatsApp it is the order of the template's parameters.
 */
export const MESSAGE_TYPES = {
  order_confirmation: {
    label: 'Order confirmation',
    when: 'When a takeaway or delivery order is sent to the kitchen.',
    variables: ['customerName', 'restaurantName', 'orderNumber'],
    email: {
      subject: 'Your order {{orderNumber}} at {{restaurantName}}',
      body: 'Hello {{customerName}},\n\nWe have your order {{orderNumber}} and the kitchen has started on it.\n\nThank you,\n{{restaurantName}}',
    },
    smsExample:
      'Dear {#var#}, {#var#} has received your order {#var#}. Thank you.',
  },
  order_ready: {
    label: 'Order ready',
    when: 'When a takeaway or delivery order is ready.',
    variables: ['customerName', 'restaurantName', 'orderNumber'],
    email: {
      subject: 'Your order {{orderNumber}} is ready',
      body: 'Hello {{customerName}},\n\nYour order {{orderNumber}} at {{restaurantName}} is ready.\n\nThank you,\n{{restaurantName}}',
    },
    smsExample:
      'Dear {#var#}, your order {#var#} at {#var#} is ready. Thank you.',
  },
  payment_receipt: {
    label: 'Payment receipt',
    when: 'When a bill is paid in full.',
    variables: ['customerName', 'restaurantName', 'billNumber', 'amount'],
    email: {
      subject: 'Receipt {{billNumber}} from {{restaurantName}}',
      body: 'Hello {{customerName}},\n\nWe received {{amount}} for bill {{billNumber}}.\n\nThank you for visiting {{restaurantName}}.',
    },
    smsExample:
      'Dear {#var#}, {#var#} received your payment for bill {#var#} of {#var#}. Thank you.',
  },
} as const;
export type MessageType = keyof typeof MESSAGE_TYPES;
export const MESSAGE_TYPE_KEYS = Object.keys(MESSAGE_TYPES) as MessageType[];

export const CHANNELS = ['email', 'sms', 'whatsapp'] as const;
export type Channel = (typeof CHANNELS)[number];

export interface Rule {
  on: boolean;
  /** SMS: the DLT template id. */
  templateId?: string;
  /** SMS: the registered text, with `{#var#}` where a value goes. */
  text?: string;
  /** WhatsApp: the name of the approved template. */
  template?: string;
  /** WhatsApp: the template's language code, for example "en". */
  language?: string;
}
export type Rules = Partial<
  Record<Channel, Partial<Record<MessageType, Rule>>>
>;

const VAR = /\{#var#\}/g;

/**
 * Fills a DLT template. The text is the registered one, character for
 * character: only the `{#var#}` marks are replaced, in order.
 */
export function fillDlt(text: string, values: string[]): string {
  let i = 0;
  return text.replace(VAR, () => values[i++] ?? '');
}

/** What is wrong with a rule a restaurant wants to save, if anything. */
export function ruleProblem(
  channel: Channel,
  type: MessageType,
  rule: Rule,
): string | undefined {
  if (!rule.on) return undefined;
  const wanted = MESSAGE_TYPES[type].variables.length;
  if (channel === 'sms') {
    if (!rule.templateId?.trim())
      return 'Enter the DLT template ID. Without it the message cannot be sent.';
    if (!/^\d{6,25}$/.test(rule.templateId.trim()))
      return 'A DLT template ID is a number.';
    if (!rule.text?.trim()) return 'Paste the text of the registered template.';
    const marks = (rule.text.match(VAR) ?? []).length;
    if (marks !== wanted)
      return `This message has ${wanted} values, so the template needs {#var#} ${wanted} times. It has ${marks}.`;
  }
  if (channel === 'whatsapp') {
    if (!rule.template?.trim())
      return 'Enter the name of the approved template.';
    if (!/^[a-z0-9_]{1,100}$/.test(rule.template.trim()))
      return 'A template name has small letters, digits and underscores only.';
  }
  return undefined;
}

/** Fills `{{name}}` marks in the built-in email wording. */
export function fillEmail(
  text: string,
  values: Record<string, string>,
): string {
  return text.replace(
    /\{\{(\w+)\}\}/g,
    (_all, name: string) => values[name] ?? '',
  );
}
