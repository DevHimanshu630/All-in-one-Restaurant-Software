"use client";

import { Banknote, CircleCheck, CreditCard, Printer, Smartphone } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { TextField } from "@/components/ui/text-field";
import { ApiError } from "@/lib/api-client";
import { readFormError } from "@/lib/auth";
import { type Bill, cashSuggestions, METHOD_LABELS, type PaymentInput, type PaymentMethod, paymentText } from "@/lib/bills";
import { getCashRegister, openCashRegister } from "@/lib/cash-register";
import { cn } from "@/lib/cn";
import { formatInr, parseRupees, rupeesInput } from "@/lib/money";

const ICONS = { cash: Banknote, upi: Smartphone, card: CreditCard } as const;
const ORDER: PaymentMethod[] = ["cash", "upi", "card"];

/** Opens the cash register from inside the payment window, so a cashier is not sent away mid-bill. */
function OpenRegister({ outletId, onOpened }: { outletId: string; onOpened: () => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function open() {
    const opening = parseRupees(text === "" ? "0" : text);
    if (opening === undefined) return setError("Enter an amount in rupees.");
    setBusy(true);
    try {
      await openCashRegister(outletId, opening);
      onOpened();
    } catch (failure) {
      // Someone else opened it a moment ago: that is what was wanted.
      if (failure instanceof ApiError && failure.code === "CASH_REGISTER_OPEN") return onOpened();
      setError(failure instanceof ApiError ? (failure.details[0]?.message ?? failure.message) : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-control border border-warning/30 bg-warning-soft/60 p-4">
      <div>
        <p className="text-sm font-semibold text-ink">The cash register is closed</p>
        <p className="mt-0.5 text-sm text-muted">Open it to take cash. Count the cash in the drawer now and enter it.</p>
      </div>
      <TextField label="Cash in the drawer now" prefix="₹" inputMode="decimal" autoComplete="off" placeholder="0" value={text} onChange={(e) => (setText(e.target.value), setError(undefined))} error={error} />
      <Button variant="secondary" loading={busy} onClick={() => void open()}>
        Open the cash register
      </Button>
    </div>
  );
}

/**
 * Takes the payment for a bill, in one part or several. Each press sends a
 * new key with the payment; if the reply is lost and the cashier presses
 * again, the same key goes out, so the payment is never recorded twice.
 */
export function PaymentDialog({
  title,
  duePaise: startDue,
  paidPaise: startPaid,
  methods,
  outletId,
  onClose,
  onDone,
  pay,
  onPrint,
  autoPrint,
}: {
  /** What the bill is called: its table, customer or order type. */
  title: string;
  duePaise: number;
  paidPaise: number;
  methods: PaymentMethod[];
  outletId: string;
  onClose: () => void;
  /** Called when the person leaves a bill that is fully paid. */
  onDone: () => void;
  pay: (input: PaymentInput) => Promise<Bill>;
  /** Prints the receipt of a paid bill. */
  onPrint: (bill: Bill) => void;
  /** Print the receipt as soon as the bill is paid, without being asked. */
  autoPrint: boolean;
}) {
  const offered = ORDER.filter((m) => methods.includes(m));
  const [method, setMethod] = useState<PaymentMethod>(offered[0] ?? "cash");
  const [bill, setBill] = useState<Bill>();
  const due = bill ? bill.amounts.duePaise : startDue;
  const paid = bill ? bill.amounts.paidPaise : startPaid;
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [last4, setLast4] = useState("");
  const [fields, setFields] = useState<Record<string, string | undefined>>({});
  const [formError, setFormError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [registerOpen, setRegisterOpen] = useState<boolean>();
  /** Kept for a retry after a lost reply; replaced after every answer from the server. */
  const key = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!methods.includes("cash")) return;
    const controller = new AbortController();
    getCashRegister(outletId, controller.signal)
      .then((register) => setRegisterOpen(register.session !== null))
      .catch(() => undefined);
    return () => controller.abort();
  }, [outletId, methods]);

  const typed = amount.trim() === "" ? undefined : parseRupees(amount);
  // Card and UPI default to everything that is due; cash has to be typed or tapped.
  const value = method === "cash" ? typed : amount.trim() === "" ? due : typed;
  const change = method === "cash" && value !== undefined && value > due ? value - due : 0;
  const applied = value === undefined ? undefined : Math.min(value, due);
  const done = bill?.status === "paid";

  function choose(next: PaymentMethod) {
    setMethod(next);
    setAmount("");
    setFields({});
    setFormError(undefined);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problems: typeof fields = {};
    if (value === undefined || value < 1) problems.amount = method === "cash" ? "Enter the cash received." : "Enter the amount.";
    else if (method !== "cash" && value > due) problems.amount = `Enter ${formatInr(due)} or less.`;
    if (reference.trim() !== "" && !/^[A-Za-z0-9/-]{4,40}$/.test(reference.trim())) problems.reference = "Use 4 to 40 letters or digits.";
    if (method === "card" && /^\d{12,19}$/.test(reference.trim())) problems.reference = "Enter the approval number from the card machine, never the card number.";
    if (method === "card" && last4.trim() !== "" && !/^\d{4}$/.test(last4.trim())) problems.cardLast4 = "Enter the last 4 digits only.";
    setFields(problems);
    setFormError(undefined);
    if (Object.keys(problems).length > 0 || value === undefined) return;

    key.current ??= crypto.randomUUID();
    setBusy(true);
    try {
      const result = await pay({
        idempotencyKey: key.current,
        method,
        ...(method === "cash" ? { tenderedPaise: value } : { amountPaise: value }),
        ...(method !== "cash" && reference.trim() !== "" ? { reference: reference.trim() } : {}),
        ...(method === "card" && last4.trim() !== "" ? { cardLast4: last4.trim() } : {}),
      });
      key.current = undefined;
      setBill(result);
      if (result.status === "paid" && autoPrint) onPrint(result);
      setAmount("");
      setReference("");
      setLast4("");
    } catch (error) {
      if (error instanceof ApiError) {
        // The server answered: this attempt is over, the next one is a new payment.
        key.current = undefined;
        if (error.code === "CASH_REGISTER_CLOSED") setRegisterOpen(false);
        const read = readFormError(error);
        setFields({ amount: read.fields.amountPaise ?? read.fields.tenderedPaise, reference: read.fields.reference, cardLast4: read.fields.cardLast4 });
        setFormError(read.message ?? read.fields.method ?? read.fields.idempotencyKey);
      } else {
        setFormError("The payment may not have been recorded. Check your connection and press the button again: it will not be taken twice.");
      }
    } finally {
      setBusy(false);
    }
  }

  if (done && bill) {
    const last = bill.payments.at(-1);
    return (
      <Dialog open onClose={onDone} title="Payment received">
        <div className="flex flex-col items-center pb-1 text-center">
          <CircleCheck aria-hidden className="size-12 text-success" />
          <p className="mt-3 text-2xl font-bold tabular-nums text-ink">{formatInr(bill.amounts.totalPaise)} paid</p>
          <p className="mt-1 text-sm text-muted">
            {title} · Bill no. {bill.invoiceNumber}
          </p>
          {last && last.changePaise > 0 && (
            <div role="status" className="mt-4 w-full rounded-control border border-warning/30 bg-warning-soft px-4 py-3">
              <p className="text-sm font-medium text-ink">Change to return</p>
              <p className="text-3xl font-bold tabular-nums text-ink">{formatInr(last.changePaise)}</p>
            </div>
          )}
          <ul className="mt-4 w-full divide-y divide-line rounded-control border border-line text-left text-sm">
            {bill.payments.map((payment) => (
              <li key={payment.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <span className="min-w-0 truncate text-ink">{paymentText(payment)}</span>
                <span className="shrink-0 font-medium tabular-nums text-ink">{formatInr(payment.amountPaise)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-5 grid w-full grid-cols-2 gap-2">
            <Button size="lg" variant="secondary" onClick={() => onPrint(bill)}>
              <Printer aria-hidden className="size-4" />
              Print receipt
            </Button>
            <Button size="lg" autoFocus onClick={onDone}>
              New bill
            </Button>
          </div>
        </div>
      </Dialog>
    );
  }

  const Icon = ICONS[method];
  const needsRegister = method === "cash" && registerOpen === false;
  return (
    <Dialog open onClose={onClose} title="Take payment" description={bill?.invoiceNumber ? `${title} · Bill no. ${bill.invoiceNumber}` : title}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <div className="rounded-control bg-canvas px-4 py-3">
          <div className="flex items-baseline justify-between">
            <span className="text-sm font-medium text-muted">To pay</span>
            <span aria-label={`To pay ${formatInr(due)}`} className="text-3xl font-bold tabular-nums tracking-tight text-ink">
              {formatInr(due)}
            </span>
          </div>
          {paid > 0 && (
            <p role="status" className="mt-1 text-right text-sm text-success">
              {formatInr(paid)} already received
            </p>
          )}
        </div>
        {formError && <FormAlert message={formError} />}

        {offered.length > 1 && (
          <div role="radiogroup" aria-label="Payment method" className="grid gap-1 rounded-control bg-canvas p-1" style={{ gridTemplateColumns: `repeat(${offered.length}, minmax(0, 1fr))` }}>
            {offered.map((option) => {
              const OptionIcon = ICONS[option];
              return (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={method === option}
                  onClick={() => choose(option)}
                  className={cn("flex h-11 items-center justify-center gap-2 rounded-[0.4rem] text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand", method === option ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")}
                >
                  <OptionIcon aria-hidden className="size-4" />
                  {METHOD_LABELS[option]}
                </button>
              );
            })}
          </div>
        )}

        {needsRegister ? (
          <OpenRegister outletId={outletId} onOpened={() => setRegisterOpen(true)} />
        ) : (
          <>
            <div className="space-y-2">
              <TextField
                key={method}
                label={method === "cash" ? "Cash received" : "Amount"}
                prefix="₹"
                inputMode="decimal"
                autoComplete="off"
                autoFocus
                placeholder={method === "cash" ? undefined : rupeesInput(due)}
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setFields((now) => ({ ...now, amount: undefined }));
                }}
                error={fields.amount}
                hint={method !== "cash" ? "Leave empty for the whole amount, or enter a part to split the bill." : undefined}
              />
              {method === "cash" && (
                <div className="flex flex-wrap gap-2" aria-label="Common amounts">
                  {cashSuggestions(due).map((suggestion, index) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => {
                        setAmount(rupeesInput(suggestion));
                        setFields((now) => ({ ...now, amount: undefined }));
                      }}
                      className="h-10 rounded-full border border-line bg-surface px-4 text-sm font-medium tabular-nums text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand"
                    >
                      {index === 0 ? `Exact ${formatInr(suggestion, { trim: true })}` : formatInr(suggestion, { trim: true })}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {method === "cash" && value !== undefined && value > 0 && (
              <div role="status" className={cn("flex items-baseline justify-between rounded-control border px-4 py-3", value >= due ? "border-success/25 bg-success-soft" : "border-line bg-canvas")}>
                <span className="text-sm font-medium text-ink">{value >= due ? "Change to return" : "Still to pay after this"}</span>
                <span className="text-2xl font-bold tabular-nums text-ink">{formatInr(value >= due ? change : due - value)}</span>
              </div>
            )}
            {method !== "cash" && (
              <div className={cn("grid gap-3", method === "card" && "sm:grid-cols-[1fr_8rem]")}>
                <TextField
                  label={method === "upi" ? "UPI reference number" : "Approval number"}
                  optional
                  autoComplete="off"
                  maxLength={40}
                  value={reference}
                  onChange={(e) => (setReference(e.target.value), setFields((now) => ({ ...now, reference: undefined })))}
                  error={fields.reference}
                  hint={method === "upi" ? "From the guest's app or your UPI sound box." : "From the card machine slip."}
                />
                {method === "card" && (
                  <TextField label="Last 4 digits" optional inputMode="numeric" autoComplete="off" maxLength={4} value={last4} onChange={(e) => (setLast4(e.target.value), setFields((now) => ({ ...now, cardLast4: undefined })))} error={fields.cardLast4} />
                )}
              </div>
            )}

            <Button type="submit" size="lg" className="w-full" loading={busy}>
              <Icon aria-hidden className="size-4" />
              {applied !== undefined && applied > 0 ? `Record ${formatInr(applied)} by ${METHOD_LABELS[method].toLowerCase() === "upi" ? "UPI" : METHOD_LABELS[method].toLowerCase()}` : "Record payment"}
            </Button>
          </>
        )}
      </form>
    </Dialog>
  );
}
