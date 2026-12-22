"use client";

import { Download, MessageCircle, Plus, Send } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { type DraftLine, emptyLine, lineAmount, type LineProblems, LinesEditor, lineTax, readLines, serverLineProblems, withoutProblems } from "@/components/inventory/lines";
import { Empty, Loaded, Notice, Pager, Panel, SearchBox, sectionHome, Table, td, tdRight, th, thRight, useDebounced, useLoad } from "@/components/inventory/shared";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { can, readFormError } from "@/lib/auth";
import { istDate } from "@/lib/bills";
import { whenText } from "@/lib/cash-register";
import { cn } from "@/lib/cn";
import { formatPhone } from "@/lib/india";
import { dateText, defaultUnit, enteredText, getItem, plainNumber } from "@/lib/inventory";
import { formatInr, rupeesInput } from "@/lib/money";
import { approveOrder, cancelOrder, createOrder, eventText, getLastPrice, getOrder, gstinText, listActiveSuppliers, listOrders, ORDER_LABELS, ORDER_TONES, type OrderStatus, orderPdfUrl, type PurchaseOrder, rejectOrder, reopenOrder, sendOrder, submitOrder, termsText, unitOf, updateOrder, whatsappLink } from "@/lib/purchasing";
import { ApprovalLimit } from "./approval-limit";
import { PURCHASING, PurchasingPage } from "./section";

const STATUSES = Object.keys(ORDER_LABELS) as OrderStatus[];
const linkButton = "inline-flex h-11 items-center justify-center gap-2 rounded-control border border-line bg-surface px-4 text-[15px] font-medium text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

/** The lines of a saved order as the form edits them. */
async function draftLines(order: PurchaseOrder): Promise<DraftLine[]> {
  const lines = await Promise.all(
    (order.lines ?? []).map(async (line) => {
      const item = await getItem(line.itemId);
      return { ...emptyLine(), item, quantity: String(line.enteredQuantity), unit: unitOf(item, line.unit) ?? unitOf(item, line.enteredUnit) ?? defaultUnit(item), price: line.pricePaise > 0 ? rupeesInput(line.pricePaise) : "", gst: String(line.gstRate) };
    }),
  );
  return lines.length > 0 ? lines : [emptyLine()];
}

// --- New order, or changing one -----------------------------------------------------

