"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { TextField } from "@/components/ui/text-field";
import { readFormError } from "@/lib/auth";
import { cn } from "@/lib/cn";
import type { Channel } from "@/lib/menu";
import { createOrder, type Customer, type DiningTable, listTables, type OrderSetup, saveCustomer, searchCustomers } from "@/lib/orders";
import { CHANNEL_LABELS } from "@/lib/outlet-menu";

const HINTS: Record<Channel, string> = { dine_in: "Guests eat here, at a table.", takeaway: "The guest collects the food.", delivery: "You deliver to the guest's address." };

/** Finds a saved customer by mobile number or name while the cashier types. */
export function CustomerSearch({ query, onPick }: { query: string; onPick: (customer: Customer) => void }) {
  const [found, setFound] = useState<Customer[]>([]);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 3) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchCustomers(q, controller.signal)
        .then(setFound)
        .catch(() => undefined);
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);
  const shown = query.trim().length < 3 ? [] : found;
  if (shown.length === 0) return null;
  return (
    <ul aria-label="Saved customers" className="divide-y divide-line rounded-control border border-line">
      {shown.slice(0, 4).map((customer) => (
        <li key={customer.id}>
          <button type="button" onClick={() => onPick(customer)} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand">
            <span className="min-w-0 truncate font-medium text-ink">{customer.name}</span>
            <span className="shrink-0 tabular-nums text-muted">{customer.phone}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Starts an order: the kind, then what that kind needs (a table, or who it is for). */
export function NewOrderDialog({ outletId, setup, tableId, onClose }: { outletId: string; setup: OrderSetup; /** Start a dine-in order at this table. */ tableId?: string; onClose: () => void }) {
  const router = useRouter();
  const [type, setType] = useState<Channel>(tableId ? "dine_in" : (setup.orderTypes[0] ?? "dine_in"));
  const [tables, setTables] = useState<DiningTable[]>();
  const [table, setTable] = useState<string | undefined>(tableId);
  const [guests, setGuests] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [customerId, setCustomerId] = useState<string>();
  const [address, setAddress] = useState("");
  const [landmark, setLandmark] = useState("");
  const [fields, setFields] = useState<Record<string, string | undefined>>({});
  const [formError, setFormError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    listTables(outletId, controller.signal)
      .then((all) => setTables(all.filter((t) => t.status === "active")))
      .catch(() => setTables([]));
    return () => controller.abort();
  }, [outletId]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problems: typeof fields = {};
    if (guests.trim() !== "" && !/^[1-9]\d{0,2}$/.test(guests.trim())) problems.guests = "Enter a whole number from 1.";
    if (phone.trim() !== "" && !/^[6-9]\d{9}$/.test(phone.trim())) problems.customerPhone = "Enter a 10-digit mobile number.";
    if (type === "delivery") {
      if (name.trim() === "") problems.customerName = "Enter the customer's name.";
      if (phone.trim() === "") problems.customerPhone = "Enter the customer's mobile number.";
      if (address.trim() === "") problems.deliveryAddress = "Enter the delivery address.";
    }
    setFields(problems);
    setFormError(undefined);
    if (Object.keys(problems).length > 0) return;
    setBusy(true);
    try {
      // A new name with a mobile number is remembered, so the guest is found next time.
      let linked = customerId;
      if (!linked && type !== "dine_in" && name.trim().length >= 2 && phone.trim() !== "") {
        linked = (await saveCustomer({ name: name.trim(), phone: phone.trim(), address: type === "delivery" ? address.trim() : undefined })).id;
      }
      const order = await createOrder(outletId, {
        orderType: type,
        ...(type === "dine_in" ? { tableId: table ?? null, guests: guests.trim() === "" ? null : Number(guests) } : {}),
        ...(type !== "dine_in" || name.trim() !== "" || phone.trim() !== "" ? { customerId: linked ?? null, customerName: name.trim(), customerPhone: phone.trim() } : {}),
        ...(type === "delivery" ? { deliveryAddress: address.trim(), deliveryNotes: landmark.trim() } : {}),
      });
      router.push(`/orders/order?id=${order.id}`);
    } catch (error) {
      const read = readFormError(error);
      setFields(read.fields);
      setFormError(read.message ?? read.fields.orderType ?? read.fields.tableId);
      setBusy(false);
    }
  }

  const person = (
    <>
      <TextField
        label="Mobile number"
        optional={type !== "delivery"}
        prefix="+91"
        inputMode="numeric"
        autoComplete="off"
        maxLength={10}
        value={phone}
        onChange={(e) => (setPhone(e.target.value), setCustomerId(undefined), setFields((f) => ({ ...f, customerPhone: undefined })))}
        error={fields.customerPhone}
      />
      <CustomerSearch
        query={customerId ? "" : phone.length >= 3 ? phone : name}
        onPick={(customer) => {
          setCustomerId(customer.id);
          setName(customer.name);
          setPhone(customer.phone);
          if (customer.address && address === "") setAddress(customer.address);
          setFields({});
        }}
      />
      <TextField label="Name" optional={type !== "delivery"} autoComplete="off" maxLength={80} value={name} onChange={(e) => (setName(e.target.value), setFields((f) => ({ ...f, customerName: undefined })))} error={fields.customerName} />
    </>
  );

  return (
    <Dialog open onClose={onClose} title="New order">
      <form onSubmit={submit} noValidate className="space-y-4">
        {formError && <FormAlert message={formError} />}
        {setup.orderTypes.length > 1 && (
          <div>
            <div role="radiogroup" aria-label="Kind of order" className="grid gap-1 rounded-control bg-canvas p-1" style={{ gridTemplateColumns: `repeat(${setup.orderTypes.length}, minmax(0, 1fr))` }}>
              {setup.orderTypes.map((option) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={type === option}
                  onClick={() => (setType(option), setFields({}))}
                  className={cn("h-10 rounded-[0.4rem] text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand", type === option ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")}
                >
                  {CHANNEL_LABELS[option]}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-sm text-muted">{HINTS[type]}</p>
          </div>
        )}

        {type === "dine_in" && (
          <>
            <div>
              <p className="mb-1.5 text-sm font-medium text-ink">Table</p>
              {!tables ? (
                <p className="text-sm text-muted">Loading the tables…</p>
              ) : tables.length === 0 ? (
                <p className="rounded-control bg-canvas px-3 py-2.5 text-sm text-muted">No tables are set up yet. The order can be taken without one; a manager can add tables on the Tables screen.</p>
              ) : (
                <div role="radiogroup" aria-label="Table" className="grid max-h-44 grid-cols-4 gap-2 overflow-y-auto sm:grid-cols-5">
                  {tables.map((option) => {
                    const busyTable = option.orders.length > 0;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={table === option.id}
                        aria-label={`Table ${option.name}${busyTable ? ", occupied" : ", free"}`}
                        onClick={() => setTable(table === option.id ? undefined : option.id)}
                        className={cn(
                          "flex h-14 flex-col items-center justify-center rounded-control border text-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand",
                          table === option.id ? "border-brand bg-brand-soft font-semibold text-brand-strong" : busyTable ? "border-warning/40 bg-warning-soft/50 text-ink" : "border-line bg-surface text-ink hover:bg-canvas",
                        )}
                      >
                        <span className="max-w-full truncate px-1 font-medium">{option.name}</span>
                        <span className="text-[11px] text-muted">{busyTable ? "Occupied" : `${option.seats} seats`}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              {table && tables?.find((t) => t.id === table)?.orders.length ? <p className="mt-1.5 text-sm text-warning">This table already has an order. A second, separate order will be started at it.</p> : null}
            </div>
            <TextField label="Guests" optional inputMode="numeric" autoComplete="off" maxLength={3} className="w-32" value={guests} onChange={(e) => (setGuests(e.target.value), setFields((f) => ({ ...f, guests: undefined })))} error={fields.guests} />
          </>
        )}
        {type !== "dine_in" && person}
        {type === "delivery" && (
          <>
            <TextField label="Delivery address" autoComplete="off" maxLength={300} value={address} onChange={(e) => (setAddress(e.target.value), setFields((f) => ({ ...f, deliveryAddress: undefined })))} error={fields.deliveryAddress} />
            <TextField label="Landmark or instructions" optional autoComplete="off" maxLength={200} value={landmark} onChange={(e) => setLandmark(e.target.value)} />
          </>
        )}
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="lg" loading={busy}>
            Start the order
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
