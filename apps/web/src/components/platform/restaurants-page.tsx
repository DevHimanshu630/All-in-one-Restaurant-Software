"use client";

import { Search, Store } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { listRestaurants, type RestaurantRow, type RestaurantStatus, STATUS_LABELS, statusTone } from "@/lib/platform";
import { formatDateTime, formatMobile } from "@/lib/staff";
import { STATUS_WORDS } from "@/lib/subscription";
import { NeedsPlatformPermission } from "./platform-shell";
import { control, Empty, Failed, LoadingRows, Pager, Panel, th, useLoad } from "./shared";

const SORTS = [
  { value: "createdAt:desc", label: "Newest first" },
  { value: "createdAt:asc", label: "Oldest first" },
  { value: "name:asc", label: "Name, A to Z" },
  { value: "outlets:desc", label: "Most outlets" },
];

export function StatusBadge({ status }: { status: RestaurantStatus }) {
  return <Badge tone={statusTone(status)}>{STATUS_LABELS[status]}</Badge>;
}

function Owner({ row }: { row: RestaurantRow }) {
  if (!row.owner) return <span className="text-sm text-muted">No owner</span>;
  return (
    <>
      <span className="block truncate text-sm text-ink">{row.owner.name}</span>
      <span className="block truncate text-sm text-muted">{row.owner.email ?? (row.owner.mobile ? formatMobile(row.owner.mobile) : "")}</span>
    </>
  );
}

