"use client";

import { ArrowRight, Plus, Truck } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { can, readFormError } from "@/lib/auth";
import { whenText } from "@/lib/cash-register";
import { cn } from "@/lib/cn";
import { baseText, cancelTransfer, createTransfer, dispatchTransfer, enteredText, getTransfer, listTransferOutlets, listTransfers, parseQuantity, receiveTransfer, type Transfer, TRANSFER_LABELS, TRANSFER_TONES } from "@/lib/inventory";
import { formatInr } from "@/lib/money";
import { type DraftLine, emptyLine, type LineProblems, LinesEditor, withoutProblems, readLines, serverLineProblems } from "./lines";
import { Empty, InventoryPage, Loaded, Notice, Pager, Panel, Table, td, tdRight, th, thRight, useLoad } from "./shared";

function TransferForm({ outletId, outletName, onSaved, onClose }: { outletId: string; outletName: string; onSaved: (transfer: Transfer) => void; onClose: () => void }) {
  const outlets = useLoad("transfer-outlets", listTransferOutlets);
  const [toOutletId, setToOutletId] = useState("");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<DraftLine[]>(() => [emptyLine()]);
  const [problems, setProblems] = useState<LineProblems>({});
  const [fields, setFields] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState<"draft" | "send">();
  const others = (outlets.data ?? []).filter((outlet) => outlet.id !== outletId);

  const save = async (dispatch: boolean) => {
    const { problems: found, ready } = readLines(lines, { price: "none", batches: false });
    const own: Record<string, string> = {};
    if (!toOutletId) own.toOutletId = "Choose the outlet to send to.";
    setProblems(found);
    setFields(own);
    setMessage(Object.keys(found).length === 0 && ready.length === 0 ? "Add at least one item." : undefined);
    if (Object.keys(found).length > 0 || Object.keys(own).length > 0 || ready.length === 0) return;
    setBusy(dispatch ? "send" : "draft");
    try {
      onSaved(await createTransfer({ fromOutletId: outletId, toOutletId, note: note.trim() || undefined, dispatch, lines: ready.map(({ line, item, quantity }) => ({ itemId: item.id, quantity, unit: line.unit })) }));
    } catch (caught) {
      const read = readFormError(caught);
      const onLines = serverLineProblems(
        read.fields,
        ready.map((entry) => entry.line),
      );
      setProblems(onLines);
      setFields(read.fields);
      setMessage(read.message ?? (Object.keys(onLines).length === 0 && !read.fields.toOutletId ? Object.values(read.fields)[0] : undefined));
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <Dialog
      open
      size="xl"
      onClose={onClose}
      title="Send stock to another outlet"
      description={`From ${outletName}. The stock leaves here when you send it, and reaches the other outlet when they confirm what arrived.`}
      footer={
        <>
          <Button variant="secondary" size="lg" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="secondary" size="lg" loading={busy === "draft"} disabled={busy === "send"} onClick={() => void save(false)}>
            Save as draft
          </Button>
          <Button size="lg" type="submit" form="transfer-form" loading={busy === "send"} disabled={busy === "draft"}>
            Send now
          </Button>
        </>
      }
    >
      <form
        id="transfer-form"
        noValidate
        className="space-y-4 pb-1"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void save(true);
        }}
      >
        {message && <FormAlert message={message} />}
        {outlets.data && others.length === 0 ? (
          <FormAlert message="This restaurant has no other open outlet to send stock to." />
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <SelectField label="Send to" value={toOutletId} onChange={(event) => setToOutletId(event.target.value)} error={fields.toOutletId}>
              <option value="">Choose an outlet</option>
              {others.map((outlet) => (
                <option key={outlet.id} value={outlet.id}>
                  {outlet.name}
                </option>
              ))}
            </SelectField>
            <TextField label="Note" optional value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} placeholder="For example Weekly supply" />
          </div>
        )}
        <LinesEditor lines={lines} onChange={setLines} onTouch={(key, names) => setProblems((old) => withoutProblems(old, key, names))} problems={problems} price="none" batches={false} />
        <p className="text-sm text-muted">For items tracked by batch, the batch that expires first is sent. Expired stock is not sent.</p>
      </form>
    </Dialog>
  );
}

