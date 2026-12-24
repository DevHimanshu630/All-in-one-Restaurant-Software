"use client";

import { ArrowDownToLine, ArrowUpFromLine, Lock } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { can, readFormError } from "@/lib/auth";
import { type CashRegister, type CashSession, closeCashRegister, differenceText, getCashRegister, listCashSessions, moveCash, openCashRegister, whenText } from "@/lib/cash-register";
import { cn } from "@/lib/cn";
import { formatInr, parseRupees, rupeesInput } from "@/lib/money";

const IN_REASONS = ["More change", "Float top-up"];
const OUT_REASONS = ["Supplier paid", "Bank deposit", "Petty expense", "Staff advance"];

function Tile({ label, value, strong, sign }: { label: string; value: number; strong?: boolean; sign?: "+" | "-" }) {
  return (
    <div className={cn("rounded-control border p-3.5", strong ? "border-brand/40 bg-brand-soft" : "border-line bg-surface")}>
      <dt className="text-xs font-medium uppercase tracking-wide text-muted">{label}</dt>
      <dd className={cn("mt-1 tabular-nums text-ink", strong ? "text-2xl font-bold" : "text-lg font-semibold")}>
        {sign && value > 0 ? `${sign} ` : ""}
        {formatInr(value)}
      </dd>
    </div>
  );
}

function DifferenceBadge({ paise }: { paise: number }) {
  return <span className={cn("inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium", paise === 0 ? "bg-success-soft text-success" : paise < 0 ? "bg-danger-soft text-danger" : "bg-warning-soft text-warning")}>{differenceText(paise)}</span>;
}

