"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useState } from "react";
import { Empty, ItemPicker, Loaded, Notice, Pager, Panel, Table, td, tdRight, th, thRight, useLoad } from "@/components/inventory/shared";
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
import { BIG_UNIT, friendlyText, getItem, type Item, parseQuantity, plainNumber } from "@/lib/inventory";
import { formatInr } from "@/lib/money";
import { createProduction, createSubstitute, endSubstitution, getProduction, getRecipe, listProductions, listSubstitutes, listSubstitutions, listTargets, removeSubstitute, reverseProduction, startSubstitution, type Substitute } from "@/lib/recipes";
import { RecipesPage } from "./section";

// --- Made in kitchen -------------------------------------------------------------

function ProductionForm({ outletId, outletName, onSaved, onClose }: { outletId: string; outletName: string; onSaved: (text: string) => void; onClose: () => void }) {
  const preparations = useLoad(`production-recipes:${outletId}`, async (signal) => (await listTargets({ kind: "preparation", outletId }, signal)).rows.filter((row) => row.recipe?.status === "active"));
  const [recipeId, setRecipeId] = useState("");
  const [batches, setBatches] = useState("1");
  const [output, setOutput] = useState("");
  const [batchNumber, setBatchNumber] = useState("");
  const [expiryOn, setExpiryOn] = useState("");
  const [note, setNote] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  // What the chosen recipe says: how much one batch gives and what it takes.
  const chosen = useLoad(`production-recipe:${recipeId}:${outletId}`, async (signal) => {
    if (!recipeId) return null;
    const recipe = await getRecipe(recipeId, outletId, signal);
    return { recipe, item: recipe.itemId ? await getItem(recipe.itemId, signal) : undefined };
  });
  const recipe = chosen.data?.recipe;
  const item: Item | undefined = chosen.data?.item;
  const times = parseQuantity(batches);
  const expected = recipe && times ? Math.round(recipe.usableYield * times * 1000) / 1000 : undefined;
  const big = recipe?.baseUnit ? BIG_UNIT[recipe.baseUnit] : undefined;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const own: Record<string, string> = {};
    if (!recipeId) own.recipeId = "Choose what was made.";
    if (times === undefined || times <= 0) own.batches = "Enter how many times the recipe was made.";
    const made = output.trim() === "" ? undefined : parseQuantity(output);
    if (output.trim() !== "" && (made === undefined || made <= 0)) own.quantity = "Enter a number above 0, with at most 3 decimals.";
    if (item?.trackExpiry && !expiryOn) own.expiryOn = "Enter the date it must be used by.";
    setFields(own);
    setMessage(undefined);
    if (Object.keys(own).length > 0 || times === undefined) return;
    setBusy(true);
    try {
      const saved = await createProduction(outletId, { recipeId, batches: times, quantity: made, unit: made === undefined ? undefined : big && big.factor > 1 ? (big.label === "L" ? "l" : big.label) : recipe?.baseUnit ?? undefined, batchNumber: batchNumber.trim() || undefined, expiryOn: expiryOn || undefined, note: note.trim() || undefined });
      onSaved(`${friendlyText(saved.quantity, saved.baseUnit)} of ${saved.itemName} added to the stock. Its ingredients were taken out.`);
    } catch (caught) {
      const read = readFormError(caught);
      setFields(read.fields);
      setMessage(read.message ?? (Object.keys(read.fields).some((name) => ["recipeId", "batches", "quantity", "expiryOn", "batchNumber"].includes(name)) ? undefined : Object.values(read.fields)[0]));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title="Record what was made"
      description={`A preparation made at ${outletName}. Its ingredients leave the stock and the preparation enters it.`}
      footer={
        <>
          <Button variant="secondary" size="lg" onClick={onClose}>
            Cancel
          </Button>
          <Button size="lg" type="submit" form="production-form" loading={busy}>
            Save
          </Button>
        </>
      }
    >
      <Loaded state={preparations} what="The preparations">
        {(options) =>
          options.length === 0 ? (
            <div className="py-2 text-sm">
              <p className="font-medium text-ink">No preparation has a recipe in use</p>
              <p className="mt-1 text-muted">Write the recipe of the preparation first, then record each batch here.</p>
              <Link href="/recipes/preparations" className="mt-3 inline-flex h-10 items-center rounded-control bg-brand px-4 text-sm font-medium text-on-brand hover:bg-brand-strong">
                Go to preparations
              </Link>
            </div>
          ) : (
            <form id="production-form" onSubmit={(event) => void save(event)} noValidate className="space-y-4 pb-1">
              {message && <FormAlert message={message} />}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_12rem]">
                <SelectField label="What was made" value={recipeId} onChange={(event) => (setRecipeId(event.target.value), setFields({}), setOutput(""))} error={fields.recipeId}>
                  <option value="">Choose a preparation</option>
                  {options.map((row) => (
                    <option key={row.recipe!.id} value={row.recipe!.id}>
                      {row.name}
                    </option>
                  ))}
                </SelectField>
                <TextField label="Times the recipe" inputMode="decimal" value={batches} onChange={(event) => (setBatches(event.target.value), setFields((old) => ({ ...old, batches: "" })))} error={fields.batches || undefined} />
              </div>
              {recipe && recipe.madeToOrder && <p className="rounded-control border border-warning/30 bg-warning-soft p-3 text-sm text-ink">{recipe.name} is made to order: no stock of it is kept, so there is nothing to record. Change that in its recipe if you make it in bulk.</p>}
              {recipe && !recipe.madeToOrder && recipe.baseUnit && (
                <>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <p className="mb-1.5 text-sm font-medium text-ink">The recipe gives</p>
                      <p className="flex h-11 items-center rounded-control bg-canvas px-3 text-[15px] tabular-nums text-ink">{expected === undefined ? "—" : friendlyText(expected, recipe.baseUnit)}</p>
                    </div>
                    <TextField label={`What came out, in ${big && big.factor > 1 ? big.label : recipe.baseUnit}`} optional inputMode="decimal" value={output} onChange={(event) => (setOutput(event.target.value), setFields((old) => ({ ...old, quantity: "" })))} error={fields.quantity || undefined} hint="Leave empty when it is what the recipe gives." />
                  </div>
                  {item?.trackBatches && (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <TextField label="Batch number" optional value={batchNumber} onChange={(event) => setBatchNumber(event.target.value)} error={fields.batchNumber} maxLength={40} hint="Left empty, one is given." />
                      {item.trackExpiry && <TextField label="Use by" type="date" value={expiryOn} onChange={(event) => (setExpiryOn(event.target.value), setFields((old) => ({ ...old, expiryOn: "" })))} error={fields.expiryOn || undefined} />}
                    </div>
                  )}
                  <section aria-label="Taken from stock">
                    <h3 className="mb-2 text-sm font-semibold text-ink">Taken from stock</h3>
                    <ul className="divide-y divide-line rounded-control border border-line">
                      {recipe.lines
                        .filter((line) => !line.optional)
                        .map((line) => (
                          <li key={line.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                            <span className="min-w-0 text-ink">
                              {line.itemName}
                              {line.substituteName && <span className="block text-xs text-muted">{line.substituteName} is being used instead</span>}
                            </span>
                            <span className="shrink-0 font-medium tabular-nums text-ink">{times ? friendlyText(Math.round(line.grossQuantity * times * 1000) / 1000, line.baseUnit) : "—"}</span>
                          </li>
                        ))}
                    </ul>
                  </section>
                  <TextField label="Note" optional value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} />
                </>
              )}
            </form>
          )
        }
      </Loaded>
    </Dialog>
  );
}

