import { createApiClient } from "./api-client";
import { env } from "./env";

/** The API client every screen uses. */
export const api = createApiClient({ baseUrl: env.NEXT_PUBLIC_API_URL });
