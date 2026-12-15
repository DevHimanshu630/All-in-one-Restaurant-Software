export const REDACTED = '[REDACTED]';

// Field names whose values must never be written to a log.
const SENSITIVE_KEY =
  /pass(word|code)?|pwd|secret|token|otp|pin$|^pin|authorization|cookie|api[-_]?key|credential|signature|cvv|card[-_]?number/i;

const TEXT_RULES: [RegExp, string][] = [
  // Passwords inside connection strings: postgresql://user:pass@host
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+):[^\s@/]+@/gi, `$1:${REDACTED}@`],
  // Authorization header values
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g, `$1 ${REDACTED}`],
  // JSON Web Tokens
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, REDACTED],
  // key=value or key: value pairs such as password=abc, "otp": "123456"
  [
    /(["']?\b(?:password|passcode|pwd|secret|token|otp|pin|api[-_]?key|access[-_]?token|refresh[-_]?token)\b["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;&}]+)/gi,
    `$1${REDACTED}`,
  ],
];

export function redactText(text: string): string {
  let result = text;
  for (const [pattern, replacement] of TEXT_RULES) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

/**
 * Returns a copy of `value` that is safe to log: values under sensitive keys
 * are replaced, and secrets inside strings are masked. This is a safety net.
 * The first rule is still: do not pass secrets to the logger.
 */
export function redact(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return redactText(value);
  if (value === null || typeof value !== 'object') return value;
  if (depth > 6) return '[Truncated]';
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactText(value.message),
      stack: value.stack ? redactText(value.stack) : undefined,
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redact(item, depth + 1));
  }
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    output[key] = SENSITIVE_KEY.test(key) ? REDACTED : redact(item, depth + 1);
  }
  return output;
}
