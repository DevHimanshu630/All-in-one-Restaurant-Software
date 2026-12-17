"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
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
  FOOD_TYPES,
  type FoodType,
  formatRate,
  getItem,
  type Item,
  listCategories,
  listTaxRates,
  parseRupees,
  priceProblem,
  priceWithTax,
  rupeesText,
  type TaxRate,
  updateItem,
} from "@/lib/menu";
import { getRestaurant } from "@/lib/restaurant";
import { nameProblem } from "@/lib/validation";
import { FoodMark } from "./food-mark";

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
}

const EMPTY: Values = { name: "", categoryId: "", foodType: "", price: "", code: "", description: "", taxRateId: "", hsnCode: "", status: "active" };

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
});

type Errors = Partial<Record<keyof Values | "pricePaise", string>>;

function validate(values: Values): Errors {
  const problems: Errors = {
    name: nameProblem(values.name, "the item's name"),
    categoryId: values.categoryId ? undefined : "Choose a category.",
    foodType: values.foodType ? undefined : "Choose veg, non-veg or egg.",
    price: priceProblem(values.price),
    code: values.code.trim() === "" || /^[A-Za-z0-9]{1,10}$/.test(values.code.trim()) ? undefined : "Use 1 to 10 letters or digits, with no spaces.",
    hsnCode: values.hsnCode.trim() === "" || /^\d{4,8}$/.test(values.hsnCode.trim()) ? undefined : "An HSN/SAC code has 4 to 8 digits.",
  };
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
  const [pricesIncludeTax, setPricesIncludeTax] = useState(false);
  const [original, setOriginal] = useState<Values>(EMPTY);
  const [values, setValues] = useState<Values>(EMPTY);
  const [loadedItem, setLoadedItem] = useState<Item>();
  const [errors, setErrors] = useState<Errors>({});
  const [alert, setAlert] = useState<{ message: string; requestId?: string }>();
  const [saving, setSaving] = useState<"save" | "another">();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const itemId = params.get("id") ?? undefined;
    const controller = new AbortController();
    Promise.all([
      listCategories(false, controller.signal),
      listTaxRates(controller.signal),
      itemId ? getItem(itemId, controller.signal) : undefined,
      // Only used for the hint under the price; the form works without it.
      getRestaurant(controller.signal).catch(() => undefined),
    ])
      .then(([cats, rates, item, restaurant]) => {
        setCategories(cats);
        setTaxRates(rates);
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

  const dirty = JSON.stringify(values) !== JSON.stringify(original);
  const category = categories.find((c) => c.id === values.categoryId);
  const fallback = taxRates.find((rate) => rate.isDefault);
  const inherited = (category?.taxRateId ? taxRates.find((rate) => rate.id === category.taxRateId) : undefined) ?? fallback;
  const applied = taxRates.find((rate) => rate.id === values.taxRateId) ?? inherited;
  const rateChoices = taxRates.filter((rate) => rate.status === "active" || rate.id === original.taxRateId);
  const paise = parseRupees(values.price);
  // An archived category is not in the list; show it so the item can be moved out.
  const categoryChoices = loadedItem && !categories.some((c) => c.id === loadedItem.categoryId) ? [...categories, { id: loadedItem.categoryId, name: `${loadedItem.categoryName} (archived)` }] : categories;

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
      pricePaise: parseRupees(values.price)!,
      code: values.code,
      description: values.description,
      taxRateId: values.taxRateId || null,
      hsnCode: values.hsnCode,
    };
    try {
      if (id) await updateItem(id, { ...input, status: values.status });
      else await createItem(input);
      if (then === "another") {
        // Same category, food type and tax: what the next item most often shares.
        const next = { ...EMPTY, categoryId: values.categoryId, foodType: values.foodType, taxRateId: values.taxRateId, hsnCode: values.hsnCode };
        setOriginal(next);
        setValues(next);
        setErrors({});
        setAlert(undefined);
        setSaving(undefined);
        window.scrollTo({ top: 0 });
        (document.querySelector('input[name="name"]') as HTMLInputElement | null)?.focus();
      } else {
        router.push("/menu");
      }
    } catch (error) {
      const { fields, message, requestId } = readFormError(error);
      setErrors(fields as Errors);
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
          <TextField
            label="Price"
            prefix="₹"
            inputMode="decimal"
            autoComplete="off"
            maxLength={12}
            hint={paise !== undefined && applied ? priceWithTax(paise, applied.rateBps, pricesIncludeTax) : "For example 249 or 249.50. Use 0 for something given free."}
            {...field("price")}
          />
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
