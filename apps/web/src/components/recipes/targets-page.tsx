"use client";

import Link from "next/link";
import { useState } from "react";
import { Empty, Loaded, Notice, Panel, SearchBox, Table, td, tdRight, th, thRight, useLoad } from "@/components/inventory/shared";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { ApiError } from "@/lib/api-client";
import { can } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { formatInr } from "@/lib/money";
import { updateOutletSettings } from "@/lib/outlet-settings";
import { costText, KIND_WORDS, listTargets, percentText, type RecipeKind, type RecipeTarget, targetState } from "@/lib/recipes";
import { RecipeEditor } from "./recipe-editor";
import { type RecipeTab, RecipesPage } from "./section";

type Filter = "all" | "missing" | "draft" | "above";

const keyOf = (row: RecipeTarget) => `${row.menuItemId ?? ""}:${row.variantId ?? ""}:${row.optionId ?? ""}:${row.itemId ?? ""}`;

function StateBadge({ row }: { row: RecipeTarget }) {
  const state = targetState(row);
  if (state === "active") return <Badge tone="success">{row.recipe?.multiplier !== null && row.recipe?.multiplier !== undefined ? `In use · ${row.recipe.multiplier} × all sizes` : `In use · version ${row.recipe?.version}`}</Badge>;
  if (state === "inherits") return <Badge>Uses the recipe for all sizes</Badge>;
  if (state === "draft") return <Badge tone="warning">Draft, not in use</Badge>;
  if (state === "archived") return <Badge>Archived</Badge>;
  return <Badge tone="danger">No recipe</Badge>;
}

