export interface ApiErrorDetail {
  field: string;
  message: string;
}

/**
 * Every failed API call becomes one of these, so screens handle errors in one
 * way. `code` is stable and safe to branch on; `message` is for display.
 */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly details: ApiErrorDetail[] = [],
    readonly requestId?: string,
    /** The parsed response body, when the server sent JSON. */
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const API_PREFIX = "/api/v1";

interface ErrorBody {
  error?: {
    code?: string;
    message?: string;
    details?: ApiErrorDetail[];
    requestId?: string;
  };
}

export interface ApiClientOptions {
  baseUrl: string;
  fetch?: typeof fetch;
}

export type ApiRequest = Omit<RequestInit, "body"> & {
  /** Sent as JSON, or as a form when it is a `FormData` (for file uploads). */
  body?: unknown;
  /** Added to the URL as a query string; undefined values are skipped. */
  query?: Record<string, string | number | boolean | undefined>;
};

export function createApiClient({
  baseUrl,
  fetch: fetchImpl = fetch,
}: ApiClientOptions) {
  return async function api<T>(
    path: string,
    { body, query, headers, ...init }: ApiRequest = {},
  ): Promise<T> {
    const url = new URL(`${baseUrl}${API_PREFIX}${path}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }

    let response: Response;
    try {
      response = await fetchImpl(url, {
        ...init,
        credentials: "include",
        headers: {
          Accept: "application/json",
          // For a form the browser sets the type itself, with the boundary it needs.
          ...(body === undefined || body instanceof FormData ? {} : { "Content-Type": "application/json" }),
          ...headers,
        },
        body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
      });
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") {
        throw cause;
      }
      throw new ApiError(
        "Cannot reach the server. Check your internet connection and try again.",
        0,
        "NETWORK_ERROR",
      );
    }

    const requestId = response.headers.get("x-request-id") ?? undefined;
    const text = response.status === 204 ? "" : await response.text();
    let parsed: unknown;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = undefined;
    }

    if (!response.ok) {
      const error = (parsed as ErrorBody | undefined)?.error;
      throw new ApiError(
        error?.message ?? "Something went wrong. Please try again.",
        response.status,
        error?.code ?? `HTTP_${response.status}`,
        error?.details ?? [],
        error?.requestId ?? requestId,
        parsed,
      );
    }
    return parsed as T;
  };
}
