import { z } from 'zod';
import {
  DAYS,
  slotsOverlap,
  sortSlots,
  TIME_PATTERN,
  toMinutes,
  type WeeklyHours,
  weeklyProblem,
} from '../common/business-time.js';

export const ORDER_TYPES = ['dine_in', 'takeaway', 'delivery'] as const;
export const PAYMENT_METHODS = ['cash', 'card', 'upi'] as const;
export const ROUNDING = ['none', 'nearest_rupee'] as const;

/** A list of choices with no repeats, kept in a fixed order. */
const choices = <T extends string>(all: readonly T[], empty: string) =>
  z
    .array(z.enum(all as readonly [T, ...T[]]))
    .min(1, { error: empty })
    .transform((picked) => all.filter((value) => picked.includes(value)));

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { error: `Use at most ${max} characters.` });

const charge = z
  .number({ error: 'Enter an amount.' })
  .int({ error: 'Use at most two decimal places.' })
  .min(0, { error: 'Enter 0 or more.' })
  .max(100_000, { error: 'Enter 1,000 or less.' });

/** Settings a restaurant sets once and every outlet starts from. */
const sharedShape = {
  orderTypes: choices(ORDER_TYPES, 'Choose at least one order type.'),
  paymentMethods: choices(
    PAYMENT_METHODS,
    'Choose at least one payment method.',
  ),
  billHeader: text(200),
  billFooter: text(200),
  rounding: z.enum(ROUNDING, { error: 'Choose how to round the bill total.' }),
  /** 0 means no service charge. */
  serviceChargePercent: z
    .number({ error: 'Enter a percentage.' })
    .min(0, { error: 'Enter 0 or more.' })
    .max(20, { error: 'Enter 20 or less.' })
    .refine((value) => Number.isInteger(value * 100), {
      error: 'Use at most two decimal places.',
    }),
  /** The order types the service charge is added to. */
  serviceChargeOrderTypes: choices(
    ORDER_TYPES,
    'Choose at least one order type for the service charge.',
  ),
  /** Open the print window for the receipt as soon as a bill is paid. */
  printAfterPayment: z.boolean({ error: 'Choose yes or no.' }),
  /** Added once to every takeaway bill, in paise. 0 for none. */
  packagingChargePaise: charge,
  /** Added once to every delivery bill, in paise. 0 for none. */
  deliveryChargePaise: charge,
  /** The kitchen confirms each ticket before it starts cooking. */
  kitchenAcceptStep: z.boolean({ error: 'Choose yes or no.' }),
  /** Minutes a ticket should take from sent to ready. 0 for no target. */
  kitchenTargetMinutes: z
    .number({ error: 'Enter the minutes.' })
    .int({ error: 'Enter whole minutes.' })
    .min(0, { error: 'Enter 0 or more.' })
    .max(240, { error: 'Enter 240 or less.' }),
  /** Print a paper ticket for the kitchen when an order is sent. */
  kotPrinting: z.boolean({ error: 'Choose yes or no.' }),
  /** Days before its expiry date that stock starts to show as expiring soon. */
  expiryWarningDays: z
    .number({ error: 'Enter the days.' })
    .int({ error: 'Enter whole days.' })
    .min(1, { error: 'Enter 1 or more.' })
    .max(90, { error: 'Enter 90 or less.' }),
  /** A dish whose ingredients cost more than this share of its price is marked. */
  foodCostTargetPercent: z
    .number({ error: 'Enter a percentage.' })
    .int({ error: 'Enter a whole percentage.' })
    .min(1, { error: 'Enter 1 or more.' })
    .max(100, { error: 'Enter 100 or less.' }),
  /** The largest purchase order a manager may approve, in paise. 0 for no limit. */
  purchaseApprovalLimitPaise: z
    .number({ error: 'Enter an amount.' })
    .int({ error: 'Use at most two decimal places.' })
    .min(0, { error: 'Enter 0 or more.' })
    .max(10_000_000_00, { error: 'This amount is too large.' }),
};

const billPrefix = z
  .string()
  .trim()
  .toUpperCase()
  // Short, because GST allows only 16 characters in an invoice number and
  // the financial year and the running number need the rest.
  .regex(/^[A-Z0-9]{1,5}$/, {
    error: 'Use 1 to 5 letters or digits.',
  });

export const sharedSettingsSchema = z.object(sharedShape);
export type SharedSettings = z.infer<typeof sharedSettingsSchema>;

export const outletSettingsSchema = z.object({ ...sharedShape, billPrefix });
export type OutletSettings = z.infer<typeof outletSettingsSchema>;

export const SHARED_KEYS = Object.keys(sharedShape) as (keyof SharedSettings)[];
export const OUTLET_KEYS = [
  ...SHARED_KEYS,
  'billPrefix',
] as (keyof OutletSettings)[];

/** What a new restaurant gets until its owner chooses otherwise. */
export const BUILT_IN_SETTINGS: SharedSettings = {
  orderTypes: ['dine_in', 'takeaway'],
  paymentMethods: ['cash', 'card', 'upi'],
  billHeader: '',
  billFooter: 'Thank you. Please visit again.',
  rounding: 'nearest_rupee',
  serviceChargePercent: 0,
  serviceChargeOrderTypes: ['dine_in'],
  printAfterPayment: false,
  packagingChargePaise: 0,
  deliveryChargePaise: 0,
  kitchenAcceptStep: false,
  kitchenTargetMinutes: 15,
  kotPrinting: false,
  expiryWarningDays: 7,
  foodCostTargetPercent: 35,
  purchaseApprovalLimitPaise: 50_000_00,
};