/** Cash put in or taken out that is not a sale. */
function MoveDialog({ type, outletId, inDrawer, onClose, onSaved }: { type: "in" | "out"; outletId: string; inDrawer: number; onClose: () => void; onSaved: (register: CashRegister) => void }) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [fields, setFields] = useState<{ amount?: string; reason?: string }>({});
  const [formError, setFormError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const paise = parseRupees(amount);
    const problems: typeof fields = {};
    if (paise === undefined || paise < 1) problems.amount = "Enter an amount in rupees.";
    else if (type === "out" && paise > inDrawer) problems.amount = `There is only ${formatInr(inDrawer)} in the drawer.`;
    if (reason.trim().length < 3) problems.reason = "Enter a reason.";
    setFields(problems);
    setFormError(undefined);
    if (Object.keys(problems).length > 0 || paise === undefined) return;
    setBusy(true);
    try {
      onSaved(await moveCash(outletId, { type, amountPaise: paise, reason: reason.trim() }));
      onClose();
    } catch (error) {
      const read = readFormError(error);
      setFields({ amount: read.fields.amountPaise, reason: read.fields.reason });
      setFormError(read.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={type === "in" ? "Put cash in" : "Take cash out"} description={type === "in" ? "Cash added to the drawer that is not a sale." : `Cash leaving the drawer that is not change. In the drawer now: ${formatInr(inDrawer)}.`}>
      <form onSubmit={submit} noValidate className="space-y-4">
        {formError && <FormAlert message={formError} />}
        <TextField label="Amount" prefix="₹" inputMode="decimal" autoComplete="off" autoFocus value={amount} onChange={(e) => (setAmount(e.target.value), setFields((f) => ({ ...f, amount: undefined })))} error={fields.amount} />
        <div className="space-y-2">
          <TextField label="Reason" maxLength={200} autoComplete="off" value={reason} onChange={(e) => (setReason(e.target.value), setFields((f) => ({ ...f, reason: undefined })))} error={fields.reason} />
          <div className="flex flex-wrap gap-2" aria-label="Common reasons">
            {(type === "in" ? IN_REASONS : OUT_REASONS).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={reason === option}
                onClick={() => (setReason(option), setFields((f) => ({ ...f, reason: undefined })))}
                className={cn("h-9 rounded-full border px-3.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand", reason === option ? "border-brand bg-brand-soft text-brand-strong" : "border-line bg-surface text-muted hover:text-ink")}
              >
                {option}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            {type === "in" ? "Put cash in" : "Take cash out"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Counting the drawer at the end of a shift. */
function CloseDialog({ session, outletId, onClose, onClosed }: { session: CashSession; outletId: string; onClose: () => void; onClosed: (closed: CashSession) => void }) {
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [fields, setFields] = useState<{ counted?: string; note?: string }>({});
  const [formError, setFormError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const paise = counted.trim() === "" ? undefined : parseRupees(counted);
  const difference = paise === undefined ? undefined : paise - session.expectedPaise;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problems: typeof fields = {};
    if (paise === undefined) problems.counted = "Enter the cash you counted.";
    else if (difference !== 0 && note.trim().length < 3) problems.note = "Add a note to explain the difference.";
    setFields(problems);
    setFormError(undefined);
    if (Object.keys(problems).length > 0 || paise === undefined) return;
    setBusy(true);
    try {
      onClosed(await closeCashRegister(outletId, { countedPaise: paise, note: note.trim() || undefined }));
      onClose();
    } catch (error) {
      const read = readFormError(error);
      setFields({ counted: read.fields.countedPaise, note: read.fields.note });
      setFormError(read.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title="Close the cash register" description="Count all the cash in the drawer and enter the total. After closing, cash cannot be taken until the register is opened again.">
      <form onSubmit={submit} noValidate className="space-y-4">
        {formError && <FormAlert message={formError} />}
        <TextField label="Cash counted" prefix="₹" inputMode="decimal" autoComplete="off" autoFocus value={counted} onChange={(e) => (setCounted(e.target.value), setFields((f) => ({ ...f, counted: undefined })))} error={fields.counted} />
        <dl className="space-y-1.5 rounded-control bg-canvas px-4 py-3 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted">Should be in the drawer</dt>
            <dd className="font-medium tabular-nums text-ink">{formatInr(session.expectedPaise)}</dd>
          </div>
          <div className="flex items-center justify-between">
            <dt className="text-muted">Difference</dt>
            <dd role="status">{difference === undefined ? <span className="text-muted">—</span> : <DifferenceBadge paise={difference} />}</dd>
          </div>
        </dl>
        {difference !== undefined && difference !== 0 && (
          <TextField label="Note about the difference" maxLength={200} autoComplete="off" value={note} onChange={(e) => (setNote(e.target.value), setFields((f) => ({ ...f, note: undefined })))} error={fields.note} hint="Your manager will see this with the count." />
        )}
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Not yet
          </Button>
          <Button type="submit" loading={busy}>
            Close register
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function ClosedSummary({ session }: { session: CashSession }) {
  return (
    <div role="status" className="rounded-card border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold text-ink">Register closed {session.closedAt ? whenText(session.closedAt) : ""}</p>
        <DifferenceBadge paise={session.differencePaise ?? 0} />
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted">Should have been</dt>
          <dd className="font-medium tabular-nums text-ink">{formatInr(session.expectedPaise)}</dd>
        </div>
        <div>
          <dt className="text-muted">Counted</dt>
          <dd className="font-medium tabular-nums text-ink">{formatInr(session.countedPaise ?? 0)}</dd>
        </div>
        <div>
          <dt className="text-muted">Payments taken</dt>
          <dd className="font-medium tabular-nums text-ink">{session.totals.payments}</dd>
        </div>
      </dl>
    </div>
  );
}

function History({ outletId, reload }: { outletId: string; reload: number }) {
  const [sessions, setSessions] = useState<CashSession[]>();
  useEffect(() => {
    const controller = new AbortController();
    listCashSessions(outletId, controller.signal)
      .then(setSessions)
      .catch(() => undefined);
    return () => controller.abort();
  }, [outletId, reload]);
  if (!sessions || sessions.length === 0) return null;
  return (
    <section aria-label="Earlier sessions" className="rounded-card border border-line bg-surface">
      <h2 className="border-b border-line px-5 py-3 text-base font-semibold text-ink">Earlier sessions</h2>
      <ul className="divide-y divide-line">
        {sessions.map((session) => (
          <li key={session.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 py-3 text-sm">
            <div className="min-w-0">
              <p className="font-medium text-ink">
                {whenText(session.openedAt)} to {session.closedAt ? whenText(session.closedAt) : ""}
              </p>
              <p className="text-muted">
                Opened by {session.openedByName} · closed by {session.closedByName ?? "—"}
                {session.closeNote ? ` · “${session.closeNote}”` : ""}
              </p>
            </div>
            <div className="flex items-center gap-4 tabular-nums">
              <span className="text-muted">
                Expected {formatInr(session.expectedPaise)} · Counted {formatInr(session.countedPaise ?? 0)}
              </span>
              <DifferenceBadge paise={session.differencePaise ?? 0} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Register({ outletId, outletName, canSeeHistory }: { outletId: string; outletName: string; canSeeHistory: boolean }) {
  const [register, setRegister] = useState<CashRegister>();
  const [failed, setFailed] = useState(false);
  const [opening, setOpening] = useState<string>();
  const [openError, setOpenError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<"in" | "out" | "close">();
  const [justClosed, setJustClosed] = useState<CashSession>();
  const [historyReload, setHistoryReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    getCashRegister(outletId, controller.signal)
      .then(setRegister)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [outletId]);

  if (failed) {
    return (
      <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">The cash register could not be loaded</p>
        <p className="mt-1 text-sm text-muted">Something went wrong. Please reload the page.</p>
      </div>
    );
  }
  if (!register) return <Spinner label="Loading" />;
  const session = register.session;
  // The count of the last shift is the usual float of the next one.
  const openingText = opening ?? (register.lastClosed ? rupeesInput(register.lastClosed.countedPaise) : "");

  async function open(event: FormEvent) {
    event.preventDefault();
    const paise = parseRupees(openingText === "" ? "0" : openingText);
    if (paise === undefined) return setOpenError("Enter an amount in rupees.");
    setBusy(true);
    setOpenError(undefined);
    try {
      setRegister(await openCashRegister(outletId, paise));
      setJustClosed(undefined);
      setOpening(undefined);
    } catch (error) {
      const read = readFormError(error);
      setOpenError(read.fields.openingPaise ?? read.message);
      // Someone else may have opened it: show what is true now.
      getCashRegister(outletId)
        .then(setRegister)
        .catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {justClosed && <ClosedSummary session={justClosed} />}
      {!session ? (
        <section className="rounded-card border border-line bg-surface p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-canvas text-muted ring-1 ring-line">
              <Lock aria-hidden className="size-[18px]" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-ink">The cash register is closed</h2>
              <p className="mt-0.5 text-sm text-muted">Open it at the start of the shift. Cash payments can be taken at {outletName} only while it is open; card and UPI work either way.</p>
            </div>
          </div>
          <form onSubmit={open} noValidate className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-end">
            <TextField
              className="sm:w-64"
              label="Cash in the drawer now"
              prefix="₹"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0"
              value={openingText}
              onChange={(e) => (setOpening(e.target.value), setOpenError(undefined))}
              error={openError}
              hint={register.lastClosed && opening === undefined ? `Counted at the last close, ${whenText(register.lastClosed.closedAt)}. Change it if the drawer holds something else.` : "Count the notes and coins kept for giving change."}
            />
            <Button type="submit" size="lg" loading={busy} className="sm:mb-7">
              Open the cash register
            </Button>
          </form>
        </section>
      ) : (
        <>
          <section aria-label="This session" className="rounded-card border border-line bg-surface p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
                  <span aria-hidden className="size-2.5 rounded-full bg-success" />
                  Open
                </h2>
                <p className="mt-0.5 text-sm text-muted">
                  Since {whenText(session.openedAt)}, opened by {session.openedByName}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => setAsking("in")}>
                  <ArrowDownToLine aria-hidden className="size-4" />
                  Cash in
                </Button>
                <Button variant="secondary" onClick={() => setAsking("out")}>
                  <ArrowUpFromLine aria-hidden className="size-4" />
                  Cash out
                </Button>
                <Button onClick={() => setAsking("close")}>Close register</Button>
              </div>
            </div>
            <dl className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-3">
              <Tile label="Opening cash" value={session.openingPaise} />
              <Tile label="Cash sales" value={session.cashSalesPaise} sign="+" />
              <Tile label="Cash refunds" value={session.cashRefundsPaise} sign="-" />
              <Tile label="Cash in" value={session.cashInPaise} sign="+" />
              <Tile label="Cash out" value={session.cashOutPaise} sign="-" />
              <Tile label="Should be in the drawer" value={session.expectedPaise} strong />
            </dl>
          </section>

          <section aria-label="Taken this session" className="rounded-card border border-line bg-surface p-5 sm:p-6">
            <h2 className="text-base font-semibold text-ink">Taken this session</h2>
            <p className="mt-0.5 text-sm text-muted">
              {session.totals.payments} {session.totals.payments === 1 ? "payment" : "payments"}. Card, UPI and online payments do not go into the drawer.
            </p>
            <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Tile label="Cash" value={session.totals.cash} />
              <Tile label="UPI" value={session.totals.upi} />
              <Tile label="Card" value={session.totals.card} />
              <Tile label="Online" value={session.totals.online ?? 0} />
            </dl>
          </section>

          <section aria-label="Cash in and out" className="rounded-card border border-line bg-surface">
            <h2 className="border-b border-line px-5 py-3 text-base font-semibold text-ink">Cash in and out</h2>
            {session.movements.length === 0 ? (
              <p className="px-5 py-6 text-sm text-muted">Nothing yet. Use Cash in or Cash out when cash is added or leaves the drawer for something other than a sale.</p>
            ) : (
              <ul className="divide-y divide-line">
                {session.movements.map((movement) => (
                  <li key={movement.id} className="flex items-center justify-between gap-4 px-5 py-3 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-ink">{movement.reason}</p>
                      <p className="text-muted">
                        {whenText(movement.createdAt)} · {movement.createdByName}
                      </p>
                    </div>
                    <span className={cn("shrink-0 font-semibold tabular-nums", movement.type === "in" ? "text-success" : "text-danger")}>
                      {movement.type === "in" ? "+ " : "- "}
                      {formatInr(movement.amountPaise)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {canSeeHistory && <History outletId={outletId} reload={historyReload} />}

      {session && (asking === "in" || asking === "out") && <MoveDialog type={asking} outletId={outletId} inDrawer={session.expectedPaise} onClose={() => setAsking(undefined)} onSaved={setRegister} />}
      {session && asking === "close" && (
        <CloseDialog
          session={session}
          outletId={outletId}
          onClose={() => setAsking(undefined)}
          onClosed={(closed) => {
            setJustClosed(closed);
            setRegister({ session: null, lastClosed: closed.closedAt && closed.countedPaise !== null ? { closedAt: closed.closedAt, countedPaise: closed.countedPaise } : null });
            setHistoryReload((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}

function CashRegisterForOutlet() {
  const { outlet, session } = useSession();
  return (
    <div className="mx-auto max-w-4xl">
      <Link href="/pos" className="text-sm font-medium text-brand-strong underline-offset-2 hover:underline">
        ← POS &amp; Billing
      </Link>
      <div className="mb-6 mt-2">
        <PageHeader title="Cash register" description={outlet ? `The cash drawer of ${outlet.name}: what it should hold, and the count at the end of the shift.` : "The cash drawer of your outlet."} />
      </div>
      {outlet ? (
        <Register key={outlet.id} outletId={outlet.id} outletName={outlet.name} canSeeHistory={can(session, "billing.manage")} />
      ) : (
        <div className="rounded-card border border-line bg-surface p-8 text-center">
          <p className="font-medium text-ink">You are not assigned to an outlet</p>
          <p className="mt-1 text-sm text-muted">Ask your manager or the owner to assign you to one.</p>
        </div>
      )}
    </div>
  );
}

export function CashRegisterPage() {
  return (
    <RequirePermission permission="billing.use">
      <CashRegisterForOutlet />
    </RequirePermission>
  );
}
