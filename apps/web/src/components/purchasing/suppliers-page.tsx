"use client";

import { Mail, Pencil, Phone, Plus, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Empty, Loaded, Notice, Pager, Panel, SearchBox, Table, td, th, useDebounced, useLoad } from "@/components/inventory/shared";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { can, readFormError } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { formatPhone, gstinCheckCharacter, INDIAN_STATES, phoneProblem, pinProblem, stateName } from "@/lib/india";
import { addContact, createSupplier, deleteSupplier, getSupplier, gstinText, listSuppliers, removeContact, type Supplier, type SupplierContact, termsText, updateContact, updateSupplier } from "@/lib/purchasing";
import { checkCard, PurchasingPage } from "./section";

/** A stored phone number without the country code, which the field shows beside it. */
const localPhone = (phone: string | null | undefined) => formatPhone(phone ?? null).replace(/^\+91 /, "");
const blank = (value: string) => (value.trim() === "" ? null : value.trim());

/** What is wrong with a GSTIN as typed, the way the server will see it. */
function gstinProblem(value: string): string | undefined {
  const gstin = value.trim().toUpperCase();
  if (gstin === "") return undefined;
  if (!/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin)) return "A GSTIN has 15 characters, for example 27AAPFU0939F1ZV.";
  if (gstinCheckCharacter(gstin.slice(0, 14)) !== gstin[14]) return "This GSTIN is not valid. Check it for a typing mistake.";
}

// --- Add or edit a supplier --------------------------------------------------------