/** Every field optional; `null` puts a setting back to its default. */
const nullablePartial = <S extends z.ZodRawShape>(shape: S) =>
  z.object(
    Object.fromEntries(
      Object.entries(shape).map(([key, schema]) => [
        key,
        (schema as z.ZodType).nullable().optional(),
      ]),
    ) as unknown as { [K in keyof S]: z.ZodOptional<z.ZodNullable<S[K]>> },
  );

export const updateDefaultsSchema = nullablePartial(sharedShape);
export type UpdateDefaultsInput = z.infer<typeof updateDefaultsSchema>;

export const updateOutletSettingsSchema = nullablePartial({
  ...sharedShape,
  billPrefix,
});
export type UpdateOutletSettingsInput = z.infer<
  typeof updateOutletSettingsSchema
>;

export const defaultsResponseSchema = z.object({
  settings: sharedSettingsSchema,
  /** The settings the restaurant has changed from the built-in values. */
  changed: z.array(z.string()),
});
export type DefaultsResponse = z.infer<typeof defaultsResponseSchema>;

export const outletSettingsResponseSchema = z.object({
  /** What applies to this outlet now. */
  settings: outletSettingsSchema,
  /** What applies when the outlet has no value of its own. */
  defaults: outletSettingsSchema,
  /** The settings this outlet has set for itself. */
  overridden: z.array(z.string()),
});
export type OutletSettingsResponse = z.infer<
  typeof outletSettingsResponseSchema
>;

// --- Opening hours ---------------------------------------------------------

const time = z
  .string()
  .regex(TIME_PATTERN, { error: 'Use a 24-hour time such as 09:30.' });

export const slotSchema = z.object({ opens: time, closes: time });

const daySlots = z
  .array(slotSchema)
  .max(4, { error: 'Use at most four time slots a day.' })
  .transform(sortSlots);

export const weeklySchema = z
  .object(
    Object.fromEntries(DAYS.map((day) => [day, daySlots])) as Record<
      (typeof DAYS)[number],
      typeof daySlots
    >,
  )
  .superRefine((weekly, ctx) => {
    const problem = weeklyProblem(weekly as WeeklyHours);
    if (problem) {
      ctx.addIssue({
        code: 'custom',
        path: [problem.day],
        message: problem.message,
      });
    }
  });

export const setHoursSchema = z.object({
  /** `null` clears the hours; the outlet then counts as always open. */
  weekly: weeklySchema.nullable(),
});
export type SetHoursInput = z.infer<typeof setHoursSchema>;

export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Use the date format YYYY-MM-DD.' })
  .refine(
    (value) =>
      new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value,
    { error: 'This is not a real date.' },
  );

export const setSpecialDaySchema = z.object({
  /** The hours kept on this date. Empty means closed all day. */
  slots: daySlots.refine((slots) => !slotsOverlap(slots), {
    error: 'Two time slots overlap.',
  }),
  note: z.preprocess(
    (value) => (typeof value === 'string' && !value.trim() ? null : value),
    text(100).nullable().optional(),
  ),
});
export type SetSpecialDayInput = z.infer<typeof setSpecialDaySchema>;

export const specialDaySchema = z.object({
  date: z.string(),
  slots: z.array(slotSchema),
  note: z.string().nullable(),
});
export type SpecialDay = z.infer<typeof specialDaySchema>;

export const hoursResponseSchema = z.object({
  timezone: z.string(),
  businessDayStart: z.string(),
  weekly: z.record(z.enum(DAYS), z.array(slotSchema)).nullable(),
  /** Today and later, soonest first. */
  specialDays: z.array(specialDaySchema),
});
export type HoursResponse = z.infer<typeof hoursResponseSchema>;

export const openStatusSchema = z.object({
  hoursSet: z.boolean(),
  open: z.boolean(),
  closesAt: z.string().nullable(),
  opensAt: z.object({ date: z.string(), time: z.string() }).nullable(),
  /** The outlet's own date and time now. */
  localDate: z.string(),
  localTime: z.string(),
  /** The day a bill made now is counted for. */
  businessDate: z.string(),
});
export type OpenStatusResponse = z.infer<typeof openStatusSchema>;

export const businessDayStartSchema = time.refine(
  // Later than noon would put most of a normal day's sales on the day before.
  (value) => toMinutes(value) <= 12 * 60,
  { error: 'Choose a time between midnight and noon.' },
);

export const OUTLET_SETTINGS_EXAMPLE: OutletSettingsResponse = {
  settings: {
    ...BUILT_IN_SETTINGS,
    orderTypes: ['dine_in', 'takeaway', 'delivery'],
    billPrefix: 'BAN',
  },
  defaults: { ...BUILT_IN_SETTINGS, billPrefix: 'BAN' },
  overridden: ['orderTypes'],
};

export const HOURS_EXAMPLE: HoursResponse = {
  timezone: 'Asia/Kolkata',
  businessDayStart: '04:00',
  weekly: Object.fromEntries(
    DAYS.map((day) => [
      day,
      [
        { opens: '11:00', closes: '15:00' },
        { opens: '18:00', closes: '01:00' },
      ],
    ]),
  ) as HoursResponse['weekly'],
  specialDays: [{ date: '2027-01-26', slots: [], note: 'Republic Day' }],
};
