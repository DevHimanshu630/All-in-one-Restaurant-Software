"use client";

import { Plus, Trash2 } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { ItemPicker, Loaded, QuantityField, useLoad } from "@/components/inventory/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { readFormError } from "@/lib/auth";
import { whenText } from "@/lib/cash-register";
import { cn } from "@/lib/cn";
import { baseText, BIG_UNIT, enteredText, friendlyText, getItem, type Item, parseQuantity, plainNumber } from "@/lib/inventory";
import { formatInr } from "@/lib/money";
import { activateRecipe, archiveRecipe, copyRecipe, costText, createRecipe, getRecipe, grossOf, KIND_WORDS, kitchenUnit, listTargets, parsePercent, percentText, type Recipe, type RecipeInput, type RecipeTarget, saveRecipe, STATUS_LABELS, unitValue } from "@/lib/recipes";

interface DraftLine {
  key: number;
  item?: Item;
  quantity: string;
  unit: string;
  wastage: string;
  optional: boolean;
  /** The line as it was loaded, to show its cost until it is changed. */
  saved?: Recipe["lines"][number];
}
type Problems = Record<number, Record<string, string>>;

let nextKey = 1;
const emptyLine = (): DraftLine => ({ key: nextKey++, quantity: "", unit: "", wastage: "", optional: false });

interface Draft {
  mode: "own" | "multiple";
  multiplier: string;
  yieldQuantity: string;
  yieldUnit: string;
  loss: string;
  madeToOrder: boolean;
  note: string;
  lines: DraftLine[];
}

const blankDraft = (made?: Item): Draft => ({
  mode: "own",
  multiplier: "0.5",
  yieldQuantity: "1",
  yieldUnit: made ? (made.units.find((unit) => unit.label === BIG_UNIT[made.baseUnit].label)?.value ?? made.baseUnit) : "",
  loss: "",
  madeToOrder: false,
  note: "",
  lines: [emptyLine()],
});

/** Text that tells two drafts apart, to know whether anything was changed. */
const fingerprint = (draft: Draft) => JSON.stringify([draft.mode, draft.multiplier, draft.yieldQuantity, draft.yieldUnit, draft.loss, draft.madeToOrder, draft.note, draft.lines.map((line) => [line.item?.id, line.quantity, line.unit, line.wastage, line.optional])]);

