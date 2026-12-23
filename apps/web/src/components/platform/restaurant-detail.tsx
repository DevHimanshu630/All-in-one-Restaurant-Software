"use client";

import { ArrowLeft, CirclePause, CirclePlay } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { readFormError } from "@/lib/auth";
import { activateRestaurant, describeAction, formatDay, getRestaurant, type RestaurantDetail, suspendRestaurant } from "@/lib/platform";
import { formatDateTime, formatMobile } from "@/lib/staff";
import { NeedsPlatformPermission, usePlatform } from "./platform-shell";
import { RestaurantSubscriptionPanel } from "./restaurant-subscription";
import { StatusBadge } from "./restaurants-page";
import { Done, Failed, Field, Panel, useLoad } from "./shared";

const textarea =
  "min-h-24 w-full rounded-control border border-line bg-surface px-3 py-2 text-[15px] text-ink focus:border-brand focus:outline-2 focus:outline-offset-1 focus:outline-brand";

function SuspendDialog({ restaurant, onClose, onDone }: { restaurant: RestaurantDetail; onClose: () => void; onDone: (message: string) => void }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (reason.trim().length < 5) {
      setError("Give the reason, in at least 5 characters.");
      return;
    }
    setError(undefined);
    setAlert(undefined);
    setBusy(true);
    try {
      onDone((await suspendRestaurant(restaurant.id, reason.trim())).message);
    } catch (failure) {
      const { fields, message, requestId } = readFormError(failure);
      setError(fields.reason);
      if (message) setAlert({ message, requestId });
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Suspend ${restaurant.name}?`}
      description="Everyone at this restaurant is signed out now and cannot sign in until you activate it again. Nothing is deleted."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Keep active
          </Button>
          <Button type="submit" form="suspend-form" loading={busy} className="bg-danger hover:bg-danger/90">
            {busy ? "Suspending" : "Suspend restaurant"}
          </Button>
        </>
      }
    >
      <form id="suspend-form" onSubmit={onSubmit} noValidate className="space-y-3">
        {alert && <FormAlert {...alert} />}
        <label className="block text-sm font-medium text-ink">
          Reason
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
            autoFocus
            aria-invalid={error ? true : undefined}
            className={`${textarea} mt-1.5 ${error ? "border-danger" : ""}`}
          />
        </label>
        {error ? <p className="text-sm text-danger">{error}</p> : <p className="text-sm text-muted">The owner is told this reason by email, and it is kept in the audit log.</p>}
      </form>
    </Dialog>
  );
}

function ActivateDialog({ restaurant, onClose, onDone }: { restaurant: RestaurantDetail; onClose: () => void; onDone: (message: string) => void }) {
  const [note, setNote] = useState("");
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setAlert(undefined);
    setBusy(true);
    try {
      onDone((await activateRestaurant(restaurant.id, note)).message);
    } catch (failure) {
      const { message, requestId } = readFormError(failure);
      setAlert({ message: message ?? "Check the note and try again.", requestId });
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Activate ${restaurant.name}?`}
      description="Its people can sign in again and find all their data as it was. The owner is told by email."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="activate-form" loading={busy}>
            {busy ? "Activating" : "Activate restaurant"}
          </Button>
        </>
      }
    >
      <form id="activate-form" onSubmit={onSubmit} noValidate className="space-y-3">
        {alert && <FormAlert {...alert} />}
        <label className="block text-sm font-medium text-ink">
          Note <span className="font-normal text-muted">(optional)</span>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={`${textarea} mt-1.5`} />
        </label>
        <p className="text-sm text-muted">Kept in the audit log. Not sent to the restaurant.</p>
      </form>
    </Dialog>
  );
}

