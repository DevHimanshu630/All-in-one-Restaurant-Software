"use client";

import { ListPlus, Plus } from "lucide-react";
import Link from "next/link";
import { type FormEvent, type ReactNode, useState } from "react";
import { type DraftLine, emptyLine, type LineProblems, LinesEditor, readLines, serverLineProblems, withoutProblems } from "@/components/inventory/lines";
import { Empty, Loaded, Notice, Pager, Quantity, Table, td, tdRight, th, thRight, useLoad } from "@/components/inventory/shared";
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
import { dateText, defaultUnit, enteredText, getItem, plainNumber } from "@/lib/inventory";
import { approveRequest, convertRequest, createRequest, getRequest, getSuggestions, listActiveSuppliers, listRequests, type PurchaseRequest, REQUEST_LABELS, REQUEST_TONES, type RequestStatus, rejectRequest, submitRequest, unitOf, updateRequest } from "@/lib/purchasing";
import { PurchasingPage } from "./section";

const STATUSES = Object.keys(REQUEST_LABELS) as RequestStatus[];

/** The lines of a saved request as the form edits them. */
async function draftLines(request: PurchaseRequest): Promise<DraftLine[]> {
  const lines = await Promise.all(
    (request.lines ?? []).map(async (line) => {
      const item = await getItem(line.itemId);
      return { ...emptyLine(), item, quantity: String(line.enteredQuantity), unit: unitOf(item, line.enteredUnit) ?? defaultUnit(item) };
    }),
  );
  return lines.length > 0 ? lines : [emptyLine()];
}

// --- New request, or changing one ---------------------------------------------------

