"use client";

import { BadgeIndianRupee, Download } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { formatInr } from "@/lib/money";
import { indiaToday } from "@/lib/platform";
import { defaultRange, getRevenue, type Money, monthLabel, revenueExportUrl } from "@/lib/platform-billing";
import { formatDate } from "@/lib/subscription";
import { NeedsPlatformPermission } from "./platform-shell";
import { control, Empty, Failed, Panel, th, useLoad } from "./shared";

const num = `px-4 py-3 text-right text-sm tabular-nums text-ink`;

/** A table of money rows, each with taxable amount, the three taxes and the total in their own columns. */
function MoneyTable<T extends Money & { invoices: number }>({ caption, first, rows, name }: { caption: string; first: string; rows: T[]; name: (row: T) => React.ReactNode }) {
  return (
    <>
      <h2 className="mb-3 mt-8 text-sm font-semibold text-ink">{caption}</h2>
      <Panel>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left">
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className={th}>{first}</th>
                <th scope="col" className={`${th} text-right`}>Invoices</th>
                <th scope="col" className={`${th} text-right`}>Taxable</th>
                <th scope="col" className={`${th} text-right`}>CGST</th>
                <th scope="col" className={`${th} text-right`}>SGST</th>
                <th scope="col" className={`${th} text-right`}>IGST</th>
                <th scope="col" className={`${th} text-right`}>Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((row, i) => (
                <tr key={i}>
                  <td className="px-4 py-3 text-sm font-medium text-ink">{name(row)}</td>
                  <td className={num}>{row.invoices}</td>
                  <td className={num}>{formatInr(row.taxablePaise)}</td>
                  <td className={num}>{formatInr(row.cgstPaise)}</td>
                  <td className={num}>{formatInr(row.sgstPaise)}</td>
                  <td className={num}>{formatInr(row.igstPaise)}</td>
                  <td className={`${num} font-medium`}>{formatInr(row.totalPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}

function Attention({ title, empty, rows }: { title: string; empty: string; rows: { key: string; main: React.ReactNode; detail: string }[] }) {
  return (
    <Panel>
      <h3 className="border-b border-line px-4 py-3 text-sm font-semibold text-ink">
        {title} <span className="font-normal text-muted">({rows.length})</span>
      </h3>
      {rows.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-muted">{empty}</p>
      ) : (
        <ul className="max-h-72 divide-y divide-line overflow-y-auto">
          {rows.map((row) => (
            <li key={row.key} className="px-4 py-2.5">
              <p className="text-sm text-ink">{row.main}</p>
              <p className="text-sm text-muted">{row.detail}</p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Revenue() {
  const [range, setRange] = useState(() => defaultRange(indiaToday(), 2));
  const problem = range.from > range.to ? "The start date is after the end date." : undefined;
  const { load, reload, latest: report } = useLoad((signal) => (problem ? new Promise<never>(() => undefined) : getRevenue(range.from, range.to, signal)), [range.from, range.to, problem]);
  const tax = report ? report.totals.cgstPaise + report.totals.sgstPaise + report.totals.igstPaise : 0;

  return (
    <>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <PageHeader title="Revenue" description="What RMS earns from subscriptions, with GST apart. Paid invoices, by invoice date. Never a restaurant's own sales." />
        <a
          href={problem ? undefined : revenueExportUrl(range.from, range.to)}
          aria-disabled={problem ? true : undefined}
          className="inline-flex h-10 shrink-0 items-center justify-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas aria-disabled:pointer-events-none aria-disabled:opacity-50"
        >
          <Download aria-hidden className="mr-1.5 size-4" />
          Download CSV
        </a>
      </div>

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
          From
          <input type="date" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange((r) => ({ ...r, from: e.target.value }))} className={control} />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
          To
          <input type="date" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange((r) => ({ ...r, to: e.target.value }))} className={control} />
        </label>
      </div>
      {problem && (
        <p role="alert" className="mb-4 text-sm text-danger">
          {problem}
        </p>
      )}

      {!report && load.phase === "loading" && <div aria-busy aria-label="Loading" className="h-40 animate-pulse rounded-card border border-line bg-surface" />}
      {!report && load.phase === "failed" && (
        <Panel>
          <Failed what="The revenue" message={load.message} onRetry={reload} />
        </Panel>
      )}
      {report && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-card border border-line bg-surface p-5">
              <p className="text-sm text-muted">Revenue before GST</p>
              <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight text-ink">{formatInr(report.totals.taxablePaise)}</p>
              <p className="mt-1 text-sm text-muted">
                {report.totals.invoices} paid {report.totals.invoices === 1 ? "invoice" : "invoices"}
              </p>
            </div>
            <div className="rounded-card border border-line bg-surface p-5">
              <p className="text-sm text-muted">GST collected</p>
              <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight text-ink">{formatInr(tax)}</p>
              <p className="mt-1 text-sm text-muted">
                CGST {formatInr(report.totals.cgstPaise)} · SGST {formatInr(report.totals.sgstPaise)} · IGST {formatInr(report.totals.igstPaise)}
              </p>
            </div>
            <div className="rounded-card border border-line bg-surface p-5">
              <p className="text-sm text-muted">Total received</p>
              <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight text-ink">{formatInr(report.totals.totalPaise)}</p>
              <p className="mt-1 text-sm text-muted">Revenue plus GST</p>
            </div>
          </div>

          {report.totals.invoices === 0 ? (
            <Panel className="mt-6">
              <Empty icon={BadgeIndianRupee} title="No paid invoices in these dates" text="Revenue appears here when restaurants pay for their subscription." />
            </Panel>
          ) : (
            <>
              <MoneyTable caption="By month" first="Month" rows={report.byMonth} name={(row) => monthLabel(row.month)} />
              <MoneyTable caption="By plan" first="Plan" rows={report.byPlan} name={(row) => row.plan} />
              <MoneyTable
                caption="By restaurant"
                first="Restaurant"
                rows={report.byRestaurant}
                name={(row) => (
                  <Link href={`/platform/restaurants/view?id=${row.id}`} className="hover:text-brand-strong hover:underline">
                    {row.name}
                  </Link>
                )}
              />
            </>
          )}

          <h2 className="mb-3 mt-8 text-sm font-semibold text-ink">Needs attention</h2>
          <div className="grid gap-4 xl:grid-cols-3">
            <Attention
              title="Invoices not paid"
              empty="Every invoice is paid."
              rows={report.unpaid.map((u) => ({ key: u.id, main: `${u.restaurant}: ${formatInr(u.totalPaise)}`, detail: `${u.number} · due ${formatDate(u.dueAt)}` }))}
            />
            <Attention
              title="Payments that failed"
              empty="No payment failed in these dates."
              rows={report.failedPayments.map((f, i) => ({ key: `${f.invoice}-${i}`, main: f.restaurant, detail: `${f.invoice} · ${formatDate(f.at)}${f.reason ? ` · ${f.reason}` : ""}` }))}
            />
            <Attention
              title="Payments to check"
              empty="Nothing to check."
              rows={report.needsReview.map((f, i) => ({ key: `${f.invoice}-${i}`, main: f.restaurant, detail: `${f.invoice} · ${formatDate(f.at)}${f.reason ? ` · ${f.reason}` : ""}` }))}
            />
          </div>
          <p className="mt-3 text-sm text-muted">
            An invoice counts in the month of its invoice date, once it is paid. “Payments to check” are payments where the money did not match the invoice: nothing was activated for them.
            Downloading the CSV is recorded in the audit log.
          </p>
        </>
      )}
    </>
  );
}

export function RevenuePage() {
  return (
    <NeedsPlatformPermission permission="reports.view">
      <Revenue />
    </NeedsPlatformPermission>
  );
}
