import { randomUUID } from 'node:crypto';

/** An SMS on its way out, with everything the Indian DLT rules ask for. */
export interface Sms {
  to: string;
  text: string;
  senderId: string;
  entityId: string;
  templateId: string;
  apiKey: string;
  /** The same on every try, so the provider can drop a repeat. */
  idempotencyKey: string;
}

export interface SmsProvider {
  readonly name: string;
  /** Returns the provider's id of the message. Throws when it could not be sent. */
  send(sms: Sms): Promise<string>;
}

/** A WhatsApp message: always an approved template with its values, never free text. */
export interface WhatsApp {
  to: string;
  template: string;
  language: string;
  parameters: string[];
  phoneNumberId: string;
  accessToken: string;
  idempotencyKey: string;
}

export interface WhatsAppProvider {
  readonly name: string;
  send(message: WhatsApp): Promise<string>;
}

/**
 * Stand-ins used in development, in tests and on the team's server. Nothing
 * leaves the machine: what would have been sent is kept in memory, where a
 * test or a developer can look at it. They take the place of a real provider
 * until one is chosen; the real one is written to the same two interfaces.
 */
export class TestSmsProvider implements SmsProvider {
  readonly name = 'test';
  readonly sent: (Sms & { id: string })[] = [];
  /** Set by a test to make the next sends fail. */
  failNext = 0;

  send(sms: Sms): Promise<string> {
    if (this.failNext > 0) {
      this.failNext -= 1;
      return Promise.reject(new Error('The SMS provider did not answer'));
    }
    const repeat = this.sent.find(
      (s) => s.idempotencyKey === sms.idempotencyKey,
    );
    if (repeat) return Promise.resolve(repeat.id);
    const id = `sms_${randomUUID().slice(0, 12)}`;
    // The API key is not kept, even here.
    this.sent.push({ ...sms, apiKey: '[hidden]', id });
    if (this.sent.length > 200) this.sent.shift();
    return Promise.resolve(id);
  }
}

export class TestWhatsAppProvider implements WhatsAppProvider {
  readonly name = 'test';
  readonly sent: (WhatsApp & { id: string })[] = [];

  send(message: WhatsApp): Promise<string> {
    const repeat = this.sent.find(
      (s) => s.idempotencyKey === message.idempotencyKey,
    );
    if (repeat) return Promise.resolve(repeat.id);
    const id = `wamid.${randomUUID().replace(/-/g, '')}`;
    this.sent.push({ ...message, accessToken: '[hidden]', id });
    if (this.sent.length > 200) this.sent.shift();
    return Promise.resolve(id);
  }
}

export const SMS_PROVIDER = Symbol('SMS_PROVIDER');
export const WHATSAPP_PROVIDER = Symbol('WHATSAPP_PROVIDER');
