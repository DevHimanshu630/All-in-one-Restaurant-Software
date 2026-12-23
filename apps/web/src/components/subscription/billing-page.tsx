"use client";

import { ArrowLeft, Download, ReceiptText } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { control, Empty, Failed, LoadingRows, Pager, Panel, th, useLoad } from "@/components/platform/shared";
import { RequirePermission } from "@/components/session/require-permission";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatInr } from "@/lib/money";
import { CYCLE_WORDS, formatDate, type Invoice, invoicePdfUrl, invoiceState, KIND_WORDS, listInvoices, methodLabel } from "@/lib/subscription";

function PdfLink({ invoice, className }: { invoice: Invoice; className?: string }) {
  return (
    <a href={invoicePdfUrl(invoice.id)} className={className} aria-label={`Download invoice ${invoice.number}`}>
      <Download aria-hidden className="mr-1.5 size-4" />
      PDF
    </a>
  );
}
const pdfButton = "inline-flex h-8 items-center rounded-control border border-line bg-surface px-3 text-sm font-medium text-ink hover:bg-canvas";

function History() {
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const rangeProblem = from && to && from > to ? "The start date is after the end date." : undefined;
  const { load, reload } = useLoad(
    (signal) => (rangeProblem ? new Promise<never>(() => undefined) : listInvoices({ page, status, from, to }, signal)),
    [page, status, from, to, rangeProblem],
  );
  const data = load.phase === "loaded" ? load.data : undefined;
  const filtered = status !== "" || from !== "" || to !== "";
  const change = (apply: () => void) => {
    apply();
    setPage(1);
  };

  return (
    <>
      <Link href="/settings/subscription" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink">
        <ArrowLeft aria-hidden className="size-4" />
        Subscription
      </Link>
      <div className="mb-6">
        <PageHeader title="Billing history" description="Every RMS invoice and how it was paid. Invoices cannot be changed; download the PDF for your accounts." />
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:items-end">
        <label className="col-span-2 flex min-w-0 flex-col gap-1.5 text-sm font-medium text-ink sm:w-44">
          Status
          <select value={status} onChange={(e) => change(() => setStatus(e.target.value))} className={`${control} w-full`}>
            <option value="">All</option>
            <option value="paid">Paid</option>
            <option value="issued">To pay</option>
            <option value="void">Cancelled</option>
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
                setStatus("");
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

      <Panel>
        {load.phase === "loading" && <LoadingRows />}
        {load.phase === "failed" && <Failed what="Your billing history" message={load.message} onRetry={reload} />}
        {data && data.data.length === 0 && (
          <Empty icon={ReceiptText} title={filtered ? "Nothing matches" : "No invoices yet"} text={filtered ? "Try a different status or dates." : "Your first invoice appears here when you choose a plan."} />
        )}
        {data && data.data.length > 0 && (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-line">
                    <th scope="col" className={th}>Date</th>
                    <th scope="col" className={th}>Invoice</th>
                    <th scope="col" className={th}>For</th>
                    <th scope="col" className={`${th} text-right`}>Amount</th>
                    <th scope="col" className={`${th} text-right`}>GST</th>
                    <th scope="col" className={`${th} text-right`}>Total</th>
                    <th scope="col" className={th}>Status</th>
                    <th scope="col" className={th}><span className="sr-only">Download</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.data.map((invoice) => {
                    const state = invoiceState(invoice);
                    return (
                      <tr key={invoice.id} className="align-top">
                        <td className="whitespace-nowrap px-4 py-3 text-sm text-muted">{formatDate(invoice.date)}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-sm font-medium text-ink">{invoice.number}</td>
                        <td className="px-4 py-3 text-sm text-ink">
                          {invoice.plan}, {CYCLE_WORDS[invoice.cycle].label.toLowerCase()}
                          <span className="block text-muted">
                            {KIND_WORDS[invoice.kind]} · {formatDate(invoice.period.start)} to {formatDate(invoice.period.end)}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right text-sm tabular-nums text-ink">{formatInr(invoice.taxablePaise)}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right text-sm tabular-nums text-ink">{formatInr(invoice.gstPaise)}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right text-sm font-medium tabular-nums text-ink">{formatInr(invoice.totalPaise)}</td>
                        <td className="px-4 py-3">
                          <Badge tone={state.tone}>{state.label}</Badge>
                          {invoice.payment?.method && invoice.status === "paid" && <span className="mt-1 block text-xs text-muted">{methodLabel(invoice.payment.method)}</span>}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <PdfLink invoice={invoice} className={pdfButton} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <ul className="divide-y divide-line lg:hidden">
              {data.data.map((invoice) => {
                const state = invoiceState(invoice);
                return (
                  <li key={invoice.id} className="p-4">
                    <div className="flex items-start justify-between gap-3">
                      <span className="text-sm font-medium text-ink">{invoice.number}</span>
                      <Badge tone={state.tone}>{state.label}</Badge>
                    </div>
                    <p className="mt-1 text-sm text-ink">
                      {invoice.plan}, {CYCLE_WORDS[invoice.cycle].label.toLowerCase()} · {KIND_WORDS[invoice.kind]}
                    </p>
                    <p className="text-sm text-muted">
                      {formatDate(invoice.date)}
                      {invoice.payment?.method && invoice.status === "paid" ? ` · ${methodLabel(invoice.payment.method)}` : ""}
                    </p>
                    <div className="mt-2 flex items-center justify-between gap-3">
                      <span className="text-sm text-ink">
                        <span className="font-medium tabular-nums">{formatInr(invoice.totalPaise)}</span>
                        <span className="text-muted"> incl. {formatInr(invoice.gstPaise)} GST</span>
                      </span>
                      <PdfLink invoice={invoice} className={pdfButton} />
                    </div>
                  </li>
                );
              })}
            </ul>
            <Pager meta={data.meta} onPage={setPage} noun="invoices" />
          </>
        )}
      </Panel>
    </>
  );
}

export function BillingHistoryPage() {
  return (
    <RequirePermission permission="subscription.manage">
      <History />
    </RequirePermission>
  );
}