function TransferDetail({ transferId, onChanged, onClose }: { transferId: string; onChanged: (text: string) => void; onClose: () => void }) {
  const loaded = useLoad(`transfer:${transferId}`, (signal) => getTransfer(transferId, signal));
  const [mode, setMode] = useState<"view" | "receive" | "cancel">("view");
  const [received, setReceived] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const transfer = loaded.data;

  const startReceiving = () => {
    setReceived(Object.fromEntries((transfer?.lines ?? []).map((line) => [line.itemId, String(line.enteredQuantity)])));
    setErrors({});
    setMessage(undefined);
    setMode("receive");
  };
  const run = async (work: () => Promise<Transfer>, done: (transfer: Transfer) => string) => {
    setBusy(true);
    setMessage(undefined);
    try {
      onChanged(done(await work()));
    } catch (caught) {
      const read = readFormError(caught);
      setMessage(read.message ?? Object.values(read.fields)[0] ?? "This could not be done. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  const confirmReceive = () => {
    if (!transfer) return;
    const problems: Record<string, string> = {};
    const lines = (transfer.lines ?? []).map((line) => {
      const amount = parseQuantity(received[line.itemId] ?? "");
      if (amount === undefined) problems[line.itemId] = "Enter what arrived. Enter 0 if none did.";
      else if (amount > line.enteredQuantity) problems[line.itemId] = `Only ${enteredText(line.enteredQuantity, line.enteredUnit)} was sent.`;
      return { itemId: line.itemId, receivedQuantity: amount ?? 0 };
    });
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;
    void run(
      () => receiveTransfer(transferId, lines),
      (done) => {
        const short = (done.lines ?? []).filter((line) => (line.shortQuantity ?? 0) > 0).length;
        return `Transfer ${done.number} received at ${done.to.name}.${short > 0 ? ` ${short} item${short === 1 ? " was" : "s were"} short; the missing quantity was recorded as wastage.` : ""}`;
      },
    );
  };
  const confirmCancel = () => {
    if (reason.trim().length < 3) return setErrors({ reason: "Enter a reason." });
    void run(
      () => cancelTransfer(transferId, reason.trim()),
      (done) => `Transfer ${done.number} cancelled.${done.dispatchedAt ? ` The stock is back at ${done.from.name}.` : ""}`,
    );
  };

  const steps = transfer
    ? [
        { label: "Created", at: transfer.createdAt, by: transfer.createdBy },
        ...(transfer.dispatchedAt ? [{ label: "Sent", at: transfer.dispatchedAt, by: transfer.dispatchedBy }] : []),
        ...(transfer.receivedAt ? [{ label: "Received", at: transfer.receivedAt, by: transfer.receivedBy }] : []),
        ...(transfer.cancelledAt ? [{ label: `Cancelled: ${transfer.cancelReason ?? ""}`, at: transfer.cancelledAt, by: transfer.cancelledBy }] : []),
      ]
    : [];

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title={transfer ? `Transfer ${transfer.number}` : "Transfer"}
      description={transfer ? `${transfer.from.name} to ${transfer.to.name}` : undefined}
      footer={
        mode === "receive" ? (
          <>
            <Button variant="secondary" size="lg" onClick={() => setMode("view")}>
              Go back
            </Button>
            <Button size="lg" loading={busy} onClick={confirmReceive}>
              Confirm what arrived
            </Button>
          </>
        ) : mode === "cancel" ? (
          <>
            <Button variant="secondary" size="lg" onClick={() => setMode("view")}>
              Keep the transfer
            </Button>
            <Button size="lg" className="bg-danger hover:bg-danger/90" loading={busy} onClick={confirmCancel}>
              Cancel the transfer
            </Button>
          </>
        ) : (
          <>
            {transfer?.canCancel && (
              <Button variant="ghost" size="lg" className="text-danger sm:mr-auto" onClick={() => setMode("cancel")}>
                Cancel transfer
              </Button>
            )}
            <Button variant="secondary" size="lg" onClick={onClose}>
              Close
            </Button>
            {transfer?.canDispatch && (
              <Button size="lg" loading={busy} onClick={() => void run(() => dispatchTransfer(transferId), (done) => `Transfer ${done.number} sent to ${done.to.name}.`)}>
                Send now
              </Button>
            )}
            {transfer?.canReceive && (
              <Button size="lg" onClick={startReceiving}>
                Receive
              </Button>
            )}
          </>
        )
      }
    >
      <Loaded state={loaded} what="The transfer">
        {(data) => (
          <div className="space-y-4 pb-1">
            {message && <FormAlert message={message} />}
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge tone={TRANSFER_TONES[data.status]}>{TRANSFER_LABELS[data.status]}</Badge>
              <span className="font-medium text-ink">{data.from.name}</span>
              <ArrowRight aria-hidden className="size-4 text-muted" />
              <span className="font-medium text-ink">{data.to.name}</span>
              {data.valuePaise !== null && <span className="ml-auto tabular-nums text-muted">Worth {formatInr(data.valuePaise)}</span>}
            </div>
            {mode === "cancel" && <TextField label="Why is it being cancelled?" value={reason} onChange={(event) => setReason(event.target.value)} error={errors.reason} maxLength={200} autoFocus hint={data.status === "dispatched" ? `The stock goes back into ${data.from.name}.` : undefined} />}
            {mode === "receive" && <p className="rounded-control border border-line bg-canvas/50 p-3 text-sm text-ink">Check each item against what arrived. If less arrived than was sent, enter what you received: the missing quantity is recorded as wastage at {data.to.name}.</p>}
            <ul aria-label="Items" className="divide-y divide-line rounded-control border border-line">
              {(data.lines ?? []).map((line) => (
                <li key={line.itemId} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="block font-medium text-ink">{line.itemName}</span>
                    <span className="block text-xs text-muted">
                      Sent {enteredText(line.enteredQuantity, line.enteredUnit)}
                      {line.enteredUnit !== line.baseUnit ? ` (${baseText(line.quantity, line.baseUnit)})` : ""}
                    </span>
                    {errors[line.itemId] && (
                      <span role="alert" className="block text-xs text-danger">
                        {errors[line.itemId]}
                      </span>
                    )}
                  </span>
                  {mode === "receive" ? (
                    <span className="flex items-center gap-2">
                      <input inputMode="decimal" aria-label={`Quantity of ${line.itemName} that arrived, in ${line.enteredUnit}`} aria-invalid={errors[line.itemId] ? true : undefined} value={received[line.itemId] ?? ""} onChange={(event) => setReceived((old) => ({ ...old, [line.itemId]: event.target.value }))} className={cn("h-11 w-24 rounded-control border bg-surface px-3 text-right text-[15px] tabular-nums text-ink focus:outline-2 focus:outline-offset-1", errors[line.itemId] ? "border-danger focus:outline-danger" : "border-line focus:border-brand focus:outline-brand")} />
                      <span className="w-12 text-sm text-muted">{line.enteredUnit}</span>
                    </span>
                  ) : (
                    <span className="shrink-0 text-right tabular-nums">
                      {line.receivedQuantity === null ? (
                        <span className="font-medium text-ink">{baseText(line.quantity, line.baseUnit)}</span>
                      ) : (
                        <>
                          <span className="block font-medium text-ink">Received {baseText(line.receivedQuantity, line.baseUnit)}</span>
                          {(line.shortQuantity ?? 0) > 0 && <span className="block text-xs font-medium text-danger">Short by {baseText(line.shortQuantity ?? 0, line.baseUnit)}</span>}
                        </>
                      )}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {mode === "view" && (
              <ol aria-label="What happened" className="space-y-1.5">
                {steps.map((step) => (
                  <li key={step.label} className="flex justify-between gap-3 text-sm">
                    <span className="font-medium text-ink">{step.label}</span>
                    <span className="shrink-0 text-right text-muted">
                      {whenText(step.at)}
                      {step.by ? ` · ${step.by}` : ""}
                    </span>
                  </li>
                ))}
              </ol>
            )}
            {mode === "view" && data.note && <p className="text-sm text-muted">Note: {data.note}</p>}
          </div>
        )}
      </Loaded>
    </Dialog>
  );
}

function Transfers({ outletId, outletName }: { outletId: string; outletName: string }) {
  const { session } = useSession();
  const manages = can(session, "inventory.manage");
  const [direction, setDirection] = useState<"" | "in" | "out">("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const transfers = useLoad(`transfers:${outletId}:${direction}:${status}:${page}`, (signal) => listTransfers({ page, pageSize: 20, outletId, direction: direction || undefined, status: status || undefined }, signal));
  const arriving = useLoad(`arriving:${outletId}`, (signal) => listTransfers({ page: 1, pageSize: 5, outletId, direction: "in", status: "dispatched" }, signal));
  const reload = () => {
    transfers.reload();
    arriving.reload();
  };
  const waiting = arriving.data?.data ?? [];

  return (
    <>
      {notice && <Notice onClose={() => setNotice(undefined)}>{notice}</Notice>}
      {waiting.length > 0 && (
        <Panel className="mb-4 border-warning/40 bg-warning-soft p-4">
          <p className="flex items-center gap-2 font-medium text-ink">
            <Truck aria-hidden className="size-5 text-warning" />
            {waiting.length === 1 ? "A transfer is" : `${arriving.data?.meta.total} transfers are`} on the way to {outletName}
          </p>
          <ul className="mt-2 space-y-1.5">
            {waiting.map((transfer) => (
              <li key={transfer.id} className="flex flex-wrap items-center justify-between gap-2 text-sm text-ink">
                <span>
                  Transfer {transfer.number} from {transfer.from.name} · {transfer.lineCount} item{transfer.lineCount === 1 ? "" : "s"} · sent {transfer.dispatchedAt ? whenText(transfer.dispatchedAt) : ""}
                </span>
                <Button size="sm" variant="secondary" onClick={() => setOpen(transfer.id)}>
                  {transfer.canReceive ? "Receive" : "Open"}
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <Panel className="mb-4 grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-[14rem_14rem_minmax(0,1fr)] lg:items-end">
        <SelectField
          label="Show"
          value={direction}
          onChange={(event) => {
            setDirection(event.target.value as typeof direction);
            setPage(1);
          }}
        >
          <option value="">Sent and received</option>
          <option value="out">Sent from {outletName}</option>
          <option value="in">Coming to {outletName}</option>
        </SelectField>
        <SelectField
          label="Status"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
        >
          <option value="">Any status</option>
          {(["draft", "dispatched", "received", "cancelled"] as const).map((value) => (
            <option key={value} value={value}>
              {TRANSFER_LABELS[value]}
            </option>
          ))}
        </SelectField>
        {manages && (
          <div className="flex sm:col-span-2 lg:col-span-1 lg:justify-end">
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden className="size-4" />
              New transfer
            </Button>
          </div>
        )}
      </Panel>
      <Loaded state={transfers} what="The transfers">
        {({ data: rows, meta }) =>
          rows.length === 0 ? (
            <Empty title={direction || status ? "No transfers found" : `No transfers at ${outletName} yet`} text={direction || status ? "Change a filter to see more." : "Move stock from one outlet to another, for example from a central kitchen to a branch. Both stock records stay right."} />
          ) : (
            <>
              <Table
                label="Transfers"
                head={
                  <>
                    <th scope="col" className={th}>
                      Transfer
                    </th>
                    <th scope="col" className={th}>
                      From → to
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
                        Transfer {row.number}
                      </button>
                      <span className="block text-xs text-muted">
                        {whenText(row.createdAt)}
                        {row.createdBy ? ` · ${row.createdBy}` : ""}
                      </span>
                    </td>
                    <td className={cn(td, "text-ink")}>
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        <span className={row.from.id === outletId ? "font-medium" : undefined}>{row.from.name}</span>
                        <ArrowRight aria-hidden className="size-3.5 text-muted" />
                        <span className={row.to.id === outletId ? "font-medium" : undefined}>{row.to.name}</span>
                      </span>
                      {row.note && <span className="block max-w-xs text-xs text-muted">{row.note}</span>}
                    </td>
                    <td className={tdRight}>{row.lineCount}</td>
                    <td className={td}>
                      <Badge tone={TRANSFER_TONES[row.status]}>{TRANSFER_LABELS[row.status]}</Badge>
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
        <TransferForm
          outletId={outletId}
          outletName={outletName}
          onClose={() => setAdding(false)}
          onSaved={(transfer) => {
            setAdding(false);
            setNotice(transfer.status === "dispatched" ? `Transfer ${transfer.number} sent to ${transfer.to.name}. It is added to their stock when they receive it.` : `Transfer ${transfer.number} saved as a draft. No stock has moved yet.`);
            setPage(1);
            reload();
          }}
        />
      )}
      {open && (
        <TransferDetail
          key={open}
          transferId={open}
          onClose={() => setOpen(undefined)}
          onChanged={(text) => {
            setOpen(undefined);
            setNotice(text);
            reload();
          }}
        />
      )}
    </>
  );
}

export function TransfersPage() {
  return (
    <InventoryPage tab="transfers" title="Transfers" description={(outlet) => (outlet ? `Stock moving between ${outlet.name} and your other outlets.` : "Stock moving between your outlets.")}>
      {(outlet) => <Transfers outletId={outlet.id} outletName={outlet.name} />}
    </InventoryPage>
  );
}