/** The food cost a dish should stay under, and a way to change it for people who run the outlet. */
function Target({ outletId, percent, onSaved }: { outletId: string; percent: number; onSaved: () => void }) {
  const { session } = useSession();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(String(percent));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const value = Number(text);
    if (!/^\d{1,3}$/.test(text.trim()) || value < 1 || value > 100) return setError("Enter 1 to 100.");
    setBusy(true);
    setError(undefined);
    try {
      await updateOutletSettings(outletId, { foodCostTargetPercent: value });
      setEditing(false);
      onSaved();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Not saved. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  if (!editing) {
    return (
      <p className="text-sm text-muted">
        A dish should cost at most <span className="font-semibold text-ink">{percent}%</span> of its price before GST to make.
        {can(session, "restaurant.manage") && (
          <button type="button" onClick={() => (setText(String(percent)), setEditing(true))} className="ml-2 font-medium text-brand-strong underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand">
            Change the target
          </button>
        )}
      </p>
    );
  }
  return (
    <form
      noValidate
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <TextField label="Food cost target for this outlet" inputMode="numeric" value={text} onChange={(event) => (setText(event.target.value), setError(undefined))} error={error} trailing={<span className="pr-3 text-sm text-muted">%</span>} className="w-64" autoFocus />
      <Button type="submit" size="lg" loading={busy} className={error ? "mb-[26px]" : undefined}>
        Save
      </Button>
      <Button variant="secondary" size="lg" onClick={() => setEditing(false)} className={error ? "mb-[26px]" : undefined}>
        Cancel
      </Button>
    </form>
  );
}

const COPY: Record<RecipeKind, { tab: RecipeTab; title: string; description: string; search: string; group: string; empty: string; emptyText: string; emptyLink?: { href: string; label: string } }> = {
  dish: { tab: "dishes", title: "Recipes", description: "What goes into each dish on the menu. Selling a dish takes its ingredients from stock.", search: "Dish or category", group: "Category", empty: "The menu has no items yet", emptyText: "Add what you sell under Menu, then write its recipe here.", emptyLink: { href: "/menu", label: "Go to the menu" } },
  addon: { tab: "addons", title: "Add-on recipes", description: "What an add-on such as extra cheese takes from stock when a guest asks for it.", search: "Add-on or group", group: "Group", empty: "The menu has no add-ons yet", emptyText: "Add-ons are made under Menu. One that changes nothing in the kitchen, such as less spicy, needs no recipe.", emptyLink: { href: "/menu", label: "Go to the menu" } },
  preparation: { tab: "preparations", title: "Preparations", description: "Things the kitchen makes ahead and uses in dishes: gravy, dough, marinade.", search: "Preparation or category", group: "Category", empty: "No preparations yet", emptyText: "Add the preparation under Inventory, Items with the type Semi-finished. It then shows here for its recipe.", emptyLink: { href: "/inventory/items", label: "Go to items" } },
};

function Targets({ kind, outletId, outletName }: { kind: RecipeKind; outletId: string; outletName: string }) {
  const { session } = useSession();
  const manages = can(session, "recipes.manage");
  const showCosts = can(session, "inventory.costs");
  const copy = COPY[kind];
  const words = KIND_WORDS[kind];
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<RecipeTarget>();
  const [notice, setNotice] = useState<string>();
  const targets = useLoad(`targets:${kind}:${outletId}`, (signal) => listTargets({ kind, outletId }, signal));

  return (
    <>
      {notice && <Notice onClose={() => setNotice(undefined)}>{notice}</Notice>}
      <Loaded state={targets} what="The recipes">
        {({ rows: all, targetPercent }) => {
          // The row for "all sizes" is where a recipe may be written, not something that is sold.
          const sold = all.filter((row) => !row.base);
          const counts = {
            missing: sold.filter((row) => targetState(row) === "none" || targetState(row) === "archived").length,
            draft: all.filter((row) => targetState(row) === "draft").length,
            above: all.filter((row) => row.cost?.aboveTarget).length,
          };
          const wanted = search.trim().toLowerCase();
          const rows = all.filter((row) => {
            if (wanted && !`${row.name} ${row.detail ?? ""} ${row.group}`.toLowerCase().includes(wanted)) return false;
            if (filter === "missing") return !row.base && (targetState(row) === "none" || targetState(row) === "archived");
            if (filter === "draft") return targetState(row) === "draft";
            if (filter === "above") return row.cost?.aboveTarget === true;
            return true;
          });
          const chips: { key: Filter; label: string; show: boolean }[] = [
            { key: "all", label: `All ${all.length}`, show: true },
            { key: "missing", label: `No recipe ${counts.missing}`, show: true },
            { key: "draft", label: `Drafts ${counts.draft}`, show: counts.draft > 0 || filter === "draft" },
            { key: "above", label: `Above target ${counts.above}`, show: kind === "dish" && showCosts },
          ];
          if (all.length === 0) {
            return (
              <Empty
                title={copy.empty}
                text={copy.emptyText}
                action={
                  copy.emptyLink ? (
                    <Link href={copy.emptyLink.href} className="inline-flex h-10 items-center rounded-control bg-brand px-4 text-sm font-medium text-on-brand hover:bg-brand-strong">
                      {copy.emptyLink.label}
                    </Link>
                  ) : undefined
                }
              />
            );
          }
          return (
            <>
              <Panel className="mb-4 space-y-3 p-4">
                <SearchBox label={`Search ${words.many}`} placeholder={copy.search} value={search} onChange={setSearch} />
                <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
                  {chips
                    .filter((chip) => chip.show)
                    .map((chip) => (
                      <button key={chip.key} type="button" aria-pressed={filter === chip.key} onClick={() => setFilter(chip.key)} className={cn("h-9 rounded-full border px-3.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand", filter === chip.key ? "border-brand bg-brand-soft text-brand-strong" : "border-line bg-surface text-muted hover:text-ink")}>
                        {chip.label}
                      </button>
                    ))}
                </div>
                {kind === "dish" && showCosts && targetPercent !== null && <Target outletId={outletId} percent={targetPercent} onSaved={targets.reload} />}
              </Panel>
              {rows.length === 0 ? (
                <Empty title={`No ${words.many} found`} text="Try another word, or show all." />
              ) : (
                <Table
                  label={copy.title}
                  head={
                    <>
                      <th scope="col" className={th}>
                        {kind === "dish" ? "Dish" : kind === "addon" ? "Add-on" : "Preparation"}
                      </th>
                      <th scope="col" className={th}>
                        Recipe
                      </th>
                      {kind !== "preparation" && (
                        <th scope="col" className={thRight}>
                          Price
                        </th>
                      )}
                      {showCosts && (
                        <th scope="col" className={thRight}>
                          Cost
                        </th>
                      )}
                      {showCosts && kind === "dish" && (
                        <th scope="col" className={thRight}>
                          Food cost
                        </th>
                      )}
                      <th scope="col" className={thRight}>
                        <span className="sr-only">Open</span>
                      </th>
                    </>
                  }
                >
                  {rows.map((row) => {
                    const state = targetState(row);
                    const label = `${row.name}${row.detail && kind === "dish" ? `, ${row.detail}` : ""}`;
                    return (
                      <tr key={keyOf(row)} className="cursor-pointer hover:bg-canvas/50" onClick={() => setOpen(row)}>
                        <td className={td}>
                          <span className="font-medium text-ink">{row.name}</span>
                          {row.detail && kind === "dish" && <span className={cn("ml-2 text-sm", row.base ? "text-muted" : "text-ink")}>{row.detail}</span>}
                          <span className="block text-xs text-muted">{row.group}</span>
                        </td>
                        <td className={td}>{row.base && state === "none" ? <span className="text-sm text-muted">One recipe every size can share</span> : <StateBadge row={row} />}</td>
                        {kind !== "preparation" && <td className={tdRight}>{row.pricePaise === null ? <span className="text-muted">—</span> : row.pricePaise === 0 ? "Free" : formatInr(row.pricePaise)}</td>}
                        {showCosts && (
                          <td className={tdRight}>
                            {row.cost ? (
                              <>
                                <span className="font-medium text-ink">{costText(row.cost.costPaise)}</span>
                                {kind === "preparation" && row.detail && <span className="block text-xs text-muted">{row.detail}</span>}
                                {!row.cost.complete && <span className="block text-xs text-warning">An ingredient has no price</span>}
                              </>
                            ) : (
                              <span className="text-muted">—</span>
                            )}
                          </td>
                        )}
                        {showCosts && kind === "dish" && (
                          <td className={tdRight}>
                            {row.cost?.foodCostPercent !== null && row.cost?.foodCostPercent !== undefined ? (
                              <span className={cn("font-medium", row.cost.aboveTarget ? "text-danger" : "text-ink")}>
                                {percentText(row.cost.foodCostPercent)}
                                {row.cost.aboveTarget && <span className="block text-xs font-normal">Above target</span>}
                              </span>
                            ) : (
                              <span className="text-muted">{row.base ? "—" : "Not available"}</span>
                            )}
                          </td>
                        )}
                        <td className={tdRight}>
                          <Button variant={row.recipe || !manages ? "secondary" : "primary"} size="sm" aria-label={`${row.recipe ? "Open the recipe of" : "Write the recipe of"} ${label}`} disabled={!row.recipe && !manages && !row.inherits} onClick={() => setOpen(row)}>
                            {row.recipe ? "Open" : manages ? "Write recipe" : row.inherits ? "Open" : "None"}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </Table>
              )}
              <p className="mt-3 text-xs text-muted">
                {showCosts ? `Costs are worked out for ${outletName} from what it paid on average, without GST.` : `Showing the recipes used at ${outletName}.`}
              </p>
              {open && (
                <RecipeEditor
                  outletId={outletId}
                  // A size sold with the recipe for all sizes opens that recipe until it has its own.
                  target={!open.recipe && open.inherits && !manages ? (all.find((row) => row.base && row.menuItemId === open.menuItemId) ?? open) : open}
                  recipeId={open.recipe?.id ?? (open.inherits && !manages ? all.find((row) => row.base && row.menuItemId === open.menuItemId)?.recipe?.id : undefined)}
                  canEdit={manages}
                  showCosts={showCosts}
                  onClose={() => setOpen(undefined)}
                  onChanged={(text) => {
                    setOpen(undefined);
                    setNotice(text);
                    targets.reload();
                  }}
                />
              )}
            </>
          );
        }}
      </Loaded>
    </>
  );
}

export function TargetsPage({ kind }: { kind: RecipeKind }) {
  const copy = COPY[kind];
  return (
    <RecipesPage tab={copy.tab} title={copy.title} description={copy.description}>
      {(outlet) => <Targets kind={kind} outletId={outlet.id} outletName={outlet.name} />}
    </RecipesPage>
  );
}
