// Runs once when the Next.js server starts.
import * as Sentry from "@sentry/nextjs";
import { sentryOptions } from "./sentry.config";

export function register() {
  Sentry.init(sentryOptions);
}

// Reports errors thrown while rendering on the server.
export const onRequestError = Sentry.captureRequestError;
