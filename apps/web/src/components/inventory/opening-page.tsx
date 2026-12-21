"use client";

import { Download, Lock, Plus, Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useRef, useState } from "react";
import { useSession } from "@/components/session/session-provider";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { can, readFormError } from "@/lib/auth";
import { whenText } from "@/lib/cash-register";
import { ApiError } from "@/lib/api-client";
import { BIG_UNIT, dateText, download, enteredText, finaliseOpening, getOpening, type Opening, openingRowsFromCsv, type OpeningResult, removeOpening, saveOpening, toCsv } from "@/lib/inventory";
import { formatInr } from "@/lib/money";
import { type DraftLine, emptyLine, type LineProblems, LinesEditor, withoutProblems, readLines } from "./lines";
import { Empty, InventoryPage, Loaded, Notice, Quantity, Table, td, tdRight, th, thRight, useLoad } from "./shared";

function AddDialog({ outletId, onSaved, onClose }: { outletId: string; onSaved: (result: OpeningResult) => void; onClose: () => void }) {
  const [lines, setLines] = useState<DraftLine[]>(() => [emptyLine()]);
  const [problems, setProblems] = useState<LineProblems>({});
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const { problems: found, ready } = readLines(lines, { price: "optional" });
    setProblems(found);
    setMessage(Object.keys(found).length === 0 && ready.length === 0 ? "Add at least one item." : undefined);
    if (Object.keys(found).length > 0 || ready.length === 0) return;
    setBusy(true);
    try {
      const result = await saveOpening(
        outletId,
        ready.map(({ line, item, quantity, pricePaise }) => ({ itemId: item.id, quantity, unit: line.unit, unitCostPaise: pricePaise, batchNumber: line.batchNumber.trim() || undefined, expiryOn: line.expiryOn || undefined })),
      );
      if (result.errors.length === 0) return onSaved(result);
      // Keep only the rows that were refused, each with its reason.
      const refused = result.errors.map((error) => ready[error.row - 1]?.line).filter((line): line is DraftLine => Boolean(line));
      setLines(refused);
      setProblems(Object.fromEntries(result.errors.flatMap((error) => (ready[error.row - 1] ? [[ready[error.row - 1].line.key, { quantity: error.message }]] : []))));
      setMessage(result.saved > 0 ? `${result.saved} saved. The rest could not be saved, see below.` : "These could not be saved, see below.");
    } catch (caught) {
      setMessage(readFormError(caught).message ?? "Opening stock could not be saved. Check the numbers and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      size="xl"
      onClose={onClose}
      title="Enter opening stock"
      description="What is on the shelves today, and what it cost. The cost is used to value your stock."
      footer={
        <>
          <Button variant="secondary" size="lg" onClick={onClose}>
            Cancel
          </Button>
          <Button size="lg" type="submit" form="opening-form" loading={busy}>
            Save opening stock
          </Button>
        </>
      }
    >
      <form id="opening-form" onSubmit={(event) => void save(event)} noValidate className="space-y-4 pb-1">
        {message && <FormAlert message={message} />}
        <LinesEditor lines={lines} onChange={setLines} onTouch={(key, names) => setProblems((old) => withoutProblems(old, key, names))} problems={problems} price="optional" priceLabel="Cost" />
      </form>
    </Dialog>
  );
}

function OpeningStock({ outletId, outletName }: { outletId: string; outletName: string }) {
  const { session } = useSession();
  const manages = can(session, "inventory.manage");
  const opening = useLoad(`opening:${outletId}`, (signal) => getOpening(outletId, signal));
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "warning" | "danger"; text: string; errors?: OpeningResult["errors"] }>();
  const file = useRef<HTMLInputElement>(null);

  const done = (result: OpeningResult) => {
    opening.set(result.opening);
    setNotice({
      tone: result.errors.length === 0 ? "success" : result.saved === 0 ? "danger" : "warning",
      text: `${result.saved} item${result.saved === 1 ? "" : "s"} saved${result.errors.length > 0 ? `, ${result.errors.length} row${result.errors.length === 1 ? "" : "s"} not saved` : ""}.`,
      errors: result.errors,
    });
  };
  const fail = (caught: unknown) => setNotice({ tone: "danger", text: caught instanceof ApiError ? caught.message : "Something went wrong. Please try again." });
  const run = async (work: () => Promise<Opening>, text: string) => {
    setBusy(true);
    try {
      opening.set(await work());
      setNotice({ tone: "success", text });
    } catch (caught) {
      fail(caught);
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };
  const importFile = async (picked: File | undefined) => {
    if (!picked) return;
    if (picked.size > 1_000_000) return setNotice({ tone: "danger", text: "This file is too large. Import at most 1,000 rows at a time." });
    const { lines, problem } = openingRowsFromCsv(await picked.text());
    if (problem) return setNotice({ tone: "danger", text: problem });
    if (lines.length > 1000) return setNotice({ tone: "danger", text: `The file has ${lines.length} rows. Import at most 1,000 rows at a time.` });
    setBusy(true);
    try {
      // The heading row is row 1 of the file.
      const result = await saveOpening(outletId, lines);
      done({ ...result, errors: result.errors.map((error) => ({ ...error, row: error.row + 1 })) });
    } catch (caught) {
      fail(caught);
    } finally {
      setBusy(false);
    }
  };
  const template = () =>
    download(
      "opening-stock-template.csv",
      toCsv([
        ["code", "quantity", "unit", "cost", "batch", "expiry"],
        ["I0001", 25, "kg", 62.5, "", ""],
        ["I0002", 12, "l", 140, "B-102", "2027-03-31"],
      ]),
    );

  return (
    <>
      <Link href="/inventory" className="mb-3 inline-block text-sm font-medium text-brand-strong underline-offset-2 hover:underline">
        ← Stock
      </Link>
      {notice && (
        <Notice tone={notice.tone} onClose={() => setNotice(undefined)}>
          <p>{notice.text}</p>
          {notice.errors && notice.errors.length > 0 && (
            <ul aria-label="Rows that were not saved" className="mt-2 max-h-48 space-y-1 overflow-y-auto">
              {notice.errors.map((error) => (
                <li key={`${error.row}-${error.item}`}>
                  <span className="font-medium">
                    Row {error.row}
                    {error.item ? ` (${error.item})` : ""}:
                  </span>{" "}
                  {error.message}
                </li>
              ))}
            </ul>
          )}
        </Notice>
      )}
      <Loaded state={opening} what="Opening stock">
        {(data) => {
          const locked = data.finalisedAt !== null;
          return (
            <>
              {locked ? (
                <div className="mb-4 flex items-start gap-3 rounded-card border border-line bg-surface p-4">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-success-soft text-success">
                    <Lock aria-hidden className="size-5" />
                  </span>
                  <div>
                    <p className="font-medium text-ink">Opening stock is finalised</p>
                    <p className="text-sm text-muted">
                      {data.finalisedBy ?? "Someone"} locked it on {whenText(data.finalisedAt as string)}. To correct a quantity now, use a stock adjustment.
                    </p>
                  </div>
                </div>
              ) : (
                manages && (
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-2">
                      <Button onClick={() => setAdding(true)}>
                        <Plus aria-hidden className="size-4" />
                        Enter stock
                      </Button>
                      <Button variant="secondary" loading={busy} onClick={() => file.current?.click()}>
                        <Upload aria-hidden className="size-4" />
                        Import a CSV file
                      </Button>
                      <Button variant="ghost" onClick={template}>
                        <Download aria-hidden className="size-4" />
                        Template
                      </Button>
                      <input
                        ref={file}
                        type="file"
                        accept=".csv,text/csv"
                        className="sr-only"
                        aria-label="Opening stock file"
                        tabIndex={-1}
                        onChange={(event) => {
                          void importFile(event.target.files?.[0]);
                          event.target.value = "";
                        }}
                      />
                    </div>
                    {data.lines.length > 0 && (
                      <Button variant="secondary" onClick={() => setConfirming(true)}>
                        <Lock aria-hidden className="size-4" />
                        Finalise
                      </Button>
                    )}
                  </div>
                )
              )}
              {data.lines.length === 0 ? (
                <Empty title={`No opening stock at ${outletName}`} text={locked ? "It was finalised without any stock." : "Enter what is on the shelves today, one item at a time or from a file. When everything is in, finalise it."} />
              ) : (
                <Table
                  label="Opening stock"
                  head={
                    <>
                      <th scope="col" className={th}>
                        Item
                      </th>
                      <th scope="col" className={thRight}>
                        Quantity
                      </th>
                      <th scope="col" className={thRight}>
                        Cost
                      </th>
                      <th scope="col" className={thRight}>
                        Value
                      </th>
                      {!locked && manages && (
                        <th scope="col" className={th}>
                          <span className="sr-only">Remove</span>
                        </th>
                      )}
                    </>
                  }
                  foot={
                    <tr>
                      <td className={td} colSpan={3}>
                        Total, {data.lines.length} item{data.lines.length === 1 ? "" : "s"}
                      </td>
                      <td className={tdRight}>{formatInr(data.totalPaise)}</td>
                      {!locked && manages && <td />}
                    </tr>
                  }
                >
                  {data.lines.map((line) => (
                    <tr key={line.id}>
                      <td className={td}>
                        <span className="block font-medium text-ink">{line.itemName}</span>
                        <span className="block text-xs text-muted">
                          {line.itemCode}
                          {line.batchNumber ? ` · batch ${line.batchNumber}` : ""}
                          {line.expiryOn ? ` · expires ${dateText(line.expiryOn)}` : ""}
                        </span>
                      </td>
                      <td className={tdRight}>
                        <Quantity value={line.quantity} unit={line.baseUnit} className="text-ink" />
                        {line.enteredUnit !== line.baseUnit && line.enteredUnit !== BIG_UNIT[line.baseUnit].label && <span className="block text-xs text-muted">{enteredText(line.enteredQuantity, line.enteredUnit)}</span>}
                      </td>
                      <td className={tdRight}>
                        {formatInr(Math.round(line.unitCostPaise))}
                        <span className="block text-xs text-muted">per {BIG_UNIT[line.baseUnit].label}</span>
                      </td>
                      <td className={tdRight}>{formatInr(line.valuePaise)}</td>
                      {!locked && manages && (
                        <td className={tdRight}>
                          <Button variant="ghost" size="sm" disabled={busy} aria-label={`Remove ${line.itemName}`} onClick={() => void run(() => removeOpening(outletId, line.itemId), `${line.itemName} removed. Enter it again with the right quantity.`)}>
                            <Trash2 aria-hidden className="size-4" />
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </Table>
              )}
              <Dialog
                open={confirming}
                onClose={() => setConfirming(false)}
                title="Finalise opening stock?"
                description={`${data.lines.length} item${data.lines.length === 1 ? "" : "s"} worth ${formatInr(data.totalPaise)}. After this, opening stock is locked: a wrong quantity is corrected with a stock adjustment.`}
                footer={
                  <>
                    <Button variant="secondary" size="lg" onClick={() => setConfirming(false)}>
                      Not yet
                    </Button>
                    <Button size="lg" loading={busy} onClick={() => void run(() => finaliseOpening(outletId), "Opening stock is finalised.")}>
                      Finalise
                    </Button>
                  </>
                }
              />
            </>
          );
        }}
      </Loaded>
      {adding && (
        <AddDialog
          outletId={outletId}
          onClose={() => {
            setAdding(false);
            opening.reload();
          }}
          onSaved={(result) => {
            setAdding(false);
            done(result);
          }}
        />
      )}
    </>
  );
}

export function OpeningPage() {
  return (
    <InventoryPage tab="stock" title="Opening stock" description={(outlet) => (outlet ? `The stock ${outlet.name} had when it started using the software.` : "The stock an outlet had when it started using the software.")}>
      {(outlet) => <OpeningStock outletId={outlet.id} outletName={outlet.name} />}
    </InventoryPage>
  );
}
