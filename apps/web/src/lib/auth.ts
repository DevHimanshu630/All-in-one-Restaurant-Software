import { api } from "./api";
import { ApiError } from "./api-client";

export type Role = "owner" | "manager" | "cashier" | "waiter" | "kitchen" | "storekeeper";

export interface SessionOutlet {
  id: string;
  name: string;
  code: string;
}

export interface Session {
  user: {
    id: string;
    name: string;
    email: string | null;
    mobile: string | null;
    role: Role;
  };
  tenant: { id: string; name: string };
  permissions: string[];
  /** The active outlets this person may work at. An owner has all of them. */
  outlets: SessionOutlet[];
  /** True for an owner, and for a manager who works at every active outlet: they may change the menu all outlets share. */
  sharedMenuEditor: boolean;
  /** False until the owner has finished the setup wizard. */
  onboardingComplete: boolean;
  /** True while the user still has the temporary password they were given. */
  mustChangePassword: boolean;
  /** False while an email address is waiting to be confirmed. */
  emailVerified: boolean;
}

export interface SignupInput {
  restaurantName: string;
  name: string;
  email: string;
  mobile?: string;
  password: string;
}

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Owner",
  manager: "Manager",
  cashier: "Cashier",
  waiter: "Waiter",
  kitchen: "Kitchen",
  storekeeper: "Storekeeper",
};

export const signup = (input: SignupInput) =>
  api<Session>("/auth/signup", { method: "POST", body: input });

export const login = (identifier: string, password: string) =>
  api<Session>("/auth/login", { method: "POST", body: { identifier, password } });

export const logout = () => api<void>("/auth/logout", { method: "POST" });

export const changePassword = (currentPassword: string, newPassword: string) =>
  api<void>("/auth/change-password", {
    method: "POST",
    body: { currentPassword, newPassword },
  });

/** Always succeeds, whether or not the email is registered. */
export const forgotPassword = (email: string) =>
  api<void>("/auth/forgot-password", { method: "POST", body: { email } });

export const checkResetToken = (token: string) =>
  api<void>("/auth/reset-password/check", { method: "POST", body: { token } });

export const resetPassword = (token: string, newPassword: string) =>
  api<void>("/auth/reset-password", { method: "POST", body: { token, newPassword } });

export const verifyEmail = (token: string) =>
  api<void>("/auth/verify-email", { method: "POST", body: { token } });

export const resendVerification = () =>
  api<void>("/auth/resend-verification", { method: "POST" });

export function can(session: Session, permission: string): boolean {
  return session.permissions.includes(permission);
}

/** The first screen a user sees, chosen by what their role may open. */
export function homePath(session: Session): string {
  // A new owner is taken through setup first; they can leave it and come back.
  if (session.user.role === "owner" && !session.onboardingComplete) return "/setup";
  if (can(session, "dashboard.view")) return "/dashboard";
  // A waiter's work is the orders and a cook's is the kitchen screen.
  if (can(session, "orders.manage")) return "/orders";
  if (can(session, "kitchen.use")) return "/kitchen";
  // A storekeeper works in the store.
  return can(session, "inventory.view") ? "/inventory" : "/welcome";
}

/** The signed-in user, or null when nobody is signed in. */
export async function fetchSession(signal?: AbortSignal): Promise<Session | null> {
  try {
    return await api<Session>("/auth/me", { signal });
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

/** Splits an API error into per-field messages and one general message. */
export function readFormError(error: unknown): {
  fields: Record<string, string>;
  message?: string;
  requestId?: string;
} {
  if (!(error instanceof ApiError)) {
    return { fields: {}, message: "Something went wrong. Please try again." };
  }
  const fields: Record<string, string> = {};
  for (const detail of error.details) {
    fields[detail.field] ??= detail.message;
  }
  const hasFields = Object.keys(fields).length > 0;
  return {
    fields,
    message: hasFields ? undefined : error.message,
    requestId: error.status >= 500 ? error.requestId : undefined,
  };
}

/** Where to go after signing in: the page the person wanted, if it is ours. */
export function nextPath(search: string, fallback = "/dashboard"): string {
  const next = new URLSearchParams(search).get("next");
  // Only same-site paths, so a crafted link cannot send people elsewhere.
  return next && /^\/(?!\/)[\w\-./?=&%]*$/.test(next) ? next : fallback;
}
