import { z } from 'zod';
import { emailSchema } from '../auth/identifiers.js';
import {
  addressShape,
  blankToNull,
  phoneSchema,
  stateSchema,
} from '../common/india.js';

const profileShape = {
  /** The name customers know, shown in the app and on bills. */
  name: z
    .string()
    .trim()
    .min(2, { error: "Enter the restaurant's name." })
    .max(100),
  /** The registered business name, as on the GST certificate. */
  legalName: z
    .string()
    .trim()
    .min(2, { error: 'Enter the legal business name.' })
    .max(200),
  phone: phoneSchema,
  email: z.preprocess(blankToNull, emailSchema.nullable()),
  ...addressShape,
  /** True when menu prices already include GST; false when GST is added on top. */
  pricesIncludeTax: z.boolean(),
};

/** Every field is optional, so one section of the screen can be saved on its own. */
export const updateRestaurantSchema = z.object(profileShape).partial();
export type UpdateRestaurantInput = z.infer<typeof updateRestaurantSchema>;

export const restaurantSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  legalName: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  addressLine1: z.string().nullable(),
  addressLine2: z.string().nullable(),
  area: z.string().nullable(),
  city: z.string().nullable(),
  state: stateSchema.nullable(),
  pinCode: z.string().nullable(),
  country: z.literal('IN'),
  currency: z.literal('INR'),
  pricesIncludeTax: z.boolean(),
  /** True once the name, legal name, phone and address are all filled in. */
  profileComplete: z.boolean(),
});
export type Restaurant = z.infer<typeof restaurantSchema>;

/** The steps of the setup wizard, in order. */
export const ONBOARDING_STEPS = 3;

export const onboardingSchema = z.object({
  /** Steps finished so far: 0 is not started, 3 is every step. */
  step: z.number().int().min(0).max(ONBOARDING_STEPS),
  completed: z.boolean(),
});
export type Onboarding = z.infer<typeof onboardingSchema>;

export const setOnboardingStepSchema = z.object({
  step: z
    .number({ error: 'Enter the step that was finished.' })
    .int()
    .min(1)
    .max(ONBOARDING_STEPS),
});
export type SetOnboardingStepInput = z.infer<typeof setOnboardingStepSchema>;

export const RESTAURANT_EXAMPLE: Restaurant = {
  id: '3f0c2a1e-9b7d-4c6a-8e5f-1a2b3c4d5e6f',
  name: 'Spice Garden',
  legalName: 'Spice Garden Foods Private Limited',
  phone: '+912223456789',
  email: 'accounts@spicegarden.example',
  addressLine1: '14 Linking Road',
  addressLine2: null,
  area: 'Bandra West',
  city: 'Mumbai',
  state: '27',
  pinCode: '400050',
  country: 'IN',
  currency: 'INR',
  pricesIncludeTax: false,
  profileComplete: true,
};
