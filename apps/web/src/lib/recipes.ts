import { api } from "./api";
import type { Page } from "./bills";
import type { BaseUnit, Item, UnitOption } from "./inventory";
import { formatInr } from "./money";

export type RecipeKind = "dish" | "addon" | "preparation";
export type RecipeStatus = "draft" | "active" | "archived" | "superseded";

export interface CostSummary {
  /** Paise for one portion; for a preparation, for one kg, litre or piece. */
  costPaise: number;
  /** False when an ingredient has no price yet: the cost leaves it out. */
  complete: boolean;
  foodCostPercent: number | null;
  aboveTarget: boolean;
}
export interface RecipeTarget {
  kind: RecipeKind;
  menuItemId: string | null;
  variantId: string | null;
  optionId: string | null;
  itemId: string | null;
  name: string;
  detail: string | null;
  group: string;
  /** The item itself, whose recipe its sizes can be multiples of. */
  base: boolean;
  pricePaise: number | null;
  netPricePaise: number | null;
  recipe: { id: string; status: RecipeStatus; version: number; multiplier: number | null } | null;
  /** A size with no recipe of its own that is sold with the item's recipe. */
  inherits: boolean;
  cost: CostSummary | null;
}
export interface RecipeLine {
  id: string;
  itemId: string;
  itemName: string;
  baseUnit: BaseUnit;
  itemStatus: "active" | "inactive";
  isPreparation: boolean;
  quantity: number;
  enteredQuantity: number;
  enteredUnit: string;
  wastagePercent: number;
  grossQuantity: number;
  optional: boolean;
  unitCostPaise: number | null;
  costPaise: number | null;
  noPrice: boolean;
  substituteName: string | null;
}
export interface Recipe {
  id: string;
  lineageId: string;
  version: number;
  kind: RecipeKind;
  status: RecipeStatus;
  name: string;
  menuItemId: string | null;
  variantId: string | null;
  optionId: string | null;
  itemId: string | null;
  baseUnit: BaseUnit | null;
  multiplier: number | null;
  baseRecipeId: string | null;
  yieldQuantity: number;
  yieldUnit: string | null;
  lossPercent: number;
  usableYield: number;
  madeToOrder: boolean;
  note: string | null;
  updatedAt: string;
  updatedBy: string | null;
  lines: RecipeLine[];
  pricePaise: number | null;
  netPricePaise: number | null;
  targetPercent: number | null;
  cost: (CostSummary & { batchPaise: number }) | null;
  versions: { id: string; version: number; status: RecipeStatus; updatedAt: string; updatedBy: string | null }[];
}
export interface RecipeLineInput {
  itemId: string;
  quantity: number;
  unit: string;
  wastagePercent: number;
  optional: boolean;
}
export interface RecipeInput {
  multiplier?: number | null;
  yieldQuantity?: number;
  yieldUnit?: string | null;
  lossPercent?: number;
  madeToOrder?: boolean;
  note?: string;
  lines: RecipeLineInput[];
}
export interface TargetRef {
  kind: RecipeKind;
  menuItemId?: string | null;
  variantId?: string | null;
  optionId?: string | null;
  itemId?: string | null;
}

