// The same rules the API enforces, checked in the browser first so people
// get an answer without waiting. The API remains the authority.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MOBILE = /^(?:\+91|91|0)?[6-9]\d{9}$/;

export const PASSWORD_MIN_LENGTH = 8;

export function emailProblem(value: string): string | undefined {
  if (!value.trim()) return "Enter your email address.";
  if (!EMAIL.test(value.trim())) return "Enter a valid email address.";
}

export function mobileProblem(value: string): string | undefined {
  if (!MOBILE.test(value.replace(/[\s()-]/g, ""))) {
    return "Enter a valid 10-digit mobile number.";
  }
}

export function nameProblem(value: string, label: string): string | undefined {
  if (value.trim().length < 2) return `Enter ${label}.`;
}

export function passwordProblem(value: string): string | undefined {
  if (value.length < PASSWORD_MIN_LENGTH) {
    return `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
}
