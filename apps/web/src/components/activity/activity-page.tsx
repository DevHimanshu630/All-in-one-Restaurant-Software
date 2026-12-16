"use client";

import { History } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { RequirePermission } from "@/components/session/require-permission";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { type ActivityEntry, type ActivityType, describeActivity, listActivity } from "@/lib/activity";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import { formatDateTime, listStaff, type Page, type Staff } from "@/lib/staff";

const TABS: { value: ActivityType; label: string }[] = [
  { value: "sign_in", label: "Sign-ins" },
  { value: "changes", label: "Changes" },
];

type Load =
  | { phase: "loading" }
  | { phase: "loaded"; page: Page<ActivityEntry> }
  | { phase: "failed"; message: string };

const control =
  "h-10 rounded-control border border-line bg-surface px-3 text-sm text-ink focus:border-brand focus:outline-2 focus:outline-offset-1 focus:outline-brand";

function What({ entry, nameOf }: { entry: ActivityEntry; nameOf: (id: string) => string | undefined }) {
  const text = describeActivity(entry, nameOf);
  return (
    <div className="min-w-0">
      <p className="flex flex-wrap items-center gap-2 text-sm text-ink">
        <span className="font-medium">{text.title}</span>
        {text.tone === "danger" && <Badge tone="danger">Check</Badge>}
      </p>
      {text.detail && <p className="mt-0.5 text-sm text-muted">{text.detail}</p>}
    </div>
  );
}

