/** One changed field, for the audit log: what it was and what it became. */
export type Changes = Record<string, { from: unknown; to: unknown }>;

/**
 * Compares the fields being saved with what is stored and returns only the
 * ones that differ, so the audit log records real changes.
 */
export function diff(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Changes {
  const changes: Changes = {};
  for (const [key, to] of Object.entries(after)) {
    const from = before[key] ?? null;
    if ((to ?? null) !== from) changes[key] = { from, to: to ?? null };
  }
  return changes;
}
