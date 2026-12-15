import { z } from "zod";

const schema = z.object({
  // Base address of the API, without a trailing slash or the /api/v1 prefix.
  NEXT_PUBLIC_API_URL: z
    .url({ protocol: /^https?$/ })
    .transform((url) => url.replace(/\/+$/, "")),
});

export type PublicEnv = z.infer<typeof schema>;

/**
 * Validates the browser-visible settings. Only NEXT_PUBLIC_* values belong
 * here: everything in this object ships to the browser, so never add a secret.
 */
export function parsePublicEnv(source: {
  NEXT_PUBLIC_API_URL?: string;
}): PublicEnv {
  const result = schema.safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map(
      (issue) => `  - ${issue.path.join(".")}: ${issue.message}`,
    );
    throw new Error(
      `Invalid web app configuration:\n${lines.join("\n")}\n` +
        "Set NEXT_PUBLIC_API_URL in the .env file in the repository root.",
    );
  }
  return result.data;
}

// Next.js replaces `process.env.NEXT_PUBLIC_*` only when written out in full.
export const env = parsePublicEnv({
  NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
});
