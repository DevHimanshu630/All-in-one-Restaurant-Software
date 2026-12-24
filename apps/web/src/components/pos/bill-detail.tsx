"use client";

import { Ban, Banknote, CircleDot, Printer, ReceiptText, Undo2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { FoodMark } from "@/components/menu/food-mark";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ApiError } from "@/lib/api-client";
import { can } from "@/lib/auth";
import { type Bill, type BillEvent, billState, billTitle, cancelBill, discountText, eventTitle, getBill, getBillingSetup, lineChoices, METHOD_LABELS, paymentText, rateText, recordPrint, refundBill, unitsOn } from "@/lib/bills";
import type { PaperWidth } from "@/lib/printers";
import { whenText } from "@/lib/cash-register";
import { cn } from "@/lib/cn";
import { formatInr } from "@/lib/money";
import { checkOnlinePayment, hasOpenOnline, listOnlinePayments, type OnlinePayment, onlineAttempts, onlineRefundStatus, onlineReviews, openOnlineRefunds, refundOnlinePayment } from "@/lib/online-payments";
import { CHANNEL_LABELS } from "@/lib/outlet-menu";
import { ReasonDialog } from "./bill-dialogs";
import { usePrint } from "./bill-print";
import { OnlineAttempts, ReviewBox } from "./online-payment";
import { RefundDialog } from "./refund-dialog";

const CANCEL_REASONS = ["Guest left without paying", "Made by mistake", "Duplicate bill", "Test bill"];
const DOCUMENT_WORDS = { tax_invoice: "Tax invoice", bill_of_supply: "Bill of supply", bill: "Bill" } as const;
const EVENT_ICONS: Record<BillEvent["type"], typeof CircleDot> = { created: CircleDot, issued: ReceiptText, payment: Banknote, refund: Undo2, printed: Printer, cancelled: Ban };

function Amount({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: "muted" | "warning" }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-4", tone === "muted" ? "text-muted" : tone === "warning" ? "text-warning" : "text-ink")}>
      <dt className={cn(strong && "font-semibold")}>{label}</dt>
      <dd className={cn("tabular-nums", strong && "text-lg font-bold")}>{value}</dd>
    </div>
  );
}

