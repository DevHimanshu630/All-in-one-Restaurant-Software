"use client";

import { Pencil, Plus, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { can, readFormError } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { type LiveEvent, useOutletEvents } from "@/lib/live";
import { createTable, type DiningTable, elapsed, getOrderSetup, listTables, type OrderSetup, STATUS_LABELS, updateTable } from "@/lib/orders";
import { NewOrderDialog } from "./new-order";

/** Changes arrive live; this is the fallback for an update lost on a poor network. */
const REFRESH_MS = 30_000;

function TableDialog({ outletId, table, onClose, onSaved }: { outletId: string; table?: DiningTable; onClose: () => void; onSaved: (message: string) => void }) {
  const [name, setName] = useState(table?.name ?? "");
  const [seats, setSeats] = useState(String(table?.seats ?? 4));
  const [area, setArea] = useState(table?.area ?? "");
  const [fields, setFields] = useState<Record<string, string | undefined>>({});
  const [formError, setFormError] = useState<string>();
  const [busy, setBusy] = useState<"save" | "status">();

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problems: typeof fields = {};
    if (name.trim() === "") problems.name = "Enter a name or number.";
    if (!/^[1-9]\d?$/.test(seats.trim())) problems.seats = "Enter a number from 1 to 99.";
    setFields(problems);
    setFormError(undefined);
    if (Object.keys(problems).length > 0) return;
    setBusy("save");
    try {
      const input = { name: name.trim(), seats: Number(seats), area: area.trim() };
      const saved = table ? await updateTable(table.id, input) : await createTable(outletId, input);
      onSaved(table ? `Table ${saved.name} is saved.` : `Table ${saved.name} is added.`);
      onClose();
    } catch (error) {
      const read = readFormError(error);
      setFields(read.fields);
      setFormError(read.message);
    } finally {
      setBusy(undefined);
    }
  }
  async function setStatus(status: "active" | "inactive") {
    if (!table) return;
    setBusy("status");
    setFormError(undefined);
    try {
      await updateTable(table.id, { status });
      onSaved(status === "inactive" ? `Table ${table.name} is taken out of use.` : `Table ${table.name} is in use again.`);
      onClose();
    } catch (error) {
      setFormError(readFormError(error).message ?? "Something went wrong. Please try again.");
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <Dialog open onClose={onClose} title={table ? `Table ${table.name}` : "Add a table"}>
      <form onSubmit={submit} noValidate className="space-y-4">
        {formError && <FormAlert message={formError} />}
        <div className="grid grid-cols-[1fr_7rem] gap-3">
          <TextField label="Name or number" autoFocus autoComplete="off" maxLength={20} placeholder="4" value={name} onChange={(e) => (setName(e.target.value), setFields((f) => ({ ...f, name: undefined })))} error={fields.name} />
          <TextField label="Seats" inputMode="numeric" autoComplete="off" maxLength={2} value={seats} onChange={(e) => (setSeats(e.target.value), setFields((f) => ({ ...f, seats: undefined })))} error={fields.seats} />
        </div>
        <TextField label="Area" optional autoComplete="off" maxLength={30} placeholder="Garden, First floor…" value={area} onChange={(e) => setArea(e.target.value)} error={fields.area} hint="Tables are grouped by area on this screen." />
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-between">
          {table ? (
            <Button variant="ghost" loading={busy === "status"} disabled={busy === "save"} className={table.status === "active" ? "text-danger hover:text-danger" : undefined} onClick={() => void setStatus(table.status === "active" ? "inactive" : "active")}>
              {table.status === "active" ? "Take out of use" : "Put back in use"}
            </Button>
          ) : (
            <span />
          )}
          <Button type="submit" loading={busy === "save"} disabled={busy === "status"}>
            {table ? "Save" : "Add table"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Tables({ outletId, outletName, mayManage }: { outletId: string; outletName: string; mayManage: boolean }) {
  const router = useRouter();
  const [tables, setTables] = useState<DiningTable[]>();
  const [setup, setSetup] = useState<OrderSetup>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<DiningTable | "new">();
  const [starting, setStarting] = useState<DiningTable>();
  const [notice, setNotice] = useState<string>();
  const [, setTick] = useState(0);
  const refresh = useRef<() => void>(undefined);
  const pending = useRef<ReturnType<typeof setTimeout>>(undefined);
  useOutletEvents(
    outletId,
    useCallback((event: LiveEvent) => {
      if (!["hello", "order", "kot", "bill"].includes(event.topic)) return;
      clearTimeout(pending.current);
      pending.current = setTimeout(() => !document.querySelector("dialog[open]") && refresh.current?.(), 150);
    }, []),
  );

  useEffect(() => {
    const controller = new AbortController();
    getOrderSetup(outletId, controller.signal)
      .then(setSetup)
      .catch(() => undefined);
    const load = () =>
      listTables(outletId, controller.signal)
        .then((loaded) => {
          setTables(loaded);
          setTick((n) => n + 1);
        })
        .catch(() => {
          if (!controller.signal.aborted) setFailed(true);
        });
    refresh.current = () => void load();
    void load();
    const timer = setInterval(() => document.visibilityState === "visible" && !document.querySelector("dialog[open]") && void load(), REFRESH_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [outletId, reload]);

  if (failed && !tables) {
    return (
      <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">The tables could not be loaded</p>
        <p className="mt-1 text-sm text-muted">Something went wrong. Please reload the page.</p>
      </div>
    );
  }

  const shown = (tables ?? []).filter((table) => table.status === "active" || mayManage);
  const areas = [...new Set(shown.map((table) => table.area ?? ""))];
  const inUse = shown.filter((table) => table.status === "active");
  const occupied = inUse.filter((table) => table.orders.length > 0).length;
  const dineIn = setup?.orderTypes.includes("dine_in") ?? true;

  return (
    <>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <PageHeader title="Tables" description={tables ? (inUse.length === 0 ? `The tables of ${outletName}.` : `${occupied} of ${inUse.length} tables at ${outletName} have guests. Tap a table to take or open its order.`) : `The tables of ${outletName}.`} />
        {mayManage && (
          <Button size="lg" onClick={() => setEditing("new")}>
            <Plus aria-hidden className="size-4" />
            Add table
          </Button>
        )}
      </div>
      {notice && (
        <div role="status" className="mb-4 rounded-control border border-success/25 bg-success-soft px-4 py-3 text-sm text-ink">
          {notice}
        </div>
      )}
      {!dineIn && <p className="mb-4 rounded-control border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-ink">This outlet does not take dine-in orders. Turn dine-in on in the outlet&rsquo;s settings to use tables.</p>}
      {!tables ? (
        <Spinner label="Loading" />
      ) : shown.length === 0 ? (
        <div className="rounded-card border border-line bg-surface p-10 text-center">
          <p className="font-medium text-ink">No tables yet</p>
          <p className="mt-1 text-sm text-muted">{mayManage ? "Add the tables of this outlet, so orders can be taken at them." : "A manager or the owner can add the tables of this outlet."}</p>
        </div>
      ) : (
        <div className="space-y-6">
          {areas.map((area) => (
            <section key={area} aria-label={area || "Tables"}>
              {(areas.length > 1 || area !== "") && <h2 className="mb-2.5 text-sm font-semibold uppercase tracking-wide text-muted">{area || "Other tables"}</h2>}
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {shown
                  .filter((table) => (table.area ?? "") === area)
                  .map((table) => {
                    const order = table.orders[0];
                    const off = table.status === "inactive";
                    return (
                      <li key={table.id} className="relative">
                        <button
                          type="button"
                          disabled={off || (!order && !dineIn)}
                          aria-label={`Table ${table.name}, ${off ? "not in use" : order ? `occupied, order #${order.number}` : "free"}`}
                          onClick={() => (order ? router.push(`/orders/order?id=${order.id}`) : setStarting(table))}
                          className={cn(
                            "flex h-32 w-full flex-col justify-between rounded-card border p-3.5 text-left focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand",
                            off ? "cursor-not-allowed border-line bg-canvas opacity-60" : order ? "border-warning/50 bg-warning-soft/60 hover:border-warning" : "border-line bg-surface hover:border-brand/60 hover:bg-brand-soft/40",
                          )}
                        >
                          <span className="flex items-start justify-between gap-2">
                            <span className="truncate text-lg font-semibold text-ink">{table.name}</span>
                            <span className="flex shrink-0 items-center gap-1 text-xs text-muted">
                              <Users aria-hidden className="size-3.5" />
                              {table.seats}
                            </span>
                          </span>
                          {off ? (
                            <span className="text-sm text-muted">Not in use</span>
                          ) : order ? (
                            <span className="text-sm text-ink">
                              <span className="block font-medium">
                                Order #{order.number}
                                {table.orders.length > 1 ? ` + ${table.orders.length - 1} more` : ""}
                              </span>
                              <span className="block text-muted">
                                {STATUS_LABELS[order.status]} · {elapsed(order.createdAt)}
                              </span>
                            </span>
                          ) : (
                            <span className="text-sm font-medium text-success">Free</span>
                          )}
                        </button>
                        {mayManage && (
                          <button type="button" aria-label={`Table ${table.name}: change`} onClick={() => setEditing(table)} className="absolute bottom-2 right-2 flex size-8 items-center justify-center rounded-control text-muted hover:bg-surface hover:text-ink focus-visible:outline-2 focus-visible:outline-brand">
                            <Pencil aria-hidden className="size-3.5" />
                          </button>
                        )}
                      </li>
                    );
                  })}
              </ul>
            </section>
          ))}
        </div>
      )}
      {editing && (
        <TableDialog
          outletId={outletId}
          table={editing === "new" ? undefined : editing}
          onClose={() => setEditing(undefined)}
          onSaved={(message) => {
            setNotice(message);
            setReload((n) => n + 1);
          }}
        />
      )}
      {starting && setup && <NewOrderDialog outletId={outletId} setup={{ ...setup, orderTypes: ["dine_in"] }} tableId={starting.id} onClose={() => setStarting(undefined)} />}
    </>
  );
}

function TablesForOutlet() {
  const { outlet, session } = useSession();
  return (
    <div className="mx-auto max-w-6xl">
      {outlet ? (
        <Tables key={outlet.id} outletId={outlet.id} outletName={outlet.name} mayManage={can(session, "restaurant.manage")} />
      ) : (
        <div className="rounded-card border border-line bg-surface p-8 text-center">
          <p className="font-medium text-ink">You are not assigned to an outlet</p>
          <p className="mt-1 text-sm text-muted">Ask your manager or the owner to assign you to one.</p>
        </div>
      )}
    </div>
  );
}

export function TablesPage() {
  return (
    <RequirePermission permission="orders.manage">
      <TablesForOutlet />
    </RequirePermission>
  );
}
