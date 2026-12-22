"use client";

import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { defaultUnit, type Item, parseQuantity } from "@/lib/inventory";
import { formatInr, parseRupees } from "@/lib/money";
import { ItemPicker, QuantityField } from "./shared";

export interface DraftLine {
  key: number;
  item?: Item;
  quantity: string;
  unit: string;
  /** Rupees for one unit, as typed. */
  price: string;
  gst: string;
  batchNumber: string;
  expiryOn: string;
}

let nextKey = 1;
export const emptyLine = (): DraftLine => ({ key: nextKey++, quantity: "", unit: "", price: "", gst: "0", batchNumber: "", expiryOn: "" });

const GST_RATES = ["0", "5", "12", "18", "28"];

/** What a line is worth before GST, in paise, when its numbers can be read. */
export function lineAmount(line: DraftLine): number | undefined {
  const quantity = parseQuantity(line.quantity);
  const price = parseRupees(line.price || "0");
  return quantity === undefined || price === undefined ? undefined : Math.round(quantity * price);
}
export const lineTax = (line: DraftLine) => Math.round(((lineAmount(line) ?? 0) * Number(line.gst)) / 100);

export interface LineProblems {
  /** By the line's key, then by field. */
  [key: number]: Record<string, string>;
}

/**
 * Checks the lines the way the server will and returns what to send. Lines
 * with no item and nothing typed are left out.
 */
export function readLines(lines: DraftLine[], options: { price: "required" | "optional" | "none"; /** False for documents that bring no stock in, which have no batch to name. */ batches?: boolean }): { problems: LineProblems; ready: { line: DraftLine; item: Item; quantity: number; pricePaise: number }[] } {
  const problems: LineProblems = {};
  const ready: { line: DraftLine; item: Item; quantity: number; pricePaise: number }[] = [];
  for (const line of lines) {
    const blank = !line.item && line.quantity.trim() === "" && line.price.trim() === "";
    if (blank) continue;
    const found: Record<string, string> = {};
    if (!line.item) found.itemId = "Choose an item.";
    const quantity = parseQuantity(line.quantity);
    if (quantity === undefined || quantity <= 0) found.quantity = line.quantity.trim() === "" ? "Enter a quantity." : "Enter a number above 0, with at most 3 decimals.";
    let pricePaise = 0;
    if (options.price !== "none") {
      const price = line.price.trim() === "" ? (options.price === "optional" ? 0 : undefined) : parseRupees(line.price);
      if (price === undefined) found.price = line.price.trim() === "" ? "Enter the price." : "Enter an amount such as 250 or 62.50.";
      else pricePaise = price;
    }
    if (options.batches !== false) {
      if (line.item?.trackBatches && line.batchNumber.trim() === "") found.batchNumber = "Enter the batch number.";
      if (line.item?.trackExpiry && line.expiryOn === "") found.expiryOn = "Enter the expiry date.";
    }
    if (Object.keys(found).length > 0) problems[line.key] = found;
    else if (line.item && quantity !== undefined) ready.push({ line, item: line.item, quantity, pricePaise });
  }
  return { problems, ready };
}

/** Field errors the server sent as `lines.2.quantity`, put on the right line. */
export function serverLineProblems(fields: Record<string, string>, sent: DraftLine[]): LineProblems {
  const problems: LineProblems = {};
  for (const [field, text] of Object.entries(fields)) {
    const match = /^lines\.(\d+)\.(\w+)$/.exec(field);
    const line = match ? sent[Number(match[1])] : undefined;
    if (!match || !line) continue;
    const name = match[2] === "pricePaise" ? "price" : match[2] === "unit" ? "quantity" : match[2];
    problems[line.key] = { ...problems[line.key], [name]: text };
  }
  return problems;
}

/** The lines of a stock document: item, quantity, and price and batch where they apply. */
const FIELD_OF: Record<string, string> = { item: "itemId", unit: "quantity", gst: "gstRate" };

