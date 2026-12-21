"use client";

import { Check, Download, Plus, Printer } from "lucide-react";
import { Fragment, useState } from "react";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { ApiError } from "@/lib/api-client";
import { can, readFormError } from "@/lib/auth";
import { whenText } from "@/lib/cash-register";
import { cn } from "@/lib/cn";
import { baseText, COUNT_LABELS, COUNT_TONES, countAction, type CountLine, discardCount, download, enteredText, getCount, listCategories, listCounts, parseQuantity, plainNumber, rupeesCell, saveCountLines, startCount, type StockCount, toCsv } from "@/lib/inventory";
import { formatInr } from "@/lib/money";
import { Empty, InventoryPage, Loaded, Notice, Pager, Panel, SearchBox, Table, td, tdRight, th, thRight, useLoad } from "./shared";
import { CategoryOptions } from "./stock-page";

const scopeText = (count: StockCount) => (count.categoryName ? `${count.categoryName} only` : "All items");

function StartDialog({ outletId, onStarted, onClose }: { outletId: string; onStarted: (count: StockCount) => void; onClose: () => void }) {
  const categories = useLoad("categories", listCategories);
  const [categoryId, setCategoryId] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    setError(undefined);
    try {
      onStarted(await startCount(outletId, { categoryId: categoryId || null, note: note.trim() || undefined }));
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "The count could not be started. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="Start a stock count"
      description="Count what is really on the shelves. Nothing changes in the stock until a manager approves the count."
      footer={
        <>
          <Button variant="secondary" size="lg" onClick={onClose}>
            Cancel
          </Button>
          <Button size="lg" loading={busy} onClick={() => void start()}>
            Start counting
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <FormAlert message={error} />}
        <SelectField label="What to count" value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
          <option value="">All items</option>
          <CategoryOptions categories={categories.data ?? []} activeOnly />
        </SelectField>
        <TextField label="Note" optional value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} placeholder="For example Month-end count" />
      </div>
    </Dialog>
  );
}

type RowState = { text: string; unit: string; state: "idle" | "saving" | "saved" | "error"; error?: string };
const shownText = (line: CountLine) => (line.enteredQuantity === null ? "" : String(line.enteredQuantity));

