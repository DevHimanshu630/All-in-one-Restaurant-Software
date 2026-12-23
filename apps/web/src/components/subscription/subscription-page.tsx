"use client";

import { Check, CircleAlert, FileText, Minus, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Done, Failed, Panel, useLoad } from "@/components/platform/shared";
import { RequirePermission } from "@/components/session/require-permission";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { ApiError } from "@/lib/api-client";
import { readFormError } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { INDIAN_STATES } from "@/lib/india";
import { formatInr } from "@/lib/money";
import { getPlatformStatus } from "@/lib/platform";
import {
  atLimit,
  type BillingCycle,
  type BillingDetails,
  cancelSubscription,
  changeAtRenewal,
  type ChangePreview,
  type Checkout,
  choiceLabel,
  CYCLE_WORDS,
  type FeatureKey,
  formatDate,
  getPlans,
  getSubscription,
  keepCurrentPlan,
  keepSubscription,
  type LimitKey,
  overLimit,
  payInvoice,
  type Plan,
  type PlanCatalogue,
  previewChange,
  priceText,
  saveBillingDetails,
  startCheckout,
  STATUS_WORDS,
  type Subscription,
  testPayment,
  usageText,
  yearlySaving,
} from "@/lib/subscription";
import { useEntitlements } from "./entitlements";

const FEATURE_ORDER: FeatureKey[] = ["kitchen_display", "inventory", "recipes", "purchasing"];
const LIMIT_ORDER: LimitKey[] = ["outlets", "staff", "menu_items"];
const textarea =
  "min-h-20 w-full rounded-control border border-line bg-surface px-3 py-2 text-[15px] text-ink focus:border-brand focus:outline-2 focus:outline-offset-1 focus:outline-brand";

/** One sentence on where the subscription stands and what happens next. */
function standing(s: Subscription): string {
  if (s.status === "trial" && s.trial)
    return `Your free trial of the ${s.plan.name} plan runs until ${formatDate(s.trial.endsAt)}. Choose a plan before then to carry on without a break.`;
  if (s.status === "pending") return "Choose a plan and pay for it to start using RMS.";
  if (s.status === "grace" && s.grace)
    return `Your renewal is not paid. Everything works until ${formatDate(s.grace.endsAt)}; after that RMS becomes read-only until it is paid.`;
  if (s.status === "restricted")
    return "RMS is read-only: you can see and export everything, but not make bills or take orders. Choose a plan and pay to carry on. Nothing has been deleted.";
  if (s.status === "cancelled") return "Your subscription has ended. Your data is kept. Choose a plan to subscribe again.";
  if (s.endsAtPeriodEnd && s.period) return `You cancelled. Everything works until ${formatDate(s.period.end)}, and you will not be charged again.`;
  if (s.changeAtRenewal && s.period)
    return `On ${formatDate(s.period.end)} you move to ${s.changeAtRenewal.plan.name}, billed ${CYCLE_WORDS[s.changeAtRenewal.cycle].label.toLowerCase()}.`;
  if (s.renewal)
    return `Renews on ${formatDate(s.renewal.on)}${s.renewal.totalPaise === null ? "" : ` for ${formatInr(s.renewal.totalPaise)} including GST`}. We email you a week before.`;
  return "";
}