function OrderForm({ outletId, outletName, order, initialLines, onSaved, onClose }: { outletId: string; outletName: string; order?: PurchaseOrder; initialLines?: DraftLine[]; onSaved: (order: PurchaseOrder) => void; onClose: () => void }) {
  const suppliers = useLoad("order-suppliers", (signal) => listActiveSuppliers(signal));
  const [supplierId, setSupplierId] = useState(order?.supplierId ?? "");
  const [expectedOn, setExpectedOn] = useState(order?.expectedOn ?? "");
  const [note, setNote] = useState(order?.note ?? "");
  const [lines, setLines] = useState<DraftLine[]>(() => initialLines ?? [emptyLine()]);
  const [problems, setProblems] = useState<LineProblems>({});
  const [fields, setFields] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState<"draft" | "submit">();
  /** Lines whose price the person typed: those are never filled in for them. */
  const typed = useRef(new Set<number>());

  const subtotal = lines.reduce((sum, line) => sum + (lineAmount(line) ?? 0), 0);
  const tax = lines.reduce((sum, line) => sum + lineTax(line), 0);
  const clear = (name: string) => setFields((old) => (old[name] ? { ...old, [name]: "" } : old));

  const change = (next: DraftLine[]) => {
    for (const line of next) {
      const before = lines.find((entry) => entry.key === line.key);
      if (before && before.price !== line.price) typed.current.add(line.key);
      const picked = line.item && (before?.item?.id !== line.item.id || before?.unit !== line.unit);
      if (!line.item) typed.current.delete(line.key);
      // A line that has just been given its item, or another unit, starts
      // from the last price paid for it.
      if (picked && line.item && !typed.current.has(line.key)) {
        const { key, unit } = line;
        const itemId = line.item.id;
        getLastPrice(outletId, itemId, unit)
          .then(({ pricePaise }) => {
            if (pricePaise <= 0 || typed.current.has(key)) return;
            setLines((now) => now.map((entry) => (entry.key === key && entry.item?.id === itemId && entry.unit === unit ? { ...entry, price: rupeesInput(pricePaise) } : entry)));
          })
          .catch(() => undefined);
      }
    }
    setLines(next.map((line) => (line.item ? line : { ...line, price: "" })));
  };

  const save = async (submit: boolean) => {
    const { problems: found, ready } = readLines(lines, { price: "required", batches: false });
    const own: Record<string, string> = {};
    if (!supplierId) own.supplierId = "Choose a supplier.";
    if (expectedOn && expectedOn < istDate()) own.expectedOn = "The delivery date cannot be in the past.";
    setProblems(found);
    setFields(own);
    setMessage(Object.keys(found).length === 0 && ready.length === 0 ? "Add at least one item." : undefined);
    if (Object.keys(found).length > 0 || Object.keys(own).length > 0 || ready.length === 0) return;
    const input = { supplierId, expectedOn: expectedOn || null, note: note.trim() || null, submit, lines: ready.map(({ line, item, quantity, pricePaise }) => ({ itemId: item.id, quantity, unit: line.unit, pricePaise, gstRate: Number(line.gst) })) };
    setBusy(submit ? "submit" : "draft");
    try {
      onSaved(order ? await updateOrder(order.id, input) : await createOrder(outletId, input));
    } catch (caught) {
      const read = readFormError(caught);
      const onLines = serverLineProblems(
        read.fields,
        ready.map((entry) => entry.line),
      );
      setProblems(onLines);
      setFields(read.fields);
      setMessage(read.message ?? (Object.keys(onLines).length === 0 && !read.fields.supplierId && !read.fields.expectedOn ? Object.values(read.fields)[0] : undefined));
    } finally {
      setBusy(undefined);
    }
  };

  const list = suppliers.data ?? [];
  // An order keeps its supplier in the list even after that one is switched off.
  const missing = order && supplierId === order.supplierId && suppliers.data && !list.some((supplier) => supplier.id === order.supplierId);

  return (
    <Dialog
      open
      size="xl"
      onClose={onClose}
      title={order ? `Change ${order.number}` : "New purchase order"}
      description={`What ${outletName} asks a supplier to deliver. An order changes no stock: that happens when the goods are received.`}
      footer={
        <>
          <div className="mr-auto hidden text-sm text-muted sm:block">
            Total <span className="ml-1 text-base font-semibold tabular-nums text-ink">{formatInr(subtotal + tax)}</span>
          </div>
          <Button variant="secondary" size="lg" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="secondary" size="lg" loading={busy === "draft"} disabled={busy === "submit"} onClick={() => void save(false)}>
            Save draft
          </Button>
          <Button size="lg" type="submit" form="order-form" loading={busy === "submit"} disabled={busy === "draft"}>
            Send for approval
          </Button>
        </>
      }
    >
      <form
        id="order-form"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void save(true);
        }}
        noValidate
        className="space-y-4 pb-1"
      >
        {message && <FormAlert message={message} />}
        {suppliers.data && list.length === 0 && !missing && (
          <p className="rounded-control border border-warning/30 bg-warning-soft p-3 text-sm text-ink">
            There is no supplier to order from yet.{" "}
            <Link href="/purchasing/suppliers" className="font-medium text-brand-strong underline underline-offset-2">
              Add a supplier
            </Link>{" "}
            first.
          </p>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_14rem]">
          <SelectField label="Supplier" value={supplierId} onChange={(event) => (setSupplierId(event.target.value), clear("supplierId"))} error={fields.supplierId || undefined} disabled={suppliers.data === undefined}>
            <option value="">{suppliers.data === undefined ? "Loading suppliers…" : "Choose a supplier"}</option>
            {missing && order && <option value={order.supplierId}>{order.supplier.name} (switched off)</option>}
            {list.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>
                {supplier.name} ({supplier.code})
              </option>
            ))}
          </SelectField>
          <TextField label="Deliver by" optional type="date" min={istDate()} value={expectedOn} onChange={(event) => (setExpectedOn(event.target.value), clear("expectedOn"))} error={fields.expectedOn || undefined} />
        </div>
        <LinesEditor lines={lines} onChange={change} onTouch={(key, names) => (setProblems((old) => withoutProblems(old, key, names)), setMessage(undefined))} problems={problems} price="required" gst batches={false} />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_16rem]">
          <TextField label="Note for the supplier" optional value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} placeholder="For example: deliver before 10 am" />
          <dl className="space-y-1 rounded-control border border-line bg-canvas/50 p-3 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Before GST</dt>
              <dd className="tabular-nums text-ink">{formatInr(subtotal)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">GST</dt>
              <dd className="tabular-nums text-ink">{formatInr(tax)}</dd>
            </div>
            <div className="flex justify-between gap-3 border-t border-line pt-1 font-semibold">
              <dt className="text-ink">Total</dt>
              <dd className="tabular-nums text-ink">{formatInr(subtotal + tax)}</dd>
            </div>
          </dl>
        </div>
        <p className="text-sm text-muted">Enter prices before GST. The last price paid for an item is filled in when there is one. The order goes to the supplier only after it is approved.</p>
      </form>
    </Dialog>
  );
}

