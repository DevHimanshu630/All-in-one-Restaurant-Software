"use client";

import { ArrowRight, Store } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/cn";
import { describeAction, getDashboard } from "@/lib/platform";
import { formatDateTime } from "@/lib/staff";
import { usePlatform } from "./platform-shell";
import { Empty, Failed, Panel, useLoad } from "./shared";

function Stat({ label, value, hint, href, tone }: { label: string; value: number; hint: string; href?: string; tone?: "danger" | "warning" }) {
  const body = (
    <>
      <p className="text-sm font-medium text-muted">{label}</p>
      <p className={cn("mt-1 text-3xl font-semibold tabular-nums tracking-tight", tone === "danger" && value > 0 ? "text-danger" : "text-ink")}>
        {value.toLocaleString("en-IN")}
      </p>
      <p className="mt-1 flex items-center gap-1 text-sm text-muted">
        {hint}
        {href && <ArrowRight aria-hidden className="size-3.5 opacity-0 transition-opacity group-hover:opacity-100" />}
      </p>
    </>
  );
  const frame = "group block rounded-card border border-line bg-surface p-5";
  return href ? (
    <Link href={href} className={cn(frame, "transition-colors hover:border-brand focus-visible:outline-2 focus-visible:outline-brand")}>
      {body}
    </Link>
  ) : (
    <div className={frame}>{body}</div>
  );
}

function ListCard({ title, more, children }: { title: string; more?: { href: string; label: string }; children: React.ReactNode }) {
  return (
    <Panel>
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        {more && (
          <Link href={more.href} className="text-sm font-medium text-brand hover:text-brand-strong hover:underline">
            {more.label}
          </Link>
        )}
      </div>
      {children}
    </Panel>
  );
}

const none = (text: string) => <p className="px-4 py-6 text-center text-sm text-muted">{text}</p>;

export function OverviewPage() {
  const { can } = usePlatform();
  const { load, reload } = useLoad((signal) => getDashboard(signal), []);
  const list = can("restaurants.view");
  const to = (query: string) => (list ? `/platform/restaurants${query}` : undefined);

  return (
    <>
      <div className="mb-6">
        <PageHeader title="Overview" description="The state of the whole platform. Account totals only: nothing about what a restaurant sells." />
      </div>

      {load.phase === "failed" && (
        <Panel>
          <Failed what="The overview" message={load.message} onRetry={reload} />
        </Panel>
      )}

      {load.phase === "loading" && (
        <div aria-busy aria-label="Loading" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-[118px] animate-pulse rounded-card border border-line bg-surface" />
          ))}
        </div>
      )}

      {load.phase === "loaded" && load.data.restaurants.total === 0 && (
        <Panel>
          <Empty icon={Store} title="No restaurants yet" text="When a restaurant signs up it appears here." />
        </Panel>
      )}

      {load.phase === "loaded" && load.data.restaurants.total > 0 && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label="Restaurants" value={load.data.restaurants.total} hint={`${load.data.restaurants.active.toLocaleString("en-IN")} active`} href={to("")} />
            <Stat label="New this week" value={load.data.restaurants.newLast7Days} hint={`${load.data.restaurants.newLast30Days.toLocaleString("en-IN")} in 30 days`} href={to("?new=7")} />
            <Stat label="Suspended" value={load.data.restaurants.suspended} hint="Blocked by the platform team" href={to("?status=suspended")} tone="danger" />
            <Stat label="Inactive" value={load.data.restaurants.inactive} hint={`No activity for ${load.data.inactiveAfterDays} days`} href={to("?inactive=yes")} />
          </div>
          <p className="mt-3 text-sm text-muted">
            {load.data.restaurants.setupNotFinished.toLocaleString("en-IN")} have not finished setting up
            {load.data.restaurants.cancelled > 0 ? ` · ${load.data.restaurants.cancelled.toLocaleString("en-IN")} closed their account` : ""}.
          </p>

          <h2 className="mb-3 mt-6 text-sm font-semibold text-ink">Subscriptions</h2>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label="Paying" value={load.data.subscriptions.paying} hint="Active subscriptions" href={to("?subscription=active")} />
            <Stat
              label="On trial"
              value={load.data.subscriptions.trial}
              hint={`${load.data.subscriptions.trialsEndingSoon.toLocaleString("en-IN")} end within 3 days`}
              href={to("?subscription=trial")}
            />
            <Stat label="Renewal not paid" value={load.data.subscriptions.grace} hint="Still working, in the grace period" href={to("?subscription=grace")} tone="danger" />
            <Stat label="Read-only" value={load.data.subscriptions.readOnly} hint="Trial over or renewal long unpaid" href={to("?subscription=restricted")} tone="danger" />
          </div>

          <div className="mt-6 grid gap-4 xl:grid-cols-3">
            <ListCard title="Latest sign-ups" more={list ? { href: "/platform/restaurants", label: "All restaurants" } : undefined}>
              <ul className="divide-y divide-line">
                {load.data.latestSignUps.map((r) => (
                  <li key={r.id}>
                    <Row href={list ? `/platform/restaurants/view?id=${r.id}` : undefined}>
                      <span className="block truncate text-sm font-medium text-ink">{r.name}</span>
                      <span className="block truncate text-sm text-muted">
                        {r.city ? `${r.city} · ` : ""}
                        {formatDateTime(r.signedUpAt)}
                      </span>
                    </Row>
                  </li>
                ))}
              </ul>
            </ListCard>

            <ListCard title="Suspended now" more={list && load.data.suspended.length > 0 ? { href: "/platform/restaurants?status=suspended", label: "See all" } : undefined}>
              {load.data.suspended.length === 0 ? (
                none("No restaurant is suspended.")
              ) : (
                <ul className="divide-y divide-line">
                  {load.data.suspended.map((r) => (
                    <li key={r.id}>
                      <Row href={list ? `/platform/restaurants/view?id=${r.id}` : undefined}>
                        <span className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium text-ink">{r.name}</span>
                          <Badge tone="danger">Suspended</Badge>
                        </span>
                        <span className="block truncate text-sm text-muted">{r.reason ?? "No reason recorded"}</span>
                      </Row>
                    </li>
                  ))}
                </ul>
              )}
            </ListCard>

            <ListCard title="Recent actions by the team" more={can("audit.view") ? { href: "/platform/audit", label: "Audit log" } : undefined}>
              {load.data.recentActions.length === 0 ? (
                none("Nothing has been done yet.")
              ) : (
                <ul className="divide-y divide-line">
                  {load.data.recentActions.map((a) => (
                    <li key={a.id} className="px-4 py-3">
                      <p className="truncate text-sm font-medium text-ink">
                        {describeAction({ action: a.action, target: null })}
                        {a.restaurant ? `: ${a.restaurant}` : ""}
                      </p>
                      <p className="truncate text-sm text-muted">
                        {a.who} · {formatDateTime(a.at)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </ListCard>
          </div>
        </>
      )}
    </>
  );
}

function Row({ href, children }: { href?: string; children: React.ReactNode }) {
  return href ? (
    <Link href={href} className="block px-4 py-3 hover:bg-canvas focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand">
      {children}
    </Link>
  ) : (
    <div className="px-4 py-3">{children}</div>
  );
}
