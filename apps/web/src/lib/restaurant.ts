import { api } from "./api";

export interface Restaurant {
  id: string;
  name: string;
  legalName: string | null;
  phone: string | null;
  email: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  area: string | null;
  city: string | null;
  state: string | null;
  pinCode: string | null;
  country: "IN";
  currency: "INR";
  pricesIncludeTax: boolean;
  profileComplete: boolean;
}

export type RestaurantInput = Partial<
  Omit<Restaurant, "id" | "country" | "currency" | "profileComplete">
>;

export const getRestaurant = (signal?: AbortSignal) => api<Restaurant>("/restaurant", { signal });

export const updateRestaurant = (input: RestaurantInput) =>
  api<Restaurant>("/restaurant", { method: "PATCH", body: input });

export interface Onboarding {
  /** Steps of the setup wizard finished so far, 0 to 3. */
  step: number;
  completed: boolean;
}

export const getOnboarding = (signal?: AbortSignal) => api<Onboarding>("/restaurant/onboarding", { signal });

export const finishOnboardingStep = (step: number) => api<Onboarding>("/restaurant/onboarding", { method: "PUT", body: { step } });

export const completeOnboarding = () => api<Onboarding>("/restaurant/onboarding/complete", { method: "POST" });
