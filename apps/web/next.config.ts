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
  // The browser tests build into their own folder, so running them does not
  // disturb a development server that is using `.next`.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  // Do not tell visitors which server software this is.
  poweredByHeader: false,
  // When the web app and the API are not on the same site, the browser would
  // not send the sign-in cookie to the API. With API_PROXY_TARGET set, the
  // browser calls the web app's own address and this server passes /api on to
  // the API, which then needs no public address at all. NEXT_PUBLIC_API_URL
  // is then the web app's own address.
  async rewrites() {
    const target = process.env.API_PROXY_TARGET?.replace(/\/+$/, "");
    return target ? [{ source: "/api/:path*", destination: `${target}/api/:path*` }] : [];
  },
  // Headers on every page: never guess a file type, never show the app
  // inside another site's frame (clickjacking), pass on only the site name
  // when a link is followed, and keep camera, microphone and location off.
  async headers() {
    const always = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
    ];
    // Browsers that have seen the site once use HTTPS from then on.
    const https = process.env.NODE_ENV === "production" ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }] : [];
    // Only the real site may appear in search engines; test copies never.
    const hidden = process.env.NEXT_PUBLIC_APP_ENV === "production" ? [] : [{ key: "X-Robots-Tag", value: "noindex, nofollow" }];
    return [{ source: "/:path*", headers: [...always, ...https, ...hidden] }];
  },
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