/** The recipe of a dish, an add-on or a preparation: read it, write it, put it in use. */
export function RecipeEditor({ outletId, target, recipeId, canEdit, showCosts, onClose, onChanged }: { outletId: string; target: RecipeTarget; recipeId?: string; canEdit: boolean; showCosts: boolean; onClose: () => void; onChanged: (text: string) => void }) {
  // Which version is on screen: the current one, or an older one being read.
  const [viewing, setViewing] = useState(recipeId);
  const [draft, setDraft] = useState<Draft>();
  const [clean, setClean] = useState("");
  const [problems, setProblems] = useState<Problems>({});
  const [fields, setFields] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [copying, setCopying] = useState(false);
  /** Set once the editor has moved on from an out-of-date version by itself. */
  const asked = useRef(false);

  const loaded = useLoad(`recipe:${viewing ?? "new"}:${outletId}`, async (signal) => {
    const recipe = viewing ? await getRecipe(viewing, outletId, signal) : undefined;
    const made = target.itemId ? await getItem(target.itemId, signal) : undefined;
    const items = await Promise.all((recipe?.lines ?? []).map((line) => getItem(line.itemId, signal)));
    return { recipe, made, items };
  });
  const recipe = loaded.data?.recipe;
  const made = loaded.data?.made;

  useEffect(() => {
    if (!loaded.data || loaded.loading) return;
    const { recipe: current, made: makes, items } = loaded.data;
    // Opened from a list that had not caught up: go to the version in use now.
    const latest = current?.versions.find((version) => version.status !== "superseded");
    if (current?.status === "superseded" && current.id === recipeId && latest && !asked.current) {
      asked.current = true;
      setViewing(latest.id);
      return;
    }
    const next: Draft = current
      ? {
          mode: current.multiplier === null ? "own" : "multiple",
          multiplier: current.multiplier === null ? "0.5" : plainNumber(current.multiplier).replaceAll(",", ""),
          yieldQuantity: plainNumber(current.yieldQuantity).replaceAll(",", ""),
          yieldUnit: makes && current.yieldUnit ? unitValue(makes, current.yieldUnit) : (makes?.baseUnit ?? ""),
          loss: current.lossPercent ? String(current.lossPercent) : "",
          madeToOrder: current.madeToOrder,
          note: current.note ?? "",
          lines: current.lines.map((line, index) => ({
            key: nextKey++,
            item: items[index],
            quantity: plainNumber(line.enteredQuantity).replaceAll(",", ""),
            unit: unitValue(items[index], line.enteredUnit),
            wastage: line.wastagePercent ? String(line.wastagePercent) : "",
            optional: line.optional,
            saved: line,
          })),
        }
      : blankDraft(makes);
    setDraft(next);
    setClean(fingerprint(next));
    setProblems({});
    setFields({});
    setMessage(undefined);
  }, [loaded.data, loaded.loading, recipeId]);

  const words = KIND_WORDS[target.kind];
  /** The version that is not an older one: what "the recipe" means today. */
  const current = recipe?.versions.find((version) => version.status !== "superseded");
  const status = recipe?.status;
  const readOnly = !canEdit || status === "superseded";
  const dirty = draft !== undefined && fingerprint(draft) !== clean;
  const isSize = target.kind === "dish" && target.variantId !== null;
  const title = recipe?.name ?? (target.detail && target.kind === "dish" && !target.base ? `${target.name} (${target.detail})` : target.name);

  const change = (patch: Partial<Draft>) => setDraft((old) => (old ? { ...old, ...patch } : old));
  const changeLine = (key: number, patch: Partial<DraftLine>) => {
    setDraft((old) => (old ? { ...old, lines: old.lines.map((line) => (line.key === key ? { ...line, ...patch, saved: undefined } : line)) } : old));
    setProblems((old) => {
      if (!old[key]) return old;
      const next = { ...old };
      delete next[key];
      return next;
    });
    setMessage(undefined);
  };
  const clearField = (name: string) => setFields((old) => (name in old ? Object.fromEntries(Object.entries(old).filter(([field]) => field !== name)) : old));

  /** Checks the form the way the server will. Returns what to send, or nothing when something is wrong. */
  const read = (needIngredient: boolean): { input: RecipeInput; sent: DraftLine[] } | undefined => {
    if (!draft) return undefined;
    const found: Problems = {};
    const own: Record<string, string> = {};
    if (draft.mode === "multiple") {
      const times = Number(draft.multiplier);
      if (!/^\d{1,3}(\.\d{1,3})?$/.test(draft.multiplier.trim()) || times <= 0 || times > 100) own.multiplier = "Enter a number above 0, such as 0.5.";
      setProblems({});
      setFields(own);
      setMessage(undefined);
      return Object.keys(own).length > 0 ? undefined : { input: { multiplier: times, lines: [], note: draft.note.trim() || undefined }, sent: [] };
    }
    const yieldQuantity = parseQuantity(draft.yieldQuantity);
    if (yieldQuantity === undefined || yieldQuantity <= 0) own.yieldQuantity = `Enter how ${target.kind === "preparation" ? "much" : "many portions"} this recipe makes.`;
    const loss = parsePercent(draft.loss);
    if (loss === undefined) own.lossPercent = "Enter 0 to 90.";
    const sent: DraftLine[] = [];
    const lines: RecipeInput["lines"] = [];
    for (const line of draft.lines) {
      if (!line.item && line.quantity.trim() === "") continue;
      const errors: Record<string, string> = {};
      if (!line.item) errors.itemId = "Choose an ingredient.";
      const quantity = parseQuantity(line.quantity);
      if (quantity === undefined || quantity <= 0) errors.quantity = line.quantity.trim() === "" ? "Enter a quantity." : "Enter a number above 0, with at most 3 decimals.";
      const wastage = parsePercent(line.wastage);
      if (wastage === undefined) errors.wastagePercent = "Enter 0 to 90.";
      if (Object.keys(errors).length > 0) found[line.key] = errors;
      else if (line.item && quantity !== undefined && wastage !== undefined) {
        sent.push(line);
        lines.push({ itemId: line.item.id, quantity, unit: line.unit, wastagePercent: wastage, optional: line.optional });
      }
    }
    const bad = Object.keys(found).length > 0 || Object.keys(own).length > 0;
    setProblems(found);
    setFields(own);
    const noneCounted = !lines.some((line) => !line.optional);
    setMessage(!bad && needIngredient && noneCounted ? "Add at least one ingredient that is counted before putting the recipe in use." : undefined);
    if (bad || (needIngredient && noneCounted)) return undefined;
    return {
      input: { multiplier: null, yieldQuantity, yieldUnit: target.kind === "preparation" ? draft.yieldUnit : undefined, lossPercent: loss, madeToOrder: target.kind === "preparation" ? draft.madeToOrder : false, note: draft.note.trim() || undefined, lines },
      sent,
    };
  };

  const fail = (caught: unknown, sent: DraftLine[]) => {
    const error = readFormError(caught);
    const onLines: Problems = {};
    const rest: Record<string, string> = {};
    for (const [field, text] of Object.entries(error.fields)) {
      const match = /^lines\.(\d+)\.(\w+)$/.exec(field);
      const line = match ? sent[Number(match[1])] : undefined;
      if (match && line) onLines[line.key] = { ...onLines[line.key], [match[2] === "unit" ? "quantity" : match[2]]: text };
      else rest[field] = text;
    }
    setProblems(onLines);
    setFields(rest);
    setMessage(error.message ?? rest.lines ?? (Object.keys(onLines).length === 0 && !rest.yieldQuantity && !rest.multiplier && !rest.lossPercent ? Object.values(rest)[0] : undefined));
  };

  const run = async (name: string, use: boolean) => {
    const ready = read(use || status === "active");
    if (!ready) return;
    setBusy(name);
    try {
      let saved: Recipe;
      if (!recipe) {
        saved = await createRecipe({ kind: target.kind, menuItemId: target.menuItemId, variantId: target.variantId, optionId: target.optionId, itemId: target.itemId, ...ready.input, activate: use }, outletId);
      } else {
        saved = await saveRecipe(recipe.id, ready.input, outletId);
        if (use && saved.status !== "active") saved = await activateRecipe(saved.id, outletId);
      }
      const text =
        saved.status === "active"
          ? recipe?.status === "active" && saved.version !== recipe.version
            ? `${saved.name} saved as version ${saved.version}. Version ${recipe.version} is kept to read.`
            : `${saved.name} is in use. Selling it now takes its ingredients from stock.`
          : `${saved.name} saved as a draft. It is not used until you put it in use.`;
      onChanged(text);
    } catch (caught) {
      fail(caught, ready.sent);
    } finally {
      setBusy(undefined);
    }
  };

  const act = async (name: string, work: () => Promise<Recipe>, done: (saved: Recipe) => string) => {
    setBusy(name);
    setMessage(undefined);
    try {
      onChanged(done(await work()));
    } catch (caught) {
      fail(caught, []);
    } finally {
      setBusy(undefined);
    }
  };

  const chosen = (draft?.lines ?? []).flatMap((line) => (line.item ? [line.item.id] : []));
  const cost = recipe?.cost ?? null;
  const unpriced = (recipe?.lines ?? []).filter((line) => line.noPrice).map((line) => line.itemName);
  const perLabel = target.kind === "preparation" && recipe?.baseUnit ? `Cost per ${BIG_UNIT[recipe.baseUnit].label}` : `Cost per ${words.unit}`;

  return (
    <Dialog
      open
      size="xl"
      onClose={onClose}
      title={title}
      description={recipe ? `${STATUS_LABELS[recipe.status]} · version ${recipe.version} · last changed ${whenText(recipe.updatedAt)}${recipe.updatedBy ? ` by ${recipe.updatedBy}` : ""}` : `New recipe for this ${words.one}. Choose what goes into it.`}
      footer={
        readOnly ? (
          <>
            {status === "superseded" && current && (
              <Button variant="secondary" size="lg" className="sm:mr-auto" onClick={() => setViewing(current.id)}>
                Back to the current version
              </Button>
            )}
            <Button size="lg" onClick={onClose}>
              Close
            </Button>
          </>
        ) : (
          <>
            {status === "active" && (
              <Button variant="ghost" size="lg" className="text-danger sm:mr-auto" disabled={busy !== undefined} loading={busy === "archive"} onClick={() => void act("archive", () => archiveRecipe(recipe!.id, outletId), (saved) => `${saved.name} archived. Selling it no longer takes stock.`)}>
                Stop using this recipe
              </Button>
            )}
            <Button variant="secondary" size="lg" onClick={onClose}>
              Cancel
            </Button>
            {status === "active" ? (
              <Button size="lg" type="submit" form="recipe-form" loading={busy === "save"} disabled={busy !== undefined || !dirty}>
                Save changes
              </Button>
            ) : (
              <>
                <Button variant="secondary" size="lg" loading={busy === "draft"} disabled={busy !== undefined} onClick={() => void run("draft", false)}>
                  {status === "archived" ? "Save" : "Save draft"}
                </Button>
                <Button size="lg" type="submit" form="recipe-form" loading={busy === "save"} disabled={busy !== undefined}>
                  Save and put in use
                </Button>
              </>
            )}
          </>
        )
      }
    >
      <Loaded state={{ data: draft && !loaded.failed ? draft : undefined, failed: loaded.failed, reload: loaded.reload }} what="The recipe">
        {(form) => (
          <form
            id="recipe-form"
            noValidate
            className="space-y-5 pb-1"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              void run("save", true);
            }}
          >
            {message && <FormAlert message={message} />}
            {status === "superseded" && <p className="rounded-control border border-line bg-canvas p-3 text-sm text-ink">This is an older version, kept to read. It is no longer used and cannot be changed.</p>}
            {status === "active" && !readOnly && <p className="rounded-control border border-line bg-canvas/60 p-3 text-sm text-muted">This recipe is in use. Saving a change keeps version {recipe!.version} to read and makes version {recipe!.version + 1}; sales from then on use the new one.</p>}

            {isSize && !readOnly && (
              <fieldset>
                <legend className="mb-2 text-sm font-medium text-ink">How is this size made?</legend>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {(
                    [
                      ["own", "With its own ingredients", "Write the quantities for this size."],
                      ["multiple", "As a share of the recipe for all sizes", "For example a half plate is 0.5 of it."],
                    ] as const
                  ).map(([value, label, hint]) => (
                    <label key={value} className="flex cursor-pointer items-start gap-3 rounded-control border border-line p-3 has-[:checked]:border-brand has-[:checked]:bg-brand-soft">
                      <input type="radio" name="recipe-mode" checked={form.mode === value} onChange={() => change({ mode: value })} className="mt-1 size-4 accent-brand" />
                      <span>
                        <span className="block text-sm font-medium text-ink">{label}</span>
                        <span className="block text-sm text-muted">{hint}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            {form.mode === "multiple" ? (
              <div className="max-w-xs">
                <TextField label="Times the recipe for all sizes" inputMode="decimal" value={form.multiplier} disabled={readOnly} onChange={(event) => (change({ multiplier: event.target.value }), clearField("multiplier"))} error={fields.multiplier} hint={recipe && recipe.multiplier !== null && !recipe.baseRecipeId ? "The recipe for all sizes is not in use yet." : "0.5 for half, 1.5 for one and a half."} />
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  {target.kind === "preparation" && made ? (
                    <QuantityField label="This recipe makes" value={form.yieldQuantity} onChange={(value) => (change({ yieldQuantity: value }), clearField("yieldQuantity"))} unit={form.yieldUnit} units={made.units} onUnit={(unit) => change({ yieldUnit: unit })} error={fields.yieldQuantity} disabled={readOnly} />
                  ) : (
                    <TextField label="Portions this recipe makes" inputMode="decimal" value={form.yieldQuantity} disabled={readOnly} onChange={(event) => (change({ yieldQuantity: event.target.value }), clearField("yieldQuantity"))} error={fields.yieldQuantity} hint={fields.yieldQuantity ? undefined : "1 when you write it for one plate."} />
                  )}
                  <TextField label="Lost in cooking" optional inputMode="decimal" value={form.loss} disabled={readOnly} onChange={(event) => (change({ loss: event.target.value }), clearField("lossPercent"))} error={fields.lossPercent} trailing={<span className="pr-3 text-sm text-muted">%</span>} placeholder="0" hint={fields.lossPercent ? undefined : "What boils away or sticks to the pan."} />
                  {recipe && (
                    <div className="col-span-2">
                      <p className="mb-1.5 text-sm font-medium text-ink">After cooking</p>
                      <p className="flex h-11 items-center rounded-control bg-canvas px-3 text-[15px] tabular-nums text-ink">{recipe.baseUnit ? friendlyText(recipe.usableYield, recipe.baseUnit) : `${plainNumber(recipe.usableYield)} portion${recipe.usableYield === 1 ? "" : "s"}`}</p>
                    </div>
                  )}
                </div>
                {target.kind === "preparation" && (
                  <label className="flex cursor-pointer items-start gap-3 rounded-control border border-line p-3 has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[:disabled]:cursor-default">
                    <input type="checkbox" checked={form.madeToOrder} disabled={readOnly} onChange={(event) => change({ madeToOrder: event.target.checked })} className="mt-1 size-4 accent-brand" />
                    <span>
                      <span className="block text-sm font-medium text-ink">Made to order, no stock kept</span>
                      <span className="block text-sm text-muted">Selling a dish then takes the raw ingredients of this preparation. Leave it off when you make it in bulk and record each batch under Made in kitchen.</span>
                    </span>
                  </label>
                )}

                <section aria-label="Ingredients">
                  <h3 className="mb-2 text-sm font-semibold text-ink">Ingredients</h3>
                  {readOnly ? (
                    form.lines.length === 0 ? (
                      <p className="text-sm text-muted">No ingredients.</p>
                    ) : (
                      <ul className="divide-y divide-line rounded-control border border-line">
                        {(recipe?.lines ?? []).map((line) => (
                          <li key={line.id} className="flex items-start justify-between gap-3 px-3 py-2.5 text-sm">
                            <span className="min-w-0">
                              <span className="block font-medium text-ink">
                                {line.itemName}
                                {line.isPreparation && <span className="ml-2 align-middle"><Badge>Preparation</Badge></span>}
                              </span>
                              <span className="block text-xs text-muted">
                                {line.wastagePercent > 0 ? `${line.wastagePercent}% lost in trimming: take ${baseText(line.grossQuantity, line.baseUnit)} from stock` : ""}
                                {line.optional ? `${line.wastagePercent > 0 ? " · " : ""}Not counted in cost or stock` : ""}
                                {line.substituteName ? `${line.wastagePercent > 0 || line.optional ? " · " : ""}${line.substituteName} is being used instead` : ""}
                              </span>
                            </span>
                            <span className="shrink-0 text-right">
                              <span className="block font-medium tabular-nums text-ink">{enteredText(line.enteredQuantity, line.enteredUnit)}</span>
                              {showCosts && line.costPaise !== null && <span className="block text-xs tabular-nums text-muted">{costText(line.costPaise)}</span>}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )
                  ) : (
                    <>
                      <ol className="space-y-3">
                        {form.lines.map((line, index) => {
                          const errors = problems[line.key] ?? {};
                          const quantity = parseQuantity(line.quantity);
                          const wastage = parsePercent(line.wastage) ?? 0;
                          const factor = line.item?.units.find((unit) => unit.value === line.unit)?.factor ?? 1;
                          return (
                            <li key={line.key} className="rounded-control border border-line bg-canvas/40 p-3">
                              <div className="flex items-start gap-2">
                                <div className="min-w-0 flex-1">
                                  <ItemPicker label={`Ingredient ${index + 1}`} value={line.item} exclude={[...chosen.filter((id) => id !== line.item?.id), ...(target.itemId ? [target.itemId] : [])]} error={errors.itemId} onPick={(item) => changeLine(line.key, { item, unit: item ? kitchenUnit(item) : "" })} />
                                </div>
                                <Button variant="ghost" className="mt-[26px] px-2.5" aria-label={`Remove ingredient ${index + 1}`} onClick={() => change({ lines: form.lines.filter((entry) => entry.key !== line.key) })}>
                                  <Trash2 aria-hidden className="size-4" />
                                </Button>
                              </div>
                              {line.item && (
                                <>
                                  <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
                                    <QuantityField label="Quantity" value={line.quantity} onChange={(value) => changeLine(line.key, { quantity: value })} unit={line.unit} units={line.item.units} onUnit={(unit) => changeLine(line.key, { unit })} error={errors.quantity} />
                                    <TextField label="Lost in trimming" optional inputMode="decimal" value={line.wastage} onChange={(event) => changeLine(line.key, { wastage: event.target.value })} error={errors.wastagePercent} trailing={<span className="pr-3 text-sm text-muted">%</span>} placeholder="0" />
                                    <div>
                                      <p className="mb-1.5 text-sm font-medium text-ink">Taken from stock</p>
                                      <p className="flex h-11 items-center justify-end rounded-control bg-canvas px-3 text-[15px] tabular-nums text-ink">{quantity === undefined || quantity <= 0 ? "—" : friendlyText(grossOf(quantity * factor, wastage), line.item.baseUnit)}</p>
                                    </div>
                                    {showCosts && (
                                      <div>
                                        <p className="mb-1.5 text-sm font-medium text-ink">Cost</p>
                                        <p className={cn("flex h-11 items-center justify-end rounded-control bg-canvas px-3 text-[15px] tabular-nums", line.saved?.noPrice ? "text-warning" : "text-ink")}>{line.optional ? "Not counted" : line.saved ? (line.saved.noPrice ? "No price yet" : line.saved.costPaise === null ? "—" : costText(line.saved.costPaise)) : "After saving"}</p>
                                      </div>
                                    )}
                                  </div>
                                  <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm text-ink">
                                    <input type="checkbox" checked={line.optional} onChange={(event) => changeLine(line.key, { optional: event.target.checked })} className="size-4 accent-brand" />
                                    Not always used (a garnish, say): do not count it in the cost or take it from stock
                                  </label>
                                  {line.saved?.substituteName && <p className="mt-2 text-sm text-muted">{line.saved.substituteName} is being used instead at this outlet.</p>}
                                </>
                              )}
                            </li>
                          );
                        })}
                      </ol>
                      <Button variant="secondary" className="mt-3" onClick={() => change({ lines: [...form.lines, emptyLine()] })}>
                        <Plus aria-hidden className="size-4" />
                        Add an ingredient
                      </Button>
                    </>
                  )}
                </section>
              </>
            )}

            {showCosts && cost && (
              <section aria-label="Cost" className="rounded-control border border-line bg-canvas/50 p-4">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
                  <div>
                    <dt className="text-muted">Cost of the recipe</dt>
                    <dd className="mt-0.5 text-base font-semibold tabular-nums text-ink">{costText(cost.batchPaise)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">{perLabel}</dt>
                    <dd className="mt-0.5 text-base font-semibold tabular-nums text-ink">{costText(cost.costPaise)}</dd>
                  </div>
                  {recipe?.netPricePaise !== null && recipe?.netPricePaise !== undefined && (
                    <div>
                      <dt className="text-muted">Price before GST</dt>
                      <dd className="mt-0.5 text-base font-semibold tabular-nums text-ink">{formatInr(recipe.netPricePaise)}</dd>
                    </div>
                  )}
                  {target.kind === "dish" && !target.base && (
                    <div>
                      <dt className="text-muted">Food cost</dt>
                      <dd className="mt-0.5 flex flex-wrap items-center gap-2 text-base font-semibold tabular-nums text-ink">
                        {cost.foodCostPercent === null ? "Not available" : percentText(cost.foodCostPercent)}
                        {cost.foodCostPercent !== null && recipe?.targetPercent !== null && recipe?.targetPercent !== undefined && <Badge tone={cost.aboveTarget ? "danger" : "success"}>{cost.aboveTarget ? `Above the ${recipe.targetPercent}% target` : `Within the ${recipe.targetPercent}% target`}</Badge>}
                      </dd>
                    </div>
                  )}
                </dl>
                {!cost.complete && <p className="mt-3 text-sm text-warning">{unpriced.length > 0 ? `No price yet for ${unpriced.join(", ")}: the cost above leaves ${unpriced.length === 1 ? "it" : "them"} out. Record a purchase to give ${unpriced.length === 1 ? "it" : "them"} a price.` : "An ingredient has no price yet, so this cost is not complete."}</p>}
                {dirty && <p className="mt-3 text-sm text-muted">You have changed the recipe. The cost is worked out again when you save.</p>}
                <p className="mt-3 text-xs text-muted">Costs are what this outlet paid on average, without GST.</p>
              </section>
            )}

            {!readOnly && <TextField label="Note for the kitchen" optional value={form.note} onChange={(event) => change({ note: event.target.value })} maxLength={500} />}
            {readOnly && recipe?.note && <p className="text-sm text-ink">Note: {recipe.note}</p>}

            {recipe && (recipe.versions.length > 1 || (canEdit && target.kind === "dish" && recipe.status !== "superseded")) && (
              <section aria-label="Versions" className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-4 text-sm">
                {recipe.versions.length > 1 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-muted">Versions</span>
                    {recipe.versions.map((version) => (
                      <button key={version.id} type="button" aria-pressed={version.id === recipe.id} onClick={() => setViewing(version.id)} title={`${STATUS_LABELS[version.status]} · ${whenText(version.updatedAt)}${version.updatedBy ? ` · ${version.updatedBy}` : ""}`} className={cn("h-8 rounded-full border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand", version.id === recipe.id ? "border-brand bg-brand-soft text-brand-strong" : "border-line bg-surface text-muted hover:text-ink")}>
                        {version.version}
                        {version.status === "active" ? " · in use" : ""}
                      </button>
                    ))}
                  </div>
                )}
                {canEdit && target.kind === "dish" && recipe.status !== "superseded" && (
                  <Button variant="ghost" className="sm:ml-auto" onClick={() => setCopying(true)}>
                    Copy to another dish
                  </Button>
                )}
              </section>
            )}
          </form>
        )}
      </Loaded>
      {copying && recipe && (
        <CopyDialog
          recipe={recipe}
          onClose={() => setCopying(false)}
          onCopied={(copy) => {
            setCopying(false);
            onChanged(`Copied to ${copy.name} as a draft. Open it to check the quantities and put it in use.`);
          }}
        />
      )}
    </Dialog>
  );
}

function CopyDialog({ recipe, onClose, onCopied }: { recipe: Recipe; onClose: () => void; onCopied: (copy: Recipe) => void }) {
  const targets = useLoad("recipe-copy-targets", (signal) => listTargets({ kind: "dish" }, signal));
  const [choice, setChoice] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const free = (targets.data?.rows ?? []).filter((row) => row.recipe === null);
  const copy = async () => {
    const target = free.find((row) => `${row.menuItemId}:${row.variantId ?? ""}` === choice);
    if (!target) return setError("Choose a dish.");
    setBusy(true);
    setError(undefined);
    try {
      onCopied(await copyRecipe(recipe.id, { kind: "dish", menuItemId: target.menuItemId, variantId: target.variantId }));
    } catch (caught) {
      setError(readFormError(caught).message ?? "This could not be copied.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Copy ${recipe.name}`}
      description="The other dish gets the same ingredients as a draft, for you to adjust."
      footer={
        <>
          <Button variant="secondary" size="lg" onClick={onClose}>
            Cancel
          </Button>
          <Button size="lg" loading={busy} disabled={free.length === 0} onClick={() => void copy()}>
            Copy
          </Button>
        </>
      }
    >
      <Loaded state={targets} what="The dishes">
        {() =>
          free.length === 0 ? (
            <p className="text-sm text-muted">Every dish already has a recipe.</p>
          ) : (
            <SelectField label="Copy to" value={choice} onChange={(event) => (setChoice(event.target.value), setError(undefined))} error={error}>
              <option value="">Choose a dish with no recipe</option>
              {free.map((row) => (
                <option key={`${row.menuItemId}:${row.variantId ?? ""}`} value={`${row.menuItemId}:${row.variantId ?? ""}`}>
                  {row.name}
                  {row.detail ? ` (${row.detail})` : ""}
                </option>
              ))}
            </SelectField>
          )
        }
      </Loaded>
    </Dialog>
  );
}
