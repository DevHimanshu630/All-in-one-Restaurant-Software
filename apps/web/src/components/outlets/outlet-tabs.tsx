"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Spinner } from "@/components/ui/spinner";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import { getOutlet, type Outlet } from "@/lib/outlets";

export type OutletTab = "details" | "hours" | "settings" | "menu" | "kitchen" | "printers";

const TABS: { tab: OutletTab; label: string; path: string }[] = [
  { tab: "details", label: "Details", path: "/outlets/edit" },
  { tab: "hours", label: "Opening hours", path: "/outlets/hours" },
  { tab: "settings", label: "Settings", path: "/outlets/settings" },
  { tab: "menu", label: "Menu", path: "/outlets/menu" },
  { tab: "kitchen", label: "Kitchen", path: "/outlets/kitchen" },
  { tab: "printers", label: "Printers", path: "/outlets/printers" },
];

/** The back link, the outlet's name and the tabs shared by every screen of one outlet. */
export function OutletHeader({ outlet, tab, description }: { outlet: Pick<Outlet, "id" | "name">; tab: OutletTab; description: string }) {
  return (
    <div className="mb-6">
      <Link href="/outlets" className="text-sm font-medium text-brand hover:text-brand-strong hover:underline">
        ← Outlets
      </Link>
      <div className="mt-2">
        <PageHeader title={outlet.name} description={description} />
      </div>
      <nav aria-label="Outlet sections" className="-mx-4 mt-4 overflow-x-auto border-b border-line px-4 lg:mx-0 lg:px-0">
        <ul className="flex gap-1">
          {TABS.map((item) => {
            const current = item.tab === tab;
            return (
              <li key={item.tab}>
                <Link
                  href={`${item.path}?id=${outlet.id}`}
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    "-mb-px flex h-11 items-center whitespace-nowrap border-b-2 px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand",
                    current ? "border-brand text-brand-strong" : "border-transparent text-muted hover:border-line hover:text-ink",
                  )}
                >
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}

const PROBLEMS = {
  missing: ["This outlet does not exist", "It may have been opened from an old link."],
  forbidden: ["You are not assigned to this outlet", "Ask the owner to assign you to it if you need to work with it."],
  failed: ["The outlet could not be loaded", "Something went wrong. Please try again."],
} as const;
export type OutletProblem = keyof typeof PROBLEMS;

/** Which message fits a failed request for an outlet. */
export function outletProblem(error: unknown): OutletProblem {
  if (!(error instanceof ApiError)) return "failed";
  if (error.status === 403) return "forbidden";
  return error.status === 404 || error.status === 400 ? "missing" : "failed";
}

export function OutletNotFound({ problem }: { problem: OutletProblem }) {
  const [title, text] = PROBLEMS[problem];
  return (
    <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
      <p className="font-medium text-ink">{title}</p>
      <p className="mt-1 text-sm text-muted">{text}</p>
      <Link href="/outlets" className="mt-4 inline-flex h-10 items-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas">
        Back to outlets
      </Link>
    </div>
  );
}

/**
 * Loads the outlet named by `?id=` in the address, then shows `children`.
 * The id is read in the browser, so the page itself can stay static.
 */
export function WithOutlet({ children }: { children: (outlet: Outlet) => ReactNode }) {
  const [state, setState] = useState<{ phase: "loading" } | { phase: "ready"; outlet: Outlet } | { phase: OutletProblem }>({ phase: "loading" });

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("id");
    const controller = new AbortController();
    // Without an id there is nothing to ask for; the request below then fails as "missing".
    (id ? getOutlet(id, controller.signal) : Promise.reject(new ApiError("Outlet not found.", 404, "NOT_FOUND")))
      .then((outlet) => setState({ phase: "ready", outlet }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ phase: outletProblem(error) });
      });
    return () => controller.abort();
  }, []);

  if (state.phase === "loading") return <Spinner label="Loading" />;
  if (state.phase !== "ready") return <OutletNotFound problem={state.phase} />;
  return <>{children(state.outlet)}</>;
}
