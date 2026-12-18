"use client";

import { ImagePlus, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { ChoiceCards, FormSection } from "@/components/ui/form-section";
import { SaveBar } from "@/components/ui/save-bar";
import { SelectField } from "@/components/ui/select-field";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { ApiError } from "@/lib/api-client";
import { readFormError } from "@/lib/auth";
import { cn } from "@/lib/cn";
import {
  type Category,
  createItem,
  fileUrl,
  FOOD_TYPES,
  type FoodType,
  formatRate,
  getItem,
  groupRule,
  imageProblem,
  type Item,
  listCategories,
  listModifierGroups,
  listTaxRates,
  type ModifierGroup,
  optionsLine,
  parseRupees,
  priceProblem,
  priceWithTax,
  removeItemImage,
  rupeesText,
  setItemGroups,
  setItemVariants,
  type TaxRate,
  updateItem,
  uploadItemImage,
} from "@/lib/menu";
import { getRestaurant } from "@/lib/restaurant";
import { nameProblem } from "@/lib/validation";
import { FoodMark } from "./food-mark";
import { ItemPhoto } from "./item-photo";

interface Values {
  name: string;
  categoryId: string;
  foodType: FoodType | "";
  price: string;
  code: string;
  description: string;
  taxRateId: string;
  hsnCode: string;
  status: "active" | "inactive";
  /** Sizes such as Half and Full. Empty when the item has one price. */
  variants: VariantRow[];
  /** The add-on groups offered with the item, in order. */
  groupIds: string[];
  /** "all" for all day, or served only between two times. */
  served: "all" | "hours";
  from: string;
  to: string;
  /** For a new item in a restaurant with several outlets. */
  soldAt: "all" | "some";
  outletIds: string[];
}

interface VariantRow {
  id?: string;
  name: string;
  price: string;
  isDefault: boolean;
  active: boolean;
}

const EMPTY: Values = { name: "", categoryId: "", foodType: "", price: "", code: "", description: "", taxRateId: "", hsnCode: "", status: "active", variants: [], groupIds: [], served: "all", from: "07:00", to: "11:00", soldAt: "all", outletIds: [] };

const toValues = (item: Item): Values => ({
  name: item.name,
  categoryId: item.categoryId,
  foodType: item.foodType,
  price: rupeesText(item.pricePaise),
  code: item.code ?? "",
  description: item.description ?? "",
  taxRateId: item.taxRateId ?? "",
  hsnCode: item.hsnCode ?? "",
  status: item.status,
  variants: item.variants.map((v) => ({ id: v.id, name: v.name, price: rupeesText(v.pricePaise), isDefault: v.isDefault, active: v.status === "active" })),
  groupIds: item.modifierGroupIds,
  served: item.availableFrom && item.availableTo ? "hours" : "all",
  from: item.availableFrom ?? "07:00",
  to: item.availableTo ?? "11:00",
  soldAt: "all",
  outletIds: [],
});

type Errors = Partial<Record<Exclude<keyof Values, "variants" | "groupIds" | "outletIds"> | "pricePaise" | "variants" | "outletIds" | "availableFrom" | "availableTo", string>> & { rows?: Record<number, { name?: string; price?: string }> };

function validate(values: Values): Errors {
  const problems: Errors = {
    name: nameProblem(values.name, "the item's name"),
    categoryId: values.categoryId ? undefined : "Choose a category.",
    foodType: values.foodType ? undefined : "Choose veg, non-veg or egg.",
    // An item that comes in sizes is priced by its sizes.
    price: values.variants.length > 0 ? undefined : priceProblem(values.price),
    code: values.code.trim() === "" || /^[A-Za-z0-9]{1,10}$/.test(values.code.trim()) ? undefined : "Use 1 to 10 letters or digits, with no spaces.",
    hsnCode: values.hsnCode.trim() === "" || /^\d{4,8}$/.test(values.hsnCode.trim()) ? undefined : "An HSN/SAC code has 4 to 8 digits.",
  };
  if (values.served === "hours") {
    const time = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!time.test(values.from) || !time.test(values.to)) problems.to = "Enter both times.";
    else if (values.from === values.to) problems.to = "The two times cannot be the same.";
  }
  if (values.soldAt === "some" && values.outletIds.length === 0) problems.outletIds = "Choose at least one outlet.";
  const rows: NonNullable<Errors["rows"]> = {};
  const names = values.variants.map((v) => v.name.trim().toLowerCase());
  values.variants.forEach((variant, index) => {
    const name = variant.name.trim() === "" ? "Enter a name, for example Half." : names.indexOf(names[index]) !== index ? "Two sizes have this name." : undefined;
    const price = priceProblem(variant.price);
    if (name || price) rows[index] = { name, price };
  });
  if (Object.keys(rows).length > 0) problems.rows = rows;
  if (values.variants.length > 0 && !values.variants.some((v) => v.active)) problems.variants = "Keep at least one size on sale, or remove the sizes.";
  for (const key of Object.keys(problems) as (keyof Errors)[]) if (!problems[key]) delete problems[key];
  return problems;
}