function History({ restaurant, auditLink }: { restaurant: RestaurantDetail; auditLink: boolean }) {
  return (
    <Panel>
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold text-ink">What the platform team did here</h2>
        {auditLink && (
          <Link href={`/platform/audit?restaurant=${restaurant.id}`} className="shrink-0 text-sm font-medium text-brand hover:text-brand-strong hover:underline">
            Audit log
          </Link>
        )}
      </div>
      {restaurant.history.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-muted">Nothing has been done to this account.</p>
      ) : (
        <ul className="divide-y divide-line">
          {restaurant.history.map((entry) => (
            <li key={entry.id} className="px-4 py-3">
              <p className="text-sm font-medium text-ink">{describeAction({ action: entry.action, target: null })}</p>
              {entry.note && <p className="mt-0.5 text-sm text-ink">“{entry.note}”</p>}
              <p className="mt-0.5 text-sm text-muted">
                {entry.who} · {formatDateTime(entry.at)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Detail({ id }: { id: string }) {
  const { can } = usePlatform();
  const [turn, setTurn] = useState(0);
  const { load, reload } = useLoad((signal) => getRestaurant(id, signal), [id, turn]);
  const [dialog, setDialog] = useState<"suspend" | "activate">();
  const [done, setDone] = useState<string>();

  const back = (
    <Link href="/platform/restaurants" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink">
      <ArrowLeft aria-hidden className="size-4" />
      Restaurants
    </Link>
  );

  if (load.phase === "loading")
    return (
      <>
        {back}
        <div aria-busy aria-label="Loading" className="h-64 animate-pulse rounded-card border border-line bg-surface" />
      </>
    );
  if (load.phase === "failed")
    return (
      <>
        {back}
        <Panel>
          <Failed what="This restaurant" message={load.message} onRetry={reload} />
        </Panel>
      </>
    );

  const r = load.data;
  const finish = (message: string) => {
    setDialog(undefined);
    setDone(message);
    setTurn((n) => n + 1);
  };

  return (
    <>
      {back}
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="truncate text-xl font-semibold text-ink">{r.name}</h1>
            <StatusBadge status={r.status} />
            {!r.setupFinished && <Badge tone="warning">Setup not finished</Badge>}
          </div>
          <p className="mt-1 text-sm text-muted">
            Signed up {formatDateTime(r.signedUpAt)}. Opening this page is recorded in the audit log.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          {r.status === "active" && can("restaurants.suspend") && (
            <Button variant="secondary" onClick={() => setDialog("suspend")} className="text-danger">
              <CirclePause aria-hidden className="mr-1.5 size-4" />
              Suspend
            </Button>
          )}
          {r.status === "suspended" && can("restaurants.activate") && (
            <Button onClick={() => setDialog("activate")}>
              <CirclePlay aria-hidden className="mr-1.5 size-4" />
              Activate
            </Button>
          )}
        </div>
      </div>

      {done && <Done>{done}</Done>}

      {r.status === "suspended" && (
        <div role="status" className="mb-4 rounded-card border border-danger/25 bg-danger-soft p-4 text-sm text-ink">
          <p className="font-medium">Suspended {r.suspendedAt ? `on ${formatDateTime(r.suspendedAt)}` : ""}</p>
          <p className="mt-1">Reason: {r.suspensionReason ?? "Not recorded"}</p>
          <p className="mt-1 text-muted">Nobody from this restaurant can sign in. All its data is kept.</p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Panel className="p-5 xl:col-span-2">
          <h2 className="mb-4 text-sm font-semibold text-ink">Account</h2>
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <Field label="Owner">{r.owner?.name ?? "No owner"}</Field>
            <Field label="Owner contact">
              {[r.owner?.email, r.owner?.mobile ? formatMobile(r.owner.mobile) : null].filter(Boolean).join(" · ") || "Not given"}
            </Field>
            <Field label="Legal name">{r.legalName ?? "Not given"}</Field>
            <Field label="Restaurant contact">{[r.email, r.phone].filter(Boolean).join(" · ") || "Not given"}</Field>
            <Field label="Address">{[r.address, r.state].filter(Boolean).join(", ") || "Not given"}</Field>
            <Field label="Plan">{r.plan ? r.plan.name : "No subscription"}</Field>
          </dl>
        </Panel>

        <Panel className="p-5">
          <h2 className="text-sm font-semibold text-ink">Usage</h2>
          <p className="mb-4 mt-0.5 text-sm text-muted">Counts only.</p>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
            <Field label="Active staff">{r.usage.activeStaff}</Field>
            <Field label="Active outlets">{r.usage.activeOutlets}</Field>
            <Field label="Bills, 30 days">{r.usage.billsLast30Days.toLocaleString("en-IN")}</Field>
            <Field label="Orders, 30 days">{r.usage.ordersLast30Days.toLocaleString("en-IN")}</Field>
            <Field label="Last active">{formatDay(r.usage.lastActiveOn)}</Field>
          </dl>
        </Panel>

        <div className="xl:col-span-3">
          <RestaurantSubscriptionPanel
            restaurant={r}
            onChanged={(message) => {
              setDone(message);
              setTurn((n) => n + 1);
            }}
          />
        </div>

        <Panel className="xl:col-span-2">
          <h2 className="border-b border-line px-4 py-3 text-sm font-semibold text-ink">
            Outlets <span className="font-normal text-muted">({r.outletList.length})</span>
          </h2>
          {r.outletList.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-muted">No outlet has been added yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {r.outletList.map((outlet) => (
                <li key={outlet.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-ink">{outlet.name}</span>
                    <span className="block truncate text-sm text-muted">{outlet.city ?? "City not given"}</span>
                  </span>
                  <Badge tone={outlet.status === "active" ? "success" : "neutral"}>{outlet.status === "active" ? "Active" : "Inactive"}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <History restaurant={r} auditLink={can("audit.view")} />
      </div>

      {dialog === "suspend" && <SuspendDialog restaurant={r} onClose={() => setDialog(undefined)} onDone={finish} />}
      {dialog === "activate" && <ActivateDialog restaurant={r} onClose={() => setDialog(undefined)} onDone={finish} />}
    </>
  );
}

export function RestaurantDetailPage() {
  const router = useRouter();
  const wanted = useSearchParams().get("id");
  const id = wanted && /^[0-9a-f-]{36}$/i.test(wanted) ? wanted : null;
  return (
    <NeedsPlatformPermission permission="restaurants.view">
      {id ? (
        <Detail key={id} id={id} />
      ) : (
        <Panel>
          <Failed what="This restaurant" message="The address has no restaurant in it. Open one from the list." onRetry={() => router.push("/platform/restaurants")} />
        </Panel>
      )}
    </NeedsPlatformPermission>
  );
}
