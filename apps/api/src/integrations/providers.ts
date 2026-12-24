/**
 * The outside services a restaurant can connect, and what each one needs.
 * `secret` fields are encrypted and never shown again; the others are plain
 * settings. Adding a service means adding it here and writing its adapter.
 */
export interface ProviderField {
  key: string;
  label: string;
  secret: boolean;
  hint?: string;
  optional?: boolean;
}

export interface ProviderDefinition {
  key: string;
  name: string;
  about: string;
  /** True when each outlet may have its own keys. */
  perOutlet: boolean;
  /** False until its adapter exists: it is listed, but cannot be connected yet. */
  available: boolean;
  fields: ProviderField[];
}

export const PROVIDERS: ProviderDefinition[] = [
  {
    key: 'payment_gateway',
    name: 'Payment gateway',
    about: 'Lets customers pay a bill online by UPI, card or net banking.',
    perOutlet: false,
    available: true,
    fields: [
      {
        key: 'keyId',
        label: 'Key ID',
        secret: false,
        hint: 'The public part of the key pair.',
      },
      { key: 'keySecret', label: 'Key secret', secret: true },
      {
        key: 'webhookSecret',
        label: 'Webhook secret',
        secret: true,
        hint: 'Used to check that a payment message really came from the gateway.',
      },
    ],
  },
  {
    key: 'sms',
    name: 'SMS',
    about:
      'Text messages to customers, with your DLT-registered header and templates.',
    perOutlet: false,
    available: true,
    fields: [
      {
        key: 'senderId',
        label: 'Sender ID (header)',
        secret: false,
        hint: 'Six letters, as registered on the DLT portal.',
      },
      { key: 'entityId', label: 'DLT entity ID', secret: false },
      { key: 'apiKey', label: 'API key', secret: true },
    ],
  },
  {
    key: 'whatsapp',
    name: 'WhatsApp Business',
    about: 'Messages to customers through the official WhatsApp Business API.',
    perOutlet: false,
    available: true,
    fields: [
      { key: 'phoneNumberId', label: 'Phone number ID', secret: false },
      {
        key: 'businessNumber',
        label: 'Business number',
        secret: false,
        hint: 'With country code, for example +919876543210.',
      },
      { key: 'accessToken', label: 'Access token', secret: true },
      {
        key: 'webhookSecret',
        label: 'Webhook secret',
        secret: true,
        hint: 'Used to check delivery reports.',
      },
    ],
  },
  {
    key: 'demo_delivery',
    name: 'Demo delivery app',
    about:
      'A stand-in for a delivery app, for trying the order flow. It is not a real service.',
    perOutlet: true,
    available: true,
    fields: [
      { key: 'restaurantId', label: 'Restaurant ID at the app', secret: false },
      { key: 'webhookSecret', label: 'Webhook secret', secret: true },
    ],
  },
  {
    key: 'swiggy',
    name: 'Swiggy',
    about: 'Orders from Swiggy. Waiting for partner API access from Swiggy.',
    perOutlet: true,
    available: false,
    fields: [],
  },
  {
    key: 'zomato',
    name: 'Zomato',
    about: 'Orders from Zomato. Waiting for partner API access from Zomato.',
    perOutlet: true,
    available: false,
    fields: [],
  },
];

export const providerOf = (key: string) => PROVIDERS.find((p) => p.key === key);

/** Names for the services that need no keys from the restaurant. */
export const PROVIDER_NAMES: Record<string, string> = {
  email: 'Email',
  ...Object.fromEntries(PROVIDERS.map((p) => [p.key, p.name])),
};