export interface Substitute {
  id: string;
  itemId: string;
  itemName: string;
  itemUnit: BaseUnit;
  substituteItemId: string;
  substituteName: string;
  substituteUnit: BaseUnit;
  ratio: number;
  priority: number;
  active: { id: string; since: string; endsAt: string | null } | null;
}
export interface SubstitutionRecord {
  id: string;
  itemName: string;
  substituteName: string;
  ratio: number;
  startedAt: string;
  startedBy: string | null;
  endsAt: string | null;
  endedAt: string | null;
  endedBy: string | null;
  note: string | null;
  active: boolean;
}
export interface Production {
  id: string;
  number: number;
  outletId: string;
  recipeId: string;
  itemId: string;
  itemName: string;
  baseUnit: BaseUnit;
  batches: number;
  expectedQuantity: number;
  quantity: number;
  costPaise: number | null;
  status: "posted" | "reversed";
  note: string | null;
  createdAt: string;
  createdBy: string | null;
  reversedAt: string | null;
  reversedBy: string | null;
  reverseReason: string | null;
  used?: { itemName: string; baseUnit: BaseUnit; quantity: number }[];
}
export interface CostChange {
  id: string;
  recipeId: string;
  name: string;
  kind: RecipeKind;
  oldCostPaise: number | null;
  newCostPaise: number | null;
  complete: boolean;
  cause: "purchase" | "recipe" | "first";
  causeItemName: string | null;
  pricePaise: number | null;
  foodCostPercent: number | null;
  aboveTarget: boolean;
  at: string;
}
export interface Deduction {
  id: string;
  status: "pending" | "done" | "failed" | "reversed" | "no_recipe";
  billId: string;
  invoiceNumber: string | null;
  name: string | null;
  quantity: number | null;
  problem: string | null;
  attempts: number;
  createdAt: string;
}
export interface ProfitRow {
  menuItemId: string;
  variantId: string | null;
  name: string;
  detail: string | null;
  category: string;
  pricePaise: number;
  costPaise: number | null;
  profitPaise: number | null;
  foodCostPercent: number | null;
  aboveTarget: boolean;
  missing: "no_recipe" | "no_price" | null;
  soldQuantity: number;
  salesPaise: number;
  soldCostPaise: number;
  costedQuantity: number;
  soldProfitPaise: number | null;
}
export interface Profitability {
  from: string | null;
  to: string | null;
  targetPercent: number;
  rows: ProfitRow[];
  totals: { salesPaise: number; costPaise: number; profitPaise: number; foodCostPercent: number | null };
}
export interface ConsumptionRow {
  itemId: string;
  itemName: string;
  category: string;
  baseUnit: BaseUnit;
  opening: number;
  received: number;
  transferredOut: number;
  closing: number;
  actual: number;
  theoretical: number;
  wastage: number;
  unexplained: number;
  unexplainedPercent: number | null;
  unexplainedPaise: number | null;
  flagged: boolean;
}
export interface Consumption {
  from: { id: string; number: number; at: string };
  to: { id: string; number: number; at: string };
  flagAbovePercent: number;
  rows: ConsumptionRow[];
  totals: { unexplainedPaise: number | null; flagged: number };
}

type Query = Record<string, string | number | boolean | undefined>;
const at = (outletId: string) => `/outlets/${outletId}/recipes`;
const post = <T>(path: string, body?: unknown, query?: Query) => api<T>(path, { method: "POST", body: body ?? {}, query });

// --- Recipes -------------------------------------------------------------------

export const listTargets = (query: { kind: RecipeKind; outletId?: string; search?: string }, signal?: AbortSignal) => api<{ targetPercent: number | null; rows: RecipeTarget[] }>("/recipes/targets", { signal, query });
export const getRecipe = (id: string, outletId?: string, signal?: AbortSignal) => api<Recipe>(`/recipes/${id}`, { signal, query: { outletId } });
export const createRecipe = (input: TargetRef & RecipeInput & { activate?: boolean }, outletId?: string) => post<Recipe>("/recipes", input, { outletId });
export const saveRecipe = (id: string, input: RecipeInput, outletId?: string) => api<Recipe>(`/recipes/${id}`, { method: "PUT", body: input, query: { outletId } });
export const activateRecipe = (id: string, outletId?: string) => post<Recipe>(`/recipes/${id}/activate`, {}, { outletId });
export const archiveRecipe = (id: string, outletId?: string) => post<Recipe>(`/recipes/${id}/archive`, {}, { outletId });
export const copyRecipe = (id: string, target: TargetRef) => post<Recipe>(`/recipes/${id}/copy`, target);

// --- Substitutes ---------------------------------------------------------------

export const listSubstitutes = (outletId?: string, signal?: AbortSignal) => api<Substitute[]>("/recipes/substitutes", { signal, query: { outletId } });
export const createSubstitute = (input: { itemId: string; substituteItemId: string; ratio: number }) => post<{ id: string }>("/recipes/substitutes", input);
export const removeSubstitute = (id: string) => api<void>(`/recipes/substitutes/${id}`, { method: "DELETE" });
export const startSubstitution = (outletId: string, input: { substituteId: string; endsAt?: string; note?: string }) => post<{ id: string }>(`${at(outletId)}/substitutions`, input);
export const endSubstitution = (outletId: string, id: string) => post<void>(`${at(outletId)}/substitutions/${id}/end`);
export const listSubstitutions = (outletId: string, page: number, signal?: AbortSignal) => api<Page<SubstitutionRecord>>(`${at(outletId)}/substitutions`, { signal, query: { page, pageSize: 20 } });

// --- Production ----------------------------------------------------------------

