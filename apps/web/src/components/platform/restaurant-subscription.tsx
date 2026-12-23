"use client";

import { type FormEvent, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { ApiError } from "@/lib/api-client";
import { readFormError } from "@/lib/auth";
import { formatInr } from "@/lib/money";
import {
  activateManually,
  eventLabel,
  extendGrace,
  extendTrial,
  getRestaurantSubscription,
  listPlans,
  PAYMENT_METHODS,
  type PaymentMethod,
  recordPayment,
  type RestaurantSubscription,
} from "@/lib/platform-billing";
import { type BillingCycle, CYCLE_WORDS, formatDate, priceText, STATUS_WORDS } from "@/lib/subscription";
import { usePlatform } from "./platform-shell";
import { Failed, Panel, useLoad } from "./shared";

const textarea =
  "min-h-20 w-full rounded-control border border-line bg-surface px-3 py-2 text-[15px] text-ink focus:border-brand focus:outline-2 focus:outline-offset-1 focus:outline-brand";

type Action = "activate" | "record" | "trial" | "grace";

/** One dialog for the four things the platform team does to a subscription. Each needs a reason. */
function ActionDialog({
  action,
  restaurant,
  subscription,
  onClose,
  onDone,
}: {
  action: Action;
  restaurant: { id: string; name: string };
  subscription: RestaurantSubscription;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const plans = useLoad((signal) => (action === "activate" ? listPlans(signal) : Promise.resolve(undefined)), [action]);
  const open = subscription.invoices.find((i) => i.status === "issued");
  const [planCode, setPlanCode] = useState(subscription.plan.code);
  const [cycle, setCycle] = useState<BillingCycle>(subscription.cycle);
  const [method, setMethod] = useState<PaymentMethod>("bank_transfer");
  const [reference, setReference] = useState("");
  const [days, setDays] = useState("7");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [busy, setBusy] = useState(false);
  const choices = plans.latest?.data.filter((p) => p.status !== "draft") ?? [];
  const chosen = choices.find((p) => p.code === planCode);
  const money = action === "activate" || action === "record";

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problems: Record<string, string> = {};
    if (reason.trim().length < 5) problems.reason = "Give the reason, in at least 5 characters.";
    if (!money && !/^([1-9]|[1-8]\d|90)$/.test(days.trim())) problems.days = "Enter 1 to 90 days.";
    if (action === "activate" && chosen && chosen.prices[cycle] === null) problems.cycle = `This plan has no ${CYCLE_WORDS[cycle].label.toLowerCase()} price.`;
    setErrors(problems);
    setAlert(undefined);
    if (Object.keys(problems).length > 0) return;
    setBusy(true);
    try {
      if (action === "activate") {
        await activateManually(restaurant.id, { planCode, cycle, method, reference, reason: reason.trim() });
        onDone(`${restaurant.name} is active on ${chosen?.name ?? planCode}. The invoice was made and marked paid.`);
      } else if (action === "record") {
        await recordPayment(restaurant.id, { invoiceId: open!.id, method, reference, reason: reason.trim() });
        onDone(`Invoice ${open!.number} is paid.`);
      } else if (action === "trial") {
        const { until } = await extendTrial(restaurant.id, Number(days), reason.trim());
        onDone(`The trial now runs until ${formatDate(until)}.`);
      } else {
        const { until } = await extendGrace(restaurant.id, Number(days), reason.trim());
        onDone(`${restaurant.name} has until ${formatDate(until)} to pay.`);
      }
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      setErrors(fields);
      // The invoice needs who to bill, and only the restaurant can say that.
      if (error instanceof ApiError && error.code === "BILLING_DETAILS_NEEDED")
        setAlert({
          message: `${restaurant.name} has not given its billing details yet (legal name and state), and the invoice needs them. Ask the owner to add them under Settings → Subscription, then do this again.`,
        });
      else if (message) setAlert({ message, requestId });
      setBusy(false);
    }
  }

  const titles: Record<Action, [string, string, string]> = {
    activate: ["Activate for a payment received", "Use this when the restaurant paid outside RMS, for example by bank transfer. An invoice is made and marked paid.", "Activate"],
    record: [`Record payment of ${open ? formatInr(open.totalPaise) : ""}`, `For invoice ${open?.number ?? ""}, paid outside RMS.`, "Mark as paid"],
    trial: ["Extend the trial", "The restaurant keeps everything for longer without paying.", "Extend trial"],
    grace: ["Give more time to pay", "The restaurant keeps working while the renewal is unpaid.", "Give more time"],
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={titles[action][0]}
      description={titles[action][1]}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="subscription-action" loading={busy}>
            {titles[action][2]}
          </Button>
        </>
      }
    >
      <form id="subscription-action" onSubmit={onSubmit} noValidate className="space-y-4">
        {alert && <FormAlert {...alert} />}
        {action === "activate" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField label="Plan" value={planCode} onChange={(e) => setPlanCode(e.target.value)} error={errors.planCode}>
              {choices.length === 0 && <option value={planCode}>{subscription.plan.name}</option>}
              {choices.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name}
                  {p.status === "archived" ? " (archived)" : ""}
                </option>
              ))}
            </SelectField>
            <SelectField label="Billing cycle" value={cycle} onChange={(e) => setCycle(e.target.value as BillingCycle)} error={errors.cycle} hint={chosen ? `${priceText(chosen.prices[cycle], cycle)} plus GST` : undefined}>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </SelectField>
          </div>
        )}
        {money && (
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField label="Paid by" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} error={errors.method}>
              {PAYMENT_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </SelectField>
            <TextField label="Reference" optional maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} error={errors.reference} hint="UTR, cheque number or similar." />
          </div>
        )}
        {!money && <TextField label="Days to add" inputMode="numeric" maxLength={2} value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))} error={errors.days} hint="1 to 90." />}
        <div>
          <label className="block text-sm font-medium text-ink">
            Reason
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} aria-invalid={errors.reason ? true : undefined} className={`${textarea} mt-1.5 ${errors.reason ? "border-danger" : ""}`} />
          </label>
          {errors.reason ? <p className="mt-1.5 text-sm text-danger">{errors.reason}</p> : <p className="mt-1.5 text-sm text-muted">Kept in the audit log with your name.</p>}
        </div>
      </form>
    </Dialog>
  );
}

