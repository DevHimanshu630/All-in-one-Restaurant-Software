export interface ErrorReportContext {
  requestId?: string;
  tenantId?: string;
  userId?: string;
  method?: string;
  path?: string;
}

/**
 * Sends unexpected errors to an error tracking tool. The tool is not chosen
 * yet (open question on RMS-14), so the default does nothing: the error is
 * still written to the log with its request id. To plug a tool in, implement
 * this interface and call `setErrorReporter()` once at start-up.
 */
export interface ErrorReporter {
  captureException(error: unknown, context: ErrorReportContext): void;
}

let reporter: ErrorReporter = { captureException: () => undefined };

export function setErrorReporter(next: ErrorReporter): void {
  reporter = next;
}

export function reportError(error: unknown, context: ErrorReportContext): void {
  try {
    reporter.captureException(error, context);
  } catch {
    // A failing reporter must never break the request that triggered it.
  }
}
