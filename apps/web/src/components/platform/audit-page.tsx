"use client";

import { Download, ScrollText } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { env } from "@/lib/env";
import { AUDIT_AREAS, type AuditEntry, auditExportUrl, describeAction, fieldLabel, listAudit, listTeam, type Member, showValue } from "@/lib/platform";
import { formatDateTime } from "@/lib/staff";
import { NeedsPlatformPermission } from "./platform-shell";
import { control, Empty, Failed, Field, LoadingRows, Pager, Panel, th, useLoad } from "./shared";

function Values({ title, values }: { title: string; values: Record<string, unknown> | null }) {
  if (!values || Object.keys(values).length === 0) return null;
  return (
    <div>
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{title}</p>
      <dl className="mt-1.5 divide-y divide-line rounded-control border border-line">
        {Object.entries(values).map(([key, value]) => (
          <div key={key} className="flex gap-3 px-3 py-2 text-sm">
            <dt className="w-2/5 shrink-0 text-muted">{fieldLabel(key)}</dt>
            <dd className="min-w-0 whitespace-pre-line break-words text-ink">{showValue(value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function EntryDialog({ entry, onClose }: { entry: AuditEntry; onClose: () => void }) {
  return (
    <Dialog open onClose={onClose} size="lg" title={describeAction(entry)} description="This entry cannot be changed or removed." footer={<Button onClick={onClose}>Close</Button>}>
      <div className="space-y-4">
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
          <Field label="Who">{entry.actor.name}</Field>
          <Field label="When">{formatDateTime(entry.createdAt)}</Field>
          <Field label="Restaurant">{entry.restaurant?.name ?? "None"}</Field>
          <Field label="From">{[entry.device, entry.ip ? `IP ${entry.ip}` : null].filter(Boolean).join(" · ")}</Field>
        </dl>
        {entry.note && (
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted">Note or reason</p>
            <p className="mt-1 text-sm text-ink">{entry.note}</p>
          </div>
        )}
        <Values title="Before" values={entry.before} />
        <Values title="After" values={entry.after} />
        <p className="font-mono text-xs text-muted">Entry {entry.id}</p>
      </div>
    </Dialog>
  );
}

function Audit() {
  const [actorId, setActorId] = useState("");
  const [area, setArea] = useState("");
  const params = useSearchParams();
  // A restaurant's page links here with that restaurant chosen.
  const [restaurantId, setRestaurantId] = useState(() => {
    const wanted = params.get("restaurant");
    return wanted && /^[0-9a-f-]{36}$/i.test(wanted) ? wanted : "";
  });
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [team, setTeam] = useState<Member[]>([]);
  const [open, setOpen] = useState<AuditEntry>();

  useEffect(() => {
    const controller = new AbortController();
    listTeam(controller.signal).then(setTeam).catch(() => undefined);
    return () => controller.abort();
  }, []);

  const rangeProblem = from && to && from > to ? "The start date is after the end date." : undefined;
  const filters = { actorId, area, restaurantId, from, to };
  const { load, reload } = useLoad(
    (signal) => (!rangeProblem ? listAudit({ page, ...filters }, signal) : new Promise<never>(() => undefined)),
    [page, actorId, area, restaurantId, from, to, rangeProblem],
  );
  const data = load.phase === "loaded" ? load.data : undefined;
  const filtered = Object.values(filters).some((v) => v !== "");
  const change = (apply: () => void) => {
    apply();
    setPage(1);
  };
  const restaurantName = data?.data.find((e) => e.restaurant?.id === restaurantId)?.restaurant?.name;

  return (
    <>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <PageHeader title="Audit log" description="Who in the platform team did what. Entries cannot be edited or deleted. Times are in India time." />
        <a
          href={rangeProblem ? undefined : auditExportUrl(env.NEXT_PUBLIC_API_URL, filters)}
          aria-disabled={rangeProblem ? true : undefined}
          className="inline-flex h-10 shrink-0 items-center justify-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas aria-disabled:pointer-events-none aria-disabled:opacity-50"
        >
          <Download aria-hidden className="mr-1.5 size-4" />
          Download CSV
        </a>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:flex lg:flex-wrap lg:items-end">
        <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-ink lg:w-52">
          Person
          <select value={actorId} onChange={(e) => change(() => setActorId(e.target.value))} className={`${control} w-full`}>
            <option value="">Everyone</option>
            {team.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-ink lg:w-52">
          About
          <select value={area} onChange={(e) => change(() => setArea(e.target.value))} className={`${control} w-full`}>
            <option value="">Everything</option>
            {AUDIT_AREAS.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-ink">
          From
          <input type="date" value={from} max={to || undefined} onChange={(e) => change(() => setFrom(e.target.value))} className={`${control} w-full`} />
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-ink">
          To
          <input type="date" value={to} min={from || undefined} onChange={(e) => change(() => setTo(e.target.value))} className={`${control} w-full`} />
        </label>
        {filtered && (
          <Button
            variant="ghost"
            className="col-span-2"
            onClick={() =>
              change(() => {
                setActorId("");
                setArea("");
                setRestaurantId("");
                setFrom("");
                setTo("");
              })
            }
          >
            Clear filters
          </Button>
        )}
      </div>
      {restaurantId && <p className="mb-4 text-sm text-muted">Showing one restaurant only{restaurantName ? `: ${restaurantName}` : ""}.</p>}
      {rangeProblem && (
        <p role="alert" className="mb-4 text-sm text-danger">
          {rangeProblem}
        </p>
      )}

      <Panel>
        {load.phase === "loading" && <LoadingRows />}
        {load.phase === "failed" && <Failed what="The audit log" message={load.message} onRetry={reload} />}
        {data && data.data.length === 0 && (
          <Empty icon={ScrollText} title={filtered ? "Nothing matches" : "Nothing yet"} text={filtered ? "Try a different person, subject or dates." : "Actions by the platform team appear here."} />
        )}
        {data && data.data.length > 0 && (
          <>
            <table className="hidden w-full table-fixed text-left md:table">
              <colgroup>
                <col className="w-[20%]" />
                <col className="w-[18%]" />
                <col />
                <col className="w-[22%]" />
              </colgroup>
              <thead>
                <tr className="border-b border-line">
                  <th scope="col" className={th}>Time</th>
                  <th scope="col" className={th}>Who</th>
                  <th scope="col" className={th}>What happened</th>
                  <th scope="col" className={th}>Restaurant</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.data.map((entry) => (
                  <tr key={entry.id} className="relative align-top hover:bg-canvas/60">
                    <td className="whitespace-nowrap px-4 py-3 text-sm text-muted">{formatDateTime(entry.createdAt)}</td>
                    <td className="truncate px-4 py-3 text-sm text-ink">{entry.actor.name}</td>
                    <td className="px-4 py-3">
                      <button type="button" onClick={() => setOpen(entry)} className="text-left text-sm font-medium text-ink after:absolute after:inset-0 hover:text-brand-strong focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-brand">
                        {describeAction(entry)}
                      </button>
                      {entry.note && <span className="block truncate text-sm text-muted">{entry.note}</span>}
                    </td>
                    <td className="truncate px-4 py-3 text-sm text-ink">{entry.restaurant?.name ?? <span className="text-muted">None</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-y divide-line md:hidden">
              {data.data.map((entry) => (
                <li key={entry.id}>
                  <button type="button" onClick={() => setOpen(entry)} className="block w-full p-4 text-left hover:bg-canvas">
                    <span className="block text-sm font-medium text-ink">{describeAction(entry)}</span>
                    {entry.restaurant && <span className="block truncate text-sm text-ink">{entry.restaurant.name}</span>}
                    <span className="block text-sm text-muted">
                      {entry.actor.name} · {formatDateTime(entry.createdAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <Pager meta={data.meta} onPage={setPage} noun="entries" />
          </>
        )}
      </Panel>
      <p className="mt-3 text-sm text-muted">Entries are kept for as long as the platform runs. Downloading the log is itself recorded.</p>

      {open && <EntryDialog entry={open} onClose={() => setOpen(undefined)} />}
    </>
  );
}

export function AuditPage() {
  return (
    <NeedsPlatformPermission permission="audit.view">
      <Audit />
    </NeedsPlatformPermission>
  );
}