/** `problems` without the named fields of one line. */
export function withoutProblems(problems: LineProblems, key: number, names: string[]): LineProblems {
  if (!problems[key] || !names.some((name) => name in problems[key])) return problems;
  const rest = Object.fromEntries(Object.entries(problems[key]).filter(([name]) => !names.includes(name)));
  const next = { ...problems };
  if (Object.keys(rest).length > 0) next[key] = rest;
  else delete next[key];
  return next;
}

export function LinesEditor({ lines, onChange, onTouch, problems, price, gst = false, priceLabel = "Price", batches = true }: { lines: DraftLine[]; onChange: (lines: DraftLine[]) => void; onTouch?: (key: number, fields: string[]) => void; problems: LineProblems; price: "required" | "optional" | "none"; gst?: boolean; priceLabel?: string; batches?: boolean }) {
  const change = (key: number, patch: Partial<DraftLine>) => {
    onChange(lines.map((line) => (line.key === key ? { ...line, ...patch } : line)));
    // What was just corrected stops being marked wrong.
    onTouch?.(key, Object.keys(patch).map((name) => FIELD_OF[name] ?? name));
  };
  const chosen = lines.flatMap((line) => (line.item ? [line.item.id] : []));
  return (
    <div>
      <ol aria-label="Items" className="space-y-3">
        {lines.map((line, index) => {
          const errors = problems[line.key] ?? {};
          const unitLabel = line.item?.units.find((unit) => unit.value === line.unit)?.label ?? "unit";
          const amount = lineAmount(line);
          return (
            <li key={line.key} className="rounded-control border border-line bg-canvas/40 p-3">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <ItemPicker label={`Item ${index + 1}`} value={line.item} exclude={chosen.filter((id) => id !== line.item?.id)} error={errors.itemId} onPick={(item) => change(line.key, { item, unit: item ? defaultUnit(item) : "", batchNumber: "", expiryOn: "" })} />
                </div>
                {lines.length > 1 && (
                  <Button variant="ghost" className="mt-[26px] px-2.5" aria-label={`Remove item ${index + 1}`} onClick={() => onChange(lines.filter((entry) => entry.key !== line.key))}>
                    <Trash2 aria-hidden className="size-4" />
                  </Button>
                )}
              </div>
              {line.item && (
                <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
                  <QuantityField label="Quantity" value={line.quantity} onChange={(quantity) => change(line.key, { quantity })} unit={line.unit} units={line.item.units} onUnit={(unit) => change(line.key, { unit })} error={errors.quantity} />
                  {price !== "none" && <TextField label={`${priceLabel} per ${unitLabel}`} optional={price === "optional"} prefix="₹" inputMode="decimal" value={line.price} onChange={(event) => change(line.key, { price: event.target.value })} error={errors.price} placeholder="0" />}
                  {gst && (
                    <SelectField label="GST" value={line.gst} onChange={(event) => change(line.key, { gst: event.target.value })} error={errors.gstRate}>
                      {GST_RATES.map((rate) => (
                        <option key={rate} value={rate}>
                          {rate}%
                        </option>
                      ))}
                    </SelectField>
                  )}
                  {price !== "none" && (
                    <div>
                      <p className="mb-1.5 text-sm font-medium text-ink">Amount</p>
                      <p className="flex h-11 items-center justify-end rounded-control bg-canvas px-3 text-[15px] font-medium tabular-nums text-ink">{amount === undefined ? "—" : formatInr(amount)}</p>
                    </div>
                  )}
                  {batches && line.item.trackBatches && (
                    <>
                      <TextField label="Batch number" value={line.batchNumber} onChange={(event) => change(line.key, { batchNumber: event.target.value })} error={errors.batchNumber} maxLength={40} className="col-span-2 md:col-span-2" />
                      {line.item.trackExpiry && <TextField label="Expiry date" type="date" value={line.expiryOn} onChange={(event) => change(line.key, { expiryOn: event.target.value })} error={errors.expiryOn} className="col-span-2 md:col-span-2" />}
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <Button variant="secondary" className="mt-3" onClick={() => onChange([...lines, emptyLine()])}>
        <Plus aria-hidden className="size-4" />
        Add another item
      </Button>
    </div>
  );
}