function SupplierForm({ supplier, onSaved, onClose }: { supplier?: Supplier; onSaved: (supplier: Supplier, created: boolean) => void; onClose: () => void }) {
  const [form, setForm] = useState({
    name: supplier?.name ?? "",
    code: supplier?.code ?? "",
    gstin: supplier?.gstin ?? "",
    pan: supplier?.pan ?? "",
    addressLine1: supplier?.addressLine1 ?? "",
    addressLine2: supplier?.addressLine2 ?? "",
    city: supplier?.city ?? "",
    state: supplier?.state ?? "",
    pinCode: supplier?.pinCode ?? "",
    paymentTermsDays: supplier?.paymentTermsDays === null || supplier?.paymentTermsDays === undefined ? "" : String(supplier.paymentTermsDays),
    note: supplier?.note ?? "",
  });
  const [fields, setFields] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);

  const field = (name: keyof typeof form, upper = false) => ({
    value: form[name],
    error: fields[name],
    onChange: (event: { target: { value: string } }) => {
      setForm((old) => ({ ...old, [name]: upper ? event.target.value.toUpperCase() : event.target.value }));
      setFields((old) => {
        // What is being corrected stops being marked wrong.
        return name in old ? Object.fromEntries(Object.entries(old).filter(([key]) => key !== name)) : old;
      });
    },
  });

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (form.name.trim().length < 2) found.name = "Enter the supplier's name.";
    if (form.code.trim() !== "" && !/^[A-Za-z0-9-]{1,12}$/.test(form.code.trim())) found.code = "Use up to 12 letters, digits or dashes.";
    const gstin = gstinProblem(form.gstin);
    if (gstin) found.gstin = gstin;
    if (form.pan.trim() !== "" && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(form.pan.trim().toUpperCase())) found.pan = "A PAN has 10 characters, for example AAPFU0939F.";
    if (form.pinCode.trim() !== "" && pinProblem(form.pinCode)) found.pinCode = "Enter a 6-digit PIN code.";
    const days = form.paymentTermsDays.trim();
    if (days !== "" && (!/^\d{1,3}$/.test(days) || Number(days) > 365)) found.paymentTermsDays = "Enter 0 to 365 days.";
    setFields(found);
    setMessage(undefined);
    if (Object.keys(found).length > 0) return;
    const input = {
      name: form.name.trim(),
      code: blank(form.code),
      gstin: blank(form.gstin),
      pan: blank(form.pan),
      addressLine1: blank(form.addressLine1),
      addressLine2: blank(form.addressLine2),
      city: blank(form.city),
      state: blank(form.state),
      pinCode: blank(form.pinCode),
      paymentTermsDays: days === "" ? null : Number(days),
      note: blank(form.note),
    };
    setBusy(true);
    try {
      onSaved(supplier ? await updateSupplier(supplier.id, input) : await createSupplier(input), !supplier);
    } catch (caught) {
      const read = readFormError(caught);
      setFields(read.fields);
      setMessage(read.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title={supplier ? `Edit ${supplier.name}` : "Add a supplier"}
      description={supplier ? "Orders already made keep the details they were made with." : "Someone you buy from. Every outlet uses the same list."}
      footer={
        <>
          <Button variant="secondary" size="lg" onClick={onClose}>
            Cancel
          </Button>
          <Button size="lg" type="submit" form="supplier-form" loading={busy}>
            {supplier ? "Save" : "Add supplier"}
          </Button>
        </>
      }
    >
      <form id="supplier-form" onSubmit={(event) => void save(event)} noValidate className="space-y-4 pb-1">
        {message && <FormAlert message={message} />}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
          <TextField label="Name" maxLength={80} placeholder="For example Gupta Traders" autoFocus={!supplier} {...field("name")} />
          <TextField label="Code" optional={!supplier} maxLength={12} hint={supplier ? undefined : "Left empty, one is given."} {...field("code", true)} />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label="GSTIN" optional maxLength={15} hint="Leave empty for an unregistered supplier." {...field("gstin", true)} />
          <TextField label="PAN" optional maxLength={10} {...field("pan", true)} />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label="Address" optional maxLength={200} autoComplete="off" className="sm:col-span-2" {...field("addressLine1")} />
          <TextField label="Address line 2" optional maxLength={200} autoComplete="off" className="sm:col-span-2" {...field("addressLine2")} />
          <TextField label="City" optional maxLength={100} autoComplete="off" {...field("city")} />
          <SelectField label="State" {...field("state")}>
            <option value="">Not set</option>
            {INDIAN_STATES.map((state) => (
              <option key={state.code} value={state.code}>
                {state.name}
              </option>
            ))}
          </SelectField>
          <TextField label="PIN code" optional inputMode="numeric" maxLength={6} autoComplete="off" {...field("pinCode")} />
          <TextField label="Days allowed to pay" optional inputMode="numeric" maxLength={3} hint="0 for payment on delivery." {...field("paymentTermsDays")} />
        </div>
        <TextField label="Note" optional maxLength={300} {...field("note")} />
      </form>
    </Dialog>
  );
}

// --- Contacts ----------------------------------------------------------------------