/** A restaurant's subscription on its page in the platform area: where it stands, its invoices, and what the team can do. */
export function RestaurantSubscriptionPanel({ restaurant, onChanged }: { restaurant: { id: string; name: string }; onChanged: (message: string) => void }) {
  const { can } = usePlatform();
  const [turn, setTurn] = useState(0);
  const { load, reload, latest } = useLoad((signal) => getRestaurantSubscription(restaurant.id, signal), [restaurant.id, turn]);
  const [action, setAction] = useState<Action>();
  const manage = can("subscriptions.manage");

  if (load.phase === "failed" && latest === undefined)
    return (
      <Panel>
        <Failed what="The subscription" message={load.message} onRetry={reload} />
      </Panel>
    );
  if (latest === undefined) return <div aria-busy aria-label="Loading" className="h-40 animate-pulse rounded-card border border-line bg-surface" />;
  if (latest === null)
    return (
      <Panel className="p-5">
        <h2 className="text-sm font-semibold text-ink">Subscription</h2>
        <p className="mt-1 text-sm text-muted">This restaurant has no subscription.</p>
      </Panel>
    );

  const s = latest;
  const words = STATUS_WORDS[s.status];
  const open = s.invoices.find((i) => i.status === "issued");
  const afterTrial = s.status === "restricted" && !s.periodEnd;
  const afterGrace = s.status === "restricted" && Boolean(s.periodEnd);
  return (
    <Panel>
      <div className="flex flex-col gap-3 border-b border-line p-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-sm font-semibold text-ink">Subscription: {s.plan.name}</h2>
            <Badge tone={words.tone}>{words.label}</Badge>
            {s.endsAtPeriodEnd && <Badge tone="warning">Cancelled, ends with the period</Badge>}
          </div>
          <p className="mt-1 text-sm text-muted">
            {s.status === "trial"
              ? `Trial until ${formatDate(s.trialEndsAt)}.`
              : s.status === "grace"
                ? `Renewal unpaid. Works until ${formatDate(s.graceEndsAt)}.`
                : s.status === "active"
                  ? `${priceText(s.pricePaise, s.cycle)} plus GST, paid until ${formatDate(s.periodEnd)}.`
                  : s.status === "restricted"
                    ? afterTrial
                      ? "The trial ended without a payment. Read-only."
                      : "The renewal was not paid in the grace period. Read-only."
                    : s.status === "cancelled"
                      ? "The subscription has ended. Read-only."
                      : "Signed up without a trial, waiting for the first payment."}
            {s.changeAtRenewal ? ` Moves to ${s.changeAtRenewal} at the renewal.` : ""}
          </p>
        </div>
        {manage && (
          <div className="flex shrink-0 flex-wrap gap-2">
            {open && (
              <Button size="sm" onClick={() => setAction("record")}>
                Record payment
              </Button>
            )}
            {!open && s.status !== "active" && (
              <Button size="sm" onClick={() => setAction("activate")}>
                Activate
              </Button>
            )}
            {(s.status === "trial" || afterTrial) && (
              <Button variant="secondary" size="sm" onClick={() => setAction("trial")}>
                Extend trial
              </Button>
            )}
            {(s.status === "grace" || afterGrace) && (
              <Button variant="secondary" size="sm" onClick={() => setAction("grace")}>
                Give more time
              </Button>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-0 lg:grid-cols-2 lg:divide-x lg:divide-line">
        <div className="min-w-0 p-5">
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Invoices</h3>
          {s.invoices.length === 0 ? (
            <p className="text-sm text-muted">None yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {s.invoices.map((invoice) => (
                <li key={invoice.id} className="flex items-start justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-ink">
                      {invoice.number} · {formatInr(invoice.totalPaise)}
                    </span>
                    <span className="block truncate text-sm text-muted">
                      {invoice.plan} · {formatDate(invoice.date)}
                      {invoice.payment ? ` · ${invoice.payment.replace("_", " ")}` : ""}
                    </span>
                  </span>
                  <Badge tone={invoice.status === "paid" ? "success" : invoice.status === "void" ? "neutral" : "warning"}>
                    {invoice.status === "paid" ? "Paid" : invoice.status === "void" ? "Cancelled" : "To pay"}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="min-w-0 border-t border-line p-5 lg:border-t-0">
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">What happened</h3>
          <ul className="space-y-2">
            {s.history.map((event, i) => (
              <li key={i} className="text-sm">
                <span className="text-ink">{eventLabel(event.type)}</span>
                <span className="block text-muted">
                  {event.who} · {formatDate(event.at)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {action && (
        <ActionDialog
          action={action}
          restaurant={restaurant}
          subscription={s}
          onClose={() => setAction(undefined)}
          onDone={(message) => {
            setAction(undefined);
            setTurn((n) => n + 1);
            onChanged(message);
          }}
        />
      )}
    </Panel>
  );
}
