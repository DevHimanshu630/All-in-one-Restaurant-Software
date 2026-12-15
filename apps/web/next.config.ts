import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import type { NextConfig } from "next";

// The monorepo keeps one `.env` in the repository root. Take only the
// NEXT_PUBLIC_* values from it: those are meant for the browser. Database
// passwords and other server secrets in that file never enter this app.
const rootEnv = join(import.meta.dirname, "../../.env");
if (existsSync(rootEnv)) {
  for (const [key, value] of Object.entries(
    parseEnv(readFileSync(rootEnv, "utf8")),
  )) {
    if (key.startsWith("NEXT_PUBLIC_") && process.env[key] === undefined) {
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

export default nextConfig;