function ContactForm({ supplier, contact, onSaved, onCancel }: { supplier: Supplier; contact?: SupplierContact; onSaved: (supplier: Supplier) => void; onCancel: () => void }) {
  const [form, setForm] = useState({ name: contact?.name ?? "", role: contact?.role ?? "", phone: localPhone(contact?.phone), whatsapp: localPhone(contact?.whatsapp), email: contact?.email ?? "" });
  const first = supplier.contacts.length === 0;
  const [isPrimary, setIsPrimary] = useState(contact?.isPrimary ?? first);
  const [receivesOrders, setReceivesOrders] = useState(contact?.receivesOrders ?? first);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);

  const field = (name: keyof typeof form) => ({
    value: form[name],
    error: fields[name],
    onChange: (event: { target: { value: string } }) => {
      setForm((old) => ({ ...old, [name]: event.target.value }));
      setFields((old) => {
        // What is being corrected stops being marked wrong.
        return name in old ? Object.fromEntries(Object.entries(old).filter(([key]) => key !== name)) : old;
      });
    },
  });

  const save = async (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const found: Record<string, string> = {};
    if (form.name.trim().length < 2) found.name = "Enter the person's name.";
    if (form.phone.trim() !== "" && phoneProblem(form.phone)) found.phone = "Enter a 10-digit phone number.";
    if (form.whatsapp.trim() !== "" && phoneProblem(form.whatsapp)) found.whatsapp = "Enter a 10-digit phone number.";
    if (form.email.trim() !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) found.email = "Enter a valid email address.";
    setFields(found);
    setMessage(undefined);
    if (Object.keys(found).length > 0) return;
    const input = { name: form.name.trim(), role: blank(form.role), phone: blank(form.phone), whatsapp: blank(form.whatsapp), email: blank(form.email), receivesOrders, ...(contact?.isPrimary && !isPrimary ? {} : { isPrimary }) };
    setBusy(true);
    try {
      onSaved(contact ? await updateContact(supplier.id, contact.id, input) : await addContact(supplier.id, input));
    } catch (caught) {
      const read = readFormError(caught);
      setFields(read.fields);
      setMessage(read.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void save(event)} noValidate aria-label={contact ? `Edit ${contact.name}` : "Add a contact"} className="space-y-3 rounded-control border border-brand/40 bg-brand-soft/30 p-3">
      {message && <FormAlert message={message} />}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField label="Name" maxLength={60} autoFocus {...field("name")} />
        <TextField label="Role" optional maxLength={60} placeholder="For example Orders desk" {...field("role")} />
        <TextField label="Phone" optional prefix="+91" inputMode="tel" maxLength={16} {...field("phone")} />
        <TextField label="WhatsApp" optional prefix="+91" inputMode="tel" maxLength={16} hint="If it is not the phone number." {...field("whatsapp")} />
        <TextField label="Email" optional type="email" inputMode="email" maxLength={120} className="sm:col-span-2" hint="Purchase orders are emailed here." {...field("email")} />
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className={cn(checkCard, contact?.isPrimary && "cursor-not-allowed opacity-70")}>
          <input type="checkbox" checked={isPrimary} disabled={contact?.isPrimary} onChange={(event) => setIsPrimary(event.target.checked)} className="mt-0.5 size-4 accent-[var(--color-brand)]" />
          <span className="text-sm">
            <span className="block font-medium text-ink">Primary contact</span>
            <span className="block text-muted">{contact?.isPrimary ? "To change it, mark another person." : "The person to call first."}</span>
          </span>
        </label>
        <label className={checkCard}>
          <input type="checkbox" checked={receivesOrders} onChange={(event) => setReceivesOrders(event.target.checked)} className="mt-0.5 size-4 accent-[var(--color-brand)]" />
          <span className="text-sm">
            <span className="block font-medium text-ink">Receives purchase orders</span>
            <span className="block text-muted">Orders go to this person.</span>
          </span>
        </label>
      </div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" loading={busy}>
          {contact ? "Save contact" : "Add contact"}
        </Button>
      </div>
    </form>
  );
}

// --- One supplier ------------------------------------------------------------------

