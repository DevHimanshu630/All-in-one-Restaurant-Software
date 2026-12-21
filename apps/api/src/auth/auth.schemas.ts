import { z } from 'zod';
import { emailSchema, mobileSchema } from './identifiers.js';
import { PASSWORD_MAX_LENGTH } from './password.js';

const name = (label: string) =>
  z
    .string()
    .trim()
    .min(2, { error: `Enter ${label}.` })
    .max(100, { error: `${label} is too long.` });

export const signupSchema = z.object({
  restaurantName: name('the restaurant name'),
  name: name('your name'),
  email: emailSchema,
  mobile: mobileSchema.optional(),
  // Length and strength are checked in the service, which knows the email.
  password: z.string().max(PASSWORD_MAX_LENGTH * 4),
});
export type SignupInput = z.infer<typeof signupSchema>;

export const loginSchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(1, { error: 'Enter your email or mobile number.' })
    .max(254),
  password: z
    .string()
    .min(1, { error: 'Enter your password.' })
    .max(PASSWORD_MAX_LENGTH * 4),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const sessionUserSchema = z.object({
  user: z.object({
    id: z.uuid(),
    name: z.string(),
    email: z.string().nullable(),
    mobile: z.string().nullable(),
    role: z.enum([
      'owner',
      'manager',
      'cashier',
      'waiter',
      'kitchen',
      'storekeeper',
    ]),
  }),
  tenant: z.object({ id: z.uuid(), name: z.string() }),
  permissions: z.array(z.string()),
  /** The active outlets this person may work at. An owner has all of them. */
  outlets: z.array(
    z.object({ id: z.uuid(), name: z.string(), code: z.string() }),
  ),
  /**
   * True when the person may change the menu shared by all outlets: an
   * owner, or a manager who works at every active outlet.
   */
  sharedMenuEditor: z.boolean(),
  /** False until the owner has finished the setup wizard. */
  onboardingComplete: z.boolean(),
  /** True while the user still has the temporary password they were given. */
  mustChangePassword: z.boolean(),
  /** False while an email address is waiting to be confirmed. */
  emailVerified: z.boolean(),
});
export type SessionUser = z.infer<typeof sessionUserSchema>;

export const SESSION_USER_EXAMPLE: SessionUser = {
  user: {
    id: '7b1e4c1a-2f6d-4a57-9d3e-5a8c0b1f2e34',
    name: 'Asha Verma',
    email: 'asha@spicegarden.example',
    mobile: '+919876543210',
    role: 'owner',
  },
  tenant: { id: '3f0c2a1e-9b7d-4c6a-8e5f-1a2b3c4d5e6f', name: 'Spice Garden' },
  permissions: ['dashboard.view', 'billing.use'],
  outlets: [
    {
      id: '6d5c4b3a-2f1e-4d0c-9b8a-7f6e5d4c3b2a',
      name: 'Spice Garden Bandra',
      code: 'BAN',
    },
  ],
  sharedMenuEditor: true,
  onboardingComplete: true,
  mustChangePassword: false,
  emailVerified: true,
};

export const changePasswordSchema = z.object({
  currentPassword: z
    .string()
    .min(1, { error: 'Enter your current password.' })
    .max(PASSWORD_MAX_LENGTH * 4),
  // Length and strength are checked in the service.
  newPassword: z.string().max(PASSWORD_MAX_LENGTH * 4),
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const forgotPasswordSchema = z.object({ email: emailSchema });
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

const token = z
  .string()
  .min(20, { error: 'The link is not complete.' })
  .max(200);

export const tokenSchema = z.object({ token });
export type TokenInput = z.infer<typeof tokenSchema>;

export const resetPasswordSchema = z.object({
  token,
  // Length and strength are checked in the service.
  newPassword: z.string().max(PASSWORD_MAX_LENGTH * 4),
});
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
