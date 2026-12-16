import { z } from 'zod';

/**
 * Indian states and union territories with their GST state codes. The code
 * is the first two digits of every GSTIN issued in that state.
 * The same list is in apps/web/src/lib/india.ts; change both together.
 */
export const INDIAN_STATES = [
  { code: '35', name: 'Andaman and Nicobar Islands' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '18', name: 'Assam' },
  { code: '10', name: 'Bihar' },
  { code: '04', name: 'Chandigarh' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu' },
  { code: '07', name: 'Delhi' },
  { code: '30', name: 'Goa' },
  { code: '24', name: 'Gujarat' },
  { code: '06', name: 'Haryana' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '01', name: 'Jammu and Kashmir' },
  { code: '20', name: 'Jharkhand' },
  { code: '29', name: 'Karnataka' },
  { code: '32', name: 'Kerala' },
  { code: '38', name: 'Ladakh' },
  { code: '31', name: 'Lakshadweep' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '27', name: 'Maharashtra' },
  { code: '14', name: 'Manipur' },
  { code: '17', name: 'Meghalaya' },
  { code: '15', name: 'Mizoram' },
  { code: '13', name: 'Nagaland' },
  { code: '21', name: 'Odisha' },
  { code: '34', name: 'Puducherry' },
  { code: '03', name: 'Punjab' },
  { code: '08', name: 'Rajasthan' },
  { code: '11', name: 'Sikkim' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '36', name: 'Telangana' },
  { code: '16', name: 'Tripura' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '19', name: 'West Bengal' },
] as const;

export type StateCode = (typeof INDIAN_STATES)[number]['code'];

const STATE_CODES = INDIAN_STATES.map((s) => s.code) as [
  StateCode,
  ...StateCode[],
];

export function stateName(code: string | null | undefined): string | undefined {
  return INDIAN_STATES.find((s) => s.code === code)?.name;
}

const GSTIN_FORMAT = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The 15th character of a GSTIN, calculated from the first 14. */
export function gstinCheckCharacter(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = GSTIN_CHARS.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36];
}

/**
 * Checks the shape and the check character of a GSTIN. It cannot tell
 * whether the number is really registered; only the GST portal can.
 */
export function gstinProblem(gstin: string): string | undefined {
  if (!GSTIN_FORMAT.test(gstin)) {
    return 'A GSTIN has 15 characters, for example 27AAPFU0939F1ZV.';
  }
  if (gstinCheckCharacter(gstin.slice(0, 14)) !== gstin[14]) {
    return 'This GSTIN is not valid. Check it for a typing mistake.';
  }
  return undefined;
}

export const stateSchema = z.enum(STATE_CODES, { error: 'Choose a state.' });

export const pinCodeSchema = z
  .string()
  .trim()
  .regex(/^[1-9][0-9]{5}$/, { error: 'Enter a 6-digit PIN code.' });

export const fssaiSchema = z
  .string()
  .trim()
  .regex(/^[0-9]{14}$/, { error: 'An FSSAI licence number has 14 digits.' });

export const gstinSchema = z
  .string()
  .trim()
  .toUpperCase()
  .transform((value, ctx) => {
    const problem = gstinProblem(value);
    if (problem) {
      ctx.addIssue({ code: 'custom', message: problem });
      return z.NEVER;
    }
    return value;
  });

/**
 * A contact phone: an Indian mobile or a landline with its area code. Both
 * are 10 digits once +91 or a leading 0 is removed. Stored as +91XXXXXXXXXX.
 */
export const phoneSchema = z
  .string()
  .trim()
  .transform((value, ctx) => {
    const digits = value
      .replace(/[\s()+-]/g, '')
      .replace(/^(?:91|0)(?=\d{10}$)/, '');
    if (!/^[1-9]\d{9}$/.test(digits)) {
      ctx.addIssue({
        code: 'custom',
        message:
          'Enter a 10-digit phone number, with the area code for a landline.',
      });
      return z.NEVER;
    }
    return `+91${digits}`;
  });

/** Turns "" (an emptied form field) into null, so optional fields can be cleared. */
export const blankToNull = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? null : value;

/** Address fields shared by the restaurant and its outlets. */
export const addressShape = {
  addressLine1: z
    .string()
    .trim()
    .min(3, { error: 'Enter the address.' })
    .max(200),
  addressLine2: z.preprocess(
    blankToNull,
    z.string().trim().max(200).nullable(),
  ),
  area: z.preprocess(blankToNull, z.string().trim().max(100).nullable()),
  city: z.string().trim().min(2, { error: 'Enter the city.' }).max(100),
  state: stateSchema,
  pinCode: pinCodeSchema,
};