function ProductionDetail({ id, canReverse, onChanged, onClose }: { id: string; canReverse: boolean; onChanged: (text: string) => void; onClose: () => void }) {
  const detail = useLoad(`production:${id}`, (signal) => getProduction(id, signal));
  const [reversing, setReversing] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const production = detail.data;
  const reverse = async () => {
    if (reason.trim().length < 3) return setError("Enter a reason.");
    setBusy(true);
    setError(undefined);
    try {
      const done = await reverseProduction(id, reason.trim());
      onChanged(`Production ${done.number} taken back. The ingredients are in the stock again.`);
    } catch (caught) {
      const read = readFormError(caught);
      setError(read.fields.reason ?? read.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title={production ? `Production ${production.number}` : "Production"}
      description={production ? `${friendlyText(production.quantity, production.baseUnit)} of ${production.itemName} · ${whenText(production.createdAt)}${production.createdBy ? ` · ${production.createdBy}` : ""}` : undefined}
      footer={
        reversing ? (
          <>
            <Button variant="secondary" size="lg" onClick={() => setReversing(false)}>
              Keep it
            </Button>
            <Button size="lg" className="bg-danger hover:bg-danger/90" loading={busy} onClick={() => void reverse()}>
              Take it back
            </Button>
          </>
        ) : (
          <>
            {production?.status === "posted" && canReverse && (
              <Button variant="ghost" size="lg" className="text-danger sm:mr-auto" onClick={() => setReversing(true)}>
                Take this back
              </Button>
            )}
            <Button size="lg" onClick={onClose}>
              Close
            </Button>
          </>
        )
      }
    >
      <Loaded state={detail} what="The production">
        {(loaded) => (
          <div className="space-y-4 pb-1">
            {loaded.status === "reversed" && (
              <p className="rounded-control border border-danger/25 bg-danger-soft p-3 text-sm text-ink">
                Taken back by {loaded.reversedBy ?? "someone"} on {loaded.reversedAt ? whenText(loaded.reversedAt) : ""}: {loaded.reverseReason}
              </p>
            )}
            {reversing && <TextField label="Why is it being taken back?" value={reason} onChange={(event) => (setReason(event.target.value), setError(undefined))} error={error} maxLength={200} autoFocus hint="What was made leaves the stock and its ingredients return. This is recorded with your name." />}
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-muted">Times the recipe</dt>
                <dd className="font-medium tabular-nums text-ink">{plainNumber(loaded.batches)}</dd>
              </div>
              <div>
                <dt className="text-muted">The recipe gives</dt>
                <dd className="font-medium tabular-nums text-ink">{friendlyText(loaded.expectedQuantity, loaded.baseUnit)}</dd>
              </div>
              <div>
                <dt className="text-muted">Came out</dt>
                <dd className={cn("font-medium tabular-nums", loaded.quantity < loaded.expectedQuantity ? "text-warning" : "text-ink")}>{friendlyText(loaded.quantity, loaded.baseUnit)}</dd>
              </div>
              {loaded.costPaise !== null && (
                <div>
                  <dt className="text-muted">Cost of ingredients</dt>
                  <dd className="font-medium tabular-nums text-ink">{formatInr(loaded.costPaise)}</dd>
                </div>
              )}
            </dl>
            <section aria-label="Ingredients used">
              <h3 className="mb-2 text-sm font-semibold text-ink">Ingredients used</h3>
              <ul className="divide-y divide-line rounded-control border border-line">
                {(loaded.used ?? []).map((line) => (
                  <li key={line.itemName} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <span className="min-w-0 text-ink">{line.itemName}</span>
                    <span className="shrink-0 font-medium tabular-nums text-ink">{friendlyText(line.quantity, line.baseUnit)}</span>
                  </li>
                ))}
              </ul>
            </section>
            {loaded.note && <p className="text-sm text-ink">Note: {loaded.note}</p>}
          </div>
        )}
      </Loaded>
    </Dialog>
  );
}

function Productions({ outletId, outletName }: { outletId: string; outletName: string }) {
  const { session } = useSession();
  const manages = can(session, "recipes.manage");
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const list = useLoad(`productions:${outletId}:${page}`, (signal) => listProductions(outletId, page, signal));
  return (
    <>
      {notice && <Notice onClose={() => setNotice(undefined)}>{notice}</Notice>}
      {manages && (
        <div className="mb-3 flex justify-end">
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden className="size-4" />
            Record what was made
          </Button>
        </div>
      )}
      <Loaded state={list} what="The productions">
        {({ data: rows, meta }) =>
          rows.length === 0 ? (
            <Empty title={`Nothing made at ${outletName} has been recorded yet`} text="When the kitchen makes a batch of gravy or dough, record it here: the raw stock goes down and the preparation goes up." action={manages ? <Button onClick={() => setAdding(true)}>Record the first batch</Button> : undefined} />
          ) : (
            <>
              <Table
                label="Made in kitchen"
                head={
                  <>
                    <th scope="col" className={th}>
                      Production
                    </th>
                    <th scope="col" className={th}>
                      Preparation
                    </th>
                    <th scope="col" className={thRight}>
                      Made
                    </th>
                    {can(session, "inventory.costs") && (
                      <th scope="col" className={thRight}>
                        Cost
                      </th>
                    )}
                  </>
                }
              >
                {rows.map((row) => (
                  <tr key={row.id} className="cursor-pointer hover:bg-canvas/50" onClick={() => setOpen(row.id)}>
                    <td className={td}>
                      <button type="button" onClick={() => setOpen(row.id)} className="font-medium text-brand-strong underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand">
                        Production {row.number}
                      </button>
                      <span className="block text-xs text-muted">
                        {whenText(row.createdAt)}
                        {row.createdBy ? ` · ${row.createdBy}` : ""}
                      </span>
                    </td>
                    <td className={cn(td, "text-ink")}>
                      {row.itemName}
                      <span className="block text-xs text-muted">
                        {plainNumber(row.batches)} × the recipe
                      </span>
                    </td>
                    <td className={tdRight}>
                      <span className={cn("font-medium", row.status === "reversed" ? "text-muted line-through" : "text-ink")}>{friendlyText(row.quantity, row.baseUnit)}</span>
                      {row.status === "reversed" && (
                        <span className="mt-0.5 block">
                          <Badge tone="danger">Taken back</Badge>
                        </span>
                      )}
                    </td>
                    {row.costPaise !== null && <td className={tdRight}>{formatInr(row.costPaise)}</td>}
                  </tr>
                ))}
              </Table>
              <Pager meta={meta} shown={rows.length} onPage={setPage} />
            </>
          )
        }
      </Loaded>
      {adding && (
        <ProductionForm
          outletId={outletId}
          outletName={outletName}
          onClose={() => setAdding(false)}
          onSaved={(text) => {
            setAdding(false);
            setNotice(text);
            setPage(1);
            list.reload();
          }}
        />
      )}
      {open && (
        <ProductionDetail
          id={open}
          canReverse={manages}
          onClose={() => setOpen(undefined)}
          onChanged={(text) => {
            setOpen(undefined);
            setNotice(text);
            list.reload();
          }}
        />
      )}
    </>
  );
}

export function ProductionPage() {
  return (
    <RecipesPage tab="production" title="Made in kitchen" description={(outlet) => (outlet ? `Preparations made at ${outlet.name}: raw stock out, preparation in.` : "Preparations made in the kitchen.")}>
      {(outlet) => <Productions outletId={outlet.id} outletName={outlet.name} />}
    </RecipesPage>
  );
}

// --- Substitutes -----------------------------------------------------------------

function SubstituteForm({ onSaved, onClose }: { onSaved: (text: string) => void; onClose: () => void }) {
  const [item, setItem] = useState<Item>();
  const [substitute, setSubstitute] = useState<Item>();
  const [ratio, setRatio] = useState("1");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const own: Record<string, string> = {};
    if (!item) own.itemId = "Choose the ingredient.";
    if (!substitute) own.substituteItemId = "Choose what can be used instead.";
    const value = Number(ratio);
    if (!/^\d{1,5}(\.\d{1,4})?$/.test(ratio.trim()) || value <= 0) own.ratio = "Enter a number above 0.";
    setFields(own);
    setMessage(undefined);
    if (Object.keys(own).length > 0 || !item || !substitute) return;
    setBusy(true);
    try {
      await createSubstitute({ itemId: item.id, substituteItemId: substitute.id, ratio: value });
      onSaved(`${substitute.name} can now be used in place of ${item.name}. Switch it on when you need it.`);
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
      title="Add a substitute"
      description="An ingredient the kitchen may use when another has run out. Every outlet can then switch it on for itself."
      footer={
        <>
          <Button variant="secondary" size="lg" onClick={onClose}>
            Cancel
          </Button>
          <Button size="lg" type="submit" form="substitute-form" loading={busy}>
            Add substitute
          </Button>
        </>
      }
    >
      <form id="substitute-form" onSubmit={(event) => void save(event)} noValidate className="space-y-4 pb-1">
        {message && <FormAlert message={message} />}
        <ItemPicker label="Ingredient in the recipes" value={item} onPick={(picked) => (setItem(picked), setFields((old) => ({ ...old, itemId: "" })))} error={fields.itemId || undefined} exclude={substitute ? [substitute.id] : []} autoFocus />
        <ItemPicker label="Can be replaced by" value={substitute} onPick={(picked) => (setSubstitute(picked), setFields((old) => ({ ...old, substituteItemId: "" })))} error={fields.substituteItemId || undefined} exclude={item ? [item.id] : []} />
        <TextField
          label={item && substitute ? `${substitute.baseUnit} of ${substitute.name} for 1 ${item.baseUnit} of ${item.name}` : "How much of the substitute for 1 of the ingredient"}
          inputMode="decimal"
          value={ratio}
          onChange={(event) => (setRatio(event.target.value), setFields((old) => ({ ...old, ratio: "" })))}
          error={fields.ratio || undefined}
          hint="1 when the same amount is used. 1.1 when a little more is needed."
          className="max-w-md"
        />
      </form>
    </Dialog>
  );
}

function SwitchOn({ substitute, outletId, outletName, onDone, onClose }: { substitute: Substitute; outletId: string; outletName: string; onDone: (text: string) => void; onClose: () => void }) {
  const [until, setUntil] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const start = async () => {
    const endsAt = until ? new Date(until) : undefined;
    if (endsAt && (Number.isNaN(endsAt.getTime()) || endsAt.getTime() <= Date.now())) return setError("Choose a time in the future.");
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    try {
      await startSubstitution(outletId, { substituteId: substitute.id, endsAt: endsAt?.toISOString(), note: note.trim() || undefined });
      onDone(`${substitute.substituteName} is now used in place of ${substitute.itemName} at ${outletName}.`);
    } catch (caught) {
      const read = readFormError(caught);
      setError(read.fields.endsAt);
      setMessage(read.message ?? (read.fields.endsAt ? undefined : Object.values(read.fields)[0]));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Use ${substitute.substituteName} instead of ${substitute.itemName}?`}
      description={`At ${outletName} only. From now on, every dish sold here takes ${plainNumber(substitute.ratio)} ${substitute.substituteUnit} of ${substitute.substituteName} for each ${substitute.itemUnit} of ${substitute.itemName} in its recipe.`}
      footer={
        <>
          <Button variant="secondary" size="lg" onClick={onClose}>
            Cancel
          </Button>
          <Button size="lg" loading={busy} onClick={() => void start()}>
            Switch on
          </Button>
        </>
      }
    >
      <div className="space-y-4 pb-1">
        {message && <FormAlert message={message} />}
        <TextField label="Switch off by itself at" optional type="datetime-local" value={until} onChange={(event) => (setUntil(event.target.value), setError(undefined))} error={error} hint="Leave empty to keep it on until you switch it off." />
        <TextField label="Why" optional value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} placeholder="For example not delivered today" />
      </div>
    </Dialog>
  );
}

function Substitutes({ outletId, outletName }: { outletId: string; outletName: string }) {
  const { session } = useSession();
  const manages = can(session, "recipes.manage");
  const [adding, setAdding] = useState(false);
  const [starting, setStarting] = useState<Substitute>();
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState<{ text: string; tone?: "success" | "danger" }>();
  const [busy, setBusy] = useState<string>();
  const list = useLoad(`substitutes:${outletId}`, (signal) => listSubstitutes(outletId, signal));
  const history = useLoad(`substitutions:${outletId}:${page}`, (signal) => listSubstitutions(outletId, page, signal));
  const refresh = () => {
    list.reload();
    history.reload();
  };
  const act = async (id: string, work: () => Promise<unknown>, done: string) => {
    setBusy(id);
    try {
      await work();
      setNotice({ text: done });
      refresh();
    } catch (caught) {
      setNotice({ text: readFormError(caught).message ?? "This could not be done. Please try again.", tone: "danger" });
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <>
      {notice && (
        <Notice tone={notice.tone} onClose={() => setNotice(undefined)}>
          {notice.text}
        </Notice>
      )}
      {manages && (
        <div className="mb-3 flex justify-end">
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden className="size-4" />
            Add a substitute
          </Button>
        </div>
      )}
      <Loaded state={list} what="The substitutes">
        {(rows) =>
          rows.length === 0 ? (
            <Empty title="No substitutes yet" text="Say what the kitchen may use when an ingredient runs out, such as another brand of oil. When it is switched on, sales take the substitute from stock instead." action={manages ? <Button onClick={() => setAdding(true)}>Add the first substitute</Button> : undefined} />
          ) : (
            <Table
              label="Substitutes"
              head={
                <>
                  <th scope="col" className={th}>
                    Ingredient
                  </th>
                  <th scope="col" className={th}>
                    Can be replaced by
                  </th>
                  <th scope="col" className={th}>
                    At {outletName}
                  </th>
                  <th scope="col" className={thRight}>
                    <span className="sr-only">Actions</span>
                  </th>
                </>
              }
            >
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className={cn(td, "font-medium text-ink")}>{row.itemName}</td>
                  <td className={cn(td, "text-ink")}>
                    {row.substituteName}
                    <span className="block text-xs text-muted">
                      {plainNumber(row.ratio)} {row.substituteUnit} for each {row.itemUnit}
                    </span>
                  </td>
                  <td className={td}>
                    {row.active ? (
                      <>
                        <Badge tone="warning">In use now</Badge>
                        <span className="mt-0.5 block text-xs text-muted">
                          Since {whenText(row.active.since)}
                          {row.active.endsAt ? ` · until ${whenText(row.active.endsAt)}` : ""}
                        </span>
                      </>
                    ) : (
                      <span className="text-sm text-muted">Not in use</span>
                    )}
                  </td>
                  <td className={tdRight}>
                    {manages && (
                      <span className="inline-flex gap-2">
                        {row.active ? (
                          <Button variant="secondary" size="sm" loading={busy === row.id} onClick={() => void act(row.id, () => endSubstitution(outletId, row.active!.id), `Back to ${row.itemName} at ${outletName}.`)}>
                            Switch off
                          </Button>
                        ) : (
                          <>
                            <Button size="sm" disabled={rows.some((other) => other.itemId === row.itemId && other.active)} onClick={() => setStarting(row)}>
                              Switch on
                            </Button>
                            <Button variant="ghost" size="sm" className="text-danger" loading={busy === row.id} onClick={() => void act(row.id, () => removeSubstitute(row.id), `${row.substituteName} is no longer a substitute for ${row.itemName}.`)}>
                              Remove
                            </Button>
                          </>
                        )}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          )
        }
      </Loaded>
      <Loaded state={history} what="The history">
        {({ data: rows, meta }) =>
          rows.length === 0 ? null : (
            <section aria-label="History" className="mt-8">
              <h2 className="mb-3 text-base font-semibold text-ink">When substitutes were used at {outletName}</h2>
              <Panel>
                <ul className="divide-y divide-line">
                  {rows.map((row) => (
                    <li key={row.id} className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                      <span className="min-w-0">
                        <span className="font-medium text-ink">
                          {row.substituteName} instead of {row.itemName}
                        </span>
                        {row.note && <span className="block text-muted">{row.note}</span>}
                      </span>
                      <span className="shrink-0 text-muted sm:text-right">
                        <span className="block">
                          From {whenText(row.startedAt)}
                          {row.startedBy ? ` · ${row.startedBy}` : ""}
                        </span>
                        <span className="block">{row.endedAt ? `To ${whenText(row.endedAt)}${row.endedBy ? ` · ${row.endedBy}` : " · ended by itself"}` : "Still in use"}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </Panel>
              <Pager meta={meta} shown={rows.length} onPage={setPage} />
            </section>
          )
        }
      </Loaded>
      {adding && (
        <SubstituteForm
          onClose={() => setAdding(false)}
          onSaved={(text) => {
            setAdding(false);
            setNotice({ text });
            refresh();
          }}
        />
      )}
      {starting && (
        <SwitchOn
          substitute={starting}
          outletId={outletId}
          outletName={outletName}
          onClose={() => setStarting(undefined)}
          onDone={(text) => {
            setStarting(undefined);
            setNotice({ text });
            setPage(1);
            refresh();
          }}
        />
      )}
    </>
  );
}

export function SubstitutesPage() {
  return (
    <RecipesPage tab="substitutes" title="Substitutes" description="What the kitchen may use when an ingredient has run out, so stock and cost stay right.">
      {(outlet) => <Substitutes outletId={outlet.id} outletName={outlet.name} />}
    </RecipesPage>
  );
}

