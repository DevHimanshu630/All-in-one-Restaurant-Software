// Runs in the browser before the app starts.
import * as Sentry from "@sentry/nextjs";
import { sentryOptions } from "./sentry.config";

Sentry.init(sentryOptions);

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
