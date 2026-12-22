"use client";

import { Plus, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useSession } from "@/components/session/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { ApiError } from "@/lib/api-client";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { can, readFormError } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { BASE_UNITS, type BaseUnit, BIG_UNIT, type Category, createCategory, createItem, createPack, deleteCategory, deleteItem, ITEM_TYPES, type Item, type ItemType, listCategories, listItems, parseQuantity, plainNumber, unitName, updateCategory, updateItem, updatePack } from "@/lib/inventory";
import { Empty, InventoryPage, Loaded, Notice, Pager, Panel, SearchBox, Table, td, th, useDebounced, useLoad } from "./shared";
import { CategoryOptions } from "./stock-page";

const STANDARD: Record<BaseUnit, string[]> = { g: ["kg", "g"], ml: ["l", "ml"], pc: ["pc"] };
const holdsText = (factor: number, base: BaseUnit) => {
  const big = BIG_UNIT[base];
  return big.factor > 1 && factor >= big.factor ? `${plainNumber(factor / big.factor)} ${big.label}` : `${plainNumber(factor)} ${base}`;
};

// --- Categories ------------------------------------------------------------------

function CategoriesDialog({ categories, onChanged, onClose }: { categories: Category[]; onChanged: () => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const [parentId, setParentId] = useState("");
  const [error, setError] = useState<string>();
  const [rowError, setRowError] = useState<{ id: string; text: string }>();
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string }>();
  const tops = categories.filter((category) => !category.parentId && category.status === "active");

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (name.trim().length < 2) return setError("Enter at least 2 characters.");
    setBusy(true);
    setError(undefined);
    try {
      await createCategory({ name: name.trim(), parentId: parentId || null });
      setName("");
      onChanged();
    } catch (caught) {
      const read = readFormError(caught);
      setError(read.fields.name ?? read.fields.parentId ?? read.message);
    } finally {
      setBusy(false);
    }
  };
  const act = async (id: string, work: () => Promise<unknown>) => {
    setRowError(undefined);
    try {
      await work();
      setRenaming(undefined);
      onChanged();
    } catch (caught) {
      const read = readFormError(caught);
      setRowError({ id, text: read.fields.name ?? read.message ?? "This could not be saved." });
    }
  };

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title="Categories"
      description="Groups for your stock, such as vegetables, dairy and packaging. Every outlet uses the same list."
      footer={
        <Button size="lg" onClick={onClose}>
          Done
        </Button>
      }
    >
      <form onSubmit={(event) => void add(event)} noValidate className="grid grid-cols-1 gap-3 rounded-control border border-line bg-canvas/50 p-3 sm:grid-cols-[minmax(0,1fr)_12rem_auto] sm:items-start">
        <TextField label="New category" value={name} onChange={(event) => setName(event.target.value)} error={error} maxLength={40} placeholder="For example Vegetables" />
        <SelectField label="Under" value={parentId} onChange={(event) => setParentId(event.target.value)}>
          <option value="">Nothing (top level)</option>
          {tops.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </SelectField>
        <Button type="submit" size="lg" loading={busy} className="sm:mt-[26px]">
          Add
        </Button>
      </form>
      {categories.length === 0 ? (
        <p className="mt-4 text-sm text-muted">No categories yet. Add the first one above.</p>
      ) : (
        <ul aria-label="Categories" className="mt-4 divide-y divide-line rounded-control border border-line">
          {categories.map((category) => (
            <li key={category.id} className={cn("px-3 py-2", category.parentId && "pl-8")}>
              {renaming?.id === category.id ? (
                <form
                  className="flex items-center gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void act(category.id, () => updateCategory(category.id, { name: renaming.name.trim() }));
                  }}
                >
                  <input autoFocus aria-label={`New name for ${category.name}`} value={renaming.name} maxLength={40} onChange={(event) => setRenaming({ id: category.id, name: event.target.value })} className="h-9 min-w-0 flex-1 rounded-control border border-line px-2.5 text-sm focus:border-brand focus:outline-2 focus:outline-offset-1 focus:outline-brand" />
                  <Button type="submit" size="sm">
                    Save
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setRenaming(undefined)}>
                    Cancel
                  </Button>
                </form>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0">
                    <span className={cn("font-medium", category.status === "active" ? "text-ink" : "text-muted line-through")}>{category.name}</span>
                    <span className="ml-2 text-xs text-muted">
                      {category.itemCount} item{category.itemCount === 1 ? "" : "s"}
                      {category.status === "inactive" ? " · switched off" : ""}
                    </span>
                  </span>
                  <span className="flex shrink-0 gap-1">
                    <Button variant="ghost" size="sm" onClick={() => setRenaming({ id: category.id, name: category.name })}>
                      Rename
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => void act(category.id, () => updateCategory(category.id, { status: category.status === "active" ? "inactive" : "active" }))}>
                      {category.status === "active" ? "Switch off" : "Switch on"}
                    </Button>
                    {category.itemCount === 0 && (
                      <Button variant="ghost" size="sm" aria-label={`Delete ${category.name}`} onClick={() => void act(category.id, () => deleteCategory(category.id))}>
                        <Trash2 aria-hidden className="size-4" />
                      </Button>
                    )}
                  </span>
                </div>
              )}
              {rowError?.id === category.id && (
                <p role="alert" className="mt-1 text-sm text-danger">
                  {rowError.text}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

// --- Item form -------------------------------------------------------------------

interface PackDraft {
  key: number;
  name: string;
  amount: string;
  unit: string;
}

function ItemDialog({ item, categories, onSaved, onClose }: { item: Item | undefined; categories: Category[]; onSaved: (message: string) => void; onClose: () => void }) {
  const [current, setCurrent] = useState(item);
  const [name, setName] = useState(item?.name ?? "");
  const [code, setCode] = useState(item?.code ?? "");
  const [categoryId, setCategoryId] = useState(item?.categoryId ?? "");
  const [itemType, setItemType] = useState<ItemType>(item?.itemType ?? "raw");
  const [baseUnit, setBaseUnit] = useState<BaseUnit>(item?.baseUnit ?? "g");
  const [purchaseUnit, setPurchaseUnit] = useState(item?.purchaseUnit?.value ?? (item ? "" : "kg"));
  const [trackBatches, setTrackBatches] = useState(item?.trackBatches ?? false);
  const [trackExpiry, setTrackExpiry] = useState(item?.trackExpiry ?? false);
  const [packs, setPacks] = useState<PackDraft[]>([]);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** Recipes in use that list the item, when switching it off was stopped for them. */
  const [inRecipes, setInRecipes] = useState<string[]>();
  const locked = current?.hasMovements ?? false;
  const existing = current?.packUnits ?? [];

  const clear = (key: string) => setFields((old) => (key in old ? Object.fromEntries(Object.entries(old).filter(([name]) => name !== key)) : old));
  const changeBase = (unit: BaseUnit) => {
    setBaseUnit(unit);
    setPurchaseUnit(STANDARD[unit][0]);
    setPacks((old) => old.map((pack) => ({ ...pack, unit: STANDARD[unit][0] })));
  };
  const fail = (caught: unknown) => {
    const read = readFormError(caught);
    setFields(read.fields);
    setMessage(read.message ?? (Object.keys(read.fields).some((key) => !["name", "code", "categoryId", "baseUnit", "purchaseUnit", "trackBatches"].includes(key)) ? Object.values(read.fields)[0] : undefined));
  };
  const packInput = (pack: PackDraft) => {
    const amount = parseQuantity(pack.amount);
    return pack.name.trim().length >= 2 && amount !== undefined && amount > 0 ? { name: pack.name.trim(), factor: amount, unit: pack.unit } : undefined;
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const problems: Record<string, string> = {};
    if (name.trim().length < 2) problems.name = "Enter at least 2 characters.";
    if (!categoryId) problems.categoryId = "Choose a category.";
    if (packs.some((pack) => !packInput(pack))) problems.packs = "Give each pack a name and how much it holds.";
    setFields(problems);
    setMessage(undefined);
    if (Object.keys(problems).length > 0) return;
    setBusy(true);
    try {
      if (!current) {
        const created = await createItem({ name: name.trim(), code: code.trim() || undefined, categoryId, itemType, baseUnit, purchaseUnit: purchaseUnit || null, trackBatches: trackBatches || trackExpiry, trackExpiry, packUnits: packs.flatMap((pack) => packInput(pack) ?? []) });
        onSaved(`${created.name} added with the code ${created.code}.`);
      } else {
        let latest = current;
        for (const pack of packs) latest = await createPack(current.id, packInput(pack)!);
        setPacks([]);
        setCurrent(latest);
        // A pack that was just added is chosen by its name in the form.
        const chosen = latest.units.find((unit) => unit.value === purchaseUnit || unit.label === purchaseUnit)?.value;
        const updated = await updateItem(current.id, { name: name.trim(), code: code.trim(), categoryId, itemType, ...(locked ? {} : { baseUnit }), purchaseUnit: chosen ?? null, trackBatches: trackBatches || trackExpiry, trackExpiry });
        onSaved(`${updated.name} saved.`);
      }
    } catch (caught) {
      fail(caught);
    } finally {
      setBusy(false);
    }
  };
  const act = async (work: () => Promise<Item | void>, done?: string) => {
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await work();
      if (done) onSaved(done);
      else if (result) setCurrent(result);
    } catch (caught) {
      fail(caught);
    } finally {
      setBusy(false);
    }
  };

  const switchItem = async (sure: boolean) => {
    if (!current) return;
    const off = current.status === "active";
    setBusy(true);
    setMessage(undefined);
    try {
      await updateItem(current.id, { status: off ? "inactive" : "active", confirmRecipes: sure || undefined });
      onSaved(`${current.name} switched ${off ? "off" : "on"}.`);
    } catch (caught) {
      // Recipes still use it: say which, and let the person decide.
      if (caught instanceof ApiError && caught.code === "ITEM_IN_RECIPES") setInRecipes(caught.details.map((detail) => detail.message));
      else fail(caught);
    } finally {
      setBusy(false);
    }
  };

  const purchaseOptions = [...STANDARD[baseUnit].map((unit) => ({ value: unit, label: unitName(unit) })), ...existing.filter((pack) => pack.status === "active").map((pack) => ({ value: pack.id, label: `${pack.name} (${holdsText(pack.factor, baseUnit)})` })), ...packs.filter((pack) => pack.name.trim()).map((pack) => ({ value: pack.name.trim(), label: pack.name.trim() }))];
  const check = "flex cursor-pointer items-start gap-3 rounded-control border border-line p-3 has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60";

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title={current ? `Edit ${current.name}` : "Add an item"}
      description={current ? `Code ${current.code}` : "Something you keep in stock. Its quantity comes later, from opening stock and purchases."}
      footer={
        <>
          {current && !locked && (
            <Button variant="ghost" size="lg" className="text-danger sm:mr-auto" onClick={() => setConfirmDelete(true)}>
              Delete
            </Button>
          )}
          {current && (
            <Button variant="secondary" size="lg" className={locked ? "sm:mr-auto" : undefined} disabled={busy} onClick={() => void switchItem(false)}>
              {current.status === "active" ? "Switch off" : "Switch on"}
            </Button>
          )}
          <Button variant="secondary" size="lg" onClick={onClose}>
            Cancel
          </Button>
          <Button size="lg" type="submit" form="inventory-item-form" loading={busy}>
            {current ? "Save" : "Add item"}
          </Button>
        </>
      }
    >
      <form id="inventory-item-form" onSubmit={(event) => void save(event)} noValidate className="space-y-4 pb-1">
        {message && <FormAlert message={message} />}
        {inRecipes && current && (
          <div role="alert" className="rounded-control border border-warning/30 bg-warning-soft p-3 text-sm text-ink">
            <p className="font-medium">
              {current.name} is used in {inRecipes.length === 1 ? "this recipe" : `these ${inRecipes.length} recipes`}
            </p>
            <p className="mt-1 text-muted">{inRecipes.join(", ")}</p>
            <p className="mt-1">If you switch it off, selling these dishes will still take it from stock until you change the recipes.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => setInRecipes(undefined)}>
                Keep it on
              </Button>
              <Button className="bg-danger hover:bg-danger/90" loading={busy} onClick={() => void switchItem(true)}>
                Switch off anyway
              </Button>
            </div>
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
          <TextField label="Name" value={name} onChange={(event) => (setName(event.target.value), clear("name"))} error={fields.name} maxLength={80} placeholder="For example Basmati rice" autoFocus={!current} />
          <TextField label="Code" optional={!current} value={code} onChange={(event) => (setCode(event.target.value), clear("code"))} error={fields.code} maxLength={20} hint={current ? undefined : "Left empty, one is given."} />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SelectField label="Category" value={categoryId} onChange={(event) => (setCategoryId(event.target.value), clear("categoryId"))} error={fields.categoryId}>
            <option value="">Choose a category</option>
            <CategoryOptions categories={categories.filter((category) => category.status === "active" || category.id === categoryId)} />
          </SelectField>
          <SelectField label="Kind" value={itemType} onChange={(event) => setItemType(event.target.value as ItemType)}>
            {ITEM_TYPES.map((type) => (
              <option key={type.value} value={type.value}>
                {type.label}
              </option>
            ))}
          </SelectField>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SelectField label="Measured" value={baseUnit} disabled={locked} onChange={(event) => changeBase(event.target.value as BaseUnit)} error={fields.baseUnit} hint={locked ? "Cannot change: the item already has stock movements." : BASE_UNITS.find((unit) => unit.value === baseUnit)?.hint}>
            {BASE_UNITS.map((unit) => (
              <option key={unit.value} value={unit.value}>
                {unit.label}
              </option>
            ))}
          </SelectField>
          <SelectField label="Usually bought in" value={purchaseUnit} onChange={(event) => setPurchaseUnit(event.target.value)} error={fields.purchaseUnit} hint="Offered first when you record a purchase.">
            <option value="">No usual unit</option>
            {purchaseOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
        </div>

        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-ink">Packs</legend>
          <p className="mb-2 text-sm text-muted">How this item arrives, for example a 25 kg bag or a tray of 30. You can then enter purchases and counts in packs.</p>
          {(existing.length > 0 || packs.length > 0) && (
            <ul className="mb-2 space-y-2">
              {existing.map((pack) => (
                <li key={pack.id} className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line px-3 py-2 text-sm">
                  <span className={pack.status === "active" ? "text-ink" : "text-muted line-through"}>
                    <span className="font-medium">{pack.name}</span> = {holdsText(pack.factor, baseUnit)}
                  </span>
                  <span className="flex items-center gap-2">
                    {pack.used && <Badge>In use</Badge>}
                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => void act(() => updatePack(pack.id, { status: pack.status === "active" ? "inactive" : "active" }))}>
                      {pack.status === "active" ? "Switch off" : "Switch on"}
                    </Button>
                  </span>
                </li>
              ))}
              {packs.map((pack) => {
                const change = (patch: Partial<PackDraft>) => setPacks((old) => old.map((entry) => (entry.key === pack.key ? { ...entry, ...patch } : entry)));
                return (
                  <li key={pack.key} className="grid grid-cols-[minmax(0,1fr)_6rem_5rem_auto] items-center gap-2">
                    <input aria-label="Pack name" value={pack.name} maxLength={30} placeholder="Bag" onChange={(event) => change({ name: event.target.value })} className="h-10 min-w-0 rounded-control border border-line px-2.5 text-sm focus:border-brand focus:outline-2 focus:outline-offset-1 focus:outline-brand" />
                    <input aria-label="How much one pack holds" inputMode="decimal" value={pack.amount} placeholder="25" onChange={(event) => change({ amount: event.target.value })} className="h-10 min-w-0 rounded-control border border-line px-2.5 text-right text-sm tabular-nums focus:border-brand focus:outline-2 focus:outline-offset-1 focus:outline-brand" />
                    <select aria-label="Unit of the pack" value={pack.unit} onChange={(event) => change({ unit: event.target.value })} className="h-10 rounded-control border border-line bg-surface px-2 text-sm">
                      {STANDARD[baseUnit].map((unit) => (
                        <option key={unit} value={unit}>
                          {unitName(unit)}
                        </option>
                      ))}
                    </select>
                    <Button variant="ghost" size="sm" aria-label="Remove this pack" onClick={() => setPacks((old) => old.filter((entry) => entry.key !== pack.key))}>
                      <Trash2 aria-hidden className="size-4" />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          {fields.packs && (
            <p role="alert" className="mb-2 text-sm text-danger">
              {fields.packs}
            </p>
          )}
          <Button variant="secondary" size="sm" onClick={() => setPacks((old) => [...old, { key: Date.now(), name: "", amount: "", unit: STANDARD[baseUnit][0] }])}>
            <Plus aria-hidden className="size-4" />
            Add a pack
          </Button>
        </fieldset>

        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-ink">Tracking</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className={check}>
              <input type="checkbox" checked={trackBatches || trackExpiry} disabled={trackExpiry} onChange={(event) => setTrackBatches(event.target.checked)} className="mt-0.5 size-4 accent-brand" />
              <span>
                <span className="block text-sm font-medium text-ink">Track by batch</span>
                <span className="block text-sm text-muted">Each delivery gets a batch number, so you know which one a quantity came from.</span>
              </span>
            </label>
            <label className={check}>
              <input type="checkbox" checked={trackExpiry} onChange={(event) => setTrackExpiry(event.target.checked)} className="mt-0.5 size-4 accent-brand" />
              <span>
                <span className="block text-sm font-medium text-ink">Track expiry dates</span>
                <span className="block text-sm text-muted">For food that goes off. You are warned before it expires.</span>
              </span>
            </label>
          </div>
          {fields.trackBatches && (
            <p role="alert" className="mt-1.5 text-sm text-danger">
              {fields.trackBatches}
            </p>
          )}
        </fieldset>
      </form>
      {current && (
        <Dialog
          open={confirmDelete}
          onClose={() => setConfirmDelete(false)}
          title={`Delete ${current.name}?`}
          description="It was never used, so it can be removed completely. This cannot be undone."
          footer={
            <>
              <Button variant="secondary" size="lg" onClick={() => setConfirmDelete(false)}>
                Keep it
              </Button>
              <Button size="lg" className="bg-danger hover:bg-danger/90" loading={busy} onClick={() => void act(() => deleteItem(current.id), `${current.name} deleted.`)}>
                Delete
              </Button>
            </>
          }
        />
      )}
    </Dialog>
  );
}

// --- The list --------------------------------------------------------------------

function Items() {
  const { session } = useSession();
  const manages = can(session, "inventory.manage");
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [status, setStatus] = useState<"active" | "inactive" | "">("active");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Item | "new">();
  const [managing, setManaging] = useState(false);
  const [notice, setNotice] = useState<string>();
  const query = useDebounced(search);
  const categories = useLoad("categories", listCategories);
  const items = useLoad(`items:${query}:${categoryId}:${status}:${page}`, (signal) => listItems({ page, search: query, categoryId, status: status || undefined }, signal));
  const noCategories = categories.data?.length === 0;

  return (
    <>
      {notice && <Notice onClose={() => setNotice(undefined)}>{notice}</Notice>}
      <Panel className="mb-4 grid grid-cols-1 gap-3 p-4 md:grid-cols-[minmax(0,1fr)_14rem_11rem] md:items-end">
        <SearchBox
          label="Search items"
          placeholder="Item name or code"
          value={search}
          onChange={(value) => {
            setSearch(value);
            setPage(1);
          }}
        />
        <SelectField
          label="Category"
          value={categoryId}
          onChange={(event) => {
            setCategoryId(event.target.value);
            setPage(1);
          }}
        >
          <option value="">All categories</option>
          <CategoryOptions categories={categories.data ?? []} />
        </SelectField>
        <SelectField
          label="Show"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value as typeof status);
            setPage(1);
          }}
        >
          <option value="active">In use</option>
          <option value="inactive">Switched off</option>
          <option value="">All</option>
        </SelectField>
      </Panel>
      {manages && (
        <div className="mb-3 flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={() => setManaging(true)}>
            Categories
          </Button>
          <Button disabled={noCategories} onClick={() => setEditing("new")}>
            <Plus aria-hidden className="size-4" />
            Add item
          </Button>
        </div>
      )}
      <Loaded state={items} what="The items">
        {({ data: rows, meta }) =>
          rows.length === 0 ? (
            query || categoryId || status !== "active" ? (
              <Empty title="No items found" text="Try another name, or change a filter." />
            ) : (
              <Empty
                title="No items yet"
                text={noCategories ? "Start with a category, such as Vegetables or Dairy. Then add the items you keep in stock." : "Add everything you keep in stock: raw materials, ingredients and packaging."}
                action={
                  manages ? (
                    noCategories ? (
                      <Button onClick={() => setManaging(true)}>Add a category</Button>
                    ) : (
                      <Button onClick={() => setEditing("new")}>Add the first item</Button>
                    )
                  ) : undefined
                }
              />
            )
          ) : (
            <>
              <Table
                label="Inventory items"
                head={
                  <>
                    <th scope="col" className={th}>
                      Item
                    </th>
                    <th scope="col" className={th}>
                      Category
                    </th>
                    <th scope="col" className={th}>
                      Measured in
                    </th>
                    <th scope="col" className={th}>
                      Bought in
                    </th>
                    <th scope="col" className={th}>
                      Tracking
                    </th>
                  </>
                }
              >
                {rows.map((row) => (
                  <tr key={row.id} className={cn(manages && "cursor-pointer hover:bg-canvas/50")} onClick={manages ? () => setEditing(row) : undefined}>
                    <td className={td}>
                      {manages ? (
                        <button type="button" onClick={() => setEditing(row)} className="text-left font-medium text-brand-strong underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand">
                          {row.name}
                        </button>
                      ) : (
                        <span className="font-medium text-ink">{row.name}</span>
                      )}
                      <span className="block text-xs text-muted">
                        {row.code} · {ITEM_TYPES.find((type) => type.value === row.itemType)?.label}
                        {row.status === "inactive" ? " · switched off" : ""}
                      </span>
                    </td>
                    <td className={cn(td, "text-ink")}>{row.categoryName}</td>
                    <td className={cn(td, "text-ink")}>{row.baseUnit}</td>
                    <td className={cn(td, "text-ink")}>
                      {row.purchaseUnit ? row.purchaseUnit.label : "—"}
                      {row.purchaseUnit && row.purchaseUnit.factor !== 1 && <span className="block text-xs text-muted">{holdsText(row.purchaseUnit.factor, row.baseUnit)}</span>}
                    </td>
                    <td className={td}>
                      <span className="flex flex-wrap gap-1">
                        {row.trackExpiry ? <Badge tone="warning">Expiry</Badge> : row.trackBatches ? <Badge>Batch</Badge> : <span className="text-muted">—</span>}
                      </span>
                    </td>
                  </tr>
                ))}
              </Table>
              <Pager meta={meta} shown={rows.length} onPage={setPage} />
            </>
          )
        }
      </Loaded>
      {editing && (
        <ItemDialog
          key={editing === "new" ? "new" : editing.id}
          item={editing === "new" ? undefined : editing}
          categories={categories.data ?? []}
          onClose={() => {
            setEditing(undefined);
            items.reload();
          }}
          onSaved={(text) => {
            setEditing(undefined);
            setNotice(text);
            items.reload();
            categories.reload();
          }}
        />
      )}
      {managing && (
        <CategoriesDialog
          categories={categories.data ?? []}
          onChanged={categories.reload}
          onClose={() => {
            setManaging(false);
            items.reload();
          }}
        />
      )}
    </>
  );
}

export function ItemsPage() {
  return (
    <InventoryPage tab="items" title="Items" description="Everything the restaurant keeps in stock. The list is shared by all outlets; each outlet has its own quantities." needsOutlet={false}>
      {() => <Items />}
    </InventoryPage>
  );
}