function ActivityList() {
  const [type, setType] = useState<ActivityType>("sign_in");
  const [userId, setUserId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [pageNumber, setPageNumber] = useState(1);
  const [reload, setReload] = useState(0);
  const [load, setLoad] = useState<Load>({ phase: "loading" });
  const [staff, setStaff] = useState<Staff[]>([]);

  // Names for the "Person" filter and for sentences like "Added Ravi Kumar".
  useEffect(() => {
    const controller = new AbortController();
    listStaff({ page: 1, pageSize: 100 }, controller.signal)
      .then((page) => setStaff(page.data))
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  const names = useMemo(() => new Map(staff.map((s) => [s.id, s.name])), [staff]);
  const nameOf = (id: string) => names.get(id);
  const rangeProblem = from && to && from > to ? "The start date is after the end date." : undefined;

  useEffect(() => {
    if (rangeProblem) return;
    const controller = new AbortController();
    listActivity({ type, page: pageNumber, userId, from, to }, controller.signal)
      .then((page) => setLoad({ phase: "loaded", page }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoad({ phase: "failed", message: error instanceof ApiError ? error.message : "Something went wrong." });
      });
    return () => controller.abort();
  }, [type, pageNumber, userId, from, to, reload, rangeProblem]);

  const page = load.phase === "loaded" ? load.page : undefined;
  const filtered = userId !== "" || from !== "" || to !== "";
  const change = (apply: () => void) => {
    apply();
    setPageNumber(1);
  };

  return (
    <>
      <div className="mb-6">
        <PageHeader
          title="Activity"
          description="Who signed in and who changed what. Entries cannot be edited or deleted. Times are in India time."
        />
      </div>

      <div role="tablist" aria-label="Kind of activity" className="mb-4 flex gap-1 border-b border-line">
        {TABS.map((tab) => (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={type === tab.value}
            onClick={() => change(() => setType(tab.value))}
            className={cn(
              "-mb-px h-10 border-b-2 px-4 text-sm font-medium transition-colors",
              type === tab.value ? "border-brand text-brand-strong" : "border-transparent text-muted hover:text-ink",
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <label className="flex flex-col gap-1.5 text-sm font-medium text-ink sm:w-56">
          Person
          <select value={userId} onChange={(e) => change(() => setUserId(e.target.value))} className={control}>
            <option value="">Everyone</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        {/* Side by side on phones, so the list starts higher on the screen. */}
        <div className="grid grid-cols-2 gap-3 sm:contents">
        <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-ink">
          From
          <input type="date" value={from} max={to || undefined} onChange={(e) => change(() => setFrom(e.target.value))} className={`${control} w-full`} />
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-ink">
          To
          <input type="date" value={to} min={from || undefined} onChange={(e) => change(() => setTo(e.target.value))} className={`${control} w-full`} />
        </label>
        </div>
        {filtered && (
          <Button
            variant="ghost"
            onClick={() =>
              change(() => {
                setUserId("");
                setFrom("");
                setTo("");
              })
            }
          >
            Clear filters
          </Button>
        )}
      </div>

      {rangeProblem && (
        <p role="alert" className="mb-4 text-sm text-danger">
          {rangeProblem}
        </p>
      )}

      <div className="rounded-card border border-line bg-surface">
        {load.phase === "loading" && (
          <ul aria-busy className="divide-y divide-line">
            {[0, 1, 2, 3].map((i) => (
              <li key={i} className="flex items-center gap-4 p-4">
                <span className="h-3.5 w-32 animate-pulse rounded bg-canvas" />
                <span className="h-3.5 w-24 animate-pulse rounded bg-canvas" />
                <span className="h-3.5 flex-1 animate-pulse rounded bg-canvas" />
              </li>
            ))}
          </ul>
        )}

        {load.phase === "failed" && (
          <div role="alert" className="p-8 text-center">
            <p className="font-medium text-ink">The activity could not be loaded</p>
            <p className="mt-1 text-sm text-muted">{load.message}</p>
            <Button variant="secondary" className="mt-4" onClick={() => setReload((n) => n + 1)}>
              Try again
            </Button>
          </div>
        )}

        {page && page.data.length === 0 && (
          <div className="p-10 text-center">
            <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-canvas text-muted">
              <History aria-hidden className="size-5" />
            </span>
            <p className="mt-3 font-medium text-ink">{filtered ? "Nothing matches" : "Nothing yet"}</p>
            <p className="mt-1 text-sm text-muted">
              {filtered ? "Try a different person or dates." : "Activity appears here as people use the app."}
            </p>
          </div>
        )}

        {page && page.data.length > 0 && (
          <>
            <table className="hidden w-full table-fixed text-left md:table">
              <colgroup>
                <col className="w-[22%]" />
                <col className="w-[20%]" />
                <col />
                <col className="w-[24%]" />
              </colgroup>
              <thead>
                <tr className="border-b border-line text-xs font-medium uppercase tracking-wide text-muted">
                  <th scope="col" className="px-4 py-3 font-medium">Time</th>
                  <th scope="col" className="px-4 py-3 font-medium">Person</th>
                  <th scope="col" className="px-4 py-3 font-medium">What happened</th>
                  <th scope="col" className="px-4 py-3 font-medium">Device</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {page.data.map((entry) => (
                  <tr key={entry.id} className="align-top">
                    <td className="whitespace-nowrap px-4 py-3 text-sm text-muted">{formatDateTime(entry.createdAt)}</td>
                    <td className="truncate px-4 py-3 text-sm text-ink">{entry.user?.name ?? "Unknown"}</td>
                    <td className="px-4 py-3"><What entry={entry} nameOf={nameOf} /></td>
                    <td className="px-4 py-3 text-sm text-muted">
                      <span className="block truncate">{entry.device}</span>
                      {entry.ip && <span className="block truncate text-xs">IP {entry.ip}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <ul className="divide-y divide-line md:hidden">
              {page.data.map((entry) => (
                <li key={entry.id} className="p-4">
                  <What entry={entry} nameOf={nameOf} />
                  <p className="mt-1.5 text-sm text-ink">{entry.user?.name ?? "Unknown"}</p>
                  <p className="text-sm text-muted">
                    {formatDateTime(entry.createdAt)} · {entry.device}
                    {entry.ip ? ` · IP ${entry.ip}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      {page && page.meta.total > 0 && (
        <div className="mt-4 flex items-center justify-between gap-3 text-sm text-muted">
          <span>
            {(page.meta.page - 1) * page.meta.pageSize + 1}–
            {Math.min(page.meta.page * page.meta.pageSize, page.meta.total)} of {page.meta.total}
          </span>
          {page.meta.totalPages > 1 && (
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" disabled={page.meta.page <= 1} onClick={() => setPageNumber((n) => n - 1)}>
                Previous
              </Button>
              <Button variant="secondary" size="sm" disabled={page.meta.page >= page.meta.totalPages} onClick={() => setPageNumber((n) => n + 1)}>
                Next
              </Button>
            </div>
          )}
        </div>
      )}
    </>
  );
}

export function ActivityPage() {
  return (
    <RequirePermission permission="audit.view">
      <ActivityList />
    </RequirePermission>
  );
}
