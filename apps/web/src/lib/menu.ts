import { api } from "./api";
import { env } from "./env";
import { formatInr } from "./money";
import type { Page } from "./staff";

export type RecordStatus = "active" | "inactive";
export type FoodType = "veg" | "non_veg" | "egg";

export interface TaxRate {
  id: string;
  name: string;
  /** Hundredths of a percent: 5% is 500. */
  rateBps: number;
  cgstBps: number;
  sgstBps: number;
  isDefault: boolean;
  status: RecordStatus;
  usedBy: number;
}

export interface Category {
  id: string;
  name: string;
  description: string | null;
  position: number;
  taxRateId: string | null;
  status: RecordStatus;
  archived: boolean;
  itemCount: number;
}

export interface AppliedTax {
  id: string;
  name: string;
  rateBps: number;
  source: "item" | "category" | "default";
}

export interface Item {
  id: string;
  name: string;
  categoryId: string;
  categoryName: string;
  code: string | null;
  description: string | null;
  foodType: FoodType;
  pricePaise: number;
  taxRateId: string | null;
  tax: AppliedTax;
  hsnCode: string | null;
  /** Hours the item is served, `HH:MM`; both null for all day. */
  availableFrom: string | null;
  availableTo: string | null;
  /** The item's photo, or null when it has none. */
  image: ItemImage | null;
  position: number;
  status: RecordStatus;
  archived: boolean;
  sellable: boolean;
  /** Sizes such as Half and Full. With an active variant, the guest pays the variant's price. */
  variants: Variant[];
  /** The add-on groups offered with this item, in order. */
  modifierGroupIds: string[];
  createdAt: string;
}

export interface ItemImage {
  /** Up to 1200 px on its longer side. */
  url: string;
  /** A 320 px square. */
  thumbUrl: string;
}

export interface Variant {
  id: string;
  name: string;
  pricePaise: number;
  isDefault: boolean;
  status: RecordStatus;
}
export type VariantInput = Omit<Variant, "id"> & { id?: string };

export interface ModifierOption {
  id: string;
  name: string;
  pricePaise: number;
  foodType: FoodType | null;
  status: RecordStatus;
}
export interface ModifierGroup {
  id: string;
  name: string;
  /** 1 or more makes a choice compulsory. */
  minSelect: number;
  maxSelect: number;
  status: RecordStatus;
  options: ModifierOption[];
  usedBy: number;
}
export interface ModifierGroupInput {
  name: string;
  minSelect: number;
  maxSelect: number;
  status?: RecordStatus;
  options: (Omit<ModifierOption, "id"> & { id?: string })[];
}

export type Channel = "dine_in" | "takeaway" | "delivery";
export interface OutletPrice {
  variantId: string | null;
  channel: Channel | null;
  pricePaise: number;
}
export interface ItemPrices {
  itemId: string;
  name: string;
  pricePaise: number;
  variants: { id: string; name: string; pricePaise: number }[];
  outlets: { outletId: string; outletName: string; prices: OutletPrice[] }[];
}

export interface ItemInput {
  name: string;
  categoryId: string;
  foodType: FoodType;
  pricePaise: number;
  code: string;
  description: string;
  taxRateId: string | null;
  hsnCode: string;
  availableFrom: string | null;
  availableTo: string | null;
  /** For a new item: the outlets that sell it. Left out, every outlet does. */
  outletIds?: string[];
  status?: RecordStatus;
}

export const FOOD_TYPES: { value: FoodType; label: string; description: string }[] = [
  { value: "veg", label: "Veg", description: "No meat, fish or egg." },
  { value: "non_veg", label: "Non-veg", description: "Contains meat, chicken or fish." },
  { value: "egg", label: "Egg", description: "Contains egg, but no meat or fish." },
];
export const FOOD_LABELS: Record<FoodType, string> = { veg: "Veg", non_veg: "Non-veg", egg: "Egg" };

// GST rates
export const listTaxRates = (signal?: AbortSignal) => api<TaxRate[]>("/menu/tax-rates", { signal });
export const createTaxRate = (input: { name: string; rateBps: number; isDefault?: boolean }) =>
  api<TaxRate>("/menu/tax-rates", { method: "POST", body: input });
