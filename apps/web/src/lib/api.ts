import * as Sentry from "@sentry/nextjs";
import { ApiError, type ApiRequest, createApiClient } from "./api-client";
import { env } from "./env";

const client = createApiClient({ baseUrl: env.NEXT_PUBLIC_API_URL });

/**
 * The API client every screen uses. Server failures (5xx) are reported to
 * error tracking with the request id, which links them to the API's own
 * report and logs. Expected errors such as validation (4xx) and being
 * offline are not reported.
 */
export async function api<T>(path: string, request?: ApiRequest): Promise<T> {
  try {
    return await client<T>(path, request);
  } catch (error) {
    if (error instanceof ApiError && error.status >= 500) {
      Sentry.captureException(error, {
        tags: {
          request_id: error.requestId ?? "unknown",
          api_path: path,
          api_status: String(error.status),
        },
      });
    }
    throw error;
  }
}