type Phase = "loading" | "ready" | "missing" | "failed" | "no-category";

function Form() {
  const router = useRouter();
  const { session } = useSession();
  const editor = session.sharedMenuEditor;
  const [id, setId] = useState<string>();
  const [phase, setPhase] = useState<Phase>("loading");
  const [categories, setCategories] = useState<Category[]>([]);
  const [taxRates, setTaxRates] = useState<TaxRate[]>([]);
  const [groups, setGroups] = useState<ModifierGroup[]>([]);
  const [pricesIncludeTax, setPricesIncludeTax] = useState(false);
  const [original, setOriginal] = useState<Values>(EMPTY);
  const [values, setValues] = useState<Values>(EMPTY);
  const [loadedItem, setLoadedItem] = useState<Item>();
  const [errors, setErrors] = useState<Errors>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [saving, setSaving] = useState<"save" | "another">();
  /** The id of an item added on this visit, kept in case a later step of the save fails. */
  const created = useRef<string | undefined>(undefined);
  /** A photo chosen but not saved yet, or a wish to remove the saved one. */
  const [photo, setPhoto] = useState<{ file: File; preview: string } | "remove">();
  const [photoError, setPhotoError] = useState<string>();
  const fileInput = useRef<HTMLInputElement>(null);
  // The preview address is made by the browser and must be given back.
  useEffect(() => () => {
    if (photo && photo !== "remove") URL.revokeObjectURL(photo.preview);
  }, [photo]);
  const choosePhoto = (file: File | undefined) => {
    if (!file) return;
    const problem = imageProblem(file);
    setPhotoError(problem);
    setAlert(undefined);
    if (!problem) setPhoto({ file, preview: URL.createObjectURL(file) });
    // So choosing the same file again after an error still counts as a choice.
    if (fileInput.current) fileInput.current.value = "";
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const itemId = params.get("id") ?? undefined;
    const controller = new AbortController();
    Promise.all([
      listCategories(false, controller.signal),
      listTaxRates(controller.signal),
      listModifierGroups(controller.signal),
      itemId ? getItem(itemId, controller.signal) : undefined,
      // Only used for the hint under the price; the form works without it.
      getRestaurant(controller.signal).catch(() => undefined),
    ])
      .then(([cats, rates, addOns, item, restaurant]) => {
        setCategories(cats);
        setTaxRates(rates);
        setGroups(addOns);
        setPricesIncludeTax(restaurant?.pricesIncludeTax ?? false);
        if (item) {
          setId(item.id);
          setLoadedItem(item);
          setOriginal(toValues(item));
          setValues(toValues(item));
        } else {
          if (cats.length === 0) return setPhase("no-category");
          const wanted = params.get("categoryId");
          const start = { ...EMPTY, categoryId: cats.find((c) => c.id === wanted)?.id ?? (cats.length === 1 ? cats[0].id : "") };
          setOriginal(start);
          setValues(start);
        }
        setPhase("ready");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setPhase(error instanceof ApiError && (error.status === 404 || error.status === 400) ? "missing" : "failed");
      });
    return () => controller.abort();
  }, []);

  const set = <K extends keyof Values>(name: K, value: Values[K]) => {
    setValues((v) => ({ ...v, [name]: value }));
    setErrors((e) => ({ ...e, [name]: undefined, ...(name === "price" ? { pricePaise: undefined } : {}) }));
    setAlert(undefined);
  };
  const field = (name: "name" | "code" | "description" | "hsnCode" | "price") => ({
    name,
    value: values[name],
    error: errors[name] ?? (name === "price" ? errors.pricePaise : undefined),
    onChange: (e: { target: { value: string } }) => set(name, e.target.value),
  });

  if (phase === "loading") return <Spinner label="Loading" />;
  if (phase !== "ready") {
    const [title, text] =
      phase === "no-category"
        ? ["Add a category first", "Every item belongs to a category, such as Starters or Beverages."]
        : phase === "missing"
          ? ["This item does not exist", "It may have been opened from an old link."]
          : ["The item could not be loaded", "Something went wrong. Please try again."];
    return (
      <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">{title}</p>
        <p className="mt-1 text-sm text-muted">{text}</p>
        <Link href="/menu" className="mt-4 inline-flex h-10 items-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas">
          Back to the menu
        </Link>
      </div>
    );
  }
  if (!editor) {
    return (
      <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">Only the owner can change the menu</p>
        <p className="mt-1 text-sm text-muted">The menu is shared by every outlet, so it is changed by the owner, or by a manager who works at every outlet.</p>
        <Link href="/menu" className="mt-4 inline-flex h-10 items-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas">
          Back to the menu
        </Link>
      </div>
    );
  }

  const savedPhoto = loadedItem?.image ? fileUrl(loadedItem.image.url) : undefined;
  const shownPhoto = photo === "remove" ? undefined : (photo?.preview ?? savedPhoto);
  const dirty = JSON.stringify(values) !== JSON.stringify(original) || photo !== undefined;
  const category = categories.find((c) => c.id === values.categoryId);
  const fallback = taxRates.find((rate) => rate.isDefault);
  const inherited = (category?.taxRateId ? taxRates.find((rate) => rate.id === category.taxRateId) : undefined) ?? fallback;
  const applied = taxRates.find((rate) => rate.id === values.taxRateId) ?? inherited;
  const rateChoices = taxRates.filter((rate) => rate.status === "active" || rate.id === original.taxRateId);
  const paise = parseRupees(values.price);
  // An archived category is not in the list; show it so the item can be moved out.
  const categoryChoices = loadedItem && !categories.some((c) => c.id === loadedItem.categoryId) ? [...categories, { id: loadedItem.categoryId, name: `${loadedItem.categoryName} (archived)` }] : categories;

  const setVariants = (variants: VariantRow[]) => {
    setValues((v) => ({ ...v, variants }));
    setErrors((e) => ({ ...e, rows: undefined, variants: undefined }));
    setAlert(undefined);
  };
  const changeVariant = (index: number, change: Partial<VariantRow>) => {
    let next = values.variants.map((row, i) => (i === index ? { ...row, ...change } : row));
    // Exactly one size on sale is the one chosen first.
    if (change.isDefault) next = next.map((row, i) => ({ ...row, isDefault: i === index }));
    if (!next.some((row) => row.isDefault && row.active)) {
      const first = next.findIndex((row) => row.active);
      next = next.map((row, i) => ({ ...row, isDefault: i === first }));
    }
    setVariants(next);
  };
  const addSizes = () =>
    setVariants(
      values.variants.length === 0
        ? [
            { name: "Half", price: "", isDefault: false, active: true },
            // The price typed so far is most likely the full portion.
            { name: "Full", price: values.price, isDefault: true, active: true },
          ]
        : [...values.variants, { name: "", price: "", isDefault: false, active: true }],
    );
  const removeVariant = (index: number) => {
    const next = values.variants.filter((_, i) => i !== index);
    if (next.length > 0 && !next.some((row) => row.isDefault && row.active)) {
      const first = Math.max(0, next.findIndex((row) => row.active));
      next[first] = { ...next[first], isDefault: true };
    }
    // Back to one price: keep what the default size cost.
    if (next.length === 0) setValues((v) => ({ ...v, price: values.variants.find((row) => row.isDefault)?.price ?? v.price }));
    setVariants(next);
  };
  const toggleGroup = (groupId: string) => {
    setValues((v) => ({ ...v, groupIds: v.groupIds.includes(groupId) ? v.groupIds.filter((g) => g !== groupId) : [...v.groupIds, groupId] }));
    setAlert(undefined);
  };
  const sized = values.variants.length > 0;
  const smallInput =
    "h-11 w-full min-w-0 rounded-control border bg-surface px-3 text-[15px] text-ink focus:outline-2 focus:outline-offset-1 hover:border-muted/60";

  async function submit(then: "save" | "another") {
    const problems = validate(values);
    setErrors(problems);
    setAlert(undefined);
    if (Object.keys(problems).length > 0 || !values.foodType) {
      setAlert({ message: "Some fields need your attention. They are marked below." });
      return;
    }
    setSaving(then);
    const input = {
      name: values.name,
      categoryId: values.categoryId,
      foodType: values.foodType,
      pricePaise: parseRupees((values.variants.find((v) => v.isDefault && v.active) ?? values.variants.find((v) => v.active))?.price ?? values.price)!,
      code: values.code,
      description: values.description,
      taxRateId: values.taxRateId || null,
      hsnCode: values.hsnCode,
      availableFrom: values.served === "hours" ? values.from : null,
      availableTo: values.served === "hours" ? values.to : null,
    };
    try {
      // If adding the item worked but a later step failed, a second try must update it, not add it again.
      const target = id ?? created.current;
      const saved = target
        ? await updateItem(target, id ? { ...input, status: values.status } : input)
        : await createItem(values.soldAt === "some" ? { ...input, outletIds: values.outletIds } : input);
      created.current = saved.id;
      if (JSON.stringify(values.variants) !== JSON.stringify(original.variants)) {
        await setItemVariants(
          saved.id,
          values.variants.map((v) => ({ id: v.id, name: v.name, pricePaise: parseRupees(v.price)!, isDefault: v.isDefault, status: v.active ? "active" : "inactive" })),
        );
      }
      if (values.groupIds.join() !== original.groupIds.join()) await setItemGroups(saved.id, values.groupIds);
      if (photo === "remove") await removeItemImage(saved.id);
      else if (photo) await uploadItemImage(saved.id, photo.file);
      if (then === "another") {
        // Same category, food type and tax: what the next item most often shares.
        const next = { ...EMPTY, categoryId: values.categoryId, foodType: values.foodType, taxRateId: values.taxRateId, hsnCode: values.hsnCode, served: values.served, from: values.from, to: values.to, soldAt: values.soldAt, outletIds: values.outletIds };
        created.current = undefined;
        setOriginal(next);
        setValues(next);
        setErrors({});
        setAlert(undefined);
        setPhoto(undefined);
        setPhotoError(undefined);
        setSaving(undefined);
        window.scrollTo({ top: 0 });
        (document.querySelector('input[name="name"]') as HTMLInputElement | null)?.focus();
      } else {
        router.push("/menu");
      }
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      // Problems with one size come back as "variants.1.name".
      const rows: NonNullable<Errors["rows"]> = {};
      for (const [key, text] of Object.entries(fields)) {
        const match = /^variants\.(\d+)\.(name|pricePaise)$/.exec(key);
        if (match) rows[Number(match[1])] = { ...rows[Number(match[1])], [match[2] === "name" ? "name" : "price"]: text };
      }
      setErrors({ ...(fields as Errors), rows: Object.keys(rows).length > 0 ? rows : undefined });
      setPhotoError(fields.image);
      setAlert({ message: message ?? "Some fields need your attention. They are marked below.", requestId });
      setSaving(undefined);
    }
  }

  return (
    <>
      <div className="mb-6">
        <Link href="/menu" className="text-sm font-medium text-brand hover:text-brand-strong hover:underline">
          ← Menu
        </Link>
        <div className="mt-2">
          <PageHeader title={id ? original.name : "Add item"} description={id ? "Changes apply to new orders. Orders and bills already made keep the name and price they had." : "A dish or drink you sell."} />
        </div>
      </div>

      <form
        noValidate
        className="space-y-4"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void submit("save");
        }}
      >
        {alert && <FormAlert {...alert} />}

        <FormSection title="Basics" description="The name staff and guests see, and where the item sits on the menu.">
          <TextField label="Item name" autoComplete="off" autoFocus={!id} maxLength={80} className="sm:col-span-2" {...field("name")} />
          <SelectField label="Category" name="categoryId" value={values.categoryId} onChange={(e) => set("categoryId", e.target.value)} error={errors.categoryId}>
            <option value="">Choose a category</option>
            {categoryChoices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Short code"
            optional
            autoComplete="off"
            autoCapitalize="characters"
            maxLength={10}
            hint="Typed when billing to find the item fast, for example PBM."
            {...field("code")}
            onChange={(e) => set("code", e.target.value.toUpperCase())}
          />
          <TextField label="Description" optional autoComplete="off" maxLength={300} className="sm:col-span-2" hint="One line about the dish, for the menu." {...field("description")} />
        </FormSection>

        <FormSection title="Photo" description="Shown next to the item when billing and on the menu. A clear photo of the dish, at least 200 pixels wide and tall. JPG, PNG or WebP, up to 5 MB.">
          <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
            <ItemPhoto src={shownPhoto} alt={shownPhoto ? `Photo of ${values.name || "the item"}` : ""} className="size-28" />
            <div className="min-w-0">
              <input ref={fileInput} type="file" name="image" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label="Photo file" onChange={(e) => choosePhoto(e.target.files?.[0])} />
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => fileInput.current?.click()}>
                  <ImagePlus aria-hidden className="size-4" />
                  {shownPhoto ? "Replace photo" : "Choose photo"}
                </Button>
                {shownPhoto && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      // Removing a photo that was only just chosen goes back to the saved one being removed, or to none.
                      setPhoto(savedPhoto ? "remove" : undefined);
                      setPhotoError(undefined);
                    }}
                  >
                    Remove photo
                  </Button>
                )}
              </div>
              <p className={cn("mt-2 text-sm", photoError ? "text-danger" : "text-muted")} role={photoError ? "alert" : undefined}>
                {photoError ?? (photo === "remove" ? "The photo will be removed when you save." : photo ? `${photo.file.name} will be uploaded when you save.` : shownPhoto ? "" : "No photo yet. The item shows a placeholder.")}
              </p>
            </div>
          </div>
        </FormSection>

        <FormSection title="Food type" description="Shown as the green or brown mark next to the item, as on every menu in India.">
          <fieldset className="sm:col-span-2">
            <legend className="mb-1.5 text-sm font-medium text-ink">This item is</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {FOOD_TYPES.map((type) => {
                const selected = values.foodType === type.value;
                return (
                  <label
                    key={type.value}
                    className={cn(
                      "flex cursor-pointer items-start gap-2.5 rounded-control border p-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-brand",
                      selected ? "border-brand bg-brand-soft" : "border-line hover:bg-canvas",
                    )}
                  >
                    <input type="radio" name="foodType" value={type.value} checked={selected} onChange={() => set("foodType", type.value)} className="sr-only" />
                    <FoodMark type={type.value} className="mt-0.5 size-5" decorative />
                    <span>
                      <span className="block text-sm font-medium text-ink">{type.label}</span>
                      <span className="block text-sm text-muted">{type.description}</span>
                    </span>
                  </label>
                );
              })}
            </div>
            {errors.foodType && <p className="mt-1.5 text-sm text-danger">{errors.foodType}</p>}
          </fieldset>
        </FormSection>

        <FormSection title="Price and GST" description="The price on your menu, and the GST rate the bill uses. Leave GST on the default unless this item is taxed differently.">
          {sized ? (
            <div className="rounded-control bg-canvas p-3 text-sm text-muted ring-1 ring-line">
              <p className="font-medium text-ink">Priced by size</p>
              <p className="mt-0.5">Each size has its own price, set under Sizes below.</p>
            </div>
          ) : (
          <TextField
            label="Price"
            prefix="₹"
            inputMode="decimal"
            autoComplete="off"
            maxLength={12}
            hint={paise !== undefined && applied ? priceWithTax(paise, applied.rateBps, pricesIncludeTax) : "For example 249 or 249.50. Use 0 for something given free."}
            {...field("price")}
          />
          )}
          <SelectField
            label="GST rate"
            name="taxRateId"
            value={values.taxRateId}
            onChange={(e) => set("taxRateId", e.target.value)}
            error={errors.taxRateId}
            hint={applied ? `Billed at ${formatRate(applied.rateBps)}: CGST ${formatRate(applied.rateBps / 2)} + SGST ${formatRate(applied.rateBps / 2)}.` : undefined}
          >
            <option value="">{category?.taxRateId ? "Same as the category" : "Restaurant default"}{inherited ? ` (${inherited.name})` : ""}</option>
            {rateChoices.map((rate) => (
              <option key={rate.id} value={rate.id}>
                {rate.name} · {formatRate(rate.rateBps)}
              </option>
            ))}
          </SelectField>
          <TextField label="HSN / SAC code" optional inputMode="numeric" autoComplete="off" maxLength={8} hint="4 to 8 digits, for GST invoices. Ask your accountant." {...field("hsnCode")} />
        </FormSection>

        <FormSection title="Sizes" description="For an item sold in more than one size or portion, such as Half and Full, each at its own price. The guest picks one when ordering.">
          <div className="sm:col-span-2">
            {sized ? (
              <>
                <ul className="space-y-3">
                  {values.variants.map((variant, index) => (
                    <li key={variant.id ?? `new-${index}`} className={cn("rounded-control border border-line p-3", !variant.active && "bg-canvas/60")}>
                      <div className="grid grid-cols-[minmax(0,1fr)_7.5rem_auto] items-start gap-2">
                        <div>
                          <input
                            aria-label={`Size ${index + 1} name`}
                            placeholder="Name, for example Half"
                            maxLength={40}
                            value={variant.name}
                            onChange={(e) => changeVariant(index, { name: e.target.value })}
                            className={cn(smallInput, errors.rows?.[index]?.name ? "border-danger focus:outline-danger" : "border-line focus:border-brand focus:outline-brand")}
                          />
                          {errors.rows?.[index]?.name && <p className="mt-1 text-sm text-danger">{errors.rows[index].name}</p>}
                        </div>
                        <div>
                          <div className={cn("flex h-11 items-center rounded-control border bg-surface focus-within:outline-2 focus-within:outline-offset-1", errors.rows?.[index]?.price ? "border-danger focus-within:outline-danger" : "border-line focus-within:border-brand focus-within:outline-brand")}>
                            <span className="pl-3 text-sm text-muted">₹</span>
                            <input
                              aria-label={`Size ${index + 1} price`}
                              inputMode="decimal"
                              maxLength={12}
                              value={variant.price}
                              onChange={(e) => changeVariant(index, { price: e.target.value })}
                              className="h-full min-w-0 flex-1 rounded-control bg-transparent px-2 text-[15px] text-ink outline-none"
                            />
                          </div>
                          {errors.rows?.[index]?.price && <p className="mt-1 text-sm text-danger">{errors.rows[index].price}</p>}
                        </div>
                        <button
                          type="button"
                          aria-label={`Remove size ${variant.name || index + 1}`}
                          onClick={() => removeVariant(index)}
                          className="flex size-11 items-center justify-center rounded-control text-muted hover:bg-canvas hover:text-danger focus-visible:outline-2 focus-visible:outline-brand"
                        >
                          <Trash2 aria-hidden className="size-4" />
                        </button>
                      </div>
                      <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-2 text-sm">
                        <label className="flex cursor-pointer items-center gap-2 text-ink">
                          <input type="radio" name="defaultVariant" checked={variant.isDefault} disabled={!variant.active} onChange={() => changeVariant(index, { isDefault: true })} className="size-4 accent-brand" />
                          Chosen first when ordering
                        </label>
                        <label className="flex cursor-pointer items-center gap-2 text-ink">
                          <input type="checkbox" checked={variant.active} onChange={(e) => changeVariant(index, { active: e.target.checked })} className="size-4 accent-brand" aria-label={`Size ${index + 1} on sale`} />
                          On sale
                        </label>
                      </div>
                    </li>
                  ))}
                </ul>
                {errors.variants && <p role="alert" className="mt-2 text-sm text-danger">{errors.variants}</p>}
                {values.variants.length < 12 && (
                  <button type="button" onClick={addSizes} className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-control px-2 text-sm font-medium text-brand hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-brand">
                    <Plus aria-hidden className="size-4" />
                    Add another size
                  </button>
                )}
              </>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-dashed border-line p-4">
                <p className="text-sm text-muted">This item has one price.</p>
                <Button variant="secondary" onClick={addSizes}>
                  <Plus aria-hidden className="size-4" />
                  Add sizes
                </Button>
              </div>
            )}
          </div>
        </FormSection>

        <FormSection
          title="Add-ons"
          description="Extras and choices offered with this item, such as extra cheese or choice of bread. One group can be used on many items."
          aside={
            <Link href="/menu/addons" className="text-sm font-medium text-brand hover:text-brand-strong hover:underline">
              Manage add-on groups
            </Link>
          }
        >
          <div className="sm:col-span-2">
            {groups.length === 0 ? (
              <p className="rounded-control border border-dashed border-line p-4 text-sm text-muted">No add-on groups yet. Create one under “Manage add-on groups”, then tick it here.</p>
            ) : (
              <fieldset>
                <legend className="mb-1.5 text-sm font-medium text-ink">Offer with this item</legend>
                <div className="space-y-2">
                  {groups
                    .filter((group) => group.status === "active" || values.groupIds.includes(group.id))
                    .map((group) => {
                      const selected = values.groupIds.includes(group.id);
                      return (
                        <label
                          key={group.id}
                          className={cn(
                            "flex cursor-pointer items-start gap-3 rounded-control border p-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-brand",
                            selected ? "border-brand bg-brand-soft" : "border-line hover:bg-canvas",
                          )}
                        >
                          <input type="checkbox" name="groupIds" value={group.id} checked={selected} onChange={() => toggleGroup(group.id)} className="mt-0.5 size-4 accent-brand" />
                          <span className="min-w-0">
                            <span className="block text-sm font-medium text-ink">
                              {group.name}
                              <span className="font-normal text-muted"> · {groupRule(group)}</span>
                              {group.status === "inactive" && <span className="font-normal text-warning"> · switched off</span>}
                            </span>
                            <span className="block truncate text-sm text-muted">{optionsLine(group.options)}</span>
                          </span>
                        </label>
                      );
                    })}
                </div>
              </fieldset>
            )}
          </div>
        </FormSection>

        <FormSection title="Serving hours" description="For an item served only at certain hours, such as breakfast. Outside those hours it is shown as not available when billing.">
          <ChoiceCards
            legend="This item is served"
            name="served"
            value={values.served}
            onChange={(v) => set("served", v)}
            options={[
              { value: "all", label: "All day", description: "Whenever the outlet is open." },
              { value: "hours", label: "Only between certain hours", description: "For example breakfast from 7:00 am to 11:00 am." },
            ]}
          />
          {values.served === "hours" && (
            <>
              <TextField label="From" name="availableFrom" type="time" value={values.from} onChange={(e) => set("from", e.target.value)} error={errors.from ?? errors.availableFrom} />
              <TextField
                label="To"
                name="availableTo"
                type="time"
                value={values.to}
                onChange={(e) => set("to", e.target.value)}
                error={errors.to ?? errors.availableTo}
                hint={values.to < values.from ? "Ends the next day." : undefined}
              />
            </>
          )}
        </FormSection>

        {!id && session.outlets.length > 1 && (
          <FormSection title="Outlets" description="Where this item is sold. You can change this later on each outlet's Menu tab.">
            <ChoiceCards
              legend="Sold at"
              name="soldAt"
              value={values.soldAt}
              onChange={(v) => set("soldAt", v)}
              options={[
                { value: "all", label: "All outlets", description: "Every outlet sells it, including ones you add later." },
                { value: "some", label: "Only some outlets", description: "It is switched off at the others." },
              ]}
            />
            {values.soldAt === "some" && (
              <fieldset className="sm:col-span-2">
                <legend className="mb-1.5 text-sm font-medium text-ink">Outlets that sell it</legend>
                <div className="space-y-2">
                  {session.outlets.map((outlet) => {
                    const selected = values.outletIds.includes(outlet.id);
                    return (
                      <label key={outlet.id} className={cn("flex min-h-11 cursor-pointer items-center gap-3 rounded-control border px-3 py-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-brand", selected ? "border-brand bg-brand-soft" : "border-line hover:bg-canvas")}>
                        <input
                          type="checkbox"
                          name="outletIds"
                          value={outlet.id}
                          checked={selected}
                          onChange={() => {
                            setValues((v) => ({ ...v, outletIds: selected ? v.outletIds.filter((o) => o !== outlet.id) : [...v.outletIds, outlet.id] }));
                            setErrors((e) => ({ ...e, outletIds: undefined }));
                          }}
                          className="size-4 accent-brand"
                        />
                        <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{outlet.name}</span>
                        <span className="font-mono text-xs text-muted">{outlet.code}</span>
                      </label>
                    );
                  })}
                </div>
                {errors.outletIds && <p className="mt-1.5 text-sm text-danger">{errors.outletIds}</p>}
              </fieldset>
            )}
          </FormSection>
        )}

        {id && (
          <FormSection title="On the menu" description="Switch an item off to stop it being ordered without archiving it.">
            <ChoiceCards
              legend="Ordering"
              name="status"
              value={values.status}
              onChange={(v) => set("status", v)}
              options={[
                { value: "active", label: "Can be ordered", description: "Shown when billing and on the menu." },
                { value: "inactive", label: "Switched off", description: "Hidden from ordering until you switch it on again." },
              ]}
            />
          </FormSection>
        )}

        <SaveBar message={dirty ? "You have changes that are not saved." : undefined}>
          <Link href="/menu" className="inline-flex h-10 items-center justify-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas">
            Cancel
          </Link>
          {!id && (
            <Button variant="secondary" loading={saving === "another"} disabled={saving === "save"} onClick={() => void submit("another")}>
              Save and add another
            </Button>
          )}
          <Button type="submit" loading={saving === "save"} disabled={saving === "another" || (Boolean(id) && !dirty)}>
            {saving === "save" ? "Saving" : id ? "Save changes" : "Add item"}
          </Button>
        </SaveBar>
      </form>
    </>
  );
}

export function ItemFormPage() {
  return (
    <RequirePermission permission="menu.manage">
      <div className="mx-auto max-w-4xl">
        <Form />
      </div>
    </RequirePermission>
  );
}