function RequestForm({ outletId, outletName, request, initialLines, onSaved, onClose }: { outletId: string; outletName: string; request?: PurchaseRequest; initialLines?: DraftLine[]; onSaved: (request: PurchaseRequest) => void; onClose: () => void }) {
  const [neededOn, setNeededOn] = useState(request?.neededOn ?? "");
  const [note, setNote] = useState(request?.note ?? "");
  const [lines, setLines] = useState<DraftLine[]>(() => initialLines ?? [emptyLine()]);
  const [problems, setProblems] = useState<LineProblems>({});
  const [fields, setFields] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [info, setInfo] = useState<string>();
  const [busy, setBusy] = useState<"draft" | "submit" | "low">();

  const addLow = async () => {
    setBusy("low");
    setMessage(undefined);
    setInfo(undefined);
    try {
      const suggestions = await getSuggestions(outletId);
      const have = new Set(lines.flatMap((line) => (line.item ? [line.item.id] : [])));
      const fresh = suggestions.filter((suggestion) => !have.has(suggestion.itemId));
      if (fresh.length === 0) {
        setInfo(suggestions.length === 0 ? "Nothing is at or below its minimum level right now." : "Every item that is low is already on the request.");
        return;
      }
      const added = await Promise.all(
        fresh.map(async (suggestion) => {
          const item = await getItem(suggestion.itemId);
          return { ...emptyLine(), item, quantity: String(suggestion.quantity), unit: unitOf(item, suggestion.unit) ?? defaultUnit(item) };
        }),
      );
      // Rows nobody has filled in make way for the ones being added.
      setLines([...lines.filter((line) => line.item || line.quantity.trim() !== ""), ...added]);
      setInfo(`${added.length} item${added.length === 1 ? " that is low was" : "s that are low were"} added. Check the quantities.`);
    } catch (caught) {
      setMessage(readFormError(caught).message ?? "The low items could not be loaded.");
    } finally {
      setBusy(undefined);
    }
  };

  const save = async (submit: boolean) => {
    const { problems: found, ready } = readLines(lines, { price: "none", batches: false });
    const own: Record<string, string> = {};
    if (neededOn && neededOn < istDate()) own.neededOn = "Choose today or a later date.";
    setProblems(found);
    setFields(own);
    setInfo(undefined);
    setMessage(Object.keys(found).length === 0 && ready.length === 0 ? "Add at least one item." : undefined);
    if (Object.keys(found).length > 0 || Object.keys(own).length > 0 || ready.length === 0) return;
    const input = { neededOn: neededOn || null, note: note.trim() || null, submit, lines: ready.map(({ line, item, quantity }) => ({ itemId: item.id, quantity, unit: line.unit })) };
    setBusy(submit ? "submit" : "draft");
    try {
      onSaved(request ? await updateRequest(request.id, input) : await createRequest(outletId, input));
    } catch (caught) {
      const read = readFormError(caught);
      const onLines = serverLineProblems(
        read.fields,
        ready.map((entry) => entry.line),
      );
      setProblems(onLines);
      setFields(read.fields);
      setMessage(read.message ?? (Object.keys(onLines).length === 0 && !read.fields.neededOn ? Object.values(read.fields)[0] : undefined));
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <Dialog
      open
      size="xl"
      onClose={onClose}
      title={request ? `Change request ${request.number}` : "Ask for items to be bought"}
      description={`For ${outletName}. A request changes no stock: a manager decides, and it becomes a purchase order.`}
      footer={
        <>
          <Button variant="secondary" size="lg" className="sm:mr-auto" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="secondary" size="lg" loading={busy === "draft"} disabled={busy !== undefined && busy !== "draft"} onClick={() => void save(false)}>
            Save draft
          </Button>
          <Button size="lg" type="submit" form="request-form" loading={busy === "submit"} disabled={busy !== undefined && busy !== "submit"}>
            Send for approval
          </Button>
        </>
      }
    >
      <form
        id="request-form"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void save(true);
        }}
        noValidate
        className="space-y-4 pb-1"
      >
        {message && <FormAlert message={message} />}
        {info && (
          <p role="status" className="rounded-control border border-line bg-canvas/60 p-3 text-sm text-ink">
            {info}
          </p>
        )}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <TextField
            label="Needed by"
            optional
            type="date"
            min={istDate()}
            value={neededOn}
            onChange={(event) => {
              setNeededOn(event.target.value);
              setFields((old) => ({ ...old, neededOn: "" }));
            }}
            error={fields.neededOn || undefined}
            className="sm:w-56"
          />
          <Button variant="secondary" size="lg" loading={busy === "low"} disabled={busy !== undefined && busy !== "low"} onClick={() => void addLow()}>
            <ListPlus aria-hidden className="size-4" />
            Add items that are low
          </Button>
        </div>
        <LinesEditor lines={lines} onChange={setLines} onTouch={(key, names) => (setProblems((old) => withoutProblems(old, key, names)), setMessage(undefined))} problems={problems} price="none" batches={false} />
        <TextField label="Note" optional value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} placeholder="For example: for the weekend party order" />
      </form>
    </Dialog>
  );
}

// --- One request -------------------------------------------------------------------

type Mode = "view" | "reject" | "convert";

