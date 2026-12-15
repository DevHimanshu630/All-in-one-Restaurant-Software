import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";

// The monorepo keeps one `.env` in the repository root. Take only the
// NEXT_PUBLIC_* values from it: those are meant for the browser. Database
// passwords and other server secrets in that file never enter this app.
const rootEnv = join(import.meta.dirname, "../../.env");
if (existsSync(rootEnv)) {
  for (const [key, value] of Object.entries(
    parseEnv(readFileSync(rootEnv, "utf8")),
  )) {
    // SENTRY_ORG and SENTRY_PROJECT name the Sentry project; they are not secrets.
    const wanted =
      key.startsWith("NEXT_PUBLIC_") ||
      key === "SENTRY_ORG" ||
      key === "SENTRY_PROJECT";
    if (wanted && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  silent: true,
  // Uploading source maps needs SENTRY_AUTH_TOKEN, which is a secret. It is
  // set only in CI or on the build server, never in the repository. Without
  // it the build still works; stack traces in Sentry are just less readable.
  sourcemaps: { upload: Boolean(process.env.SENTRY_AUTH_TOKEN) },
});