function SupplierDetail({ supplierId, onChanged, onGone, onClose }: { supplierId: string; onChanged: () => void; onGone: (text: string) => void; onClose: () => void }) {
  const { session } = useSession();
  const manages = can(session, "purchasing.manage");
  const detail = useLoad(`supplier:${supplierId}`, (signal) => getSupplier(supplierId, signal));
  const [editing, setEditing] = useState(false);
  const [contact, setContact] = useState<SupplierContact | "new">();
  const [removing, setRemoving] = useState<string>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const supplier = detail.data;

  const run = async (work: () => Promise<Supplier | void>, gone?: string) => {
    setBusy(true);
    setError(undefined);
    try {
      const result = await work();
      if (result) detail.set(result);
      setRemoving(undefined);
      setConfirmDelete(false);
      onChanged();
      if (gone) onGone(gone);
    } catch (caught) {
      const read = readFormError(caught);
      setConfirmDelete(false);
      setError(read.message ?? Object.values(read.fields)[0] ?? "This could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  if (editing && supplier) {
    return (
      <SupplierForm
        supplier={supplier}
        onClose={() => setEditing(false)}
        onSaved={(saved) => {
          detail.set(saved);
          setEditing(false);
          onChanged();
        }}
      />
    );
  }

  const address = supplier ? [[supplier.addressLine1, supplier.addressLine2].filter(Boolean).join(", "), [supplier.city, stateName(supplier.state), supplier.pinCode].filter(Boolean).join(", ")].filter((line) => line !== "") : [];

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title={supplier?.name ?? "Supplier"}
      description={supplier ? `Code ${supplier.code}` : undefined}
      footer={
        <>
          {supplier && manages && supplier.documents === 0 && (
            <Button variant="ghost" size="lg" className="text-danger sm:mr-auto" disabled={busy} onClick={() => setConfirmDelete(true)}>
              Delete
            </Button>
          )}
          {supplier && manages && (
            <Button variant="secondary" size="lg" className={supplier.documents > 0 ? "sm:mr-auto" : undefined} disabled={busy} onClick={() => void run(() => updateSupplier(supplier.id, { status: supplier.status === "active" ? "inactive" : "active" }))}>
              {supplier.status === "active" ? "Switch off" : "Switch on"}
            </Button>
          )}
          {supplier && manages && (
            <Button variant="secondary" size="lg" onClick={() => setEditing(true)}>
              <Pencil aria-hidden className="size-4" />
              Edit
            </Button>
          )}
          <Button size="lg" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      <Loaded state={detail} what="The supplier">
        {(loaded) => (
          <div className="space-y-5 pb-1">
            {error && <FormAlert message={error} />}
            {loaded.status === "inactive" && <p className="rounded-control border border-warning/30 bg-warning-soft p-3 text-sm text-ink">Switched off. It stays in history and reports, but cannot be chosen for a new order.</p>}
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-muted">GSTIN</dt>
                <dd className="font-medium text-ink">{gstinText(loaded.gstin)}</dd>
              </div>
              <div>
                <dt className="text-muted">PAN</dt>
                <dd className="font-medium text-ink">{loaded.pan ?? "Not set"}</dd>
              </div>
              <div>
                <dt className="text-muted">Address</dt>
                <dd className="font-medium text-ink">{address.length > 0 ? address.map((line) => <span key={line} className="block">{line}</span>) : "Not set"}</dd>
              </div>
              <div>
                <dt className="text-muted">Payment terms</dt>
                <dd className="font-medium text-ink">{termsText(loaded.paymentTermsDays)}</dd>
              </div>
              {loaded.note && (
                <div className="sm:col-span-2">
                  <dt className="text-muted">Note</dt>
                  <dd className="text-ink">{loaded.note}</dd>
                </div>
              )}
            </dl>

            <section aria-labelledby="supplier-contacts">
              <div className="mb-2 flex items-center justify-between gap-3">
                <h3 id="supplier-contacts" className="text-sm font-semibold text-ink">
                  Contacts
                </h3>
                {manages && contact === undefined && (
                  <Button variant="secondary" size="sm" onClick={() => setContact("new")}>
                    <Plus aria-hidden className="size-4" />
                    Add a contact
                  </Button>
                )}
              </div>
              {loaded.contacts.length === 0 && contact === undefined && <p className="rounded-control border border-dashed border-line p-4 text-center text-sm text-muted">No contact yet. Add the person you call, and where purchase orders should go.</p>}
              <ul className="space-y-2">
                {loaded.contacts.map((person) =>
                  contact !== "new" && contact?.id === person.id ? (
                    <li key={person.id}>
                      <ContactForm
                        supplier={loaded}
                        contact={person}
                        onCancel={() => setContact(undefined)}
                        onSaved={(saved) => {
                          detail.set(saved);
                          setContact(undefined);
                          onChanged();
                        }}
                      />
                    </li>
                  ) : (
                    <li key={person.id} className="rounded-control border border-line p-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-ink">
                            {person.name}
                            {person.isPrimary && <Badge tone="success">Primary</Badge>}
                            {person.receivesOrders && <Badge>Receives orders</Badge>}
                          </p>
                          {person.role && <p className="text-sm text-muted">{person.role}</p>}
                          <p className="mt-1 flex flex-col gap-x-4 gap-y-0.5 text-sm text-ink sm:flex-row sm:flex-wrap">
                            {person.phone && (
                              <a href={`tel:${person.phone}`} className="inline-flex items-center gap-1.5 hover:underline">
                                <Phone aria-hidden className="size-3.5 text-muted" />
                                {formatPhone(person.phone)}
                              </a>
                            )}
                            {person.whatsapp && <span className="text-muted">WhatsApp {formatPhone(person.whatsapp)}</span>}
                            {person.email && (
                              <a href={`mailto:${person.email}`} className="inline-flex min-w-0 items-center gap-1.5 break-all hover:underline">
                                <Mail aria-hidden className="size-3.5 shrink-0 text-muted" />
                                {person.email}
                              </a>
                            )}
                          </p>
                        </div>
                        {manages && removing !== person.id && (
                          <div className="flex shrink-0 gap-1">
                            <Button variant="ghost" className="px-2.5" aria-label={`Edit ${person.name}`} onClick={() => setContact(person)}>
                              <Pencil aria-hidden className="size-4" />
                            </Button>
                            <Button variant="ghost" className="px-2.5" aria-label={`Remove ${person.name}`} onClick={() => setRemoving(person.id)}>
                              <Trash2 aria-hidden className="size-4" />
                            </Button>
                          </div>
                        )}
                      </div>
                      {removing === person.id && (
                        <div className="mt-3 flex flex-col gap-2 border-t border-line pt-3 sm:flex-row sm:items-center sm:justify-between">
                          <p className="text-sm text-ink">Remove {person.name} from this supplier?</p>
                          <div className="flex gap-2">
                            <Button variant="secondary" onClick={() => setRemoving(undefined)}>
                              Keep
                            </Button>
                            <Button className="bg-danger hover:bg-danger/90" loading={busy} onClick={() => void run(() => removeContact(loaded.id, person.id))}>
                              Remove
                            </Button>
                          </div>
                        </div>
                      )}
                    </li>
                  ),
                )}
                {contact === "new" && (
                  <li>
                    <ContactForm
                      supplier={loaded}
                      onCancel={() => setContact(undefined)}
                      onSaved={(saved) => {
                        detail.set(saved);
                        setContact(undefined);
                        onChanged();
                      }}
                    />
                  </li>
                )}
              </ul>
            </section>
            {loaded.documents > 0 && (
              <p className="text-xs text-muted">
                {loaded.documents} purchase record{loaded.documents === 1 ? "" : "s"} with this supplier, so it cannot be deleted. Switch it off to stop using it.
              </p>
            )}
          </div>
        )}
      </Loaded>
      {supplier && (
        <Dialog
          open={confirmDelete}
          onClose={() => setConfirmDelete(false)}
          title={`Delete ${supplier.name}?`}
          description="It has no purchase records, so nothing else is lost. This cannot be undone."
          footer={
            <>
              <Button variant="secondary" size="lg" onClick={() => setConfirmDelete(false)}>
                Keep it
              </Button>
              <Button size="lg" className="bg-danger hover:bg-danger/90" loading={busy} onClick={() => void run(() => deleteSupplier(supplier.id), `${supplier.name} deleted.`)}>
                Delete
              </Button>
            </>
          }
        />
      )}
    </Dialog>
  );
}

// --- The list ----------------------------------------------------------------------

function Suppliers() {
  const { session } = useSession();
  const manages = can(session, "purchasing.manage");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const query = useDebounced(search);
  const suppliers = useLoad(`suppliers:${query}:${status}:${page}`, (signal) => listSuppliers({ page, pageSize: 20, search: query || undefined, status: (status || undefined) as "active" | "inactive" | undefined }, signal));
  const filtered = query !== "" || status !== "";

  return (
    <>
      {notice && <Notice onClose={() => setNotice(undefined)}>{notice}</Notice>}
      <Panel className="mb-4 p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_12rem] md:items-end">
          <SearchBox
            label="Search suppliers"
            placeholder="Name, code, GSTIN or city"
            value={search}
            onChange={(value) => {
              setSearch(value);
              setPage(1);
            }}
          />
          <SelectField
            label="Show"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value="">All suppliers</option>
            <option value="active">In use</option>
            <option value="inactive">Switched off</option>
          </SelectField>
        </div>
      </Panel>
      {manages && (
        <div className="mb-3 flex justify-end">
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden className="size-4" />
            Add a supplier
          </Button>
        </div>
      )}
      <Loaded state={suppliers} what="The suppliers">
        {({ data: rows, meta }) =>
          rows.length === 0 ? (
            <Empty title={filtered ? "No suppliers found" : "No suppliers yet"} text={filtered ? "Check the spelling, or change the filter." : "Add the people you buy from, then purchases and purchase orders can carry their name and GSTIN."} action={!filtered && manages ? <Button onClick={() => setAdding(true)}>Add the first supplier</Button> : undefined} />
          ) : (
            <>
              <Table
                label="Suppliers"
                head={
                  <>
                    <th scope="col" className={th}>
                      Supplier
                    </th>
                    <th scope="col" className={th}>
                      GSTIN
                    </th>
                    <th scope="col" className={th}>
                      City
                    </th>
                    <th scope="col" className={th}>
                      Contact
                    </th>
                    <th scope="col" className={th}>
                      Status
                    </th>
                  </>
                }
              >
                {rows.map((row) => {
                  const person = row.contacts.find((entry) => entry.isPrimary) ?? row.contacts[0];
                  return (
                    <tr key={row.id} className="cursor-pointer hover:bg-canvas/50" onClick={() => setOpen(row.id)}>
                      <td className={td}>
                        <button type="button" onClick={() => setOpen(row.id)} className="text-left font-medium text-brand-strong underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand">
                          {row.name}
                        </button>
                        <span className="block text-xs text-muted">{row.code}</span>
                      </td>
                      <td className={cn(td, "whitespace-nowrap", row.gstin ? "text-ink" : "text-muted")}>{gstinText(row.gstin)}</td>
                      <td className={cn(td, "text-ink")}>{row.city ?? <span className="text-muted">—</span>}</td>
                      <td className={cn(td, "text-ink")}>
                        {person ? (
                          <>
                            {person.name}
                            {person.phone && <span className="block whitespace-nowrap text-xs text-muted">{formatPhone(person.phone)}</span>}
                          </>
                        ) : (
                          <span className="text-muted">None yet</span>
                        )}
                      </td>
                      <td className={td}>
                        <Badge tone={row.status === "active" ? "success" : "neutral"}>{row.status === "active" ? "In use" : "Switched off"}</Badge>
                      </td>
                    </tr>
                  );
                })}
              </Table>
              <Pager meta={meta} shown={rows.length} onPage={setPage} />
            </>
          )
        }
      </Loaded>
      {adding && (
        <SupplierForm
          onClose={() => setAdding(false)}
          onSaved={(supplier) => {
            setAdding(false);
            setNotice(`${supplier.name} added with the code ${supplier.code}. Add a contact so purchase orders can be sent.`);
            suppliers.reload();
            setOpen(supplier.id);
          }}
        />
      )}
      {open && (
        <SupplierDetail
          supplierId={open}
          onClose={() => setOpen(undefined)}
          onChanged={() => suppliers.reload()}
          onGone={(text) => {
            setOpen(undefined);
            setNotice(text);
          }}
        />
      )}
    </>
  );
}

export function SuppliersPage() {
  return (
    <PurchasingPage tab="suppliers" title="Suppliers" description="The people the restaurant buys from. Every outlet uses the same list." needsOutlet={false}>
      {() => <Suppliers />}
    </PurchasingPage>
  );
}