export const updateTaxRate = (id: string, input: Partial<{ name: string; rateBps: number; isDefault: true; status: RecordStatus }>) =>
  api<TaxRate>(`/menu/tax-rates/${id}`, { method: "PATCH", body: input });

// Categories
export const listCategories = (archived = false, signal?: AbortSignal) =>
  api<Category[]>("/menu/categories", { signal, query: { archived: archived ? "true" : undefined } });
export const createCategory = (input: { name: string; description: string; taxRateId: string | null }) =>
  api<Category>("/menu/categories", { method: "POST", body: input });
export const updateCategory = (id: string, input: Partial<{ name: string; description: string; taxRateId: string | null; status: RecordStatus }>) =>
  api<Category>(`/menu/categories/${id}`, { method: "PATCH", body: input });
export const reorderCategories = (ids: string[]) => api<Category[]>("/menu/categories/reorder", { method: "POST", body: { ids } });
export const archiveCategory = (id: string) => api<Category>(`/menu/categories/${id}/archive`, { method: "POST" });
export const restoreCategory = (id: string) => api<Category>(`/menu/categories/${id}/restore`, { method: "POST" });
export const deleteCategory = (id: string) => api<void>(`/menu/categories/${id}`, { method: "DELETE" });

// Items
export const listItems = (
  query: { page: number; pageSize?: number; categoryId?: string; q?: string; foodType?: FoodType; archived?: boolean; sort?: string },
  signal?: AbortSignal,
) =>
  api<Page<Item>>("/menu/items", {
    signal,
    query: {
      page: query.page,
      pageSize: query.pageSize ?? 50,
      sort: query.sort,
      categoryId: query.categoryId,
      q: query.q || undefined,
      foodType: query.foodType,
      archived: query.archived ? "true" : undefined,
    },
  });
export const getItem = (id: string, signal?: AbortSignal) => api<Item>(`/menu/items/${id}`, { signal });
export const createItem = (input: ItemInput) => api<Item>("/menu/items", { method: "POST", body: input });
export const updateItem = (id: string, input: Partial<ItemInput>) => api<Item>(`/menu/items/${id}`, { method: "PATCH", body: input });
export const uploadItemImage = (id: string, file: File) => {
  const form = new FormData();
  form.append("image", file);
  return api<Item>(`/menu/items/${id}/image`, { method: "PUT", body: form });
};
export const removeItemImage = (id: string) => api<Item>(`/menu/items/${id}/image`, { method: "DELETE" });

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** What is wrong with a chosen photo, or nothing. The server checks again by reading the file. */
export function imageProblem(file: Pick<File, "type" | "size">): string | undefined {
  if (!IMAGE_TYPES.includes(file.type)) return "Use a JPG, PNG or WebP photo.";
  if (file.size > MAX_IMAGE_BYTES) return "This photo is larger than 5 MB. Choose a smaller one.";
  return undefined;
}

/** A stored file's full address. Files kept by the API come as a path on the API. */
export function fileUrl(path: string): string {
  return /^https?:\/\//.test(path) ? path : `${env.NEXT_PUBLIC_API_URL}${path}`;
}

export const archiveItem = (id: string) => api<Item>(`/menu/items/${id}/archive`, { method: "POST" });
export const restoreItem = (id: string) => api<Item>(`/menu/items/${id}/restore`, { method: "POST" });

// Variants and add-ons of an item
export const setItemVariants = (id: string, variants: VariantInput[]) => api<Item>(`/menu/items/${id}/variants`, { method: "PUT", body: { variants } });
export const setItemGroups = (id: string, groupIds: string[]) => api<Item>(`/menu/items/${id}/modifier-groups`, { method: "PUT", body: { groupIds } });

// Add-on groups
export const listModifierGroups = (signal?: AbortSignal) => api<ModifierGroup[]>("/menu/modifier-groups", { signal });
export const getModifierGroup = (id: string, signal?: AbortSignal) => api<ModifierGroup>(`/menu/modifier-groups/${id}`, { signal });
export const saveModifierGroup = (id: string | undefined, input: ModifierGroupInput) =>
  api<ModifierGroup>(id ? `/menu/modifier-groups/${id}` : "/menu/modifier-groups", { method: id ? "PUT" : "POST", body: input });
