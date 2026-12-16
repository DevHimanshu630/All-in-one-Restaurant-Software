import { z } from 'zod';

/** Emails are stored and compared in lower case. */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: 'Enter a valid email address.' }).max(254));

/**
 * Indian mobile numbers: 10 digits starting 6 to 9, with an optional +91, 91
 * or 0 in front. Stored in one form, `+91XXXXXXXXXX`, so the same number
 * typed two ways is still one account.
 */
export function normalizeMobile(input: string): string | undefined {
  const digits = input.replace(/[\s()-]/g, '');
  const match = /^(?:\+91|91|0)?([6-9]\d{9})$/.exec(digits);
  return match ? `+91${match[1]}` : undefined;
}

export const mobileSchema = z
  .string()
  .trim()
  .transform((value, ctx) => {
    const mobile = normalizeMobile(value);
    if (!mobile) {
      ctx.addIssue({
        code: 'custom',
        message: 'Enter a valid 10-digit mobile number.',
      });
      return z.NEVER;
    }
    return mobile;
  });

/** What a person types to sign in: their email or their mobile number. */
export function parseIdentifier(
  input: string,
): { email: string } | { mobile: string } | undefined {
  const value = input.trim();
  if (value.includes('@')) {
    const email = emailSchema.safeParse(value);
    return email.success ? { email: email.data } : undefined;
  }
  const mobile = normalizeMobile(value);
  return mobile ? { mobile } : undefined;
}