// --- One order ---------------------------------------------------------------------

type Mode = "view" | "reject" | "cancel" | "send";

function OrderDetail({ orderId, outletId, outletName, onChanged, onClose }: { orderId: string; outletId: string; outletName: string; onChanged: (notice: string, close?: boolean) => void; onClose: () => void }) {
  const { session } = useSession();
  const manages = can(session, "purchasing.manage");
  const detail = useLoad(`order:${orderId}`, (signal) => getOrder(orderId, signal));
  const [mode, setMode] = useState<Mode>("view");
  const [editing, setEditing] = useState<DraftLine[]>();
  const [text, setText] = useState("");
  const [how, setHow] = useState("");
  const [fieldError, setFieldError] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const order = detail.data;

  const open = (next: Mode, start = "") => {
    setMode(next);
    setText(start);
    setHow("");
    setFieldError(undefined);
    setError(undefined);
  };

  /** Does something to the order; it stays open, showing what it is now. */
  const run = async (name: string, work: () => Promise<PurchaseOrder>, done: (order: PurchaseOrder) => string, close = false) => {
    setBusy(name);
    setError(undefined);
    setFieldError(undefined);
    try {
      const result = await work();
      detail.set(result);
      setMode("view");
      onChanged(done(result), close);
    } catch (caught) {
      const read = readFormError(caught);
      const first = Object.values(read.fields)[0];
      if (mode !== "view" && first) setFieldError(first);
      else setError(read.message ?? first ?? "This could not be done.");
      // Someone else may have changed it meanwhile: show what it is now.
      detail.reload();
    } finally {
      setBusy(undefined);
    }
  };

  if (editing && order) {
    return (
      <OrderForm
        outletId={outletId}
        outletName={outletName}
        order={order}
        initialLines={editing}
        onClose={() => setEditing(undefined)}
        onSaved={(saved) => {
          detail.set(saved);
          setEditing(undefined);
          onChanged(saved.status === "pending" ? `${saved.number} sent for approval.` : `${saved.number} saved as a draft.`);
        }}
      />
    );
  }

  const startEdit = async () => {
    if (!order) return;
    setBusy("edit");
    setError(undefined);
    try {
      setEditing(await draftLines(order));
    } catch {
      setError("The order could not be opened for changes. Please try again.");
    } finally {
      setBusy(undefined);
    }
  };

  const whatsapp = order ? whatsappLink(order, `${session.tenant.name} (${outletName})`, dateText) : undefined;
  const pdf = order && (
    <a href={orderPdfUrl(order.id)} target="_blank" rel="noreferrer" className={linkButton}>
      <Download aria-hidden className="size-4" />
      Download PDF
    </a>
  );
  const cancelButton = manages && (
    <Button variant="ghost" size="lg" className="text-danger sm:mr-auto" onClick={() => open("cancel")}>
      Cancel this order
    </Button>
  );
  const closeButton = (primary: boolean) => (
    <Button variant={primary ? "primary" : "secondary"} size="lg" onClick={onClose}>
      Close
    </Button>
  );

  const footer = () => {
    if (!order) return closeButton(true);
    if (mode === "reject") {
      return (
        <>
          <Button variant="secondary" size="lg" onClick={() => open("view")}>
            Back
          </Button>
          <Button
            size="lg"
            className="bg-danger hover:bg-danger/90"
            loading={busy === "reject"}
            onClick={() => {
              if (text.trim().length < 3) return setFieldError("Say why it is rejected.");
              void run("reject", () => rejectOrder(order.id, text.trim()), (done) => `${done.number} rejected. It can be changed and sent for approval again.`);
            }}
          >
            Reject the order
          </Button>
        </>
      );
    }
    if (mode === "cancel") {
      return (
        <>
          <Button variant="secondary" size="lg" onClick={() => open("view")}>
            Keep the order
          </Button>
          <Button
            size="lg"
            className="bg-danger hover:bg-danger/90"
            loading={busy === "cancel"}
            onClick={() => {
              if (text.trim().length < 3) return setFieldError("Enter a reason.");
              void run("cancel", () => cancelOrder(order.id, text.trim()), (done) => `${done.number} cancelled.${done.sentAt ? " Remember to tell the supplier." : ""}`);
            }}
          >
            Cancel the order
          </Button>
        </>
      );
    }
    if (mode === "send") {
      return (
        <>
          <Button variant="secondary" size="lg" className="sm:mr-auto" onClick={() => open("view")}>
            Back
          </Button>
          <Button
            size="lg"
            loading={busy === "email"}
            disabled={busy === "other"}
            onClick={() => {
              const email = text.trim();
              if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setFieldError(email === "" ? "Enter the email address to send it to." : "Enter a valid email address.");
              void run("email", () => sendOrder(order.id, { channel: "email", email }), (done) => `${done.number} emailed to ${done.sentTo ?? email} with the PDF.`);
            }}
          >
            <Send aria-hidden className="size-4" />
            Send by email
          </Button>
        </>
      );
    }
    switch (order.status) {
      case "draft":
      case "rejected":
        return manages ? (
          <>
            {cancelButton}
            {closeButton(false)}
            <Button variant="secondary" size="lg" loading={busy === "edit"} onClick={() => void startEdit()}>
              Change
            </Button>
            <Button size="lg" loading={busy === "submit"} onClick={() => void run("submit", () => submitOrder(order.id), (done) => `${done.number} sent for approval.`)}>
              Send for approval
            </Button>
          </>
        ) : (
          closeButton(true)
        );
      case "pending":
        return (
          <>
            {manages && (
              <Button variant="ghost" size="lg" className="sm:mr-auto" loading={busy === "reopen"} onClick={() => void run("reopen", () => reopenOrder(order.id), (done) => `${done.number} is a draft again and can be changed.`)}>
                Take back to draft
              </Button>
            )}
            {closeButton(!order.canDecide)}
            {order.canDecide && (
              <>
                <Button variant="secondary" size="lg" className="text-danger" onClick={() => open("reject")}>
                  Reject
                </Button>
                <Button size="lg" loading={busy === "approve"} onClick={() => void run("approve", () => approveOrder(order.id), (done) => `${done.number} approved. It can now be sent to ${done.supplier.name}.`)}>
                  Approve
                </Button>
              </>
            )}
          </>
        );
      case "approved":
      case "sent":
        return (
          <>
            {cancelButton}
            {manages && order.status === "approved" && (
              <Button variant="ghost" size="lg" loading={busy === "reopen"} onClick={() => void run("reopen", () => reopenOrder(order.id), (done) => `${done.number} is a draft again. It needs approval again after it is changed.`)}>
                Take back to draft
              </Button>
            )}
            {pdf}
            {manages ? (
              <Button size="lg" onClick={() => open("send", order.supplier.email ?? "")}>
                <Send aria-hidden className="size-4" />
                {order.status === "sent" ? "Send again" : "Send to supplier"}
              </Button>
            ) : (
              closeButton(true)
            )}
          </>
        );
      default:
        return closeButton(true);
    }
  };

  return (
    <Dialog open size="lg" onClose={onClose} title={order ? `Purchase order ${order.number}` : "Purchase order"} description={order ? `Made by ${order.createdBy ?? "someone"} on ${whenText(order.createdAt)}${order.requisitionNumber ? ` · from request ${order.requisitionNumber}` : ""}` : undefined} footer={footer()}>
      <Loaded state={detail} what="The purchase order">
        {(loaded) => (
          <div className="space-y-4 pb-1">
            {error && <FormAlert message={error} />}
            <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
              <Badge tone={ORDER_TONES[loaded.status]}>{ORDER_LABELS[loaded.status]}</Badge>
              {loaded.expectedOn && <span>Deliver by {dateText(loaded.expectedOn)}</span>}
            </p>
            {loaded.status === "rejected" && (
              <p role="alert" className="rounded-control border border-danger/25 bg-danger-soft p-3 text-sm text-ink">
                <span className="block font-medium">
                  Rejected by {loaded.decidedBy ?? "an approver"}
                  {loaded.decidedAt ? ` on ${whenText(loaded.decidedAt)}` : ""}
                </span>
                {loaded.decisionNote}
              </p>
            )}
            {loaded.status === "cancelled" && <p className="rounded-control border border-danger/25 bg-danger-soft p-3 text-sm text-ink">Cancelled: {loaded.cancelReason}</p>}
            {loaded.status === "pending" && loaded.decideProblem && <p className="rounded-control border border-warning/30 bg-warning-soft p-3 text-sm text-ink">{loaded.decideProblem}</p>}
            {loaded.status === "pending" && !loaded.decideProblem && !loaded.canDecide && <p className="rounded-control border border-line bg-canvas/60 p-3 text-sm text-ink">Waiting for someone who may approve purchase orders.</p>}
            {loaded.status === "sent" && loaded.sentAt && (
              <p className="rounded-control border border-success/25 bg-success-soft p-3 text-sm text-ink">
                Sent on {whenText(loaded.sentAt)}
                {loaded.sentTo ? ` · ${loaded.sentTo}` : ""}
              </p>
            )}

            {mode === "reject" && <TextField label="Why is it rejected?" value={text} onChange={(event) => (setText(event.target.value), setFieldError(undefined))} error={fieldError} maxLength={300} autoFocus hint="The person who made the order sees this, and can change it and send it again." />}
            {mode === "cancel" && <TextField label="Why is it being cancelled?" value={text} onChange={(event) => (setText(event.target.value), setFieldError(undefined))} error={fieldError} maxLength={200} autoFocus hint={loaded.sentAt ? "The supplier already has this order: tell them it is cancelled. This is recorded with your name." : "Its number is not used again. This is recorded with your name."} />}
            {mode === "send" && (
              <Panel className="space-y-4 border-brand/40 bg-brand-soft/30 p-4">
                <TextField label={`Email of ${loaded.supplier.contactName ?? loaded.supplier.name}`} type="email" inputMode="email" value={text} onChange={(event) => (setText(event.target.value), setFieldError(undefined))} error={fieldError} maxLength={120} autoFocus hint="The order goes as a PDF attached to the email." />
                <div className="border-t border-line pt-3">
                  <p className="text-sm font-medium text-ink">Giving it another way?</p>
                  <p className="mt-0.5 text-sm text-muted">Download the PDF, hand it over or send it on WhatsApp, then record how it was given.</p>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                    {whatsapp ? (
                      <a href={whatsapp} target="_blank" rel="noreferrer" className={linkButton}>
                        <MessageCircle aria-hidden className="size-4" />
                        Open WhatsApp
                      </a>
                    ) : (
                      <p className="flex items-center text-sm text-muted">No phone number is saved for this supplier, so WhatsApp cannot be opened from here.</p>
                    )}
                    {pdf}
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                    <TextField label="How it was given" optional value={how} onChange={(event) => setHow(event.target.value)} maxLength={60} placeholder="For example WhatsApp, or by hand" />
                    <Button variant="secondary" size="lg" loading={busy === "other"} disabled={busy === "email"} onClick={() => void run("other", () => sendOrder(loaded.id, { channel: "other", how: how.trim() || undefined }), (done) => `${done.number} marked as sent${how.trim() ? ` (${how.trim()})` : ""}.`)}>
                      Mark as given another way
                    </Button>
                  </div>
                </div>
              </Panel>
            )}

            <section aria-label="Supplier" className="rounded-control border border-line p-3 text-sm">
              <p className="font-medium text-ink">{loaded.supplier.name}</p>
              <p className="text-muted">
                {gstinText(loaded.supplier.gstin)}
                {loaded.supplier.paymentTermsDays !== null ? ` · ${termsText(loaded.supplier.paymentTermsDays)}` : ""}
              </p>
              {loaded.supplier.addressLines.map((line) => (
                <p key={line} className="text-ink">
                  {line}
                </p>
              ))}
              {(loaded.supplier.contactName || loaded.supplier.phone || loaded.supplier.email) && <p className="mt-1 break-words text-ink">{[loaded.supplier.contactName, loaded.supplier.phone ? formatPhone(loaded.supplier.phone) : null, loaded.supplier.email].filter(Boolean).join(" · ")}</p>}
            </section>

            <ul aria-label="Items ordered" className="divide-y divide-line rounded-control border border-line">
              {(loaded.lines ?? []).map((line) => (
                <li key={line.id} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="block font-medium text-ink">{line.itemName}</span>
                    <span className="block text-xs text-muted">
                      {enteredText(line.enteredQuantity, line.enteredUnit)} at {formatInr(line.pricePaise)}
                      {line.gstRate > 0 ? ` · GST ${line.gstRate}%` : ""}
                    </span>
                  </span>
                  <span className={cn("shrink-0 font-medium tabular-nums", line.pricePaise === 0 ? "text-warning" : "text-ink")}>{line.pricePaise === 0 ? "No price yet" : formatInr(line.amountPaise)}</span>
                </li>
              ))}
            </ul>
            <dl className="ml-auto max-w-xs space-y-1 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Before GST</dt>
                <dd className="tabular-nums text-ink">{formatInr(loaded.subtotalPaise)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">GST</dt>
                <dd className="tabular-nums text-ink">{formatInr(loaded.taxPaise)}</dd>
              </div>
              <div className="flex justify-between gap-3 border-t border-line pt-1 font-semibold">
                <dt className="text-ink">Total</dt>
                <dd className="tabular-nums text-ink">{formatInr(loaded.totalPaise)}</dd>
              </div>
            </dl>
            {loaded.note && (
              <p className="text-sm text-ink">
                <span className="text-muted">Note for the supplier: </span>
                {loaded.note}
              </p>
            )}

            {(loaded.history ?? []).length > 0 && (
              <section aria-labelledby="order-history">
                <h3 id="order-history" className="mb-2 text-sm font-semibold text-ink">
                  History
                </h3>
                <ol className="space-y-2 border-l-2 border-line pl-4">
                  {(loaded.history ?? []).map((event, index) => {
                    const shown = eventText(event);
                    return (
                      <li key={index} className="relative text-sm">
                        <span aria-hidden className={cn("absolute -left-[21px] top-1.5 size-2 rounded-full ring-2 ring-surface", event.type === "rejected" || event.type === "cancelled" || event.type === "send_failed" ? "bg-danger" : event.type === "approved" || event.type === "sent" ? "bg-success" : "bg-muted")} />
                        <span className="font-medium text-ink">{shown.label}</span>
                        <span className="text-muted">
                          {" "}
                          · {event.by ?? "Someone"} · {whenText(event.at)}
                        </span>
                        {shown.detail && <span className="block break-words text-ink">{shown.detail}</span>}
                      </li>
                    );
                  })}
                </ol>
              </section>
            )}
          </div>
        )}
      </Loaded>
    </Dialog>
  );
}

// --- The list ----------------------------------------------------------------------

function Orders({ outletId, outletName, openFirst }: { outletId: string; outletName: string; openFirst?: string }) {
  const { session } = useSession();
  const router = useRouter();
  const manages = can(session, "purchasing.manage");
  const approves = can(session, "purchasing.approve");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [awaitingMe, setAwaitingMe] = useState(false);
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | undefined>(openFirst);
  const [notice, setNotice] = useState<string>();
  const query = useDebounced(search);
  const orders = useLoad(`orders:${outletId}:${query}:${status}:${awaitingMe}:${page}`, (signal) => listOrders(outletId, { page, pageSize: 20, search: query || undefined, status: awaitingMe ? undefined : status || undefined, awaitingMe: awaitingMe || undefined }, signal));
  const filtered = query !== "" || status !== "" || awaitingMe;
  const awaiting = orders.data?.awaiting ?? 0;

  const close = () => {
    setOpen(undefined);
    // The address stops pointing at the order that was opened from a link.
    if (openFirst) router.replace("/purchasing");
  };

  return (
    <>
      {notice && <Notice onClose={() => setNotice(undefined)}>{notice}</Notice>}
      <Panel className="mb-4 space-y-3 p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_14rem] md:items-end">
          <SearchBox
            label="Search purchase orders"
            placeholder="Order number or supplier"
            value={search}
            onChange={(value) => {
              setSearch(value);
              setPage(1);
            }}
          />
          <SelectField
            label="Show"
            value={awaitingMe ? "pending" : status}
            disabled={awaitingMe}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value="">All orders</option>
            {STATUSES.map((value) => (
              <option key={value} value={value}>
                {ORDER_LABELS[value]}
              </option>
            ))}
          </SelectField>
        </div>
        {approves && (
          <button
            type="button"
            aria-pressed={awaitingMe}
            onClick={() => {
              setAwaitingMe(!awaitingMe);
              setPage(1);
            }}
            className={cn("inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand", awaitingMe ? "border-brand bg-brand-soft text-brand-strong" : "border-line bg-surface text-muted hover:text-ink")}
          >
            Waiting for my approval
            <span className={cn("flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-xs font-semibold tabular-nums", awaiting > 0 ? "bg-warning text-white" : "bg-canvas text-muted")}>{awaiting}</span>
          </button>
        )}
        <ApprovalLimit outletId={outletId} />
      </Panel>
      {manages && (
        <div className="mb-3 flex justify-end">
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden className="size-4" />
            New purchase order
          </Button>
        </div>
      )}
      <Loaded state={orders} what="The purchase orders">
        {({ data: rows, meta }) =>
          rows.length === 0 ? (
            <Empty
              title={awaitingMe ? "Nothing is waiting for your approval" : filtered ? "No purchase orders found" : `No purchase orders at ${outletName} yet`}
              text={awaitingMe ? "Orders sent for approval show here." : filtered ? "Check the spelling, or change a filter." : "Make an order to tell a supplier what to deliver and at what price. It is approved before it goes out."}
              action={!filtered && manages ? <Button onClick={() => setAdding(true)}>Make the first purchase order</Button> : undefined}
            />
          ) : (
            <>
              <Table
                label="Purchase orders"
                head={
                  <>
                    <th scope="col" className={th}>
                      Order
                    </th>
                    <th scope="col" className={th}>
                      Supplier
                    </th>
                    <th scope="col" className={th}>
                      Deliver by
                    </th>
                    <th scope="col" className={thRight}>
                      Items
                    </th>
                    <th scope="col" className={thRight}>
                      Total
                    </th>
                    <th scope="col" className={th}>
                      Status
                    </th>
                  </>
                }
              >
                {rows.map((row) => (
                  <tr key={row.id} className="cursor-pointer hover:bg-canvas/50" onClick={() => setOpen(row.id)}>
                    <td className={td}>
                      <button type="button" onClick={() => setOpen(row.id)} className="whitespace-nowrap font-medium text-brand-strong underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand">
                        {row.number}
                      </button>
                      <span className="block text-xs text-muted">
                        {whenText(row.createdAt)}
                        {row.createdBy ? ` · ${row.createdBy}` : ""}
                      </span>
                    </td>
                    <td className={cn(td, "text-ink")}>{row.supplier.name}</td>
                    <td className={cn(td, "whitespace-nowrap text-ink")}>{row.expectedOn ? dateText(row.expectedOn) : <span className="text-muted">Not set</span>}</td>
                    <td className={tdRight}>{plainNumber(row.lineCount)}</td>
                    <td className={tdRight}>
                      <span className={cn("font-medium", row.status === "cancelled" ? "text-muted line-through" : "text-ink")}>{formatInr(row.totalPaise)}</span>
                    </td>
                    <td className={td}>
                      <Badge tone={ORDER_TONES[row.status]}>{ORDER_LABELS[row.status]}</Badge>
                      {row.status === "pending" && row.canDecide && <span className="mt-0.5 block text-xs text-muted">Needs your decision</span>}
                    </td>
                  </tr>
                ))}
              </Table>
              <Pager meta={meta} shown={rows.length} onPage={setPage} />
            </>
          )
        }
      </Loaded>
      {adding && (
        <OrderForm
          outletId={outletId}
          outletName={outletName}
          onClose={() => setAdding(false)}
          onSaved={(order) => {
            setAdding(false);
            setNotice(order.status === "pending" ? `${order.number} sent for approval.` : `${order.number} saved as a draft. Send it for approval when it is ready.`);
            setPage(1);
            orders.reload();
          }}
        />
      )}
      {open && (
        <OrderDetail
          orderId={open}
          outletId={outletId}
          outletName={outletName}
          onClose={close}
          onChanged={(text, shut) => {
            if (shut) close();
            setNotice(text);
            orders.reload();
          }}
        />
      )}
    </>
  );
}

export function OrdersPage() {
  const { session } = useSession();
  const router = useRouter();
  const openFirst = useSearchParams().get("open") ?? undefined;
  // Someone who only asks for things to be bought starts at their requests.
  const allowed = can(session, "purchasing.manage") || can(session, "purchasing.approve");
  const elsewhere = allowed ? undefined : sectionHome(PURCHASING, session);
  useEffect(() => {
    if (elsewhere) router.replace(elsewhere);
  }, [elsewhere, router]);
  if (elsewhere) return null;
  return (
    <PurchasingPage tab="orders" title="Purchase orders" description={(outlet) => (outlet ? `What ${outlet.name} has ordered from its suppliers.` : "What has been ordered from suppliers.")}>
      {(outlet) => <Orders outletId={outlet.id} outletName={outlet.name} openFirst={/^[0-9a-f-]{36}$/i.test(openFirst ?? "") ? openFirst : undefined} />}
    </PurchasingPage>
  );
}
