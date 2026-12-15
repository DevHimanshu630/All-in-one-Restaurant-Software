/** Kysely instance connected as the app role. Row-level security applies. */
export const APP_DB = Symbol('APP_DB');

/** Kysely instance connected as the platform role. Bypasses row-level security. */
export const PLATFORM_DB = Symbol('PLATFORM_DB');
