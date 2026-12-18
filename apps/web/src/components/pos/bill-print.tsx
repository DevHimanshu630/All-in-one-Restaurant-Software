"use client";

import { type ReactNode, useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { KotSlip } from "@/components/kitchen/kot-slip";
import { type Bill, billTime, DOCUMENT_TITLES, discountText, lineChoices, METHOD_LABELS, paymentText, rateText } from "@/lib/bills";
import { cn } from "@/lib/cn";
import type { KitchenTicket } from "@/lib/kitchen";
import { formatInr } from "@/lib/money";
import { CHANNEL_LABELS } from "@/lib/outlet-menu";
import { type PaperWidth, pageOf } from "@/lib/printers";

/** What goes to the printer: a bill, or a test page for a printer that is being set up. */
export type PrintJob =
  | { kind: "bill"; bill: Bill; paper: PaperWidth; duplicate: boolean }
  | { kind: "test"; paper: PaperWidth; printerName: string; outletName: string }
  | { kind: "kot"; ticket: KitchenTicket; paper: PaperWidth; duplicate: boolean; outletName: string };

const Rule = () => <div className="my-1.5 border-t border-dashed border-black" />;
const Pair = ({ left, right, bold }: { left: ReactNode; right: ReactNode; bold?: boolean }) => (
  <div className={cn("flex justify-between gap-2", bold && "font-bold")}>
    <span>{left}</span>
    <span className="shrink-0 tabular-nums">{right}</span>
  </div>
);

function marks(bill: Bill, duplicate: boolean): string[] {
  return [duplicate ? "DUPLICATE" : "", bill.status === "cancelled" ? "CANCELLED" : ""].filter(Boolean);
}

/** The seller, as it was when the bill was issued. */
function SellerBlock({ bill, large }: { bill: Bill; large?: boolean }) {
  const seller = bill.seller;
  if (!seller) return null;
  return (
    <div className={large ? "" : "text-center"}>
      <p className={cn("font-bold", large ? "text-xl" : "text-[1.25em]")}>{seller.restaurantName}</p>
      {seller.legalName && seller.legalName !== seller.restaurantName && <p>{seller.legalName}</p>}
      {seller.outletName !== seller.restaurantName && <p>{seller.outletName}</p>}
      {seller.addressLines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {seller.phone && <p>Phone: {seller.phone}</p>}
      {seller.gstin && <p>GSTIN: {seller.gstin}</p>}
      {seller.fssaiNumber && <p>FSSAI: {seller.fssaiNumber}</p>}
    </div>
  );
}

function PaymentLines({ bill }: { bill: Bill }) {
  const due = bill.amounts.duePaise;
  return (
    <>
      {bill.payments.map((payment) => (
        <div key={payment.id}>
          <Pair left={`Paid by ${paymentText(payment)}`} right={formatInr(payment.amountPaise)} />
          {payment.changePaise > 0 && payment.tenderedPaise !== null && <Pair left={`Cash received ${formatInr(payment.tenderedPaise)}, change`} right={formatInr(payment.changePaise)} />}
        </div>
      ))}
      {bill.refunds.map((refund) => (
        <Pair key={refund.id} left={`Refunded by ${METHOD_LABELS[refund.method]}`} right={`- ${formatInr(refund.amountPaise)}`} />
      ))}
      {due > 0 && bill.status !== "cancelled" && <Pair bold left="Balance due" right={formatInr(due)} />}
    </>
  );
}

const COMPOSITION_NOTE = "Composition taxable person, not eligible to collect tax on supplies.";

/** A receipt for a thermal roll: one narrow column, black on white, nothing that needs colour. */
export function Receipt({ bill, paper, duplicate }: { bill: Bill; paper: PaperWidth; duplicate: boolean }) {
  const narrow = paper === "58mm";
  const amounts = bill.amounts;
  const included = bill.pricesIncludeTax ? " incl." : "";
  return (
    <div data-print="receipt" style={{ width: pageOf(paper).width }} className={cn("mx-auto bg-white font-sans leading-snug text-black", narrow ? "text-[10px]" : "text-[11.5px]")}>
      <SellerBlock bill={bill} />
      {bill.seller?.header && <p className="mt-1 text-center">{bill.seller.header}</p>}
      <Rule />
      <p className="text-center font-bold uppercase tracking-wide">{bill.documentType ? DOCUMENT_TITLES[bill.documentType] : "Bill"}</p>
      {marks(bill, duplicate).map((mark) => (
        <p key={mark} className="text-center font-bold tracking-widest">
          *** {mark} ***
        </p>
      ))}
      <Rule />
      <Pair left={`No: ${bill.invoiceNumber ?? ""}`} right={CHANNEL_LABELS[bill.orderType] + (bill.tableLabel ? ` · T ${bill.tableLabel}` : "")} />
      <Pair left={billTime(bill.issuedAt ?? bill.createdAt)} right={bill.issuedByName ?? bill.createdByName} />
      {(bill.customerName || bill.customerPhone) && <p>Customer: {[bill.customerName, bill.customerPhone].filter(Boolean).join(", ")}</p>}
      {bill.customerGstin && <p>Customer GSTIN: {bill.customerGstin}</p>}
      <Rule />
      {bill.lines
        .filter((line) => line.status === "active")
        .map((line) => (
          <div key={line.id} className="mb-1">
            <p className="font-semibold">{line.name}</p>
            {lineChoices(line) && <p>{lineChoices(line)}</p>}
            <Pair left={`${line.quantity} × ${formatInr(line.unitPricePaise)}${line.discount ? ` (${discountText(line.discount)})` : ""}`} right={formatInr(line.grossPaise - line.itemDiscountPaise)} />
          </div>
        ))}
      <Rule />
      <Pair left="Subtotal" right={formatInr(amounts.grossPaise - amounts.itemDiscountPaise)} />
      {amounts.billDiscountPaise > 0 && <Pair left="Discount" right={`- ${formatInr(amounts.billDiscountPaise)}`} />}
      {amounts.serviceChargePaise > 0 && <Pair left={`Service charge ${rateText(bill.serviceCharge.rateBps)}`} right={formatInr(amounts.serviceChargePaise)} />}
      {bill.charge && <Pair left={bill.charge.label} right={formatInr(bill.charge.amountPaise)} />}
      {bill.taxGroups
        .filter((group) => group.rateBps > 0)
        .flatMap((group) => [
          <Pair key={`c${group.rateBps}`} left={`CGST ${rateText(group.rateBps / 2)}${included}`} right={formatInr(group.cgstPaise)} />,
          <Pair key={`s${group.rateBps}`} left={`SGST ${rateText(group.rateBps / 2)}${included}`} right={formatInr(group.sgstPaise)} />,
        ])}
      {amounts.roundOffPaise !== 0 && <Pair left="Round off" right={`${amounts.roundOffPaise > 0 ? "+ " : "- "}${formatInr(Math.abs(amounts.roundOffPaise))}`} />}
      <Rule />
      <div className="flex items-baseline justify-between font-bold">
        <span className="text-[1.2em]">TOTAL</span>
        <span className="text-[1.45em] tabular-nums">{formatInr(amounts.totalPaise)}</span>
      </div>
      {(bill.payments.length > 0 || amounts.duePaise > 0) && (
        <>
          <Rule />
          <PaymentLines bill={bill} />
        </>
      )}
      {bill.status === "cancelled" && bill.cancelReason && <p className="mt-1">Cancelled: {bill.cancelReason}</p>}
      <Rule />
      {bill.documentType === "bill_of_supply" && <p className="text-center">{COMPOSITION_NOTE}</p>}
      {bill.seller?.footer && <p className="text-center">{bill.seller.footer}</p>}
      {/* Feeds the paper past the cutter. */}
      <div className="h-6" />
    </div>
  );
}

const cell = "border border-black px-1.5 py-1 align-top";

/** A full-page invoice for an office printer, with the HSN column and the tax table a business customer needs. */
export function Invoice({ bill, duplicate }: { bill: Bill; duplicate: boolean }) {
  const amounts = bill.amounts;
  const lines = bill.lines.filter((line) => line.status === "active");
  const seller = bill.seller;
  return (
    <div data-print="invoice" style={{ width: pageOf("a4").width }} className="mx-auto bg-white font-sans text-[11px] leading-snug text-black">
      <div className="flex items-start justify-between gap-6 border-b-2 border-black pb-3">
        <SellerBlock bill={bill} large />
        <div className="shrink-0 text-right">
          <p className="text-lg font-bold uppercase tracking-wide">{bill.documentType ? DOCUMENT_TITLES[bill.documentType] : "Bill"}</p>
          {marks(bill, duplicate).map((mark) => (
            <p key={mark} className="font-bold tracking-widest">
              {mark}
            </p>
          ))}
          <p className="mt-1">
            No: <span className="font-semibold">{bill.invoiceNumber}</span>
          </p>
          <p>Date: {billTime(bill.issuedAt ?? bill.createdAt)}</p>
          {seller?.stateCode && <p>Place of supply: state code {seller.stateCode}</p>}
        </div>
      </div>
      <div className="flex justify-between gap-6 py-3">
        <div>
          <p className="font-semibold">Billed to</p>
          <p>{bill.customerName ?? "Walk-in customer"}</p>
          {bill.customerPhone && <p>+91 {bill.customerPhone}</p>}
          {bill.customerGstin && <p>GSTIN: {bill.customerGstin}</p>}
        </div>
        <div className="text-right">
          <p>
            {CHANNEL_LABELS[bill.orderType]}
            {bill.tableLabel ? ` · Table ${bill.tableLabel}` : ""}
          </p>
          <p>Cashier: {bill.issuedByName ?? bill.createdByName}</p>
        </div>
      </div>
      <table className="w-full border-collapse">
        <thead>
          <tr className="text-left">
            <th className={cn(cell, "w-6")}>#</th>
            <th className={cell}>Item</th>
            <th className={cell}>HSN/SAC</th>
            <th className={cn(cell, "text-right")}>Qty</th>
            <th className={cn(cell, "text-right")}>Rate</th>
            <th className={cn(cell, "text-right")}>Discount</th>
            {bill.chargeTax && <th className={cn(cell, "text-right")}>GST</th>}
            <th className={cn(cell, "text-right")}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => (
            <tr key={line.id}>
              <td className={cell}>{index + 1}</td>
              <td className={cell}>
                {line.name}
                {lineChoices(line) && <span className="block text-[10px]">{lineChoices(line)}</span>}
              </td>
              <td className={cell}>{line.hsnCode ?? "—"}</td>
              <td className={cn(cell, "text-right tabular-nums")}>{line.quantity}</td>
              <td className={cn(cell, "text-right tabular-nums")}>{formatInr(line.unitPricePaise)}</td>
              <td className={cn(cell, "text-right tabular-nums")}>{line.itemDiscountPaise > 0 ? formatInr(line.itemDiscountPaise) : "—"}</td>
              {bill.chargeTax && <td className={cn(cell, "text-right tabular-nums")}>{rateText(line.taxRateBps)}</td>}
              <td className={cn(cell, "text-right tabular-nums")}>{formatInr(line.grossPaise - line.itemDiscountPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 flex items-start justify-between gap-8">
        <div className="min-w-0 flex-1">
          {bill.chargeTax && bill.taxGroups.length > 0 && (
            <table className="w-full border-collapse">
              <thead>
                <tr className="text-right">
                  <th className={cn(cell, "text-left")}>GST rate</th>
                  <th className={cell}>Taxable value</th>
                  <th className={cell}>CGST</th>
                  <th className={cell}>SGST</th>
                </tr>
              </thead>
              <tbody className="text-right tabular-nums">
                {bill.taxGroups.map((group) => (
                  <tr key={group.rateBps}>
                    <td className={cn(cell, "text-left")}>{rateText(group.rateBps)}</td>
                    <td className={cell}>{formatInr(group.taxablePaise)}</td>
                    <td className={cell}>{formatInr(group.cgstPaise)}</td>
                    <td className={cell}>{formatInr(group.sgstPaise)}</td>
                  </tr>
                ))}
                <tr className="font-semibold">
                  <td className={cn(cell, "text-left")}>Total</td>
                  <td className={cell}>{formatInr(amounts.taxablePaise)}</td>
                  <td className={cell}>{formatInr(amounts.cgstPaise)}</td>
                  <td className={cell}>{formatInr(amounts.sgstPaise)}</td>
                </tr>
              </tbody>
            </table>
          )}
          {bill.pricesIncludeTax && bill.chargeTax && <p className="mt-1">Prices include GST.</p>}
          {bill.documentType === "bill_of_supply" && <p className="mt-1">{COMPOSITION_NOTE}</p>}
          {bill.status === "cancelled" && <p className="mt-2 font-semibold">Cancelled: {bill.cancelReason}</p>}
        </div>
        <div className="w-64 shrink-0 space-y-0.5">
          <Pair left="Subtotal" right={formatInr(amounts.grossPaise - amounts.itemDiscountPaise)} />
          {amounts.billDiscountPaise > 0 && <Pair left="Discount" right={`- ${formatInr(amounts.billDiscountPaise)}`} />}
          {amounts.serviceChargePaise > 0 && <Pair left={`Service charge ${rateText(bill.serviceCharge.rateBps)}`} right={formatInr(amounts.serviceChargePaise)} />}
          {bill.charge && <Pair left={bill.charge.label} right={formatInr(bill.charge.amountPaise)} />}
          {bill.chargeTax && !bill.pricesIncludeTax && <Pair left="CGST" right={formatInr(amounts.cgstPaise)} />}
          {bill.chargeTax && !bill.pricesIncludeTax && <Pair left="SGST" right={formatInr(amounts.sgstPaise)} />}
          {amounts.roundOffPaise !== 0 && <Pair left="Round off" right={`${amounts.roundOffPaise > 0 ? "+ " : "- "}${formatInr(Math.abs(amounts.roundOffPaise))}`} />}
          <div className="mt-1 flex items-baseline justify-between border-t-2 border-black pt-1 font-bold">
            <span className="text-sm">Total</span>
            <span className="text-base tabular-nums">{formatInr(amounts.totalPaise)}</span>
          </div>
          <div className="pt-1">
            <PaymentLines bill={bill} />
          </div>
        </div>
      </div>
      <div className="mt-8 border-t border-black pt-2 text-center">
        {seller?.footer && <p>{seller.footer}</p>}
        <p>This is a computer-generated document and needs no signature.</p>
      </div>
    </div>
  );
}

/** A page that shows a printer is reachable and how wide its paper prints. */
function TestPage({ paper, printerName, outletName }: { paper: PaperWidth; printerName: string; outletName: string }) {
  return (
    <div data-print="test" style={{ width: pageOf(paper).width }} className="mx-auto bg-white font-sans text-[11.5px] leading-snug text-black">
      <p className="text-center text-[1.25em] font-bold">{outletName}</p>
      <Rule />
      <p className="text-center font-bold uppercase tracking-wide">Test print</p>
      <Rule />
      <Pair left="Printer" right={printerName} />
      <Pair left="Paper" right={paper === "a4" ? "A4" : paper.replace("mm", " mm")} />
      <Pair left="Printed" right={billTime(new Date().toISOString())} />
      <Rule />
      <p>If both ends of the line below are printed, the paper width is right:</p>
      <p className="mt-1 flex justify-between font-bold">
        <span>|&lt;</span>
        <span>1234567890 ₹ 1,234.50</span>
        <span>&gt;|</span>
      </p>
      <div className="h-6" />
    </div>
  );
}

function PrintHost({ job, onDone }: { job: PrintJob; onDone: () => void }) {
  useEffect(() => {
    document.body.classList.add("printing-bill");
    const finish = () => onDone();
    window.addEventListener("afterprint", finish, { once: true });
    // Wait for the bill to be in the page before the print window opens.
    const timer = setTimeout(() => window.print(), 80);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("afterprint", finish);
      document.body.classList.remove("printing-bill");
    };
  }, [job, onDone]);

  // A kitchen ticket is always a roll, even when the outlet's receipts are A4.
  const page = pageOf(job.kind === "kot" && job.paper === "a4" ? "80mm" : job.paper);
  return createPortal(
    <div className="print-area">
      {/* The paper size for this job: a roll is as long as the bill needs. */}
      <style>{`@page { size: ${page.size}; margin: ${job.paper === "a4" && job.kind !== "kot" ? "12mm 10mm" : "3mm 4mm"}; }`}</style>
      {job.kind === "kot" ? (
        <KotSlip ticket={job.ticket} paper={job.paper} duplicate={job.duplicate} outletName={job.outletName} />
      ) : job.kind === "test" ? <TestPage paper={job.paper} printerName={job.printerName} outletName={job.outletName} /> : job.paper === "a4" ? <Invoice bill={job.bill} duplicate={job.duplicate} /> : <Receipt bill={job.bill} paper={job.paper} duplicate={job.duplicate} />}
    </div>,
    document.body,
  );
}

/**
 * Printing through the browser. `print(job)` puts the bill into the page and
 * opens the browser's print window, where the printer is chosen (or "Save as
 * PDF"). Render `host` somewhere in the component.
 */
export function usePrint(): { print: (job: PrintJob) => void; host: ReactNode } {
  const [job, setJob] = useState<PrintJob>();
  const done = useCallback(() => setJob(undefined), []);
  return { print: setJob, host: job ? <PrintHost job={job} onDone={done} /> : null };
}
