"use client";

import type { LucideIcon } from "lucide-react";
import { type DependencyList, type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/cn";

export type Load<T> = { phase: "loading" } | { phase: "loaded"; data: T } | { phase: "failed"; message: string };

/** Loads something when the screen opens and whenever `deps` change; `reload` asks again. */
export function useLoad<T>(
  fetcher: (signal: AbortSignal) => Promise<T>,
  deps: DependencyList,
): { load: Load<T>; reload: () => void; /** The last answer that arrived, kept while a newer one is loading or has failed. */ latest: T | undefined } {
  const [load, setLoad] = useState<Load<T>>({ phase: "loading" });
  const [latest, setLatest] = useState<T>();
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetcher(controller.signal)
      .then((data) => {
        setLoad({ phase: "loaded", data });
        setLatest(data);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoad({ phase: "failed", message: error instanceof ApiError ? error.message : "Something went wrong. Please try again." });
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, turn]);
  return { load, reload: () => setTurn((n) => n + 1), latest };
}

export const messageOf = (error: unknown) => (error instanceof ApiError ? error.message : "Something went wrong. Please try again.");

export function Panel({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("rounded-card border border-line bg-surface", className)}>{children}</div>;
}

export function LoadingRows({ rows = 4 }: { rows?: number }) {
  return (
    <ul aria-busy aria-label="Loading" className="divide-y divide-line">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-center gap-4 p-4">
          <span className="h-3.5 w-40 animate-pulse rounded bg-canvas" />
          <span className="h-3.5 w-24 animate-pulse rounded bg-canvas" />
          <span className="h-3.5 flex-1 animate-pulse rounded bg-canvas" />
        </li>
      ))}
    </ul>
  );
}

export function Failed({ what, message, onRetry }: { what: string; message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="p-8 text-center">
      <p className="font-medium text-ink">{what} could not be loaded</p>
      <p className="mt-1 text-sm text-muted">{message}</p>
      <Button variant="secondary" className="mt-4" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

export function Empty({ icon: Icon, title, text, action }: { icon: LucideIcon; title: string; text: string; action?: ReactNode }) {
  return (
    <div className="p-10 text-center">
      <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-canvas text-muted">
        <Icon aria-hidden className="size-5" />
      </span>
      <p className="mt-3 font-medium text-ink">{title}</p>
      <p className="mx-auto mt-1 max-w-sm text-sm text-muted">{text}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Pager({
  meta,
  onPage,
  noun,
}: {
  meta: { page: number; pageSize: number; total: number; totalPages: number };
  onPage: (page: number) => void;
  noun: string;
}) {
  if (meta.total === 0) return null;
  const first = (meta.page - 1) * meta.pageSize + 1;
  const last = Math.min(meta.page * meta.pageSize, meta.total);
  return (
    <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm text-muted">
      <span>
        {first}–{last} of {meta.total} {noun}
      </span>
      {meta.totalPages > 1 && (
        <span className="flex gap-2">
          <Button variant="secondary" size="sm" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}>
            Previous
          </Button>
          <Button variant="secondary" size="sm" disabled={meta.page >= meta.totalPages} onClick={() => onPage(meta.page + 1)}>
            Next
          </Button>
        </span>
      )}
    </div>
  );
}

export const control =
  "h-10 rounded-control border border-line bg-surface px-3 text-sm text-ink focus:border-brand focus:outline-2 focus:outline-offset-1 focus:outline-brand";

export const th = "px-4 py-3 text-xs font-medium uppercase tracking-wide text-muted";

/** A confirmation that something was done, shown above the content until the next action. */
export function Done({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="mb-4 rounded-control border border-success/25 bg-success-soft px-3 py-2.5 text-sm text-ink">
      {children}
    </p>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted">{label}</dt>
      <dd className="mt-1 break-words text-sm text-ink">{children}</dd>
    </div>
  );
}