export const listProductions = (outletId: string, page: number, signal?: AbortSignal) => api<Page<Production>>(`${at(outletId)}/productions`, { signal, query: { page, pageSize: 20 } });
export const getProduction = (id: string, signal?: AbortSignal) => api<Production>(`/recipes/productions/${id}`, { signal });
export const createProduction = (outletId: string, input: { recipeId: string; batches: number; quantity?: number; unit?: string; batchNumber?: string; expiryOn?: string; note?: string }) => post<Production>(`${at(outletId)}/productions`, input);
export const reverseProduction = (id: string, reason: string) => post<Production>(`/recipes/productions/${id}/reverse`, { reason });

// --- Costs, sales and reports --------------------------------------------------

export const listCostChanges = (outletId: string, query: { page: number; aboveTarget?: boolean }, signal?: AbortSignal) => api<Page<CostChange> & { aboveTargetNow: number }>(`${at(outletId)}/cost-changes`, { signal, query: { ...query, pageSize: 20 } });
export const listDeductions = (outletId: string, query: { page: number; status?: string }, signal?: AbortSignal) => api<Page<Deduction> & { counts: Record<string, number> }>(`${at(outletId)}/deductions`, { signal, query: { ...query, pageSize: 20 } });
export const retryDeductions = (outletId: string, ids?: string[]) => post<{ retried: number; stillWithoutRecipe: number }>(`${at(outletId)}/deductions/retry`, ids ? { ids } : {});
export const getProfitability = (outletId: string, query: { from?: string; to?: string }, signal?: AbortSignal) => api<Profitability>(`${at(outletId)}/profitability`, { signal, query });
export const getConsumption = (outletId: string, query: { fromCountId: string; toCountId: string; categoryId?: string }, signal?: AbortSignal) => api<Consumption>(`${at(outletId)}/consumption`, { signal, query });

// --- Words and sums ------------------------------------------------------------

export const KIND_WORDS: Record<RecipeKind, { one: string; many: string; unit: string }> = {
  dish: { one: "dish", many: "dishes", unit: "portion" },
  addon: { one: "add-on", many: "add-ons", unit: "serving" },
  preparation: { one: "preparation", many: "preparations", unit: "batch" },
};
export const STATUS_LABELS: Record<RecipeStatus, string> = { draft: "Draft", active: "In use", archived: "Archived", superseded: "Older version" };
export const STATUS_TONES: Record<RecipeStatus, "neutral" | "success" | "danger" | "warning"> = { draft: "warning", active: "success", archived: "neutral", superseded: "neutral" };

/** A cost, which is worked out to fractions of a paisa, as money. */
export const costText = (paise: number) => formatInr(Math.round(paise));
export const percentText = (value: number) => `${value.toFixed(value % 1 === 0 ? 0 : 2).replace(/(\.\d)0$/, "$1")}%`;

/** How a target stands, for the badge in the recipe list. */
export function targetState(target: RecipeTarget): "active" | "draft" | "archived" | "inherits" | "none" {
  if (target.recipe?.status === "active") return "active";
  if (target.inherits) return "inherits";
  if (target.recipe?.status === "draft") return "draft";
  if (target.recipe?.status === "archived") return "archived";
  return "none";
}

/** A percentage typed into a box: 0 to `max`, at most two decimals. */
export function parsePercent(text: string, max = 90): number | undefined {
  const clean = text.trim();
  if (clean === "") return 0;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(clean)) return undefined;
  const value = Number(clean);
  return value <= max ? value : undefined;
}

/** What is taken from stock to end up with `net` after a share is lost in trimming. */
export const grossOf = (net: number, wastagePercent: number) => Math.round((net / (1 - wastagePercent / 100)) * 1000) / 1000;

/** The unit of a recipe line as the item's unit list knows it, from the label the server kept. */
export function unitValue(item: Pick<Item, "units" | "baseUnit">, label: string): string {
  return item.units.find((unit) => unit.label.toLowerCase() === label.toLowerCase())?.value ?? item.baseUnit;
}

/** The unit a cook measures an ingredient in: the small one, not the sack it is bought in. */
export function kitchenUnit(item: Pick<Item, "units" | "baseUnit">): string {
  return item.units.find((unit: UnitOption) => unit.factor === 1)?.value ?? item.baseUnit;
}

/** "2 Jan, 4:05 pm" style times are made elsewhere; this is the gap in words: "+₹1.20 (+4%)". */
export function changeText(oldPaise: number | null, newPaise: number | null): string {
  if (oldPaise === null || newPaise === null) return "";
  const diff = newPaise - oldPaise;
  const sign = diff > 0 ? "+" : diff < 0 ? "−" : "";
  const share = oldPaise > 0 ? ` (${sign}${Math.abs(Math.round((diff / oldPaise) * 1000) / 10)}%)` : "";
  return `${sign}${costText(Math.abs(diff))}${share}`;
}
