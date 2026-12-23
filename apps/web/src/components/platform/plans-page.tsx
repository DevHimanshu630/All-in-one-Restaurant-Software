"use client";

import { Archive, Check, Layers, Minus, Pencil, Plus, Trash2, Undo2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { TextField } from "@/components/ui/text-field";
import { readFormError } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { formatInr, parseRupees, rupeesInput } from "@/lib/money";
import { createPlan, deletePlan, listPlans, PLAN_STATUS, planPriceHistory, setPlanContents, setPlanPrice, setPlanStatus, updatePlan } from "@/lib/platform-billing";
import { type BillingCycle, CYCLE_WORDS, type FeatureKey, formatDate, type LimitKey, type Plan, type PlanCatalogue, priceText } from "@/lib/subscription";
import { NeedsPlatformPermission, usePlatform } from "./platform-shell";
import { Done, Empty, Failed, messageOf, Panel, useLoad } from "./shared";

const FEATURE_ORDER: FeatureKey[] = ["kitchen_display", "inventory", "recipes", "purchasing"];
const LIMIT_ORDER: LimitKey[] = ["outlets", "staff", "menu_items"];
const section = "border-t border-line pt-5";
const heading = "text-sm font-semibold text-ink";

/** A warning shown before a change that reaches restaurants already on the plan. */
function Affects({ plan, what }: { plan: Plan; what: string }) {
  if (plan.subscribers === 0) return null;
  return (
    <p role="alert" className="rounded-control border border-warning/25 bg-warning-soft px-3 py-2.5 text-sm text-ink">
      {plan.subscribers} {plan.subscribers === 1 ? "restaurant is" : "restaurants are"} on this plan. {what}
    </p>
  );
}

function PlanDialog({ plan, catalogue, onClose, onSaved }: { plan?: Plan; catalogue: PlanCatalogue; onClose: () => void; onSaved: (message: string) => void }) {
  const [code, setCode] = useState("");
  const [name, setName] = useState(plan?.name ?? "");
  const [description, setDescription] = useState(plan?.description ?? "");
  const [order, setOrder] = useState(String(plan?.displayOrder ?? catalogue.data.length + 1));
  const [prices, setPrices] = useState<Record<BillingCycle, string>>({
    monthly: plan?.prices.monthly == null ? "" : rupeesInput(plan.prices.monthly),
    yearly: plan?.prices.yearly == null ? "" : rupeesInput(plan.prices.yearly),
  });
  const [features, setFeatures] = useState<Record<FeatureKey, boolean>>(plan?.features ?? { kitchen_display: false, inventory: false, recipes: false, purchasing: false });
  // A limit left empty means "no limit".
  const [limits, setLimits] = useState<Record<LimitKey, string>>(() =>
    Object.fromEntries(LIMIT_ORDER.map((key) => [key, plan && !plan.missing.includes(key) ? (plan.limits[key] === null ? "" : String(plan.limits[key])) : plan ? "" : "1"])) as Record<LimitKey, string>,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [busy, setBusy] = useState(false);
  const history = useLoad((signal) => (plan ? planPriceHistory(plan.id, signal) : Promise.resolve([])), [plan?.id]);

  const priceChanged = (cycle: BillingCycle) => {
    const typed = prices[cycle].trim();
    const before = plan?.prices[cycle] ?? null;
    return typed === "" ? false : parseRupees(typed) !== before;
  };
  const contentsChanged =
    !plan ||
    plan.missing.length > 0 ||
    FEATURE_ORDER.some((key) => features[key] !== plan.features[key]) ||
    LIMIT_ORDER.some((key) => (limits[key].trim() === "" ? null : Number(limits[key])) !== plan.limits[key]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problems: Record<string, string> = {};
    if (!plan && !/^[a-z][a-z0-9_]{1,29}$/.test(code)) problems.code = "Use 2 to 30 small letters, digits or underscores, starting with a letter.";
    if (name.trim().length < 2) problems.name = "Enter a name.";
    if (!/^\d{1,4}$/.test(order.trim())) problems.displayOrder = "Enter a whole number.";
    for (const cycle of ["monthly", "yearly"] as const)
      if (prices[cycle].trim() !== "" && parseRupees(prices[cycle]) === undefined) problems[cycle] = "Enter an amount in rupees, for example 1999.";
    for (const key of LIMIT_ORDER) if (limits[key].trim() !== "" && !/^\d{1,6}$/.test(limits[key].trim())) problems[key] = "Enter a whole number, or leave it empty for no limit.";
    setErrors(problems);
    setAlert(undefined);
    if (Object.keys(problems).length > 0) return;
    setBusy(true);
    try {
      const details = { name: name.trim(), description: description.trim(), displayOrder: Number(order) };
      const saved = plan ? await updatePlan(plan.id, details) : await createPlan({ code, ...details });
      for (const cycle of ["monthly", "yearly"] as const) if (priceChanged(cycle)) await setPlanPrice(saved.id, cycle, parseRupees(prices[cycle])!);
      if (contentsChanged)
        await setPlanContents(saved.id, {
          ...features,
          ...(Object.fromEntries(LIMIT_ORDER.map((key) => [key, limits[key].trim() === "" ? null : Number(limits[key])])) as Record<LimitKey, number | null>),
        });
      onSaved(plan ? `${details.name} is saved.` : `${details.name} is created as a draft. Put it on offer when it is ready.`);
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      setErrors(fields);
      setAlert({ message: message ?? "Check the marked fields.", requestId });
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={plan ? `Edit ${plan.name}` : "New plan"}
      description={plan ? `Code ${plan.code}. The code never changes.` : "It starts as a draft: restaurants cannot choose it until you put it on offer."}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="plan-form" loading={busy}>
            {plan ? "Save" : "Create plan"}
          </Button>
        </>
      }
    >
      <form id="plan-form" onSubmit={onSubmit} noValidate className="space-y-5">
        {alert && <FormAlert {...alert} />}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Name" maxLength={40} autoFocus={!plan} value={name} onChange={(e) => setName(e.target.value)} error={errors.name} />
          {plan ? (
            <TextField label="Position in the list" inputMode="numeric" value={order} onChange={(e) => setOrder(e.target.value)} error={errors.displayOrder} hint="Lower numbers come first." />
          ) : (
            <TextField label="Code" maxLength={30} autoCapitalize="none" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value.toLowerCase())} error={errors.code} hint="For example: cafe. Cannot be changed later." />
          )}
        </div>
        <TextField label="Description" optional maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} error={errors.description} hint="One line shown to restaurants under the name." />

        <div className={section}>
          <h3 className={heading}>Prices</h3>
          <p className="mb-3 mt-0.5 text-sm text-muted">In rupees, before GST. Leave a cycle empty if the plan is not sold that way.</p>
          {plan && (priceChanged("monthly") || priceChanged("yearly")) && (
            <div className="mb-3">
              <Affects plan={plan} what="They keep the price they pay now. The new price is for restaurants that choose the plan from today." />
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            {(["monthly", "yearly"] as const).map((cycle) => (
              <TextField key={cycle} label={`${CYCLE_WORDS[cycle].label} price`} prefix="₹" inputMode="decimal" optional value={prices[cycle]} onChange={(e) => setPrices((p) => ({ ...p, [cycle]: e.target.value }))} error={errors[cycle]} />
            ))}
          </div>
          {plan && history.load.phase === "loaded" && history.load.data.length > 2 && (
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer font-medium text-ink">Earlier prices</summary>
              <ul className="mt-2 space-y-1 text-muted">
                {history.load.data.map((h, i) => (
                  <li key={i}>
                    {CYCLE_WORDS[h.cycle].label}: {formatInr(h.amountPaise, { trim: true })} from {formatDate(h.from)}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>

        <div className={section}>
          <h3 className={heading}>What the plan includes</h3>
          {plan && contentsChanged && plan.missing.length === 0 && (
            <div className="mt-3">
              <Affects plan={plan} what="This change reaches them at once. Nothing they entered is deleted; what is no longer included closes, and they cannot add beyond a lower limit." />
            </div>
          )}
          <ul className="mt-3 space-y-3">
            {FEATURE_ORDER.map((key) => (
              <li key={key}>
                <label className="flex items-start gap-3">
                  <input type="checkbox" checked={features[key]} onChange={(e) => setFeatures((f) => ({ ...f, [key]: e.target.checked }))} className="mt-0.5 size-5 rounded border-line accent-brand" />
                  <span>
                    <span className="block text-sm font-medium text-ink">{catalogue.features[key].label}</span>
                    <span className="block text-sm text-muted">{catalogue.features[key].about}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            {LIMIT_ORDER.map((key) => (
              <TextField key={key} label={catalogue.limits[key].label} inputMode="numeric" placeholder="No limit" value={limits[key]} onChange={(e) => setLimits((l) => ({ ...l, [key]: e.target.value.replace(/\D/g, "") }))} error={errors[key]} hint={catalogue.limits[key].about} />
            ))}
          </div>
          <p className="mt-2 text-sm text-muted">Empty means no limit.</p>
        </div>
      </form>
    </Dialog>
  );
}

function Plans() {
  const { can } = usePlatform();
  const editable = can("plans.manage");
  const { load, reload, latest } = useLoad((signal) => listPlans(signal), []);
  const [dialog, setDialog] = useState<{ plan?: Plan }>();
  const [confirm, setConfirm] = useState<{ plan: Plan; action: "archive" | "delete" }>();
  const [done, setDone] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState<string>();

  const run = async (key: string, work: () => Promise<unknown>, message: string) => {
    setBusy(key);
    setDone(undefined);
    setProblem(undefined);
    try {
      await work();
      setDone(message);
      reload();
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(undefined);
      setConfirm(undefined);
    }
  };

  return (
    <>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <PageHeader
          title="Plans"
          description={editable ? "What restaurants can subscribe to: the price, and what each plan includes." : "What restaurants can subscribe to. Only a platform owner can change plans."}
        />
        {editable && (
          <Button onClick={() => setDialog({})} className="shrink-0">
            <Plus aria-hidden className="mr-1.5 size-4" />
            New plan
          </Button>
        )}
      </div>
      {done && <Done>{done}</Done>}
      {problem && (
        <div className="mb-4">
          <FormAlert message={problem} />
        </div>
      )}

      {load.phase === "loading" && !latest && <div aria-busy aria-label="Loading" className="h-72 animate-pulse rounded-card border border-line bg-surface" />}
      {load.phase === "failed" && !latest && (
        <Panel>
          <Failed what="The plans" message={load.message} onRetry={reload} />
        </Panel>
      )}
      {latest && latest.data.length === 0 && (
        <Panel>
          <Empty icon={Layers} title="No plans yet" text="Create the first plan restaurants can subscribe to." />
        </Panel>
      )}
      {latest && latest.data.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {latest.data.map((plan) => (
            <Panel key={plan.id} className={cn("flex flex-col p-5", plan.status === "archived" && "opacity-75")}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="truncate text-base font-semibold text-ink">{plan.name}</h2>
                  <p className="font-mono text-xs text-muted">{plan.code}</p>
                </div>
                <Badge tone={PLAN_STATUS[plan.status].tone}>{PLAN_STATUS[plan.status].label}</Badge>
              </div>
              <p className="mt-2 min-h-10 text-sm text-muted">{plan.description || "No description."}</p>
              <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                {(["monthly", "yearly"] as const).map((cycle) => (
                  <div key={cycle}>
                    <dt className="text-xs font-medium uppercase tracking-wide text-muted">{CYCLE_WORDS[cycle].label}</dt>
                    <dd className={cn("mt-0.5", plan.prices[cycle] === null ? "text-muted" : "font-medium text-ink")}>{plan.prices[cycle] === null ? "Not sold" : priceText(plan.prices[cycle], cycle)}</dd>
                  </div>
                ))}
              </dl>
              <ul className="mt-4 flex-1 space-y-1.5 text-sm">
                {LIMIT_ORDER.map((key) => (
                  <li key={key} className="text-ink">
                    {plan.missing.includes(key) ? <span className="text-warning">{latest.limits[key].label}: not set</span> : `${latest.limits[key].label}: ${plan.limits[key] === null ? "no limit" : plan.limits[key]}`}
                  </li>
                ))}
                {FEATURE_ORDER.map((key) => (
                  <li key={key} className={cn("flex items-center gap-2", plan.features[key] ? "text-ink" : "text-muted")}>
                    {plan.features[key] ? <Check aria-hidden className="size-4 text-success" /> : <Minus aria-hidden className="size-4" />}
                    {latest.features[key].label}
                    {!plan.features[key] && <span className="sr-only">(not included)</span>}
                  </li>
                ))}
              </ul>
              <p className="mt-4 border-t border-line pt-3 text-sm text-muted">
                {plan.subscribers === 0 ? "No restaurant is on this plan" : `${plan.subscribers} ${plan.subscribers === 1 ? "restaurant" : "restaurants"} on this plan`}
              </p>
              {editable && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setDialog({ plan })}>
                    <Pencil aria-hidden className="mr-1.5 size-3.5" />
                    Edit
                  </Button>
                  {plan.status !== "active" && (
                    <Button size="sm" loading={busy === `on:${plan.id}`} onClick={() => void run(`on:${plan.id}`, () => setPlanStatus(plan.id, "active"), `${plan.name} is on offer.`)}>
                      {plan.status === "archived" ? (
                        <>
                          <Undo2 aria-hidden className="mr-1.5 size-3.5" />
                          Restore
                        </>
                      ) : (
                        "Put on offer"
                      )}
                    </Button>
                  )}
                  {plan.status === "active" && (
                    <Button variant="secondary" size="sm" onClick={() => setConfirm({ plan, action: "archive" })}>
                      <Archive aria-hidden className="mr-1.5 size-3.5" />
                      Archive
                    </Button>
                  )}
                  {plan.subscribers === 0 && plan.status !== "active" && (
                    <Button variant="ghost" size="sm" className="text-danger" onClick={() => setConfirm({ plan, action: "delete" })}>
                      <Trash2 aria-hidden className="mr-1.5 size-3.5" />
                      Delete
                    </Button>
                  )}
                </div>
              )}
            </Panel>
          ))}
        </div>
      )}
      <p className="mt-4 text-sm text-muted">
        A plan with restaurants on it cannot be deleted, only archived. Every change here is kept in the audit log.
      </p>

      {dialog && latest && (
        <PlanDialog
          plan={dialog.plan}
          catalogue={latest}
          onClose={() => setDialog(undefined)}
          onSaved={(message) => {
            setDialog(undefined);
            setProblem(undefined);
            setDone(message);
            reload();
          }}
        />
      )}
      {confirm && (
        <Dialog
          open
          onClose={() => setConfirm(undefined)}
          title={confirm.action === "archive" ? `Archive ${confirm.plan.name}?` : `Delete ${confirm.plan.name}?`}
          description={
            confirm.action === "archive"
              ? confirm.plan.subscribers > 0
                ? `New restaurants will not be able to choose it. The ${confirm.plan.subscribers} already on it carry on and renew as before.`
                : "Restaurants will not be able to choose it. You can restore it later."
              : "It is removed for good. This only works for a plan no restaurant has ever used."
          }
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirm(undefined)} disabled={Boolean(busy)}>
                Cancel
              </Button>
              <Button
                loading={Boolean(busy)}
                className={confirm.action === "delete" ? "bg-danger hover:bg-danger/90" : undefined}
                onClick={() =>
                  void run(
                    "confirm",
                    () => (confirm.action === "archive" ? setPlanStatus(confirm.plan.id, "archived") : deletePlan(confirm.plan.id)),
                    confirm.action === "archive" ? `${confirm.plan.name} is archived.` : `${confirm.plan.name} is deleted.`,
                  )
                }
              >
                {confirm.action === "archive" ? "Archive" : "Delete plan"}
              </Button>
            </>
          }
        />
      )}
    </>
  );
}

export function PlansPage() {
  return (
    <NeedsPlatformPermission permission={["plans.view", "plans.manage"]}>
      <Plans />
    </NeedsPlatformPermission>
  );
}