/** The sheet people count on: one box per item, saved as they go. */
function CountSheet({ count, onChange }: { count: StockCount; onChange: (count: StockCount) => void }) {
  const lines = count.lines ?? [];
  const [rows, setRows] = useState<Record<string, RowState>>(() => Object.fromEntries(lines.map((line) => [line.itemId, { text: shownText(line), unit: line.unit, state: "idle" as const }])));
  const [search, setSearch] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(false);

  const save = async (line: CountLine, row: RowState) => {
    const saved = lines.find((entry) => entry.itemId === line.itemId);
    if (saved && row.text.trim() === shownText(saved) && row.unit === saved.unit) return;
    const quantity = row.text.trim() === "" ? null : parseQuantity(row.text);
    if (quantity === undefined) return setRows((old) => ({ ...old, [line.itemId]: { ...row, state: "error", error: "Enter a number with at most 3 decimals." } }));
    setRows((old) => ({ ...old, [line.itemId]: { ...row, state: "saving", error: undefined } }));
    try {
      const updated = await saveCountLines(count.id, [{ itemId: line.itemId, quantity, unit: row.unit }]);
      onChange(updated);
      setRows((old) => ({ ...old, [line.itemId]: { ...old[line.itemId], state: "saved" } }));
    } catch (caught) {
      const read = readFormError(caught);
      setRows((old) => ({ ...old, [line.itemId]: { ...old[line.itemId], state: "error", error: Object.values(read.fields)[0] ?? read.message ?? "Not saved. Try again." } }));
    }
  };

  const text = search.trim().toLowerCase();
  const visible = lines.filter((line) => (!text || line.itemName.toLowerCase().includes(text) || line.itemCode.toLowerCase().includes(text)) && (!onlyOpen || line.countedQuantity === null));
  const groups = [...new Set(visible.map((line) => line.categoryName))];

  return (
    <>
      <Panel className="mb-4 grid grid-cols-1 gap-3 p-4 print:hidden md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
        <SearchBox label="Find an item on the sheet" placeholder="Item name or code" value={search} onChange={setSearch} />
        <label className="flex h-11 cursor-pointer items-center gap-2.5 rounded-control border border-line px-3 text-sm font-medium text-ink has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand">
          <input type="checkbox" checked={onlyOpen} onChange={(event) => setOnlyOpen(event.target.checked)} className="size-4 accent-brand" />
          Not counted yet ({count.itemCount - count.countedCount})
        </label>
      </Panel>
      {visible.length === 0 ? (
        <Empty title={onlyOpen && !text ? "Everything is counted" : "No item matches"} text={onlyOpen && !text ? "Submit the count when you are ready." : "Check the spelling, or clear the search."} />
      ) : (
        <Table
          label="Count sheet"
          head={
            <>
              <th scope="col" className={th}>
                Item
              </th>
              <th scope="col" className={thRight}>
                Counted
              </th>
            </>
          }
        >
          {groups.map((group) => (
            <Fragment key={group}>
              <tr className="bg-canvas/60">
                <th scope="colgroup" colSpan={2} className="px-4 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-muted">
                  {group}
                </th>
              </tr>
              {visible
                .filter((line) => line.categoryName === group)
                .map((line) => {
                  const row = rows[line.itemId] ?? { text: "", unit: line.unit, state: "idle" as const };
                  const set = (patch: Partial<RowState>) => setRows((old) => ({ ...old, [line.itemId]: { ...row, ...patch } }));
                  return (
                    <tr key={line.itemId}>
                      <td className={td}>
                        <span className="block font-medium text-ink">{line.itemName}</span>
                        <span className="block text-xs text-muted">{line.itemCode}</span>
                        {row.state === "error" && (
                          <span role="alert" className="block text-xs text-danger">
                            {row.error}
                          </span>
                        )}
                      </td>
                      <td className={tdRight}>
                        <span className="inline-flex items-center gap-2 print:hidden">
                          <span aria-live="polite" className="w-14 text-right text-xs">
                            {row.state === "saving" ? (
                              <span className="text-muted">Saving</span>
                            ) : row.state === "saved" ? (
                              <span className="inline-flex items-center gap-1 text-success">
                                <Check aria-hidden className="size-3.5" />
                                Saved
                              </span>
                            ) : null}
                          </span>
                          <input inputMode="decimal" aria-label={`Counted quantity of ${line.itemName}`} aria-invalid={row.state === "error" ? true : undefined} value={row.text} placeholder="—" onChange={(event) => set({ text: event.target.value, state: "idle" })} onBlur={() => void save(line, row)} onKeyDown={(event) => event.key === "Enter" && (event.target as HTMLInputElement).blur()} className={cn("h-11 w-28 rounded-control border bg-surface px-3 text-right text-[15px] tabular-nums text-ink focus:outline-2 focus:outline-offset-1", row.state === "error" ? "border-danger focus:outline-danger" : "border-line focus:border-brand focus:outline-brand")} />
                          {line.units.length > 1 ? (
                            <select
                              aria-label={`Unit for ${line.itemName}`}
                              value={row.unit}
                              onChange={(event) => {
                                const next = { ...row, unit: event.target.value, state: "idle" as const };
                                setRows((old) => ({ ...old, [line.itemId]: next }));
                                if (next.text.trim() !== "") void save(line, next);
                              }}
                              className="h-11 w-20 rounded-control border border-line bg-surface px-2 text-sm text-ink"
                            >
                              {line.units.map((unit) => (
                                <option key={unit.value} value={unit.value}>
                                  {unit.label}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="w-20 text-left text-sm text-muted">{line.units[0]?.label ?? line.baseUnit}</span>
                          )}
                        </span>
                        {/* On paper: a box to write in. */}
                        <span className="hidden h-8 w-40 border-b border-ink print:inline-block" />
                      </td>
                    </tr>
                  );
                })}
            </Fragment>
          ))}
        </Table>
      )}
    </>
  );
}

function varianceCsv(count: StockCount, costs: boolean): string {
  return toCsv([
    ["Item", "Code", "Category", "Unit", "System", "Counted", "Difference", ...(costs ? ["Difference value (INR)"] : [])],
    ...(count.lines ?? []).filter((line) => line.countedQuantity !== null).map((line) => [line.itemName, line.itemCode, line.categoryName, line.baseUnit, line.systemQuantity, line.countedQuantity, line.variance, ...(costs ? [rupeesCell(line.varianceValuePaise)] : [])]),
    ...(costs ? [["Total", "", "", "", "", "", "", rupeesCell(count.varianceValuePaise)]] : []),
  ]);
}

/** Counted against system, for the manager who approves and for everyone afterwards. */
function Variance({ count }: { count: StockCount }) {
  const counted = (count.lines ?? []).filter((line) => line.countedQuantity !== null);
  const skipped = (count.lines ?? []).length - counted.length;
  const [onlyDifferent, setOnlyDifferent] = useState(false);
  const costs = count.varianceValuePaise !== null;
  const different = counted.filter((line) => line.variance !== 0);
  const rows = onlyDifferent ? different : counted;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 print:hidden">
        <p className="text-sm text-muted">
          {different.length === 0 ? "Every counted item matches the system." : `${different.length} of ${counted.length} counted item${counted.length === 1 ? "" : "s"} differ${different.length === 1 ? "s" : ""} from the system.`}
          {skipped > 0 ? ` ${skipped} item${skipped === 1 ? " was" : "s were"} not counted and will not change.` : ""}
        </p>
        <div className="flex flex-wrap gap-2">
          <label className="flex h-10 cursor-pointer items-center gap-2 rounded-control border border-line px-3 text-sm font-medium text-ink has-[:checked]:border-brand has-[:checked]:bg-brand-soft">
            <input type="checkbox" checked={onlyDifferent} onChange={(event) => setOnlyDifferent(event.target.checked)} className="size-4 accent-brand" />
            Differences only
          </label>
          <Button variant="secondary" onClick={() => download(`stock-count-${count.number}.csv`, varianceCsv(count, costs))}>
            <Download aria-hidden className="size-4" />
            CSV
          </Button>
        </div>
      </div>
      {rows.length === 0 ? (
        <Empty title="No differences" text="The count matches the system for every item." />
      ) : (
        <Table
          label="Counted against system"
          head={
            <>
              <th scope="col" className={th}>
                Item
              </th>
              <th scope="col" className={thRight}>
                System
              </th>
              <th scope="col" className={thRight}>
                Counted
              </th>
              <th scope="col" className={thRight}>
                Difference
              </th>
              {costs && (
                <th scope="col" className={thRight}>
                  Value
                </th>
              )}
            </>
          }
          foot={
            costs ? (
              <tr>
                <td className={td} colSpan={4}>
                  Total difference
                </td>
                <td className={cn(tdRight, (count.varianceValuePaise ?? 0) < 0 && "text-danger")}>{formatInr(count.varianceValuePaise ?? 0)}</td>
              </tr>
            ) : undefined
          }
        >
          {rows.map((line) => {
            const variance = line.variance ?? 0;
            return (
              <tr key={line.itemId} className={variance !== 0 ? "bg-warning-soft/40" : undefined}>
                <td className={td}>
                  <span className="block font-medium text-ink">{line.itemName}</span>
                  <span className="block text-xs text-muted">
                    {line.itemCode} · {line.categoryName}
                  </span>
                </td>
                <td className={cn(tdRight, "text-ink")}>{line.systemQuantity === null ? "—" : baseText(line.systemQuantity, line.baseUnit)}</td>
                <td className={cn(tdRight, "text-ink")}>
                  {baseText(line.countedQuantity ?? 0, line.baseUnit)}
                  {line.enteredUnit && line.enteredUnit !== line.baseUnit && line.enteredQuantity !== null && <span className="block text-xs text-muted">{enteredText(line.enteredQuantity, line.enteredUnit)}</span>}
                </td>
                <td className={cn(tdRight, "font-medium", variance > 0 ? "text-success" : variance < 0 ? "text-danger" : "text-muted")}>{variance === 0 ? "None" : `${variance > 0 ? "+" : "−"}${baseText(Math.abs(variance), line.baseUnit)}`}</td>
                {costs && <td className={cn(tdRight, (line.varianceValuePaise ?? 0) < 0 && "text-danger")}>{line.varianceValuePaise ? formatInr(line.varianceValuePaise) : "—"}</td>}
              </tr>
            );
          })}
        </Table>
      )}
    </>
  );
}

function CountDetail({ countId, outletName, onBack }: { countId: string; outletName: string; onBack: (notice?: string) => void }) {
  const { session } = useSession();
  const manages = can(session, "inventory.manage");
  const reconciles = can(session, "inventory.reconcile");
  const loaded = useLoad(`count:${countId}`, (signal) => getCount(countId, signal));
  const [asking, setAsking] = useState<"submit" | "approve" | "reject" | "discard">();
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const count = loaded.data;

  const run = async (action: "submit" | "approve" | "reject" | "recount" | "discard") => {
    if (action === "reject" && comment.trim().length < 2) return setError("Say what should be counted again.");
    setBusy(true);
    setError(undefined);
    try {
      if (action === "discard") {
        await discardCount(countId);
        return onBack("The count was discarded. Nothing changed in the stock.");
      }
      const updated = await countAction(countId, action, comment.trim() || undefined);
      loaded.set(updated);
      setAsking(undefined);
      setComment("");
      if (action === "approve") onBack(`Count ${updated.number} approved. The stock now matches what was counted.`);
    } catch (caught) {
      const read = readFormError(caught);
      setError(read.fields.comment ?? read.message ?? "This could not be done. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const open = count?.status === "draft" || count?.status === "in_progress";
  const left = count ? count.itemCount - count.countedCount : 0;
  const dialogs = {
    submit: { title: "Submit this count?", text: `${count?.countedCount ?? 0} of ${count?.itemCount ?? 0} items are counted.${left > 0 ? ` The ${left} not counted will be left as they are.` : ""} After submitting, the count cannot be changed.`, button: "Submit", comment: undefined },
    approve: { title: "Approve this count?", text: "The stock of every item that differs is changed to what was counted. This cannot be undone; a mistake is corrected by a stock adjustment or a new count.", button: "Approve", comment: "Comment (optional)" },
    reject: { title: "Reject this count?", text: "Nothing changes in the stock. The count can be opened and counted again.", button: "Reject", comment: "What should be counted again?" },
    discard: { title: "Discard this count?", text: "What was counted so far is thrown away. Nothing changes in the stock.", button: "Discard", comment: undefined },
  } as const;

  return (
    <>
      <button type="button" onClick={() => onBack()} className="mb-3 text-sm font-medium text-brand-strong underline-offset-2 hover:underline print:hidden">
        ← All counts
      </button>
      <Loaded state={loaded} what="The count">
        {(data) => (
          <>
            <Panel className="mb-4 flex flex-col gap-3 p-4 md:flex-row md:items-center md:justify-between print:border-0 print:p-0">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-lg font-semibold text-ink">
                  Count {data.number}
                  <Badge tone={COUNT_TONES[data.status]}>{COUNT_LABELS[data.status]}</Badge>
                </p>
                <p className="text-sm text-muted">
                  {outletName} · {scopeText(data)} · started by {data.startedBy ?? "someone"} on {whenText(data.startedAt)}
                  {data.note ? ` · ${data.note}` : ""}
                </p>
                {data.submittedAt && (
                  <p className="text-sm text-muted">
                    Submitted by {data.submittedBy ?? "someone"} on {whenText(data.submittedAt)}
                    {data.decidedAt ? ` · ${data.status === "approved" ? "approved" : "rejected"} by ${data.decidedBy ?? "someone"} on ${whenText(data.decidedAt)}` : ""}
                  </p>
                )}
                {open && (
                  <p className="mt-1 text-sm font-medium text-ink print:hidden">
                    {data.countedCount} of {data.itemCount} counted
                  </p>
                )}
              </div>
              <div className="flex shrink-0 flex-wrap gap-2 print:hidden">
                {open && (
                  <Button variant="secondary" onClick={() => window.print()}>
                    <Printer aria-hidden className="size-4" />
                    Print sheet
                  </Button>
                )}
                {open && manages && (
                  <>
                    <Button variant="ghost" className="text-danger" onClick={() => setAsking("discard")}>
                      Discard
                    </Button>
                    <Button disabled={data.countedCount === 0} onClick={() => setAsking("submit")}>
                      Submit count
                    </Button>
                  </>
                )}
                {data.status === "submitted" && reconciles && (
                  <>
                    <Button variant="secondary" onClick={() => setAsking("reject")}>
                      Reject
                    </Button>
                    <Button onClick={() => setAsking("approve")}>Approve</Button>
                  </>
                )}
                {data.status === "rejected" && manages && (
                  <Button loading={busy} onClick={() => void run("recount")}>
                    Count again
                  </Button>
                )}
              </div>
            </Panel>
            {error && !asking && (
              <div className="mb-4">
                <FormAlert message={error} />
              </div>
            )}
            {data.status === "rejected" && (
              <Notice tone="danger">
                Rejected{data.decisionComment ? `: ${data.decisionComment}` : "."} Nothing changed in the stock.
              </Notice>
            )}
            {data.status === "approved" && data.decisionComment && <Notice>Approved with the comment: {data.decisionComment}</Notice>}
            {open ? (
              manages ? (
                <CountSheet key={data.id} count={data} onChange={loaded.set} />
              ) : (
                <Empty title="This count is in progress" text={`${data.countedCount} of ${data.itemCount} items are counted so far.`} />
              )
            ) : data.showsSystem ? (
              <Variance count={data} />
            ) : (
              <Empty title={data.status === "submitted" ? "Waiting for a manager" : "This count was rejected"} text={data.status === "submitted" ? "The count is submitted. A manager compares it with the system and approves or rejects it. You will see the result here." : "Open it again to count the items that need another look."} />
            )}
            {asking && (
              <Dialog
                open
                onClose={() => {
                  setAsking(undefined);
                  setError(undefined);
                }}
                title={dialogs[asking].title}
                description={dialogs[asking].text}
                footer={
                  <>
                    <Button
                      variant="secondary"
                      size="lg"
                      onClick={() => {
                        setAsking(undefined);
                        setError(undefined);
                      }}
                    >
                      Go back
                    </Button>
                    <Button size="lg" className={asking === "discard" || asking === "reject" ? "bg-danger hover:bg-danger/90" : undefined} loading={busy} onClick={() => void run(asking)}>
                      {dialogs[asking].button}
                    </Button>
                  </>
                }
              >
                {dialogs[asking].comment ? <TextField label={dialogs[asking].comment as string} value={comment} onChange={(event) => setComment(event.target.value)} error={error} maxLength={300} autoFocus /> : error ? <FormAlert message={error} /> : undefined}
              </Dialog>
            )}
          </>
        )}
      </Loaded>
    </>
  );
}

function Counts({ outletId, outletName }: { outletId: string; outletName: string }) {
  const { session } = useSession();
  const manages = can(session, "inventory.manage");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string>();
  const [starting, setStarting] = useState(false);
  const [notice, setNotice] = useState<string>();
  const counts = useLoad(`counts:${outletId}:${page}`, (signal) => listCounts(outletId, page, signal));

  if (open) {
    return (
      <CountDetail
        key={open}
        countId={open}
        outletName={outletName}
        onBack={(text) => {
          setOpen(undefined);
          setNotice(text);
          counts.reload();
        }}
      />
    );
  }
  const running = counts.data?.data.find((count) => count.status === "draft" || count.status === "in_progress" || count.status === "submitted");
  return (
    <>
      {notice && <Notice onClose={() => setNotice(undefined)}>{notice}</Notice>}
      {manages && (
        <div className="mb-3 flex justify-end">
          {running ? (
            <Button onClick={() => setOpen(running.id)}>{running.status === "submitted" ? `Open count ${running.number}` : `Continue count ${running.number}`}</Button>
          ) : (
            <Button onClick={() => setStarting(true)}>
              <Plus aria-hidden className="size-4" />
              Start a count
            </Button>
          )}
        </div>
      )}
      <Loaded state={counts} what="The stock counts">
        {({ data: rows, meta }) =>
          rows.length === 0 ? (
            <Empty title={`No stock counts at ${outletName} yet`} text="Count the shelves from time to time. The software shows the difference from what it expected, and a manager approves the correction." />
          ) : (
            <>
              <Table
                label="Stock counts"
                head={
                  <>
                    <th scope="col" className={th}>
                      Count
                    </th>
                    <th scope="col" className={th}>
                      What
                    </th>
                    <th scope="col" className={thRight}>
                      Counted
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
                        Count {row.number}
                      </button>
                      <span className="block text-xs text-muted">
                        {whenText(row.startedAt)}
                        {row.startedBy ? ` · ${row.startedBy}` : ""}
                      </span>
                    </td>
                    <td className={cn(td, "text-ink")}>
                      {scopeText(row)}
                      {row.note && <span className="block max-w-xs text-xs text-muted">{row.note}</span>}
                    </td>
                    <td className={tdRight}>
                      {plainNumber(row.countedCount)} of {plainNumber(row.itemCount)}
                    </td>
                    <td className={td}>
                      <Badge tone={COUNT_TONES[row.status]}>{COUNT_LABELS[row.status]}</Badge>
                      {row.decidedBy && <span className="mt-0.5 block text-xs text-muted">by {row.decidedBy}</span>}
                    </td>
                  </tr>
                ))}
              </Table>
              <Pager meta={meta} shown={rows.length} onPage={setPage} />
            </>
          )
        }
      </Loaded>
      {starting && (
        <StartDialog
          outletId={outletId}
          onClose={() => setStarting(false)}
          onStarted={(count) => {
            setStarting(false);
            setOpen(count.id);
          }}
        />
      )}
    </>
  );
}

export function CountsPage() {
  return (
    <InventoryPage tab="counts" title="Stock counts" description="Count what is really on the shelves and settle the difference with the system.">
      {(outlet) => <Counts outletId={outlet.id} outletName={outlet.name} />}
    </InventoryPage>
  );
}