export const deleteModifierGroup = (id: string) => api<void>(`/menu/modifier-groups/${id}`, { method: "DELETE" });

// Prices by outlet
export const getItemPrices = (id: string, signal?: AbortSignal) => api<ItemPrices>(`/menu/items/${id}/prices`, { signal });
export const setOutletPrices = (id: string, outletId: string, prices: { variantId: string | null; pricePaise: number | null }[]) =>
  api<ItemPrices>(`/menu/items/${id}/prices/${outletId}`, { method: "PUT", body: { prices } });

/** "Must choose 1", "Optional, up to 3": the rule of an add-on group in words. */
export function groupRule(group: Pick<ModifierGroup, "minSelect" | "maxSelect">): string {
  const { minSelect: min, maxSelect: max } = group;
  if (min === 0) return max === 1 ? "Optional, choose 1" : `Optional, up to ${max}`;
  if (min === max) return `Must choose ${min}`;
  return `Must choose ${min} to ${max}`;
}

/** "Roti · Naan +₹15": the options of a group in one line. */
export function optionsLine(options: Pick<ModifierOption, "name" | "pricePaise" | "status">[]): string {
  return options
    .filter((option) => option.status === "active")
    .map((option) => (option.pricePaise > 0 ? `${option.name} +${formatInr(option.pricePaise, { trim: true })}` : option.name))
    .join(" · ");
}

/** What the list shows as an item's price: "₹249", or "From ₹149" when it comes in sizes. */
export function priceLabel(item: Pick<Item, "pricePaise" | "variants">): string {
  const active = item.variants.filter((variant) => variant.status === "active");
  if (active.length === 0) return formatInr(item.pricePaise, { trim: true });
  const lowest = Math.min(...active.map((variant) => variant.pricePaise));
  return active.length === 1 ? formatInr(lowest, { trim: true }) : `From ${formatInr(lowest, { trim: true })}`;
}

/** 500 → "5%", 250 → "2.5%", 1225 → "12.25%". */
export function formatRate(bps: number): string {
  return `${Number((bps / 100).toFixed(2))}%`;
}

/** "5" or "2.5" typed as a percentage → 500 or 250; undefined when it is not a percentage. */
export function parseRate(text: string): number | undefined {
  const value = text.trim().replace(/%$/, "").trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(value)) return undefined;
  const bps = Math.round(Number(value) * 100);
  return bps <= 10000 ? bps : undefined;
}

/** "249", "249.5" or "1,249.50" typed as rupees → paise; undefined when it is not an amount. */
export function parseRupees(text: string): number | undefined {
  const value = text.trim().replace(/^₹\s*/, "").replace(/,/g, "");
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return undefined;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

/** 24900 → "249", 24950 → "249.50": what goes back into a price field. */
export function rupeesText(paise: number): string {
  const fraction = paise % 100;
  return fraction === 0 ? String(paise / 100) : `${Math.floor(paise / 100)}.${String(fraction).padStart(2, "0")}`;
}

export function priceProblem(text: string): string | undefined {
  if (text.trim() === "") return "Enter a price. Use 0 for something given free.";
  return parseRupees(text) === undefined ? "Enter an amount such as 249 or 249.50." : undefined;
}

/** "GST 5% · from the category" for an item's tax line. */
export function taxLine(tax: AppliedTax): string {
  const from = { item: "set on this item", category: "from its category", default: "restaurant default" }[tax.source];
  return `${tax.name} · ${from}`;
}

/** What a ₹ price costs the guest with GST, for the hint under a price. */
export function priceWithTax(pricePaise: number, rateBps: number, pricesIncludeTax: boolean): string {
  if (rateBps === 0) return "No GST is charged on this item.";
  if (pricesIncludeTax) {
    const base = Math.round((pricePaise * 10000) / (10000 + rateBps));
    return `Includes ${formatInr(pricePaise - base)} GST at ${formatRate(rateBps)}.`;
  }
  const tax = Math.round((pricePaise * rateBps) / 10000);
  return `The guest pays ${formatInr(pricePaise + tax)} with GST at ${formatRate(rateBps)}.`;
}
