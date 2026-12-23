import { Injectable } from '@nestjs/common';
import { ApiException } from '../common/api-error.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import type { Email } from '../mail/mail.service.js';
import { noticeEmail } from '../mail/templates.js';
import { PlatformAuditService } from './platform-audit.service.js';
import type { TemplateInput } from './platform.schemas.js';
import type { PlatformAuth } from './platform.types.js';

interface TemplateDefinition {
  name: string;
  /** When the platform sends it. */
  sentWhen: string;
  /** Every placeholder that may be used, with what it stands for. */
  placeholders: Record<string, string>;
  /** Placeholders the message makes no sense without. */
  required: string[];
  subject: string;
  body: string;
}

/**
 * The messages the platform sends on its own. More join this list when
 * subscriptions are built (trial ending, renewal reminder, payment failed).
 */
export const TEMPLATES = {
  account_suspended: {
    name: 'Account suspended',
    sentWhen:
      'To the owner, when a platform administrator suspends the restaurant.',
    placeholders: {
      restaurantName: 'Name of the restaurant',
      ownerName: 'Name of the owner',
      reason: 'The reason the administrator gave',
      supportEmail: 'Support email from the settings',
      supportPhone: 'Support phone from the settings',
    },
    required: ['restaurantName', 'reason'],
    subject: 'Your RMS account for {{restaurantName}} is suspended',
    body: [
      'Hello {{ownerName}},',
      'The RMS account of {{restaurantName}} has been suspended. Nobody from your restaurant can sign in until it is activated again.',
      'Reason: {{reason}}',
      'Your data is safe and nothing has been deleted. To resolve this, contact support at {{supportEmail}}.',
    ].join('\n\n'),
  },
  account_activated: {
    name: 'Account activated',
    sentWhen: 'To the owner, when a suspended restaurant is activated again.',
    placeholders: {
      restaurantName: 'Name of the restaurant',
      ownerName: 'Name of the owner',
      supportEmail: 'Support email from the settings',
      supportPhone: 'Support phone from the settings',
    },
    required: ['restaurantName'],
    subject: 'Your RMS account for {{restaurantName}} is active again',
    body: [
      'Hello {{ownerName}},',
      'The RMS account of {{restaurantName}} is active again. You and your staff can sign in and work as before; all your data is in place.',
    ].join('\n\n'),
  },
} as const satisfies Record<string, TemplateDefinition>;
export type TemplateKey = keyof typeof TEMPLATES;
export const TEMPLATE_KEYS = Object.keys(TEMPLATES) as TemplateKey[];

export interface TemplateView {
  key: TemplateKey;
  name: string;
  sentWhen: string;
  placeholders: { name: string; meaning: string; required: boolean }[];
  subject: string;
  body: string;
  /** False while the built-in wording is in use. */
  customised: boolean;
}

const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** Every problem with the placeholders of a text, in words for the form. */
export function placeholderProblems(
  key: TemplateKey,
  input: TemplateInput,
): { field: string; message: string }[] {
  const definition: TemplateDefinition = TEMPLATES[key];
  const problems: { field: string; message: string }[] = [];
  const used = new Set<string>();
  for (const field of ['subject', 'body'] as const) {
    const text = input[field];
    for (const match of text.matchAll(PLACEHOLDER)) {
      const name = match[1];
      if (name in definition.placeholders) used.add(name);
      else
        problems.push({
          field,
          message: `{{${name}}} is not a placeholder of this message.`,
        });
    }
    // A brace left over after removing the good ones is a typing mistake.
    if (/\{\{|\}\}/.test(text.replace(PLACEHOLDER, '')))
      problems.push({
        field,
        message: 'A placeholder is not closed. Write it as {{name}}.',
      });
  }
  for (const name of definition.required)
    if (!used.has(name))
      problems.push({
        field: 'body',
        message: `The message must contain {{${name}}}.`,
      });
  return problems;
}

@Injectable()
export class TemplatesService {
  constructor(
    private readonly platform: PlatformDbService,
    private readonly audit: PlatformAuditService,
  ) {}

  async list(): Promise<TemplateView[]> {
    const rows = await this.platform.db
      .selectFrom('platform_templates')
      .selectAll()
      .execute();
    const stored = new Map(rows.map((row) => [row.key, row]));
    return TEMPLATE_KEYS.map((key) => {
      const definition: TemplateDefinition = TEMPLATES[key];
      const custom = stored.get(key);
      return {
        key,
        name: definition.name,
        sentWhen: definition.sentWhen,
        placeholders: Object.entries(definition.placeholders).map(
          ([name, meaning]) => ({
            name,
            meaning,
            required: definition.required.includes(name),
          }),
        ),
        subject: custom?.subject ?? definition.subject,
        body: custom?.body ?? definition.body,
        customised: Boolean(custom),
      };
    });
  }

  async save(
    actor: PlatformAuth,
    key: TemplateKey,
    input: TemplateInput,
  ): Promise<TemplateView> {
    const problems = placeholderProblems(key, input);
    if (problems.length > 0)
      throw new ApiException(
        400,
        'VALIDATION_FAILED',
        'Check the placeholders in this message.',
        problems,
      );
    const before = (await this.list()).find((t) => t.key === key)!;
    await this.platform.db.transaction().execute(async (trx) => {
      await trx
        .insertInto('platform_templates')
        .values({ key, ...input, updated_by: actor.userId })
        .onConflict((oc) =>
          oc.column('key').doUpdateSet({
            ...input,
            updated_by: actor.userId,
            updated_at: new Date(),
          }),
        )
        .execute();
      await this.audit.record(trx, {
        actor,
        action: 'template.changed',
        target: key,
        oldValues: { subject: before.subject, body: before.body },
        newValues: input,
      });
    });
    return (await this.list()).find((t) => t.key === key)!;
  }

  /** Goes back to the built-in wording. */
  async reset(actor: PlatformAuth, key: TemplateKey): Promise<TemplateView> {
    await this.platform.db.transaction().execute(async (trx) => {
      const removed = await trx
        .deleteFrom('platform_templates')
        .where('key', '=', key)
        .returning(['subject', 'body'])
        .executeTakeFirst();
      if (removed)
        await this.audit.record(trx, {
          actor,
          action: 'template.reset',
          target: key,
          oldValues: removed,
        });
    });
    return (await this.list()).find((t) => t.key === key)!;
  }

  /** The finished email, with the placeholders filled in. */
  async email(
    key: TemplateKey,
    to: string,
    values: Record<string, string>,
  ): Promise<Email> {
    const template = (await this.list()).find((t) => t.key === key)!;
    const fill = (text: string) =>
      text.replace(PLACEHOLDER, (_all, name: string) => values[name] ?? '');
    const subject = fill(template.subject);
    return noticeEmail(to, {
      subject,
      heading: subject,
      paragraphs: fill(template.body)
        .split(/\n\s*\n/)
        .map((p) => p.trim())
        .filter(Boolean),
    });
  }
}