function List() {
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  // The cards on the overview link here with a filter already chosen.
  const params = useSearchParams();
  const linked = () => params;
  const [status, setStatus] = useState<RestaurantStatus | "">(() => {
    const wanted = linked().get("status");
    return wanted === "active" || wanted === "suspended" || wanted === "cancelled" ? wanted : "";
  });
  const [inactive, setInactive] = useState(() => linked().get("inactive") === "yes");
  const [newWithinDays, setNewWithinDays] = useState<number | undefined>(() => {
    const days = Number(linked().get("new"));
    return Number.isInteger(days) && days > 0 && days <= 365 ? days : undefined;
  });
  // The Subscriptions screen links here with a plan or a subscription status chosen.
  const [plan, setPlan] = useState(() => linked().get("plan") ?? "");
  const [subscription, setSubscription] = useState(() => {
    const wanted = linked().get("subscription") ?? "";
    return wanted in STATUS_WORDS ? wanted : "";
  });
  const [sort, setSort] = useState(SORTS[0].value);
  const [page, setPage] = useState(1);

  // Search a moment after the typing stops.
  useEffect(() => {
    const timer = setTimeout(() => {
      setQ(typed);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [typed]);

  const { load, reload } = useLoad(
    (signal) => listRestaurants({ page, q, status, inactive, newWithinDays, plan, subscription, sort }, signal),
    [plan, subscription, page, q, status, inactive, newWithinDays, sort],
  );
  const filtered = q !== "" || status !== "" || inactive || newWithinDays !== undefined || plan !== "" || subscription !== "";
  const change = (apply: () => void) => {
    apply();
    setPage(1);
  };
  const data = load.phase === "loaded" ? load.data : undefined;

  return (
    <>
      <div className="mb-6">
        <PageHeader title="Restaurants" description="Every restaurant on the platform. Account details only: no orders, customers or sales." />
      </div>

      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-end">
        <label className="flex flex-1 flex-col gap-1.5 text-sm font-medium text-ink">
          Search
          <span className="relative">
            <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="Restaurant name, owner email or mobile"
              className={`${control} w-full pl-9`}
            />
          </span>
        </label>
        <div className="grid grid-cols-2 gap-3 lg:flex">
          <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-ink lg:w-44">
            Account
            <select
              value={inactive ? "inactive" : status}
              onChange={(e) =>
                change(() => {
                  const value = e.target.value;
                  setInactive(value === "inactive");
                  setStatus(value === "inactive" ? "" : (value as RestaurantStatus | ""));
                })
              }
              className={`${control} w-full`}
            >
              <option value="">All</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="cancelled">Closed</option>
              <option value="inactive">Inactive (no activity)</option>
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-ink lg:w-44">
            Subscription
            <select value={subscription} onChange={(e) => change(() => setSubscription(e.target.value))} className={`${control} w-full`}>
              <option value="">All</option>
              {(Object.keys(STATUS_WORDS) as (keyof typeof STATUS_WORDS)[]).map((key) => (
                <option key={key} value={key}>
                  {STATUS_WORDS[key].label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-ink lg:w-44">
            Sort by
            <select value={sort} onChange={(e) => change(() => setSort(e.target.value))} className={`${control} w-full`}>
              {SORTS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {filtered && (
          <Button
            variant="ghost"
            onClick={() =>
              change(() => {
                setTyped("");
                setQ("");
                setStatus("");
                setInactive(false);
                setNewWithinDays(undefined);
                setPlan("");
                setSubscription("");
              })
            }
          >
            Clear filters
          </Button>
        )}
      </div>
      {plan !== "" && <p className="mb-4 text-sm text-muted">Showing restaurants on the plan with code “{plan}”.</p>}
      {newWithinDays !== undefined && (
        <p className="mb-4 text-sm text-muted">Showing restaurants that signed up in the last {newWithinDays} days.</p>
      )}

      <Panel>
        {load.phase === "loading" && <LoadingRows />}
        {load.phase === "failed" && <Failed what="The restaurants" message={load.message} onRetry={reload} />}
        {data && data.data.length === 0 && (
          <Empty
            icon={Store}
            title={filtered ? "Nothing matches" : "No restaurants yet"}
            text={filtered ? "Try a different name or filter." : "When a restaurant signs up it appears here."}
          />
        )}
        {data && data.data.length > 0 && (
          <>
            <table className="hidden w-full table-fixed text-left md:table">
              <colgroup>
                <col />
                <col className="w-[26%]" />
                <col className="w-[16%]" />
                <col className="w-[9%]" />
                <col className="w-[18%]" />
              </colgroup>
              <thead>
                <tr className="border-b border-line">
                  <th scope="col" className={th}>Restaurant</th>
                  <th scope="col" className={th}>Owner</th>
                  <th scope="col" className={th}>Plan</th>
                  <th scope="col" className={`${th} text-right`}>Outlets</th>
                  <th scope="col" className={th}>Signed up</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.data.map((row) => (
                  <tr key={row.id} className="relative hover:bg-canvas/60">
                    <td className="px-4 py-3">
                      <Link href={`/platform/restaurants/view?id=${row.id}`} className="block truncate text-sm font-medium text-ink after:absolute after:inset-0 hover:text-brand-strong focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-brand">
                        {row.name}
                      </Link>
                      <span className="block truncate text-sm text-muted">
                        {row.city ?? "City not given"}
                        {row.setupFinished ? "" : " · Setup not finished"}
                      </span>
                    </td>
                    <td className="px-4 py-3"><Owner row={row} /></td>
                    <td className="px-4 py-3">
                      {row.status !== "active" ? (
                        <StatusBadge status={row.status} />
                      ) : row.subscription ? (
                        <Badge tone={STATUS_WORDS[row.subscription].tone}>{STATUS_WORDS[row.subscription].label}</Badge>
                      ) : (
                        <StatusBadge status={row.status} />
                      )}
                      {row.plan && <span className="mt-1 block truncate text-xs text-muted">{row.plan.name}</span>}
                    </td>
                    <td className="px-4 py-3 text-right text-sm tabular-nums text-ink">{row.outlets}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-sm text-muted">{formatDateTime(row.signedUpAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <ul className="divide-y divide-line md:hidden">
              {data.data.map((row) => (
                <li key={row.id}>
                  <Link href={`/platform/restaurants/view?id=${row.id}`} className="block p-4 hover:bg-canvas">
                    <span className="flex items-start justify-between gap-3">
                      <span className="min-w-0 truncate text-sm font-medium text-ink">{row.name}</span>
                      <StatusBadge status={row.status} />
                    </span>
                    <span className="mt-1 block truncate text-sm text-muted">
                      {row.owner?.name ?? "No owner"} · {row.outlets} {row.outlets === 1 ? "outlet" : "outlets"}
                      {row.plan ? ` · ${row.plan.name}${row.subscription ? `, ${STATUS_WORDS[row.subscription].label.toLowerCase()}` : ""}` : ""}
                    </span>
                    <span className="block truncate text-sm text-muted">
                      {row.city ? `${row.city} · ` : ""}
                      {formatDateTime(row.signedUpAt)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <Pager meta={data.meta} onPage={setPage} noun="restaurants" />
          </>
        )}
      </Panel>
    </>
  );
}

export function RestaurantsPage() {
  return (
    <NeedsPlatformPermission permission="restaurants.view">
      <List />
    </NeedsPlatformPermission>
  );
}