function Detail() {
  const { session, outlet, setOutlet } = useSession();
  const router = useRouter();
  const [bill, setBill] = useState<Bill>();
  const [online, setOnline] = useState<OnlinePayment[]>([]);
  const [checking, setChecking] = useState<string>();
  const [onlineProblem, setOnlineProblem] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [asking, setAsking] = useState<"refund" | "cancel">();
  const [notice, setNotice] = useState<string>();
  const [printProblem, setPrintProblem] = useState<string>();
  const [receiptPaper, setReceiptPaper] = useState<PaperWidth>("80mm");
  const [printing, setPrinting] = useState<PaperWidth>();
  const { print, host } = usePrint();

  useEffect(() => {
    // The id is read from the address in the browser: the page itself is the same for every bill.
    const billId = new URLSearchParams(window.location.search).get("id");
    const controller = new AbortController();
    const missing = "This bill does not exist, or it belongs to an outlet you do not work at.";
    (billId ? getBill(billId, controller.signal) : Promise.reject(new ApiError(missing, 404, "NOT_FOUND")))
      .then((loaded) => {
        setBill(loaded);
        listOnlinePayments(loaded.id, controller.signal)
          .then(setOnline)
          .catch(() => undefined);
        // The paper of the outlet's receipt printer decides the layout of "Print".
        getBillingSetup(loaded.outletId, controller.signal)
          .then((setup) => setReceiptPaper(setup.receiptPaper))
          .catch(() => undefined);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setProblem(error instanceof ApiError && (error.status === 404 || error.status === 403 || error.status === 400) ? missing : "The bill could not be loaded. Please reload the page.");
      });
    return () => controller.abort();
  }, []);

  const billId = bill?.id;
  /** Loads the online payments again, and the bill with them: a payment or refund the gateway confirmed changes both. */
  const reloadOnline = useCallback(async (id: string, signal?: AbortSignal) => {
    const [payments, fresh] = await Promise.all([listOnlinePayments(id, signal), getBill(id, signal)]);
    if (signal?.aborted) return;
    setOnline(payments);
    setBill(fresh);
  }, []);

  // While a link or an online refund is waiting on the gateway, keep asking, so the page settles by itself.
  const waiting = hasOpenOnline(online);
  useEffect(() => {
    if (!billId || !waiting) return;
    const controller = new AbortController();
    const timer = setInterval(() => void reloadOnline(billId, controller.signal).catch(() => undefined), 5000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [billId, waiting, reloadOnline]);

  if (problem) {
    return (
      <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">{problem}</p>
        <Link href="/pos/history" className="mt-2 inline-block text-sm font-medium text-brand-strong underline-offset-2 hover:underline">
          Back to billing history
        </Link>
      </div>
    );
  }
  if (!bill) return <Spinner label="Loading" />;

  const state = billState({ status: bill.status, paidPaise: bill.amounts.paidPaise, refundedPaise: bill.amounts.refundedPaise });
  const mayManage = can(session, "billing.manage");
  const refundable = bill.refundable.cash + bill.refundable.card + bill.refundable.upi + (bill.refundable.online ?? 0);
  const attempts = onlineAttempts(online);
  const reviews = onlineReviews(online);
  const openRefunds = openOnlineRefunds(online);

  /** Asks the gateway where a payment or a refund of it stands, then shows what is true now. */
  async function checkOnline(paymentId: string, refundId?: string) {
    setChecking(refundId ?? paymentId);
    setOnlineProblem(undefined);
    try {
      await checkOnlinePayment(paymentId);
      await reloadOnline(bill!.id);
    } catch (error) {
      setOnlineProblem(`The payment gateway could not be asked${error instanceof ApiError ? `: ${error.message}` : "."} Try again in a moment.`);
    } finally {
      setChecking(undefined);
    }
  }
  const open = bill.status === "draft" || bill.status === "finalised" || bill.status === "partially_paid";
  const mayCancel = bill.status === "draft" || (mayManage && bill.status !== "cancelled" && refundable === 0);
  const units = unitsOn(bill);
  const included = bill.pricesIncludeTax ? " (included)" : "";

  /** Prints the bill as it was issued. Any print after the first is marked a duplicate. */
  async function printOn(paper: PaperWidth) {
    setPrinting(paper);
    setPrintProblem(undefined);
    try {
      const result = await recordPrint(bill!.id);
      setBill(result.bill);
      print({ kind: "bill", bill: result.bill, paper, duplicate: result.duplicate });
    } catch (error) {
      setPrintProblem(`The bill could not be printed${error instanceof ApiError ? `: ${error.message}` : "."} The bill itself is not affected.`);
    } finally {
      setPrinting(undefined);
    }
  }

  /** Opens the bill on the billing screen, where it can be changed or paid. */
  function openInPos() {
    try {
      sessionStorage.setItem(`rms.pos.bill.${bill!.outletId}`, bill!.id);
    } catch {
      // Without storage the bill is still in the open bills strip.
    }
    if (outlet?.id !== bill!.outletId) setOutlet(bill!.outletId);
    router.push("/pos");
  }

  return (
    <>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold text-ink">{bill.invoiceNumber ? `Bill no. ${bill.invoiceNumber}` : "Bill not issued yet"}</h1>
            <Badge tone={state.tone}>{state.label}</Badge>
          </div>
          <p className="mt-1 text-sm text-muted">
            {bill.documentType ? `${DOCUMENT_WORDS[bill.documentType]} · ` : ""}
            {billTitle(bill)}
            {bill.tableLabel || bill.customerName ? ` · ${CHANNEL_LABELS[bill.orderType]}` : ""} · {whenText(bill.issuedAt ?? bill.createdAt)} · {bill.issuedByName ?? bill.createdByName}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {open && (
            <Button onClick={openInPos}>
              <Banknote aria-hidden className="size-4" />
              {bill.status === "draft" ? "Open on the billing screen" : `Take payment · ${formatInr(bill.amounts.duePaise)}`}
            </Button>
          )}
          {bill.status !== "draft" && (
            <Button variant="secondary" loading={printing === receiptPaper} onClick={() => void printOn(receiptPaper)}>
              <Printer aria-hidden className="size-4" />
              {bill.printCount > 0 ? "Print a copy" : "Print"}
            </Button>
          )}
          {bill.status !== "draft" && receiptPaper !== "a4" && (
            <Button variant="secondary" loading={printing === "a4"} onClick={() => void printOn("a4")}>
              A4 invoice
            </Button>
          )}
          {mayManage && refundable > 0 && bill.status !== "cancelled" && (
            <Button variant="secondary" onClick={() => setAsking("refund")}>
              <Undo2 aria-hidden className="size-4" />
              Refund
            </Button>
          )}
          {mayCancel && bill.status !== "draft" && (
            <Button variant="secondary" className="text-danger hover:bg-danger-soft" onClick={() => setAsking("cancel")}>
              <Ban aria-hidden className="size-4" />
              Cancel bill
            </Button>
          )}
        </div>
      </div>

      {notice && (
        <div role="status" className="mb-4 rounded-control border border-success/25 bg-success-soft px-4 py-3 text-sm text-ink">
          {notice}
        </div>
      )}
      {printProblem && (
        <div role="alert" className="mb-4 flex items-start justify-between gap-3 rounded-control border border-danger/25 bg-danger-soft px-4 py-3 text-sm text-ink">
          <span>{printProblem}</span>
          <button type="button" onClick={() => void printOn(receiptPaper)} className="shrink-0 font-medium text-danger underline-offset-2 hover:underline">
            Try again
          </button>
        </div>
      )}
      {onlineProblem && (
        <div role="alert" className="mb-4 rounded-control border border-danger/25 bg-danger-soft px-4 py-3 text-sm text-ink">
          {onlineProblem}
        </div>
      )}
      {reviews.length > 0 && (
        <div className="mb-4 space-y-2">
          {reviews.map((payment) => (
            <ReviewBox key={payment.id} payment={payment} />
          ))}
        </div>
      )}
      {bill.printCount > 0 && bill.status !== "draft" && (
        <p className="mb-4 text-sm text-muted">
          Printed {bill.printCount} {bill.printCount === 1 ? "time" : "times"}. Printing it again as it stands now is marked &ldquo;Duplicate&rdquo;. To save a PDF, choose &ldquo;Save as PDF&rdquo; in the print window.
        </p>
      )}
      {bill.status === "cancelled" && (
        <div role="status" className="mb-4 rounded-control border border-danger/25 bg-danger-soft px-4 py-3 text-sm text-ink">
          <span className="font-medium">Cancelled</span>
          {bill.cancelledAt ? ` ${whenText(bill.cancelledAt)}` : ""}
          {bill.cancelledByName ? ` by ${bill.cancelledByName}` : ""}. Reason: {bill.cancelReason}
        </div>
      )}
      {mayManage && bill.status !== "cancelled" && bill.status !== "draft" && refundable > 0 && bill.amounts.paidPaise > 0 && (
        <p className="mb-4 text-sm text-muted">To cancel this bill, refund its payments first.</p>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-5">
          <section aria-label="Items" className="rounded-card border border-line bg-surface">
            <h2 className="border-b border-line px-5 py-3 text-base font-semibold text-ink">
              Items <span className="font-normal text-muted">· {units}</span>
            </h2>
            <ul className="divide-y divide-line">
              {bill.lines.map((line) => (
                <li key={line.id} className={cn("flex items-start justify-between gap-4 px-5 py-3", line.status === "void" && "text-muted")}>
                  <div className="flex min-w-0 items-start gap-2.5">
                    <FoodMark type={line.foodType} decorative className="mt-1 size-3.5" />
                    <div className="min-w-0">
                      <p className={cn("text-[15px] font-medium text-ink", line.status === "void" && "text-muted line-through")}>
                        {line.quantity} × {line.name}
                      </p>
                      <p className="text-xs text-muted">
                        {[lineChoices(line), `${formatInr(line.unitPricePaise, { trim: true })} each`, bill.chargeTax ? `GST ${rateText(line.taxRateBps)}` : "", line.hsnCode ? `HSN ${line.hsnCode}` : "", line.discount ? discountText(line.discount) : "", line.status === "void" ? `Void: ${line.voidReason}` : ""].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                  </div>
                  <p className="shrink-0 text-[15px] font-medium tabular-nums text-ink">{formatInr(line.grossPaise - line.itemDiscountPaise)}</p>
                </li>
              ))}
              {bill.lines.length === 0 && <li className="px-5 py-6 text-sm text-muted">No items.</li>}
            </ul>
            <dl aria-label="Amounts" className="space-y-1.5 border-t border-line bg-canvas/50 px-5 py-4 text-sm">
              <Amount label="Subtotal" value={formatInr(bill.amounts.grossPaise)} />
              {bill.amounts.itemDiscountPaise > 0 && <Amount label="Item discounts" value={`- ${formatInr(bill.amounts.itemDiscountPaise)}`} />}
              {bill.discount && <Amount label={`Bill discount (${discountText(bill.discount).replace(" off", "")}) · ${bill.discount.reason ?? ""}`} value={`- ${formatInr(bill.amounts.billDiscountPaise)}`} />}
              {bill.serviceCharge.rateBps > 0 && (bill.serviceCharge.removed ? <Amount tone="muted" label={`Service charge removed · ${bill.serviceCharge.removedReason ?? ""}`} value={formatInr(0)} /> : <Amount label={`Service charge (${rateText(bill.serviceCharge.rateBps)})`} value={formatInr(bill.amounts.serviceChargePaise)} />)}
              {bill.charge && <Amount label={bill.charge.label} value={formatInr(bill.charge.amountPaise)} />}
              {bill.taxGroups
                .filter((group) => group.rateBps > 0)
                .flatMap((group) => [
                  <Amount key={`c${group.rateBps}`} tone="muted" label={`CGST ${rateText(group.rateBps / 2)}${included} on ${formatInr(group.taxablePaise)}`} value={formatInr(group.cgstPaise)} />,
                  <Amount key={`s${group.rateBps}`} tone="muted" label={`SGST ${rateText(group.rateBps / 2)}${included} on ${formatInr(group.taxablePaise)}`} value={formatInr(group.sgstPaise)} />,
                ])}
              {bill.amounts.roundOffPaise !== 0 && <Amount tone="muted" label="Round off" value={`${bill.amounts.roundOffPaise > 0 ? "+ " : "- "}${formatInr(Math.abs(bill.amounts.roundOffPaise))}`} />}
              <div className="border-t border-line pt-2">
                <Amount strong label="Total" value={formatInr(bill.amounts.totalPaise)} />
              </div>
            </dl>
          </section>

          <section aria-label="Payments and refunds" className="rounded-card border border-line bg-surface">
            <h2 className="border-b border-line px-5 py-3 text-base font-semibold text-ink">Payments and refunds</h2>
            {bill.payments.length === 0 && bill.refunds.length === 0 && openRefunds.length === 0 ? (
              <p className="px-5 py-6 text-sm text-muted">Nothing has been paid on this bill.</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {bill.payments.map((payment) => (
                  <li key={payment.id} className="flex items-start justify-between gap-4 px-5 py-3">
                    <div className="min-w-0">
                      <p className="break-all font-medium text-ink">{paymentText(payment)}</p>
                      <p className="text-muted">
                        {whenText(payment.createdAt)} · {payment.createdByName}
                        {payment.changePaise > 0 && payment.tenderedPaise !== null ? ` · received ${formatInr(payment.tenderedPaise)}, change ${formatInr(payment.changePaise)}` : ""}
                      </p>
                    </div>
                    <p className="shrink-0 font-medium tabular-nums text-success">+ {formatInr(payment.amountPaise)}</p>
                  </li>
                ))}
                {bill.refunds.map((refund) => (
                  <li key={refund.id} className="flex items-start justify-between gap-4 px-5 py-3">
                    <div className="min-w-0">
                      <p className="font-medium text-ink">Refund by {METHOD_LABELS[refund.method]}</p>
                      <p className="text-muted">
                        {whenText(refund.createdAt)} · {refund.createdByName} · {refund.reason}
                        {refund.items.length > 0 ? ` · for ${refund.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}` : ""}
                      </p>
                    </div>
                    <p className="shrink-0 font-medium tabular-nums text-danger">- {formatInr(refund.amountPaise)}</p>
                  </li>
                ))}
                {openRefunds.map((refund) => {
                  const state = onlineRefundStatus(refund.status);
                  return (
                    <li key={refund.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 py-3">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2 font-medium text-ink">
                          Online refund
                          <Badge tone={state.tone}>{state.label}</Badge>
                        </p>
                        <p className="text-muted">
                          {whenText(refund.createdAt)} · {refund.createdByName} · {refund.reason}
                        </p>
                        <p className={cn("break-words", refund.status === "failed" ? "text-danger" : "text-muted")}>
                          {refund.status === "failed" ? `${refund.failureReason ?? "The gateway did not send it."} No money went back; it can be refunded again.` : "Sent to the payment gateway. It counts as refunded once the gateway confirms."}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        {refund.status === "pending" && (
                          <Button variant="secondary" size="sm" loading={checking === refund.id} disabled={checking !== undefined} onClick={() => void checkOnline(refund.paymentId, refund.id)}>
                            Check now
                          </Button>
                        )}
                        <p className={cn("font-medium tabular-nums", refund.status === "failed" ? "text-muted line-through" : "text-warning")}>- {formatInr(refund.amountPaise)}</p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            <dl className="space-y-1.5 border-t border-line bg-canvas/50 px-5 py-4 text-sm">
              <Amount label="Paid" value={formatInr(bill.amounts.paidPaise)} />
              {bill.amounts.refundedPaise > 0 && <Amount tone="warning" label="Refunded" value={`- ${formatInr(bill.amounts.refundedPaise)}`} />}
              {bill.amounts.duePaise > 0 && bill.status !== "cancelled" && <Amount strong label="Still to pay" value={formatInr(bill.amounts.duePaise)} />}
              {bill.amounts.refundedPaise > 0 && <Amount strong label="Kept" value={formatInr(bill.amounts.paidPaise - bill.amounts.refundedPaise)} />}
            </dl>
          </section>

          <OnlineAttempts attempts={attempts} checking={checking} onCheck={(payment) => void checkOnline(payment.id)} />
        </div>

        <aside className="space-y-5">
          {bill.seller && (
            <section aria-label="Issued by" className="rounded-card border border-line bg-surface p-5 text-sm">
              <h2 className="text-base font-semibold text-ink">Issued by</h2>
              <div className="mt-2 space-y-0.5 text-muted">
                <p className="font-medium text-ink">{bill.seller.legalName ?? bill.seller.restaurantName}</p>
                {bill.seller.outletName !== (bill.seller.legalName ?? bill.seller.restaurantName) && <p>{bill.seller.outletName}</p>}
                {bill.seller.addressLines.map((line) => (
                  <p key={line}>{line}</p>
                ))}
                {bill.seller.gstin ? <p>GSTIN {bill.seller.gstin}</p> : <p>Not registered for GST</p>}
                {bill.seller.fssaiNumber && <p>FSSAI {bill.seller.fssaiNumber}</p>}
              </div>
            </section>
          )}
          {(bill.customerName || bill.customerPhone || bill.customerGstin || bill.notes) && (
            <section aria-label="Customer" className="rounded-card border border-line bg-surface p-5 text-sm">
              <h2 className="text-base font-semibold text-ink">Customer</h2>
              <dl className="mt-2 space-y-1 text-ink">
                {bill.customerName && <dd>{bill.customerName}</dd>}
                {bill.customerPhone && <dd className="text-muted">+91 {bill.customerPhone}</dd>}
                {bill.customerGstin && <dd className="text-muted">GSTIN {bill.customerGstin}</dd>}
                {bill.notes && <dd className="text-muted">Note: {bill.notes}</dd>}
              </dl>
            </section>
          )}
          <section aria-label="What happened" className="rounded-card border border-line bg-surface p-5">
            <h2 className="text-base font-semibold text-ink">What happened</h2>
            <ol className="mt-3 space-y-4">
              {bill.events.map((event, index) => {
                const Icon = EVENT_ICONS[event.type];
                return (
                  <li key={`${event.type}-${index}`} className="flex gap-3 text-sm">
                    <span className={cn("mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full ring-1", event.type === "cancelled" || event.type === "refund" ? "bg-danger-soft text-danger ring-danger/20" : event.type === "payment" ? "bg-success-soft text-success ring-success/20" : "bg-canvas text-muted ring-line")}>
                      <Icon aria-hidden className="size-3.5" />
                    </span>
                    <div className="min-w-0">
                      <p className="font-medium text-ink">
                        {eventTitle(event)}
                        {event.amountPaise !== null && event.type !== "issued" ? ` · ${formatInr(event.amountPaise)}` : ""}
                      </p>
                      {event.detail && <p className="break-words text-muted">{event.detail}</p>}
                      <p className="text-xs text-muted">
                        {whenText(event.at)} · {event.byName}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        </aside>
      </div>

      {host}
      {asking === "refund" && (
        <RefundDialog
          bill={bill}
          online={online}
          refundOnline={async (paymentId, input) => {
            const updated = await refundOnlinePayment(paymentId, input);
            setOnline((now) => now.map((payment) => (payment.id === updated.id ? updated : payment)));
            setNotice("The refund is on its way back through the payment gateway. It shows as refunded here once the gateway confirms.");
            await reloadOnline(bill.id).catch(() => undefined);
          }}
          onClose={() => setAsking(undefined)}
          refund={async (input) => {
            const updated = await refundBill(bill.id, input);
            setBill(updated);
            setNotice("The refund is recorded.");
            return updated;
          }}
        />
      )}
      {asking === "cancel" && (
        <ReasonDialog
          title="Cancel this bill?"
          description={`Bill no. ${bill.invoiceNumber}, ${formatInr(bill.amounts.totalPaise)}. It stays in the records as cancelled, with your reason, and keeps its number. This cannot be undone.`}
          reasons={CANCEL_REASONS}
          confirm="Cancel bill"
          danger
          onClose={() => setAsking(undefined)}
          save={async (reason) => {
            try {
              setBill(await cancelBill(bill.id, reason));
              setNotice(undefined);
              return undefined;
            } catch (error) {
              return error;
            }
          }}
        />
      )}
    </>
  );
}

function DetailFromAddress() {
  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/pos/history" className="mb-3 inline-block text-sm font-medium text-brand-strong underline-offset-2 hover:underline">
        ← Billing history
      </Link>
      <Detail />
    </div>
  );
}

export function BillDetailPage() {
  return (
    <RequirePermission permission="billing.use">
      <DetailFromAddress />
    </RequirePermission>
  );
}
