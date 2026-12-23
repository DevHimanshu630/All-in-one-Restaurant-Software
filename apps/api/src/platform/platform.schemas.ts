import { z } from 'zod';
import { gstinProblem, INDIAN_STATES } from '../common/india.js';
import { paginationQuery } from '../common/pagination.js';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../auth/password.js';
import {
  PLATFORM_PERMISSIONS,
  PLATFORM_ROLES,
} from './platform.permissions.js';

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Use the date format YYYY-MM-DD.' })
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00+05:30`)), {
    error: 'This is not a real date.',
  });
const meta = z.object({
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
});
const email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: 'Enter a valid email address.' }).max(254));
const personName = z
  .string()
  .trim()
  .min(2, { error: 'Enter the name.' })
  .max(80, { error: 'Use at most 80 characters.' });
export const idParam = z.uuid({ error: 'Invalid id.' });

// ── Sign-in ───────────────────────────────────────────────────────────────

export const platformLoginInput = z.object({
  email,
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});
export type PlatformLoginInput = z.infer<typeof platformLoginInput>;

export const platformVerifyInput = z.object({
  challengeId: z.uuid({ error: 'Sign in again.' }),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, { error: 'Enter the 6 digits from the email.' }),
});
export type PlatformVerifyInput = z.infer<typeof platformVerifyInput>;

export const setPasswordInput = z.object({
  token: z.string().min(20).max(200),
  password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
});
export type SetPasswordInput = z.infer<typeof setPasswordInput>;
export const tokenInput = z.object({ token: z.string().min(20).max(200) });

export const platformMeSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  role: z.enum(PLATFORM_ROLES),
  permissions: z.array(z.enum(PLATFORM_PERMISSIONS)),
});
export type PlatformMe = z.infer<typeof platformMeSchema>;

// ── Team ──────────────────────────────────────────────────────────────────

export const inviteInput = z.object({
  name: personName,
  email,
  role: z.enum(PLATFORM_ROLES, { error: 'Choose a role.' }),
});
export type InviteInput = z.infer<typeof inviteInput>;

export const updateMemberInput = z
  .object({ name: personName, role: z.enum(PLATFORM_ROLES) })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { error: 'Nothing to change.' });
export type UpdateMemberInput = z.infer<typeof updateMemberInput>;

export const memberSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  role: z.enum(PLATFORM_ROLES),
  status: z.enum(['invited', 'active', 'deactivated']),
  lastSignInAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  /** True for the person asking. */
  you: z.boolean(),
});
export type Member = z.infer<typeof memberSchema>;

// ── Restaurants ───────────────────────────────────────────────────────────

export const RESTAURANT_STATUSES = [
  'active',
  'suspended',
  'cancelled',
] as const;
export const SUBSCRIPTION_STATUSES = [
  'trial',
  'pending',
  'active',
  'grace',
  'restricted',
  'cancelled',
] as const;

export const listRestaurantsQuery = paginationQuery(
  ['name', 'createdAt', 'outlets'],
  { field: 'createdAt', direction: 'desc' },
).extend({
  /** Part of the restaurant name, the owner's email or the owner's mobile number. */
  q: z.string().trim().max(100).optional(),
  status: z.enum(RESTAURANT_STATUSES).optional(),
  /** `yes`: no activity for the inactivity period. */
  inactive: z.enum(['yes']).optional(),
  /** Signed up in the last this many days. */
  newWithinDays: z.coerce.number().int().min(1).max(365).optional(),
  /** The code of the plan the restaurant is on. */
  plan: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,29}$/)
    .optional(),
  /** Where its subscription stands. */
  subscription: z.enum(SUBSCRIPTION_STATUSES).optional(),
});
export type ListRestaurantsQuery = z.infer<typeof listRestaurantsQuery>;

const ownerSchema = z
  .object({
    name: z.string(),
    email: z.string().nullable(),
    mobile: z.string().nullable(),
  })
  .nullable();

export const restaurantRowSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  city: z.string().nullable(),
  status: z.enum(RESTAURANT_STATUSES),
  owner: ownerSchema,
  outlets: z.number().int(),
  /** The plan it is on and where its subscription stands. Null for a restaurant with none. */
  plan: z.object({ code: z.string(), name: z.string() }).nullable(),
  subscription: z.enum(SUBSCRIPTION_STATUSES).nullable(),
  setupFinished: z.boolean(),
  signedUpAt: z.iso.datetime(),
});
export type RestaurantRow = z.infer<typeof restaurantRowSchema>;
export const restaurantListSchema = z.object({
  data: z.array(restaurantRowSchema),
  meta,
});

export const restaurantDetailSchema = restaurantRowSchema.extend({
  legalName: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  address: z.string().nullable(),
  state: z.string().nullable(),
  suspendedAt: z.iso.datetime().nullable(),
  suspensionReason: z.string().nullable(),
  outletList: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      city: z.string().nullable(),
      status: z.enum(['active', 'inactive']),
    }),
  ),
  /** Counts only. Never what was sold, to whom or for how much. */
  usage: z.object({
    activeStaff: z.number().int(),
    activeOutlets: z.number().int(),
    billsLast30Days: z.number().int(),
    ordersLast30Days: z.number().int(),
    lastActiveOn: z.string().nullable(),
  }),
  /** What the platform team did to this account, newest first. */
  history: z.array(
    z.object({
      id: z.uuid(),
      action: z.string(),
      who: z.string(),
      note: z.string().nullable(),
      at: z.iso.datetime(),
    }),
  ),
});
export type RestaurantDetail = z.infer<typeof restaurantDetailSchema>;

export const activateInput = z.object({
  note: z.string().trim().max(500).optional(),
});
export const suspendInput = z.object({
  reason: z
    .string()
    .trim()
    .min(5, { error: 'Give the reason, in at least 5 characters.' })
    .max(500, { error: 'Use at most 500 characters.' }),
});

export const statusChangeSchema = z.object({
  /** False when the restaurant was already in that state. */
  changed: z.boolean(),
  message: z.string(),
  status: z.enum(RESTAURANT_STATUSES),
});
export type StatusChange = z.infer<typeof statusChangeSchema>;

// ── Audit log ─────────────────────────────────────────────────────────────

export const listPlatformAuditQuery = paginationQuery(['createdAt'], {
  field: 'createdAt',
  direction: 'desc',
}).extend({
  actorId: z.uuid({ error: 'Invalid person.' }).optional(),
  restaurantId: z.uuid({ error: 'Invalid restaurant.' }).optional(),
  /** One exact action, for example `restaurant.suspended`. */
  action: z
    .string()
    .regex(/^[a-z_]+\.[a-z_]+$/)
    .optional(),
  /** Every action of one area, for example `restaurant`. */
  area: z
    .string()
    .regex(/^[a-z_]+$/)
    .optional(),
  from: day.optional(),
  to: day.optional(),
});
export type ListPlatformAuditQuery = z.infer<typeof listPlatformAuditQuery>;

export const platformAuditEntrySchema = z.object({
  id: z.uuid(),
  action: z.string(),
  actor: z.object({ id: z.uuid().nullable(), name: z.string() }),
  restaurant: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  target: z.string().nullable(),
  before: z.record(z.string(), z.unknown()).nullable(),
  after: z.record(z.string(), z.unknown()).nullable(),
  note: z.string().nullable(),
  ip: z.string().nullable(),
  device: z.string(),
  createdAt: z.iso.datetime(),
});
export type PlatformAuditEntry = z.infer<typeof platformAuditEntrySchema>;
export const platformAuditListSchema = z.object({
  data: z.array(platformAuditEntrySchema),
  meta,
});

// ── Settings ──────────────────────────────────────────────────────────────

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { error: `Use at most ${max} characters.` })
    .default('');

/**
 * The settings that can be changed from the screen, each with its own shape.
 * The list is fixed: a key that is not here cannot be stored. Secrets such
 * as the mail server password stay in the server's environment and are never
 * settings.
 */
export const SETTING_SHAPES = {
  /** Who issues the platform's own invoices to restaurants. */
  billing: z.object({
    legalName: optionalText(120),
    addressLine1: optionalText(120),
    addressLine2: optionalText(120),
    city: optionalText(60),
    stateCode: z
      .union([z.literal(''), z.enum(INDIAN_STATES.map((s) => s.code))])
      .default(''),
    pinCode: z
      .union([
        z.literal(''),
        z
          .string()
          .regex(/^[1-9]\d{5}$/, { error: 'Enter a 6-digit PIN code.' }),
      ])
      .default(''),
    gstin: z
      .string()
      .trim()
      .toUpperCase()
      .default('')
      .superRefine((value, ctx) => {
        const problem = value ? gstinProblem(value) : undefined;
        if (problem) ctx.addIssue({ code: 'custom', message: problem });
      }),
  }),
  /** Shown to restaurants wherever they are told to contact support. */
  support: z.object({
    email: z
      .union([
        z.literal(''),
        z.email({ error: 'Enter a valid email address.' }),
      ])
      .default(''),
    phone: z
      .union([
        z.literal(''),
        z
          .string()
          .trim()
          .regex(/^[0-9+ -]{8,16}$/, { error: 'Enter a valid phone number.' }),
      ])
      .default(''),
  }),
  subscription: z.object({
    trialDays: z
      .number({ error: 'Enter a number of days.' })
      .int({ error: 'Enter whole days.' })
      .min(0, { error: 'Days cannot be negative.' })
      .max(90, { error: 'At most 90 days.' })
      .default(14),
    graceDays: z
      .number({ error: 'Enter a number of days.' })
      .int({ error: 'Enter whole days.' })
      .min(0, { error: 'Days cannot be negative.' })
      .max(60, { error: 'At most 60 days.' })
      .default(7),
    /** The plan a new restaurant tries during its trial. */
    trialPlanCode: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9_]{1,29}$/, { error: 'Enter a plan code.' })
      .default('pro'),
    /** GST charged on subscriptions, in hundredths of a percent: 1800 is 18%. */
    gstRateBps: z
      .number({ error: 'Enter the GST rate.' })
      .int()
      .min(0, { error: 'The rate cannot be negative.' })
      .max(2800, { error: 'At most 28%.' })
      .default(1800),
    /** The service accounting code printed on invoices. Confirm it with the accountant. */
    sac: z
      .string()
      .trim()
      .regex(/^\d{4,8}$/, { error: 'A SAC code has 4 to 8 digits.' })
      .default('997331'),
    /** Whether plan prices already have GST inside them. */
    pricesIncludeGst: z.boolean().default(false),
  }),
  /** While on, restaurants cannot use the product and see the message. */
  maintenance: z.object({
    on: z.boolean().default(false),
    message: optionalText(300),
  }),
} as const;
export type SettingKey = keyof typeof SETTING_SHAPES;
export const SETTING_KEYS = Object.keys(SETTING_SHAPES) as SettingKey[];
export type Settings = {
  [K in SettingKey]: z.infer<(typeof SETTING_SHAPES)[K]>;
};
export const settingKeyParam = z.enum(
  SETTING_KEYS as [SettingKey, ...SettingKey[]],
  { error: 'Unknown setting.' },
);

// ── Message templates ─────────────────────────────────────────────────────

export const templateInput = z.object({
  subject: z.string().trim().min(3).max(150),
  body: z.string().trim().min(10).max(4000),
});
export type TemplateInput = z.infer<typeof templateInput>;

// ── Announcements ─────────────────────────────────────────────────────────

export const announcementInput = z
  .object({
    title: z
      .string()
      .trim()
      .min(3, { error: 'Enter a title.' })
      .max(120, { error: 'Use at most 120 characters.' }),
    body: z
      .string()
      .trim()
      .min(3, { error: 'Enter the message.' })
      .max(1000, { error: 'Use at most 1000 characters.' }),
    level: z.enum(['info', 'warning', 'critical']).default('info'),
    audience: z.enum(['all', 'selected']).default('all'),
    restaurantIds: z.array(z.uuid()).max(500).default([]),
    startsAt: z.iso.datetime({ offset: true, error: 'Choose when it starts.' }),
    endsAt: z.iso.datetime({ offset: true, error: 'Choose when it ends.' }),
  })
  .superRefine((value, ctx) => {
    if (new Date(value.endsAt) <= new Date(value.startsAt))
      ctx.addIssue({
        code: 'custom',
        path: ['endsAt'],
        message: 'The end must be after the start.',
      });
    if (value.audience === 'selected' && value.restaurantIds.length === 0)
      ctx.addIssue({
        code: 'custom',
        path: ['restaurantIds'],
        message: 'Choose at least one restaurant.',
      });
  });
export type AnnouncementInput = z.infer<typeof announcementInput>;

export const announcementSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  body: z.string(),
  level: z.enum(['info', 'warning', 'critical']),
  audience: z.enum(['all', 'selected']),
  restaurants: z.array(z.object({ id: z.uuid(), name: z.string() })),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  /** Worked out from the times: what a restaurant sees right now. */
  state: z.enum(['scheduled', 'live', 'ended', 'cancelled']),
  createdBy: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type Announcement = z.infer<typeof announcementSchema>;

// ── Usage ─────────────────────────────────────────────────────────────────

export const usageQuery = z.object({
  days: z.coerce.number().int().min(7).max(90).default(30),
});