function BillingForm({ initial, onSaved, submitLabel = "Save" }: { initial: BillingDetails; onSaved: (saved: BillingDetails) => void; submitLabel?: string }) {
  const [v, setV] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<BillingDetails>) => setV((current) => ({ ...current, ...patch }));

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problems: Record<string, string> = {};
    if (v.legalName.trim().length < 2) problems.legalName = "Enter the name to put on the invoice.";
    if (!v.state) problems.state = "Choose the state.";
    if (v.pinCode && !/^[1-9]\d{5}$/.test(v.pinCode)) problems.pinCode = "Enter a 6-digit PIN code.";
    setErrors(problems);
    setAlert(undefined);
    if (Object.keys(problems).length > 0) return;
    setBusy(true);
    try {
      onSaved(await saveBillingDetails({ ...v, legalName: v.legalName.trim(), gstin: v.gstin.trim().toUpperCase() }));
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      setErrors(fields);
      if (message) setAlert({ message, requestId });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      {alert && <FormAlert {...alert} />}
      <TextField label="Legal name of the business" value={v.legalName} onChange={(e) => set({ legalName: e.target.value })} error={errors.legalName} hint="As it should appear on the tax invoice." />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="State" value={v.state} onChange={(e) => set({ state: e.target.value })} error={errors.state}>
          <option value="">Choose a state</option>
          {INDIAN_STATES.map((s) => (
            <option key={s.code} value={s.code}>
              {s.name}
            </option>
          ))}
        </SelectField>
        <TextField label="GSTIN" optional maxLength={15} value={v.gstin} onChange={(e) => set({ gstin: e.target.value.toUpperCase() })} error={errors.gstin} hint="So you can claim the GST we charge." />
      </div>
      <TextField label="Address line 1" optional value={v.addressLine1} onChange={(e) => set({ addressLine1: e.target.value })} error={errors.addressLine1} />
      <TextField label="Address line 2" optional value={v.addressLine2} onChange={(e) => set({ addressLine2: e.target.value })} error={errors.addressLine2} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="City" optional value={v.city} onChange={(e) => set({ city: e.target.value })} error={errors.city} />
        <TextField label="PIN code" optional inputMode="numeric" maxLength={6} value={v.pinCode} onChange={(e) => set({ pinCode: e.target.value.replace(/\D/g, "") })} error={errors.pinCode} />
      </div>
      <div className="flex justify-end">
        <Button type="submit" loading={busy}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

/**
 * Paying an invoice. With the test gateway this stands in for the gateway's
 * own page; with no gateway connected it tells the owner how to pay by
 * transfer. Either way the plan is given by the server, never by this dialog.
 */
function PaymentDialog({ checkout, onClose, onPaid }: { checkout: Checkout; onClose: () => void; onPaid: () => void }) {
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<string>();
  // The payment being attempted. A failed attempt is spent and replaced by a new one.
  const [order, setOrder] = useState(checkout.checkout);
  const support = useLoad((signal) => getPlatformStatus(signal), []);
  const contact =
    support.load.phase === "loaded" ? [support.load.data.support.email, support.load.data.support.phone].filter(Boolean).join(" or ") : "";

  async function run(outcome: "success" | "failure") {
    if (!order) return;
    setBusy(outcome);
    setProblem(undefined);
    try {
      const result = await testPayment(order.orderId, outcome);
      if (result.outcome === "paid") return onPaid();
      setProblem(
        result.outcome === "failed"
          ? "The payment did not go through. Nothing was charged and your plan is unchanged. You can try again."
          : "The payment could not be confirmed. Your plan is unchanged.",
      );
      setOrder((await payInvoice(checkout.invoiceId)).checkout);
    } catch (error) {
      setProblem(error instanceof ApiError ? error.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Pay ${formatInr(checkout.amountPaise)}`}
      description={`Invoice ${checkout.invoiceNumber}, including GST.`}
      footer={
        checkout.online ? (
          <>
            <Button variant="secondary" onClick={onClose} disabled={Boolean(busy)}>
              Pay later
            </Button>
            <Button onClick={() => void run("success")} loading={busy === "success"} disabled={Boolean(busy)}>
              Pay {formatInr(checkout.amountPaise)}
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>Close</Button>
        )
      }
    >
      {problem && (
        <div className="mb-4">
          <FormAlert message={problem} />
        </div>
      )}
      {checkout.online ? (
        <div className="space-y-3">
          <p className="rounded-control border border-warning/25 bg-warning-soft px-3 py-2.5 text-sm text-ink">
            <span className="font-medium">Test payment.</span> No gateway is connected on this copy of RMS, so no real money is taken. Paying here behaves like a real payment: the
            server confirms it before your plan changes.
          </p>
          <button type="button" onClick={() => void run("failure")} disabled={Boolean(busy)} className="text-sm font-medium text-brand hover:text-brand-strong hover:underline disabled:opacity-50">
            {busy === "failure" ? "Trying…" : "Try a payment that fails instead"}
          </button>
        </div>
      ) : (
        <div className="space-y-3 text-sm text-ink">
          <p>Online payment is not available yet. Pay this invoice by bank transfer or UPI to RMS, and send us the payment reference.</p>
          <p>
            Your plan starts as soon as we record the payment. {contact ? `Contact ${contact}.` : "Our team will share the bank details with you."}
          </p>
          <p className="text-muted">The invoice is in your billing history.</p>
        </div>
      )}
    </Dialog>
  );
}

/** Confirming a choice of plan: what it costs or when it applies, and what the plan does not cover. */
function ChoiceDialog({
  plan,
  cycle,
  subscription,
  onClose,
  onCheckout,
  onBooked,
  onBilling,
}: {
  plan: Plan;
  cycle: BillingCycle;
  subscription: Subscription;
  onClose: () => void;
  onCheckout: (checkout: Checkout) => void;
  onBooked: (message: string) => void;
  onBilling: (saved: BillingDetails) => void;
}) {
  const [billing, setBilling] = useState(subscription.billing);
  const needsBilling = !billing.legalName || !billing.state;
  const { load, reload } = useLoad<ChangePreview>(() => previewChange(plan.code, cycle), [plan.code, cycle, billing.state, billing.legalName]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ message: string; requestId?: string }>();
  const preview = load.phase === "loaded" ? load.data : undefined;

  async function confirm() {
    if (!preview) return;
    setBusy(true);
    setProblem(undefined);
    try {
      if (preview.when === "now") onCheckout(await startCheckout(plan.code, cycle));
      else {
        await changeAtRenewal(plan.code, cycle);
        onBooked(`You move to ${plan.name}, billed ${CYCLE_WORDS[cycle].label.toLowerCase()}, on ${formatDate(preview.appliesOn)}. Until then nothing changes.`);
      }
    } catch (error) {
      const { message, requestId } = readFormError(error);
      setProblem({ message: message ?? "Check your billing details and try again.", requestId });
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={`${plan.name}, ${CYCLE_WORDS[cycle].label.toLowerCase()}`}
      description={priceText(plan.prices[cycle], cycle) + " plus GST"}
      footer={
        needsBilling ? undefined : (
          <>
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={() => void confirm()} loading={busy} disabled={!preview}>
              {!preview ? "Working it out" : preview.when === "now" ? `Continue to pay ${formatInr(preview.charge?.totalPaise ?? 0)}` : "Switch at renewal"}
            </Button>
          </>
        )
      }
    >
      {problem && (
        <div className="mb-4">
          <FormAlert {...problem} />
        </div>
      )}
      {needsBilling ? (
        <>
          <p className="mb-4 text-sm text-muted">First, who should the invoice be made out to? GST depends on your state.</p>
          <BillingForm
            initial={billing}
            submitLabel="Continue"
            onSaved={(saved) => {
              setBilling(saved);
              onBilling(saved);
            }}
          />
        </>
      ) : (
        <>
          {load.phase === "loading" && <p className="py-6 text-sm text-muted">Working out what this means…</p>}
          {load.phase === "failed" && <Failed what="This choice" message={load.message} onRetry={reload} />}
          {preview && (
            <div className="space-y-4 text-sm text-ink">
              {preview.when === "now" && preview.charge && (
                <dl className="divide-y divide-line rounded-control border border-line">
                  <div className="flex justify-between gap-4 px-3 py-2.5">
                    <dt className="text-muted">{subscription.status === "active" ? "Difference for the days left in this period" : `${plan.name}, one ${CYCLE_WORDS[cycle].per}`}</dt>
                    <dd className="tabular-nums">{formatInr(preview.charge.taxablePaise)}</dd>
                  </div>
                  <div className="flex justify-between gap-4 px-3 py-2.5">
                    <dt className="text-muted">GST</dt>
                    <dd className="tabular-nums">{formatInr(preview.charge.gstPaise)}</dd>
                  </div>
                  <div className="flex justify-between gap-4 px-3 py-2.5 font-semibold">
                    <dt>To pay today</dt>
                    <dd className="tabular-nums">{formatInr(preview.charge.totalPaise)}</dd>
                  </div>
                </dl>
              )}
              {preview.when === "now" ? (
                <p className="text-muted">
                  {subscription.status === "active"
                    ? "The new plan applies as soon as the payment is confirmed. Your renewal date stays the same."
                    : `Your plan starts as soon as the payment is confirmed and runs for one ${CYCLE_WORDS[cycle].per}.`}
                </p>
              ) : (
                <p>
                  This takes effect on <span className="font-medium">{formatDate(preview.appliesOn)}</span>, when your paid period ends. Until then you keep everything you have now. There is no
                  refund for the current period.
                </p>
              )}
              {preview.overLimit.length > 0 && (
                <div role="alert" className="rounded-control border border-warning/25 bg-warning-soft p-3">
                  <p className="font-medium">You have more than {plan.name} allows</p>
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
                    {preview.overLimit.map((o) => (
                      <li key={o.key}>
                        {o.label}: you have {o.have}, the plan allows {o.allowed}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1.5 text-muted">Nothing is deleted. You keep what you have, but cannot add more until you are within the limit.</p>
                </div>
              )}
              {preview.featuresLost.length > 0 && (
                <div role="alert" className="rounded-control border border-warning/25 bg-warning-soft p-3">
                  <p className="font-medium">{plan.name} does not include</p>
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
                    {preview.featuresLost.map((f) => (
                      <li key={f.key}>{f.label}</li>
                    ))}
                  </ul>
                  <p className="mt-1.5 text-muted">These screens close. What you entered in them is kept and comes back if you move up again.</p>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </Dialog>
  );
}

function CancelDialog({ subscription, onClose, onDone }: { subscription: Subscription; onClose: () => void; onDone: (message: string) => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const paid = subscription.status === "active" && subscription.period;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setProblem(undefined);
    try {
      await cancelSubscription(reason);
      onDone(paid ? `Cancelled. You can use RMS until ${formatDate(subscription.period!.end)} and will not be charged again.` : "Cancelled. You will not be charged.");
    } catch (error) {
      setProblem(error instanceof ApiError ? error.message : "Something went wrong. Please try again.");
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Cancel your subscription?"
      description={
        paid
          ? `You keep everything until ${formatDate(subscription.period!.end)}. After that RMS becomes read-only. There is no refund for the current period.`
          : "RMS becomes read-only at once: you can still see and export your data."
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Keep my subscription
          </Button>
          <Button type="submit" form="cancel-form" loading={busy} className="bg-danger hover:bg-danger/90">
            Cancel subscription
          </Button>
        </>
      }
    >
      <form id="cancel-form" onSubmit={onSubmit} className="space-y-3">
        {problem && <FormAlert message={problem} />}
        <p className="flex items-start gap-2 rounded-control bg-canvas px-3 py-2.5 text-sm text-ink">
          <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
          Nothing is deleted. You can subscribe again whenever you like and find everything as you left it.
        </p>
        <label className="block text-sm font-medium text-ink">
          Why are you leaving? <span className="font-normal text-muted">(optional)</span>
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className={`${textarea} mt-1.5`} />
        </label>
      </form>
    </Dialog>
  );
}

function PlanCard({
  plan,
  cycle,
  catalogue,
  subscription,
  onChoose,
}: {
  plan: Plan;
  cycle: BillingCycle;
  catalogue: PlanCatalogue;
  subscription: Subscription;
  onChoose: () => void;
}) {
  const choice = choiceLabel(subscription, plan, cycle);
  const current = subscription.plan.code === plan.code;
  const paying = subscription.status === "active";
  const saving = cycle === "yearly" ? yearlySaving(plan.prices) : 0;
  return (
    <section aria-label={`${plan.name} plan`} className={cn("flex flex-col rounded-card border bg-surface p-5", current && paying ? "border-brand ring-1 ring-brand" : "border-line")}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-ink">{plan.name}</h3>
        {current && <Badge tone={paying ? "success" : "neutral"}>{paying ? "Your plan" : subscription.status === "trial" ? "On trial" : "Last plan"}</Badge>}
      </div>
      <p className="mt-1 min-h-10 text-sm text-muted">{plan.description}</p>
      <p className="mt-3 text-2xl font-semibold tracking-tight text-ink">
        {plan.prices[cycle] === null ? "—" : formatInr(plan.prices[cycle]!, { trim: true })}
        {plan.prices[cycle] !== null && <span className="text-sm font-normal text-muted"> a {CYCLE_WORDS[cycle].per} + GST</span>}
      </p>
      <p className="mt-0.5 h-5 text-sm text-success">{saving > 0 ? `Saves ${saving}% against paying monthly` : plan.prices[cycle] === null ? <span className="text-muted">Not sold {CYCLE_WORDS[cycle].label.toLowerCase()}</span> : ""}</p>
      <ul className="mt-4 flex-1 space-y-2 text-sm">
        {LIMIT_ORDER.map((key) => (
          <li key={key} className="flex items-start gap-2 text-ink">
            <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
            <span>
              {plan.limits[key] === null
                ? `Unlimited ${catalogue.limits[key].label.toLowerCase()}`
                : plan.limits[key] === 1
                  ? `1 ${catalogue.limits[key].one}`
                  : `Up to ${plan.limits[key]} ${catalogue.limits[key].label.toLowerCase()}`}
            </span>
          </li>
        ))}
        {FEATURE_ORDER.map((key) => (
          <li key={key} className={cn("flex items-start gap-2", plan.features[key] ? "text-ink" : "text-muted")}>
            {plan.features[key] ? <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" /> : <Minus aria-hidden className="mt-0.5 size-4 shrink-0" />}
            <span>
              {catalogue.features[key].label}
              {!plan.features[key] && <span className="sr-only"> (not included)</span>}
            </span>
          </li>
        ))}
      </ul>
      <Button className="mt-5 w-full" variant={choice.label === "Upgrade" || !paying ? "primary" : "secondary"} disabled={choice.disabled} onClick={onChoose}>
        {choice.label}
      </Button>
    </section>
  );
}

function Subscription() {
  const { refresh } = useEntitlements();
  const [turn, setTurn] = useState(0);
  const sub = useLoad((signal) => getSubscription(signal), [turn]);
  const plans = useLoad((signal) => getPlans(signal), []);
  const [cycle, setCycle] = useState<BillingCycle>();
  const [choice, setChoice] = useState<Plan>();
  const [payment, setPayment] = useState<Checkout>();
  const [cancelling, setCancelling] = useState(false);
  const [editBilling, setEditBilling] = useState(false);
  const [done, setDone] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const s = sub.latest;
  const reloadAll = async () => {
    setTurn((n) => n + 1);
    await refresh();
  };
  const act = async (key: string, work: () => Promise<unknown>, message: string) => {
    setBusy(key);
    setDone(undefined);
    setProblem(undefined);
    try {
      await work();
      setDone(message);
      await reloadAll();
    } catch (error) {
      setProblem(error instanceof ApiError ? error.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(undefined);
    }
  };

  if (!s) {
    return (
      <>
        <div className="mb-6">
          <PageHeader title="Subscription" />
        </div>
        {sub.load.phase === "failed" ? (
          <Panel>
            <Failed what="Your subscription" message={sub.load.message} onRetry={sub.reload} />
          </Panel>
        ) : (
          <div aria-busy aria-label="Loading" className="h-48 animate-pulse rounded-card border border-line bg-surface" />
        )}
      </>
    );
  }

  const shownCycle = cycle ?? s.cycle;
  const words = STATUS_WORDS[s.status];
  const canCancel = s.status !== "cancelled" && !s.endsAtPeriodEnd;

  return (
    <>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <PageHeader title="Subscription" description="Your RMS plan, what it includes and what you pay." />
        <Link href="/settings/subscription/billing" className="inline-flex h-10 shrink-0 items-center justify-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas">
          <FileText aria-hidden className="mr-1.5 size-4" />
          Billing history
        </Link>
      </div>

      {done && <Done>{done}</Done>}
      {problem && (
        <div className="mb-4">
          <FormAlert message={problem} />
        </div>
      )}

      <Panel className="p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-lg font-semibold text-ink">{s.plan.name} plan</h2>
              <Badge tone={s.endsAtPeriodEnd ? "warning" : words.tone}>{s.endsAtPeriodEnd ? "Ends soon" : words.label}</Badge>
            </div>
            {(s.status === "active" || s.status === "grace") && (
              <p className="mt-1 text-sm text-ink">
                {priceText(s.pricePaise, s.cycle)} plus GST{s.period ? `, paid until ${formatDate(s.period.end)}` : ""}
              </p>
            )}
            <p className="mt-1.5 max-w-2xl text-sm text-muted">{standing(s)}</p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {s.openInvoice && (
              <Button loading={busy === "pay"} onClick={() => void act("pay", async () => setPayment(await payInvoice(s.openInvoice!.id)), "")}>
                Pay {formatInr(s.openInvoice.totalPaise)}
              </Button>
            )}
            {s.endsAtPeriodEnd && (
              <Button loading={busy === "keep"} onClick={() => void act("keep", keepSubscription, "Your subscription carries on and renews as before.")}>
                Keep my subscription
              </Button>
            )}
            {s.changeAtRenewal && (
              <Button variant="secondary" loading={busy === "stay"} onClick={() => void act("stay", keepCurrentPlan, `You stay on ${s.plan.name}.`)}>
                Stay on {s.plan.name}
              </Button>
            )}
          </div>
        </div>
        {s.openInvoice && (
          <p className="mt-3 flex items-start gap-2 rounded-control bg-canvas px-3 py-2.5 text-sm text-ink">
            <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
            Invoice {s.openInvoice.number} for {formatInr(s.openInvoice.totalPaise)} is waiting to be paid{s.openInvoice.kind === "renewal" ? `, due ${formatDate(s.openInvoice.dueAt)}` : ""}.
          </p>
        )}

        <dl className="mt-5 grid gap-4 border-t border-line pt-4 sm:grid-cols-3">
          {LIMIT_ORDER.map((key) => {
            const used = s.usage[key];
            const allowed = s.limits[key];
            const label = plans.latest?.limits[key].label ?? key;
            return (
              <div key={key}>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted">{label}</dt>
                <dd className="mt-1 text-sm text-ink">
                  <span className="tabular-nums">{usageText(used, allowed)}</span>
                  {overLimit(used, allowed) ? (
                    <span className="ml-2 text-danger">Over the limit: you cannot add more</span>
                  ) : atLimit(used, allowed) ? (
                    <span className="ml-2 text-warning">Limit reached</span>
                  ) : null}
                </dd>
                {allowed !== null && (
                  <div aria-hidden className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-canvas">
                    <div className={cn("h-full rounded-full", atLimit(used, allowed) ? "bg-warning" : "bg-brand")} style={{ width: `${Math.min(100, allowed === 0 ? 100 : (used / allowed) * 100)}%` }} />
                  </div>
                )}
              </div>
            );
          })}
        </dl>
      </Panel>

      <div className="mb-3 mt-8 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-ink">Plans</h2>
        <div role="group" aria-label="Billing cycle" className="inline-flex rounded-control border border-line bg-surface p-0.5">
          {(["monthly", "yearly"] as const).map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={shownCycle === c}
              onClick={() => setCycle(c)}
              className={cn("h-8 rounded-[6px] px-3 text-sm font-medium transition-colors", shownCycle === c ? "bg-brand text-on-brand" : "text-muted hover:text-ink")}
            >
              {CYCLE_WORDS[c].label}
            </button>
          ))}
        </div>
      </div>
      {plans.load.phase === "failed" && !plans.latest && (
        <Panel>
          <Failed what="The plans" message={plans.load.message} onRetry={plans.reload} />
        </Panel>
      )}
      {plans.latest && (
        <div className="grid gap-4 lg:grid-cols-3">
          {plans.latest.data.map((plan) => (
            <PlanCard key={plan.id} plan={plan} cycle={shownCycle} catalogue={plans.latest!} subscription={s} onChoose={() => setChoice(plan)} />
          ))}
        </div>
      )}
      <p className="mt-3 text-sm text-muted">
        Prices are before GST. Moving up is paid today for the days left in your period; moving down or changing the billing cycle happens at your next renewal.
      </p>

      <div className="mt-8 grid gap-4 lg:grid-cols-2">
        <Panel className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-ink">Billing details</h2>
              <p className="mt-0.5 text-sm text-muted">Who the tax invoice is made out to.</p>
            </div>
            {!editBilling && (
              <Button variant="secondary" size="sm" onClick={() => setEditBilling(true)}>
                {s.billing.legalName ? "Edit" : "Add"}
              </Button>
            )}
          </div>
          <div className="mt-4">
            {editBilling ? (
              <BillingForm
                initial={s.billing}
                onSaved={() => {
                  setEditBilling(false);
                  setDone("Billing details saved. They are used on your next invoice.");
                  void reloadAll();
                }}
              />
            ) : s.billing.legalName ? (
              <div className="text-sm text-ink">
                <p className="font-medium">{s.billing.legalName}</p>
                <p className="text-muted">
                  {[s.billing.addressLine1, s.billing.addressLine2, s.billing.city, INDIAN_STATES.find((st) => st.code === s.billing.state)?.name, s.billing.pinCode].filter(Boolean).join(", ")}
                </p>
                <p className="text-muted">{s.billing.gstin ? `GSTIN ${s.billing.gstin}` : "No GSTIN given"}</p>
              </div>
            ) : (
              <p className="text-sm text-muted">Not given yet. We ask for them when you choose a plan.</p>
            )}
          </div>
        </Panel>

        <Panel className="p-5">
          <h2 className="text-base font-semibold text-ink">Cancel</h2>
          <p className="mt-0.5 text-sm text-muted">
            {s.status === "cancelled"
              ? "Your subscription has ended. Choose a plan above to subscribe again."
              : s.endsAtPeriodEnd
                ? "You have cancelled. Use “Keep my subscription” above if you change your mind."
                : "Stops future charges. Your data is never deleted, and you can subscribe again at any time."}
          </p>
          {canCancel && (
            <Button variant="secondary" className="mt-4 text-danger" onClick={() => setCancelling(true)}>
              Cancel subscription
            </Button>
          )}
        </Panel>
      </div>

      {choice && (
        <ChoiceDialog
          plan={choice}
          cycle={shownCycle}
          subscription={s}
          onClose={() => setChoice(undefined)}
          onBilling={() => setTurn((n) => n + 1)}
          onCheckout={(checkout) => {
            setChoice(undefined);
            setPayment(checkout);
            setTurn((n) => n + 1);
          }}
          onBooked={(message) => {
            setChoice(undefined);
            setDone(message);
            void reloadAll();
          }}
        />
      )}
      {payment && (
        <PaymentDialog
          checkout={payment}
          onClose={() => {
            setPayment(undefined);
            setTurn((n) => n + 1);
          }}
          onPaid={() => {
            setPayment(undefined);
            setProblem(undefined);
            setDone("Payment received. Your plan is active, and the invoice is in your billing history.");
            void reloadAll();
          }}
        />
      )}
      {cancelling && (
        <CancelDialog
          subscription={s}
          onClose={() => setCancelling(false)}
          onDone={(message) => {
            setCancelling(false);
            setDone(message);
            void reloadAll();
          }}
        />
      )}
    </>
  );
}

export function SubscriptionPage() {
  return (
    <RequirePermission permission="subscription.manage">
      <Subscription />
    </RequirePermission>
  );
}