function RequestDetail({ requestId, outletId, outletName, onChanged, onClose }: { requestId: string; outletId: string; outletName: string; onChanged: (notice?: ReactNode) => void; onClose: () => void }) {
  const { session } = useSession();
  const manages = can(session, "purchasing.manage");
  const detail = useLoad(`request:${requestId}`, (signal) => getRequest(requestId, signal));
  const [mode, setMode] = useState<Mode>("view");
  const [editing, setEditing] = useState<DraftLine[]>();
  const [note, setNote] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [fieldError, setFieldError] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const suppliers = useLoad(mode === "convert" ? "request-suppliers" : "request-suppliers:idle", (signal) => (mode === "convert" ? listActiveSuppliers(signal) : Promise.resolve(undefined)));
  const request = detail.data;
  const mine = request?.createdById === session.user.id;

  const run = async (name: string, work: () => Promise<PurchaseRequest>, done: (request: PurchaseRequest) => ReactNode) => {
    setBusy(name);
    setError(undefined);
    setFieldError(undefined);
    try {
      const result = await work();
      onChanged(done(result));
    } catch (caught) {
      const read = readFormError(caught);
      const first = Object.values(read.fields)[0];
      if (mode !== "view" && first) setFieldError(first);
      else setError(read.message ?? first ?? "This could not be done.");
    } finally {
      setBusy(undefined);
    }
  };

  if (editing && request) {
    return (
      <RequestForm
        outletId={outletId}
        outletName={outletName}
        request={request}
        initialLines={editing}
        onClose={() => setEditing(undefined)}
        onSaved={(saved) => onChanged(saved.status === "submitted" ? `Request ${saved.number} sent for approval.` : `Request ${saved.number} saved as a draft.`)}
      />
    );
  }

  const startEdit = async () => {
    if (!request) return;
    setBusy("edit");
    setError(undefined);
    try {
      setEditing(await draftLines(request));
    } catch {
      setError("The request could not be opened for changes. Please try again.");
    } finally {
      setBusy(undefined);
    }
  };

  const footer = () => {
    if (!request) return <Button size="lg" onClick={onClose}>Close</Button>;
    if (mode === "reject") {
      return (
        <>
          <Button variant="secondary" size="lg" onClick={() => setMode("view")}>
            Back
          </Button>
          <Button
            size="lg"
            className="bg-danger hover:bg-danger/90"
            loading={busy === "reject"}
            onClick={() => {
              if (note.trim().length < 3) return setFieldError("Say why it is rejected.");
              void run("reject", () => rejectRequest(request.id, note.trim()), (done) => `Request ${done.number} rejected. ${done.createdBy ?? "Its maker"} can change it and send it again.`);
            }}
          >
            Reject the request
          </Button>
        </>
      );
    }
    if (mode === "convert") {
      return (
        <>
          <Button variant="secondary" size="lg" onClick={() => setMode("view")}>
            Back
          </Button>
          <Button
            size="lg"
            loading={busy === "convert"}
            onClick={() => {
              if (!supplierId) return setFieldError("Choose a supplier.");
              void run("convert", () => convertRequest(request.id, supplierId), (done) => (
                <>
                  Purchase order {done.purchaseOrderNumber} was made from request {done.number} as a draft.{" "}
                  <Link href={`/purchasing?open=${done.purchaseOrderId}`} className="font-medium text-brand-strong underline underline-offset-2">
                    Open the order
                  </Link>{" "}
                  to set the prices and send it for approval.
                </>
              ));
            }}
          >
            Make purchase order
          </Button>
        </>
      );
    }
    const editable = mine && (request.status === "draft" || request.status === "rejected");
    return (
      <>
        <Button variant="secondary" size="lg" className="sm:mr-auto" onClick={onClose}>
          Close
        </Button>
        {editable && (
          <Button variant="secondary" size="lg" loading={busy === "edit"} onClick={() => void startEdit()}>
            Change
          </Button>
        )}
        {mine && request.status === "draft" && (
          <Button size="lg" loading={busy === "submit"} onClick={() => void run("submit", () => submitRequest(request.id), (done) => `Request ${done.number} sent for approval.`)}>
            Send for approval
          </Button>
        )}
        {manages && request.status === "submitted" && (
          <>
            <Button variant="secondary" size="lg" className="text-danger" onClick={() => (setMode("reject"), setNote(""), setFieldError(undefined))}>
              Reject
            </Button>
            <Button size="lg" loading={busy === "approve"} onClick={() => void run("approve", () => approveRequest(request.id), (done) => `Request ${done.number} approved. Make a purchase order from it when you are ready.`)}>
              Approve
            </Button>
          </>
        )}
        {manages && request.status === "approved" && (
          <Button size="lg" onClick={() => (setMode("convert"), setFieldError(undefined))}>
            Make purchase order
          </Button>
        )}
      </>
    );
  };

  return (
    <Dialog open size="lg" onClose={onClose} title={request ? `Request ${request.number}` : "Purchase request"} description={request ? `Asked by ${request.createdBy ?? "someone"} on ${whenText(request.createdAt)}${request.neededOn ? ` · needed by ${dateText(request.neededOn)}` : ""}` : undefined} footer={footer()}>
      <Loaded state={detail} what="The request">
        {(loaded) => (
          <div className="space-y-4 pb-1">
            {error && <FormAlert message={error} />}
            <p>
              <Badge tone={REQUEST_TONES[loaded.status]}>{REQUEST_LABELS[loaded.status]}</Badge>
            </p>
            {loaded.status === "rejected" && (
              <p className="rounded-control border border-danger/25 bg-danger-soft p-3 text-sm text-ink">
                Rejected by {loaded.decidedBy ?? "a manager"}
                {loaded.decidedAt ? ` on ${whenText(loaded.decidedAt)}` : ""}: {loaded.decisionNote}
              </p>
            )}
            {(loaded.status === "approved" || loaded.status === "converted") && (
              <p className="rounded-control border border-success/25 bg-success-soft p-3 text-sm text-ink">
                Approved by {loaded.decidedBy ?? "a manager"}
                {loaded.decidedAt ? ` on ${whenText(loaded.decidedAt)}` : ""}
                {loaded.decisionNote ? `: ${loaded.decisionNote}` : "."}
                {loaded.purchaseOrderId && (
                  <>
                    {" "}
                    It became{" "}
                    <Link href={`/purchasing?open=${loaded.purchaseOrderId}`} className="font-medium text-brand-strong underline underline-offset-2">
                      purchase order {loaded.purchaseOrderNumber}
                    </Link>
                    .
                  </>
                )}
              </p>
            )}
            {mode === "reject" && <TextField label="Why is it rejected?" value={note} onChange={(event) => (setNote(event.target.value), setFieldError(undefined))} error={fieldError} maxLength={300} autoFocus hint={`${loaded.createdBy ?? "The maker"} sees this, and can change the request and send it again.`} />}
            {mode === "convert" && (
              <Loaded state={{ ...suppliers, data: suppliers.data ?? undefined }} what="The suppliers">
                {(list) =>
                  list.length === 0 ? (
                    <p className="rounded-control border border-warning/30 bg-warning-soft p-3 text-sm text-ink">
                      There is no supplier to order from yet.{" "}
                      <Link href="/purchasing/suppliers" className="font-medium text-brand-strong underline underline-offset-2">
                        Add a supplier
                      </Link>{" "}
                      first.
                    </p>
                  ) : (
                    <SelectField label="Order from" value={supplierId} onChange={(event) => (setSupplierId(event.target.value), setFieldError(undefined))} error={fieldError} hint="A draft order is made with these items, at the last price paid for each. You can change it before it is sent for approval.">
                      <option value="">Choose a supplier</option>
                      {list.map((supplier) => (
                        <option key={supplier.id} value={supplier.id}>
                          {supplier.name} ({supplier.code})
                        </option>
                      ))}
                    </SelectField>
                  )
                }
              </Loaded>
            )}
            <Table
              label="Items asked for"
              head={
                <>
                  <th scope="col" className={th}>
                    Item
                  </th>
                  <th scope="col" className={thRight}>
                    Asked for
                  </th>
                  <th scope="col" className={thRight}>
                    In stock now
                  </th>
                </>
              }
            >
              {(loaded.lines ?? []).map((line) => (
                <tr key={line.id}>
                  <td className={cn(td, "font-medium text-ink")}>
                    {line.itemName}
                    {line.note && <span className="block text-xs font-normal text-muted">{line.note}</span>}
                  </td>
                  <td className={cn(tdRight, "font-medium text-ink")}>{enteredText(line.enteredQuantity, line.enteredUnit)}</td>
                  <td className={tdRight}>
                    <Quantity value={line.inStock} unit={line.baseUnit} className={line.inStock <= 0 ? "text-danger" : "text-ink"} />
                  </td>
                </tr>
              ))}
            </Table>
            {loaded.note && (
              <p className="text-sm text-ink">
                <span className="text-muted">Note: </span>
                {loaded.note}
              </p>
            )}
            {loaded.submittedAt && loaded.status === "submitted" && <p className="text-xs text-muted">Sent for approval on {whenText(loaded.submittedAt)}.</p>}
          </div>
        )}
      </Loaded>
    </Dialog>
  );
}

