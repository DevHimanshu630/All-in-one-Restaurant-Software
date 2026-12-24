import { createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { formatInr } from '../common/money.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import { CredentialsService } from '../integrations/credentials.service.js';
import {
  Blocked,
  IntegrationMessagesService,
  type OutgoingMessage,
  PermanentFailure,
  type Sent,
} from '../integrations/messages.service.js';
import { RequestContext } from '../logging/request-context.js';
import { MailService } from '../mail/mail.service.js';
import { noticeEmail } from '../mail/templates.js';
import {
  SMS_PROVIDER,
  type SmsProvider,
  WHATSAPP_PROVIDER,
  type WhatsAppProvider,
} from './channels.js';
import {
  type Channel,
  CHANNELS,
  fillDlt,
  fillEmail,
  MESSAGE_TYPE_KEYS,
  MESSAGE_TYPES,
  type MessageType,
  type Rule,
  ruleProblem,
  type Rules,
} from './message-types.js';

export interface NotificationSettings {
  senderName: string;
  replyTo: string;
  rules: Record<Channel, Record<MessageType, Rule>>;
  /** Which channels can send at all right now, and why not. */
  channels: Record<Channel, { ready: boolean; note: string }>;
  types: {
    key: MessageType;
    label: string;
    when: string;
    values: number;
    smsExample: string;
  }[];
}

interface Recipient {
  name: string;
  phone: string | null;
  email: string | null;
}

/**
 * Messages to customers: order confirmation, order ready, payment receipt.
 *
 * A restaurant chooses, per channel and per kind, what it sends. Nothing is
 * sent in the request that caused it: the message goes into the outgoing
 * queue, which sends it in the background and tries again on failure. A
 * message that cannot go out is never an error for the order or the payment.
 */
@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly logger = new Logger('Notifications');

  constructor(
    private readonly platform: PlatformDbService,
    private readonly tenantDb: TenantDbService,
    private readonly messages: IntegrationMessagesService,
    private readonly credentials: CredentialsService,
    private readonly mail: MailService,
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider | null,
    @Inject(WHATSAPP_PROVIDER)
    private readonly whatsapp: WhatsAppProvider | null,
  ) {}

  onModuleInit(): void {
    for (const type of [...MESSAGE_TYPE_KEYS, 'test' as const]) {
      this.messages.register('email', type, (m) => this.sendEmail(m));
      if (type === 'test') continue;
      this.messages.register('sms', type, (m) => this.sendSms(m, type));
      this.messages.register('whatsapp', type, (m) =>
        this.sendWhatsApp(m, type),
      );
    }
  }

  // ── Settings ─────────────────────────────────────────────────────────────

  private async stored(tenantId: string) {
    const row = await this.platform.db
      .selectFrom('notification_settings')
      .selectAll()
      .where('tenant_id', '=', tenantId)
      .executeTakeFirst();
    return {
      senderName: row?.sender_name ?? '',
      replyTo: row?.reply_to ?? '',
      rules: (row?.rules ?? {}) as Rules,
    };
  }

  async settings(actor: AuthContext): Promise<NotificationSettings> {
    const [stored, tenant, sms, whatsapp] = await Promise.all([
      this.stored(actor.tenantId),
      this.platform.db
        .selectFrom('tenants')
        .select('name')
        .where('id', '=', actor.tenantId)
        .executeTakeFirstOrThrow(),
      this.credentials.use(actor.tenantId, 'sms'),
      this.credentials.use(actor.tenantId, 'whatsapp'),
    ]);
    const note = (provider: unknown, connected: unknown, name: string) =>
      !provider
        ? { ready: false, note: `${name} is not available on this server yet.` }
        : !connected
          ? {
              ready: false,
              note: `Add your ${name} keys under Connections first.`,
            }
          : { ready: true, note: 'Connected.' };
    return {
      senderName: stored.senderName || tenant.name,
      replyTo: stored.replyTo,
      rules: Object.fromEntries(
        CHANNELS.map((channel) => [
          channel,
          Object.fromEntries(
            MESSAGE_TYPE_KEYS.map((type) => [
              type,
              { on: false, ...stored.rules[channel]?.[type] },
            ]),
          ),
        ]),
      ) as NotificationSettings['rules'],
      channels: {
        email: {
          ready: true,
          note: 'Sent from RMS with your restaurant as the sender name. Goes to customers whose email address is known.',
        },
        sms: note(this.sms, sms, 'SMS'),
        whatsapp: note(this.whatsapp, whatsapp, 'WhatsApp'),
      },
      types: MESSAGE_TYPE_KEYS.map((key) => ({
        key,
        label: MESSAGE_TYPES[key].label,
        when: MESSAGE_TYPES[key].when,
        values: MESSAGE_TYPES[key].variables.length,
        smsExample: MESSAGE_TYPES[key].smsExample,
      })),
    };
  }

  async save(
    actor: AuthContext,
    input: { senderName: string; replyTo: string; rules: Rules },
  ): Promise<NotificationSettings> {
    const problems: { field: string; message: string }[] = [];
    const rules: Rules = {};
    for (const channel of CHANNELS) {
      for (const type of MESSAGE_TYPE_KEYS) {
        const rule = input.rules[channel]?.[type];
        if (!rule) continue;
        const problem = ruleProblem(channel, type, rule);
        if (problem)
          problems.push({
            field: `rules.${channel}.${type}`,
            message: problem,
          });
        (rules[channel] ??= {})[type] = {
          on: rule.on,
          ...(channel === 'sms'
            ? {
                templateId: rule.templateId?.trim() ?? '',
                text: rule.text?.trim() ?? '',
              }
            : {}),
          ...(channel === 'whatsapp'
            ? {
                template: rule.template?.trim() ?? '',
                language: rule.language?.trim() || 'en',
              }
            : {}),
        };
      }
    }
    if (problems.length > 0)
      throw new ApiException(
        400,
        'VALIDATION_FAILED',
        'Check the marked messages.',
        problems,
      );
    const before = await this.stored(actor.tenantId);
    const request = RequestContext.get();
    await this.tenantDb.run(async (trx) => {
      await trx
        .insertInto('notification_settings')
        .values({
          tenant_id: actor.tenantId,
          sender_name: input.senderName || null,
          reply_to: input.replyTo || null,
          rules: JSON.stringify(rules),
          updated_by: actor.userId,
        })
        .onConflict((oc) =>
          oc.column('tenant_id').doUpdateSet({
            sender_name: input.senderName || null,
            reply_to: input.replyTo || null,
            rules: JSON.stringify(rules),
            updated_by: actor.userId,
          }),
        )
        .execute();
      const switched = CHANNELS.flatMap((channel) =>
        MESSAGE_TYPE_KEYS.filter(
          (type) =>
            Boolean(before.rules[channel]?.[type]?.on) !==
            Boolean(rules[channel]?.[type]?.on),
        ).map(
          (type) =>
            `${channel}.${type}: ${rules[channel]?.[type]?.on ? 'on' : 'off'}`,
        ),
      );
      await trx
        .insertInto('audit_logs')
        .values({
          tenant_id: actor.tenantId,
          user_id: actor.userId,
          action: 'notifications.settings_changed',
          ip: request?.ip ?? null,
          user_agent: request?.userAgent ?? null,
          metadata: JSON.stringify({
            switched,
            senderName: input.senderName,
            replyTo: input.replyTo,
          }),
        })
        .execute();
    });
    return this.settings(actor);
  }

  /** Sends a test email with the restaurant's sender name, through the same queue as every other message. */
  async testEmail(actor: AuthContext, to: string): Promise<void> {
    await this.messages.send({
      tenantId: actor.tenantId,
      provider: 'email',
      kind: 'test',
      summary: `Test email to ${mask(to)}`,
      payload: { to, values: {} },
    });
  }

  // ── What triggers a message ──────────────────────────────────────────────

  /** A bill was paid in full. */
  async billPaid(tenantId: string, billId: string): Promise<void> {
    await this.quietly(async () => {
      const bill = await this.platform.db
        .selectFrom('bills')
        .select([
          'id',
          'outlet_id',
          'invoice_number',
          'total_paise',
          'customer_name',
          'customer_phone',
        ])
        .where('id', '=', billId)
        .where('tenant_id', '=', tenantId)
        .executeTakeFirst();
      if (!bill?.customer_phone) return;
      await this.notify(
        tenantId,
        bill.outlet_id,
        'payment_receipt',
        { type: 'bill', id: bill.id },
        {
          name: bill.customer_name ?? 'Customer',
          phone: bill.customer_phone,
          email: await this.emailOf(tenantId, bill.customer_phone),
        },
        {
          billNumber: bill.invoice_number ?? '',
          amount: formatInr(bill.total_paise),
        },
      );
    });
  }

  /** An order was sent to the kitchen, or became ready. Only takeaway and delivery customers are told. */
  async orderChanged(
    tenantId: string,
    orderId: string,
    type: 'order_confirmation' | 'order_ready',
  ): Promise<void> {
    await this.quietly(async () => {
      const order = await this.platform.db
        .selectFrom('orders')
        .select([
          'id',
          'outlet_id',
          'order_type',
          'seq',
          'customer_name',
          'customer_phone',
        ])
        .where('id', '=', orderId)
        .where('tenant_id', '=', tenantId)
        .executeTakeFirst();
      if (!order?.customer_phone || order.order_type === 'dine_in') return;
      await this.notify(
        tenantId,
        order.outlet_id,
        type,
        { type: 'order', id: order.id },
        {
          name: order.customer_name ?? 'Customer',
          phone: order.customer_phone,
          email: await this.emailOf(tenantId, order.customer_phone),
        },
        { orderNumber: `#${order.seq}` },
      );
    });
  }

  private async emailOf(
    tenantId: string,
    phone: string,
  ): Promise<string | null> {
    const customer = await this.platform.db
      .selectFrom('customers')
      .select('email')
      .where('tenant_id', '=', tenantId)
      .where('phone', '=', phone.replace(/^\+91/, ''))
      .executeTakeFirst();
    return customer?.email ?? null;
  }

  /** A failure to queue a message must never reach the order or the payment that caused it. */
  private async quietly(work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.logger.error(
        'A customer message could not be queued',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private async notify(
    tenantId: string,
    outletId: string,
    type: MessageType,
    subject: { type: string; id: string },
    to: Recipient,
    values: Record<string, string>,
  ): Promise<void> {
    const [stored, tenant] = await Promise.all([
      this.stored(tenantId),
      this.platform.db
        .selectFrom('tenants')
        .select('name')
        .where('id', '=', tenantId)
        .executeTakeFirstOrThrow(),
    ]);
    const all = {
      customerName: to.name,
      restaurantName: stored.senderName || tenant.name,
      ...values,
    };
    for (const channel of CHANNELS) {
      if (!stored.rules[channel]?.[type]?.on) continue;
      const address = channel === 'email' ? to.email : to.phone;
      // No address for this channel: there is nobody to send it to, and nothing to record.
      if (!address) continue;
      await this.messages.send({
        tenantId,
        outletId,
        provider: channel,
        kind: type,
        summary: `${MESSAGE_TYPES[type].label} to ${mask(address)}`,
        payload: { to: address, values: all, subjectId: subject.id },
        // One message of a kind per order or bill and channel, whatever happens.
        idempotencyKey: `${type}:${subject.id}`,
        subject,
      });
    }
  }

  // ── Sending ──────────────────────────────────────────────────────────────

  /** The rule as it is now: a message type switched off after it was queued is not sent. */
  private async rule(
    tenantId: string,
    channel: Channel,
    type: MessageType,
    subjectId?: string,
  ): Promise<{ rule: Rule; senderName: string; replyTo: string }> {
    const [stored, tenant] = await Promise.all([
      this.stored(tenantId),
      this.platform.db
        .selectFrom('tenants')
        .select('name')
        .where('id', '=', tenantId)
        .executeTakeFirstOrThrow(),
    ]);
    const rule = stored.rules[channel]?.[type];
    if (!rule?.on) throw new Blocked('This message is switched off.');
    await this.stillTrue(tenantId, type, subjectId);
    return {
      rule,
      senderName: stored.senderName || tenant.name,
      replyTo: stored.replyTo,
    };
  }

  /**
   * A message is queued while the change that caused it is still being
   * saved. If that change did not go through after all, or the order was
   * cancelled meanwhile, the message must not go out.
   */
  private async stillTrue(
    tenantId: string,
    type: MessageType,
    subjectId?: string,
  ): Promise<void> {
    if (!subjectId || type === 'payment_receipt') return;
    const order = await this.platform.db
      .selectFrom('orders')
      .select('status')
      .where('id', '=', subjectId)
      .where('tenant_id', '=', tenantId)
      .executeTakeFirst();
    const fine =
      order &&
      (type === 'order_ready'
        ? ['ready', 'served', 'completed'].includes(order.status)
        : !['open', 'cancelled', 'merged'].includes(order.status));
    if (!fine)
      throw new Blocked('The order changed before the message was sent.');
  }

  private async sendEmail(message: OutgoingMessage): Promise<string> {
    const payload = message.payload as {
      to: string;
      values: Record<string, string>;
      subjectId?: string;
    };
    const stored = await this.stored(message.tenantId);
    const tenant = await this.platform.db
      .selectFrom('tenants')
      .select('name')
      .where('id', '=', message.tenantId)
      .executeTakeFirstOrThrow();
    const senderName = stored.senderName || tenant.name;
    let subject: string;
    let body: string;
    if (message.kind === 'test') {
      subject = `Test email from ${senderName}`;
      body = `This is a test email from ${senderName}, sent through RMS.\n\nIf you can read it, emails to your customers will arrive like this.`;
    } else {
      const type = message.kind as MessageType;
      await this.rule(message.tenantId, 'email', type, payload.subjectId);
      subject = fillEmail(MESSAGE_TYPES[type].email.subject, payload.values);
      body = fillEmail(MESSAGE_TYPES[type].email.body, payload.values);
    }
    await this.mail.send({
      ...noticeEmail(payload.to, {
        subject,
        heading: subject,
        paragraphs: body.split(/\n\s*\n/),
      }),
      fromName: senderName,
      replyTo: stored.replyTo || undefined,
    });
    return `${message.kind === 'test' ? 'Test email' : MESSAGE_TYPES[message.kind as MessageType].label} sent to ${mask(payload.to)}`;
  }

  private async sendSms(
    message: OutgoingMessage,
    type: MessageType,
  ): Promise<Sent> {
    const payload = message.payload as {
      to: string;
      values: Record<string, string>;
      subjectId?: string;
    };
    const { rule } = await this.rule(
      message.tenantId,
      'sms',
      type,
      payload.subjectId,
    );
    // A message without a registered template may not be sent in India.
    if (!rule.templateId || !rule.text)
      throw new Blocked('No DLT template is set for this message.');
    if (!this.sms)
      throw new Blocked('SMS is not available on this server yet.');
    const keys = await this.credentials.use(message.tenantId, 'sms');
    if (!keys)
      throw new Blocked(
        'SMS is not connected. Add your SMS keys under Connections.',
      );
    const text = fillDlt(
      rule.text,
      MESSAGE_TYPES[type].variables.map((name) => payload.values[name] ?? ''),
    );
    const id = await this.sms.send({
      to: payload.to,
      text,
      senderId: keys.settings.senderId,
      entityId: keys.settings.entityId,
      templateId: rule.templateId,
      apiKey: keys.secrets.apiKey,
      idempotencyKey: message.id,
    });
    return {
      summary: `${MESSAGE_TYPES[type].label} sent by SMS to ${mask(payload.to)}`,
      externalId: id,
    };
  }

  private async sendWhatsApp(
    message: OutgoingMessage,
    type: MessageType,
  ): Promise<Sent> {
    const payload = message.payload as {
      to: string;
      values: Record<string, string>;
      subjectId?: string;
    };
    const { rule } = await this.rule(
      message.tenantId,
      'whatsapp',
      type,
      payload.subjectId,
    );
    if (!rule.template)
      throw new Blocked('No approved template is set for this message.');
    if (!this.whatsapp)
      throw new Blocked('WhatsApp is not available on this server yet.');
    const keys = await this.credentials.use(message.tenantId, 'whatsapp');
    if (!keys)
      throw new Blocked(
        'WhatsApp is not connected. Add your WhatsApp keys under Connections.',
      );
    if (!/^(\+91)?[6-9]\d{9}$/.test(payload.to))
      throw new PermanentFailure('The mobile number is not valid.');
    const id = await this.whatsapp.send({
      to: payload.to,
      template: rule.template,
      language: rule.language || 'en',
      parameters: MESSAGE_TYPES[type].variables.map(
        (name) => payload.values[name] ?? '',
      ),
      phoneNumberId: keys.settings.phoneNumberId,
      accessToken: keys.secrets.accessToken,
      idempotencyKey: message.id,
    });
    return {
      summary: `${MESSAGE_TYPES[type].label} sent by WhatsApp to ${mask(payload.to)}`,
      externalId: id,
      delivery: 'sent',
    };
  }

  // ── Delivery reports from WhatsApp ───────────────────────────────────────

  /**
   * WhatsApp tells us what became of a message: delivered, read or failed.
   * The report names the business number it is for; its signature is checked
   * with that restaurant's own secret, so a report can only ever change that
   * restaurant's messages. A report that says nothing new is ignored.
   */
  async whatsappReport(
    rawBody: string,
    signature: string | undefined,
  ): Promise<'updated' | 'ignored' | 'unknown' | 'bad_signature'> {
    let body: {
      phoneNumberId?: unknown;
      messageId?: unknown;
      status?: unknown;
    };
    try {
      body = JSON.parse(rawBody) as typeof body;
    } catch {
      return 'bad_signature';
    }
    if (
      typeof body.phoneNumberId !== 'string' ||
      typeof body.messageId !== 'string'
    )
      return 'bad_signature';
    const owner = await this.credentials.findBySetting(
      'whatsapp',
      'phoneNumberId',
      body.phoneNumberId,
    );
    const secret = owner?.secrets.webhookSecret;
    const given = Buffer.from((signature ?? '').replace(/^sha256=/, ''), 'hex');
    const expected = secret
      ? createHmac('sha256', secret).update(rawBody).digest()
      : undefined;
    if (
      !owner ||
      !expected ||
      given.length !== expected.length ||
      !timingSafeEqual(given, expected)
    ) {
      this.logger.warn(
        'A WhatsApp delivery report with a wrong signature was rejected',
      );
      return 'bad_signature';
    }
    const status = ['sent', 'delivered', 'read', 'failed'].includes(
      String(body.status),
    )
      ? String(body.status)
      : undefined;
    if (!status) return 'ignored';
    const order = ['sent', 'delivered', 'read'];
    const message = await this.platform.db
      .selectFrom('integration_messages')
      .select(['id', 'delivery'])
      .where('tenant_id', '=', owner.tenantId)
      .where('provider', '=', 'whatsapp')
      .where('external_id', '=', body.messageId)
      .executeTakeFirst();
    if (!message) return 'unknown';
    // The same report again, or an older one arriving late, changes nothing.
    if (
      message.delivery === status ||
      (order.indexOf(status) >= 0 &&
        order.indexOf(status) < order.indexOf(message.delivery ?? ''))
    )
      return 'ignored';
    await this.platform.db
      .updateTable('integration_messages')
      .set({ delivery: status })
      .where('id', '=', message.id)
      .execute();
    return 'updated';
  }
}

/** Enough of an address to recognise it in a log, and no more. */
export function mask(address: string): string {
  if (address.includes('@')) {
    const [name, domain] = address.split('@');
    return `${name.slice(0, 2)}•••@${domain}`;
  }
  return `••••••${address.slice(-4)}`;
}
