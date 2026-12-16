import { CircleAlert } from "lucide-react";

/** An error that applies to the whole form, shown above the fields. */
export function FormAlert({
  message,
  requestId,
}: {
  message: string;
  requestId?: string;
}) {
  return (
    <div
      role="alert"
      className="flex gap-2.5 rounded-control border border-danger/25 bg-danger-soft p-3 text-sm text-ink"
    >
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-danger" />
      <div>
        <p>{message}</p>
        {requestId && (
          <p className="mt-1 font-mono text-xs text-muted">Reference: {requestId}</p>
        )}
      </div>
    </div>
  );
}