// --- The list ----------------------------------------------------------------------

function Requests({ outletId, outletName }: { outletId: string; outletName: string }) {
  const { session } = useSession();
  const manages = can(session, "purchasing.manage");
  const asks = can(session, "purchasing.request") || manages;
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string>();
  const [notice, setNotice] = useState<ReactNode>();
  const requests = useLoad(`requests:${outletId}:${status}:${page}`, (signal) => listRequests(outletId, { page, pageSize: 20, status: status || undefined }, signal));

  return (
    <>
      {notice && <Notice onClose={() => setNotice(undefined)}>{notice}</Notice>}
      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <SelectField
          label="Show"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
          className="sm:w-64"
        >
          <option value="">All requests</option>
          {STATUSES.map((value) => (
            <option key={value} value={value}>
              {REQUEST_LABELS[value]}
            </option>
          ))}
        </SelectField>
        {asks && (
          <Button size="lg" onClick={() => setAdding(true)}>
            <Plus aria-hidden className="size-4" />
            New request
          </Button>
        )}
      </div>
      <Loaded state={requests} what="The requests">
        {({ data: rows, meta }) =>
          rows.length === 0 ? (
            <Empty
              title={status ? "No requests found" : manages ? `No requests at ${outletName} yet` : "You have not asked for anything yet"}
              text={status ? "Choose another status." : manages ? "When the kitchen or the store asks for something to be bought, it shows here for your decision." : "Ask for what is running out. A manager decides, and it becomes a purchase order."}
              action={!status && asks ? <Button onClick={() => setAdding(true)}>Make the first request</Button> : undefined}
            />
          ) : (
            <>
              <Table
                label="Purchase requests"
                head={
                  <>
                    <th scope="col" className={th}>
                      Request
                    </th>
                    <th scope="col" className={th}>
                      Needed by
                    </th>
                    <th scope="col" className={thRight}>
                      Items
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
                      <button type="button" onClick={() => setOpen(row.id)} className="font-medium text-brand-strong underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand">
                        Request {row.number}
                      </button>
                      <span className="block text-xs text-muted">
                        {whenText(row.createdAt)}
                        {row.createdBy ? ` · ${row.createdBy}` : ""}
                      </span>
                    </td>
                    <td className={cn(td, "whitespace-nowrap text-ink")}>{row.neededOn ? dateText(row.neededOn) : <span className="text-muted">Not set</span>}</td>
                    <td className={tdRight}>{plainNumber(row.lineCount)}</td>
                    <td className={td}>
                      <Badge tone={REQUEST_TONES[row.status]}>{REQUEST_LABELS[row.status]}</Badge>
                      {row.purchaseOrderNumber && <span className="mt-0.5 block text-xs text-muted">{row.purchaseOrderNumber}</span>}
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
        <RequestForm
          outletId={outletId}
          outletName={outletName}
          onClose={() => setAdding(false)}
          onSaved={(request) => {
            setAdding(false);
            setNotice(request.status === "submitted" ? `Request ${request.number} sent for approval.` : `Request ${request.number} saved as a draft. Send it for approval when it is ready.`);
            setPage(1);
            requests.reload();
          }}
        />
      )}
      {open && (
        <RequestDetail
          requestId={open}
          outletId={outletId}
          outletName={outletName}
          onClose={() => setOpen(undefined)}
          onChanged={(text) => {
            setOpen(undefined);
            if (text) setNotice(text);
            requests.reload();
          }}
        />
      )}
    </>
  );
}

export function RequestsPage() {
  return (
    <PurchasingPage tab="requests" title="Purchase requests" description={(outlet) => (outlet ? `What ${outlet.name} has asked to be bought.` : "What has been asked to be bought.")}>
      {(outlet) => <Requests outletId={outlet.id} outletName={outlet.name} />}
    </PurchasingPage>
  );
}
