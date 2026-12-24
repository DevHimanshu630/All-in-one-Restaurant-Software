"use client";

import { CircleAlert, CircleCheck, CircleDashed, Clock, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import Link from "next/link";
import { getIntegrationFailures, getIntegrations, getSystemHealth, type IntegrationHealth, type SystemHealth } from "@/lib/platform";
import { formatDateTime } from "@/lib/staff";
import { NeedsPlatformPermission } from "./platform-shell";
import { Failed, Panel, useLoad } from "./shared";

type Tone = "good" | "bad" | "wait" | "idle";
const TONES: Record<Tone, { icon: typeof CircleCheck; className: string }> = {
  good: { icon: CircleCheck, className: "text-success" },
  bad: { icon: CircleAlert, className: "text-danger" },
  wait: { icon: Clock, className: "text-warning" },
  idle: { icon: CircleDashed, className: "text-muted" },
};

/** A state is always an icon and words together, never colour alone. */
function State({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  const { icon: Icon, className } = TONES[tone];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm font-medium", tone === "idle" ? "text-muted" : "text-ink")}>
      <Icon aria-hidden className={cn("size-4 shrink-0", className)} />
      {children}
    </span>
  );
}

function Part({ name, tone, state, detail }: { name: string; tone: Tone; state: string; detail: string }) {
  return (
    <div className="min-w-0 rounded-card border border-line bg-surface p-4">
      <p className="text-sm text-muted">{name}</p>
      <p className="mt-1.5">
        <State tone={tone}>{state}</State>
      </p>
      <p className="mt-1 truncate text-sm text-muted">{detail}</p>
    </div>
  );
}

const JOB: Record<SystemHealth["jobs"][number]["state"], { tone: Tone; label: string }> = {
  ok: { tone: "good", label: "Running" },
  failed: { tone: "bad", label: "Failed" },
  late: { tone: "wait", label: "Not heard from" },
  waiting: { tone: "idle", label: "No run recorded yet" },
};
const INTEGRATION: Record<IntegrationHealth["state"], { tone: Tone; label: string }> = {
  ok: { tone: "good", label: "Working" },
  failing: { tone: "bad", label: "Last call failed" },
  not_used_yet: { tone: "idle", label: "Not used yet" },
  not_set_up: { tone: "wait", label: "Not set up" },
};

function Health() {
  const [turn, setTurn] = useState(0);
  const system = useLoad((signal) => getSystemHealth(signal), [turn]);
  const integrations = useLoad((signal) => getIntegrations(signal), [turn]);
  const failures = useLoad((signal) => getIntegrationFailures(signal), [turn]);

  // Keeps the screen current while it is open, so a failed job shows within half a minute.
  useEffect(() => {
    const timer = setInterval(() => setTurn((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  // The last answer stays on screen while the next one loads, so nothing flashes.
  const last = { system: system.latest, integrations: integrations.latest };
  const s = last.system;

  return (
    <>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <PageHeader title="Health" description="Whether RMS itself and the outside services it depends on are working. Checked again every 30 seconds." />
        <Button variant="secondary" onClick={() => setTurn((n) => n + 1)} className="shrink-0">
          <RefreshCw aria-hidden className="mr-1.5 size-4" />
          Check now
        </Button>
      </div>

      {system.load.phase === "failed" && !s && (
        <Panel className="mb-6">
          <Failed what="The health of the application" message={system.load.message} onRetry={system.reload} />
        </Panel>
      )}
      {system.load.phase === "failed" && s && (
        <p role="alert" className="mb-4 rounded-control border border-danger/25 bg-danger-soft px-3 py-2.5 text-sm text-ink">
          The last check did not get an answer: {system.load.message} Showing the answer from {formatDateTime(s.checkedAt)}.
        </p>
      )}
      {!s && system.load.phase === "loading" && <div aria-busy aria-label="Loading" className="mb-6 h-56 animate-pulse rounded-card border border-line bg-surface" />}

      {s && (
        <>
          <div
            role="status"
            className={cn(
              "mb-4 flex items-center gap-2.5 rounded-card border px-4 py-3 text-sm font-medium text-ink",
              s.status === "ok" ? "border-success/25 bg-success-soft" : "border-danger/25 bg-danger-soft",
            )}
          >
            {s.status === "ok" ? <CircleCheck aria-hidden className="size-5 text-success" /> : <CircleAlert aria-hidden className="size-5 text-danger" />}
            {s.status === "ok" ? "Everything is working" : "Something needs attention"}
            <span className="ml-auto font-normal text-muted">Checked {formatDateTime(s.checkedAt)}</span>
          </div>
          <p className="mb-4 text-sm text-muted">
            Version {s.api.version} · {s.api.environment} environment
          </p>

          <div className="grid gap-4 sm:grid-cols-3">
            <Part name="API" tone="good" state="Up" detail={`Running since ${formatDateTime(s.api.startedAt)}`} />
            <Part
              name="Database"
              tone={s.database.state === "up" ? "good" : "bad"}
              state={s.database.state === "up" ? "Up" : "Down"}
              detail={s.database.responseMs === null ? "No answer" : `Answered in ${s.database.responseMs} ms`}
            />
            <Part name="Redis" tone={s.redis.state === "up" ? "good" : "bad"} state={s.redis.state === "up" ? "Up" : "Down"} detail="Live updates, limits and cache" />
          </div>

          <h2 className="mb-3 mt-6 text-sm font-semibold text-ink">Background jobs</h2>
          <Panel>
            <ul className="divide-y divide-line">
              {s.jobs.map((job) => (
                <li key={job.name} className="flex flex-col gap-1.5 p-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink">{job.label}</p>
                    <p className="text-sm text-muted">
                      {job.every} · {job.lastOkAt ? `Last good run ${formatDateTime(job.lastOkAt)}` : "No good run recorded yet"}
                    </p>
                    {job.lastError && (
                      <p className="mt-1 break-words text-sm text-danger">
                        Failed {formatDateTime(job.lastFailedAt)}: {job.lastError}
                      </p>
                    )}
                  </div>
                  <State tone={JOB[job.state].tone}>{JOB[job.state].label}</State>
                </li>
              ))}
            </ul>
          </Panel>

          <h2 className="mb-3 mt-6 text-sm font-semibold text-ink">Work waiting for a job</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {s.queues.map((q) => (
              <div key={q.name} className="rounded-card border border-line bg-surface p-4">
                <p className="text-sm text-muted">{q.label}</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums text-ink">{q.waiting.toLocaleString("en-IN")}</p>
                <p className="mt-1">
                  {q.failed > 0 ? <State tone="bad">{q.failed.toLocaleString("en-IN")} gave up after 5 tries</State> : <State tone="good">None failed</State>}
                </p>
              </div>
            ))}
          </div>
        </>
      )}

      <h2 className="mb-3 mt-6 text-sm font-semibold text-ink">Outside services</h2>
      {integrations.load.phase === "failed" && !last.integrations && (
        <Panel>
          <Failed what="The outside services" message={integrations.load.message} onRetry={integrations.reload} />
        </Panel>
      )}
      {last.integrations && (
        <div className="space-y-4">
          {last.integrations.map((i) => (
            <Panel key={i.key}>
              <div className="flex flex-col gap-2 p-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">{i.name}</p>
                  <p className="text-sm text-muted">{i.setup}</p>
                </div>
                <State tone={INTEGRATION[i.state].tone}>{INTEGRATION[i.state].label}</State>
              </div>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-t border-line px-4 py-3 text-sm sm:grid-cols-4">
                <div>
                  <dt className="text-muted">Last success</dt>
                  <dd className="text-ink">{formatDateTime(i.lastSuccessAt)}</dd>
                </div>
                <div>
                  <dt className="text-muted">Last failure</dt>
                  <dd className="text-ink">{formatDateTime(i.lastFailureAt)}</dd>
                </div>
                <div>
                  <dt className="text-muted">Calls, 24 hours</dt>
                  <dd className="tabular-nums text-ink">{i.callsLast24Hours.toLocaleString("en-IN")}</dd>
                </div>
                <div>
                  <dt className="text-muted">Failed, 24 hours</dt>
                  <dd className="tabular-nums text-ink">{i.errorRatePercent === null ? "No calls" : `${i.errorRatePercent}%`}</dd>
                </div>
              </dl>
              {i.recentFailures.length > 0 && (
                <details className="border-t border-line px-4 py-3">
                  <summary className="cursor-pointer text-sm font-medium text-ink">Recent failures ({i.recentFailures.length})</summary>
                  <ul className="mt-2 space-y-1.5">
                    {i.recentFailures.map((f, index) => (
                      <li key={index} className="text-sm">
                        <span className="text-muted">{formatDateTime(f.at)}</span> <span className="break-words text-ink">{f.error}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </Panel>
          ))}
        </div>
      )}
      <h2 className="mb-1 mt-6 text-sm font-semibold text-ink">Restaurants&apos; own connections</h2>
      <p className="mb-3 text-sm text-muted">Calls that failed between a restaurant and its payment gateway, SMS, WhatsApp or delivery app. No keys and no customer details are shown.</p>
      {failures.load.phase === "failed" && !failures.latest && (
        <Panel>
          <Failed what="The failed calls" message={failures.load.message} onRetry={failures.reload} />
        </Panel>
      )}
      {failures.latest && (
        <Panel>
          {failures.latest.alerts.length > 0 && (
            <ul className="divide-y divide-line border-b border-line">
              {failures.latest.alerts.map((alert, index) => (
                <li key={index} className="flex flex-col gap-1 p-4 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                  <div className="min-w-0">
                    <State tone="bad">
                      {alert.provider} keeps failing at{" "}
                      <Link href={`/platform/restaurants/view?id=${alert.restaurant.id}`} className="underline underline-offset-2 hover:text-brand">
                        {alert.restaurant.name}
                      </Link>
                    </State>
                    {alert.lastError && <p className="mt-1 break-words text-sm text-muted">{alert.lastError}</p>}
                  </div>
                  <p className="shrink-0 text-sm text-muted">
                    {alert.failures} failed since {formatDateTime(alert.openedAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {failures.latest.failures.length === 0 ? (
            <div className="p-4">
              <State tone="good">No failed calls</State>
            </div>
          ) : (
            <details className="p-4" open={failures.latest.alerts.length > 0}>
              <summary className="cursor-pointer text-sm font-medium text-ink">Latest failed calls ({failures.latest.failures.length})</summary>
              <ul className="mt-3 divide-y divide-line">
                {failures.latest.failures.slice(0, 30).map((f) => (
                  <li key={f.id} className="grid grid-cols-1 gap-1 py-2 text-sm sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-4">
                    <span className="text-muted">{formatDateTime(f.at)}</span>
                    <span className="min-w-0">
                      <span className="font-medium text-ink">
                        {f.restaurant.name} · {f.provider}
                      </span>{" "}
                      <span className="text-muted">
                        ({f.direction === "out" ? "sent" : "received"}
                        {f.status === "gave_up" ? ", gave up" : `, tried ${f.attempts}×`})
                      </span>
                      <span className="block break-words text-ink">{f.error ?? "No reason was given."}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Panel>
      )}
      <p className="mt-4 text-sm text-muted">
        Payment gateway, SMS and WhatsApp appear here when they are connected. Server metrics and alerts live in the monitoring tool, which is set up with production.
      </p>
    </>
  );
}

export function HealthPage() {
  return (
    <NeedsPlatformPermission permission="health.view">
      <Health />
    </NeedsPlatformPermission>
  );
}
