"use client";

import { Archive, ArchiveRestore, BookOpen, CircleCheck, CircleOff, ArrowDown, ArrowUp, GripVertical, Info, Pencil, Percent, Plus, Puzzle, Search, Store, Trash2, UtensilsCrossed } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { ActionMenu } from "@/components/ui/action-menu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { ApiError } from "@/lib/api-client";
import { can } from "@/lib/auth";
import { cn } from "@/lib/cn";
import {
  archiveCategory,
  archiveItem,
  type Category,
  deleteCategory,
  FOOD_TYPES,
  fileUrl,
  type FoodType,
  type Item,
  listCategories,
  listItems,
  listTaxRates,
  priceLabel,
  reorderCategories,
  restoreCategory,
  restoreItem,
  type TaxRate,
} from "@/lib/menu";
import { getOutletMenuSetup, setOutletMenuSwitches } from "@/lib/outlet-menu";
import type { Page } from "@/lib/staff";
import { CategoryDialog } from "./category-dialog";
import { FoodMark } from "./food-mark";
import { ItemPhoto } from "./item-photo";

type View = "current" | "archived";
type Notice = { tone: "success" | "danger"; text: string };
const message = (error: unknown) => (error instanceof ApiError ? error.message : "Something went wrong. Please try again.");

const primaryLink = "inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-control bg-brand px-4 text-sm font-medium text-on-brand hover:bg-brand-strong";
const secondaryLink = "inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas";

/** The category ids with one of them moved one place earlier (-1) or later (1). */
function shift(categories: Category[], id: string, by: -1 | 1): string[] {
  const ids = categories.map((c) => c.id);
  const from = ids.indexOf(id);
  const to = from + by;
  if (to < 0 || to >= ids.length) return ids;
  [ids[from], ids[to]] = [ids[to], ids[from]];
  return ids;
}

/** "Half · Full · 2 add-ons": what an item has beyond one price. */
function extras(item: Item): string {
  const sizes = item.variants.filter((v) => v.status === "active").map((v) => v.name);
  const addOns = item.modifierGroupIds.length;
  return [sizes.length > 1 ? sizes.join(" / ") : "", addOns === 0 ? "" : addOns === 1 ? "1 add-on group" : `${addOns} add-on groups`].filter(Boolean).join(" · ");
}

/** Why an item cannot be ordered right now, if it cannot. */
/** What the outlet the person is working at has switched off. */
interface OutletView {
  id: string;
  name: string;
  offCategories: Set<string>;
  offItems: Set<string>;
  /** True for someone who cannot change the shared menu: their outlet is all that matters to them. */
  only: boolean;
}
const offAtOutlet = (item: Item, view?: OutletView) => Boolean(view && (view.offItems.has(item.id) || view.offCategories.has(item.categoryId)));

function ItemState({ item, categories, view }: { item: Item; categories: Category[]; view?: OutletView }) {
  if (item.archived) return <Badge>Archived</Badge>;
  if (item.sellable && view && offAtOutlet(item, view)) {
    // A branch manager needs the outlet's answer; an owner needs both.
    return (
      <span className="flex flex-wrap gap-1.5">
        {!view.only && <Badge tone="success">On the menu</Badge>}
        <Badge tone="warning">Not sold at {view.name}</Badge>
      </span>
    );
  }
  if (item.status === "inactive") return <Badge tone="warning">Switched off</Badge>;
  if (!item.sellable) {
    const paused = categories.find((c) => c.id === item.categoryId)?.status === "inactive";
    return <Badge tone="warning">{paused ? "Category paused" : "Category archived"}</Badge>;
  }
  return <Badge tone="success">On the menu</Badge>;
}

function CategoryList({
  categories,
  selected,
  total,
  editor,
  offCategories,
  onSelect,
  onEdit,
  onArchive,
  onDelete,
  onReorder,
}: {
  categories: Category[];
  selected: string;
  total: number;
  editor: boolean;
  /** Categories the outlet the person is working at does not sell. */
  offCategories?: Set<string>;
  onSelect: (id: string) => void;
  onEdit: (category: Category) => void;
  onArchive: (category: Category) => void;
  onDelete: (category: Category) => void;
  onReorder: (ids: string[]) => void;
}) {
  const [dragging, setDragging] = useState<string>();
  const [over, setOver] = useState<string>();
  const ids = categories.map((c) => c.id);
  const move = (id: string, to: number) => {
    const next = ids.filter((i) => i !== id);
    next.splice(to, 0, id);
    if (next.join() !== ids.join()) onReorder(next);
  };
  const row = "flex min-h-11 w-full items-center gap-2 rounded-control px-3 py-2 text-left text-sm";

  return (
    <nav aria-label="Menu categories">
      <ul className="flex gap-2 overflow-x-auto pb-1 lg:block lg:space-y-1 lg:overflow-visible lg:pb-0">
        <li className="shrink-0">
          <button type="button" aria-current={selected === "all" ? "true" : undefined} onClick={() => onSelect("all")} className={cn(row, "whitespace-nowrap border lg:border-0", selected === "all" ? "border-brand bg-brand-soft font-semibold text-brand-strong" : "border-line bg-surface text-ink hover:bg-canvas lg:bg-transparent")}>
            <span className="flex-1">All items</span>
            <span className="text-xs font-normal text-muted">{total}</span>
          </button>
        </li>
        {categories.map((category, index) => {
          const current = selected === category.id;
          return (
            <li
              key={category.id}
              draggable={editor}
              onDragStart={(event) => {
                setDragging(category.id);
                event.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(event) => {
                if (!dragging || dragging === category.id) return;
                event.preventDefault();
                setOver(category.id);
              }}
              onDragLeave={() => setOver((v) => (v === category.id ? undefined : v))}
              onDrop={(event) => {
                event.preventDefault();
                if (dragging) move(dragging, index);
                setDragging(undefined);
                setOver(undefined);
              }}
              onDragEnd={() => {
                setDragging(undefined);
                setOver(undefined);
              }}
              className={cn("group relative flex shrink-0 items-center rounded-control border lg:border-0", current ? "border-brand bg-brand-soft" : "border-line bg-surface hover:bg-canvas lg:bg-transparent", over === category.id && "outline-2 outline-brand", dragging === category.id && "opacity-50")}
            >
              {editor && <GripVertical aria-hidden className="ml-1 hidden size-4 shrink-0 cursor-grab text-muted/60 lg:block" />}
              <button type="button" aria-current={current ? "true" : undefined} onClick={() => onSelect(category.id)} className={cn(row, "min-w-0 flex-1 whitespace-nowrap lg:whitespace-normal lg:pl-1.5", current ? "font-semibold text-brand-strong" : "text-ink")}>
                <span className="min-w-0 flex-1 truncate">{category.name}</span>
                {category.status === "inactive" && <span className="rounded bg-warning-soft px-1.5 py-0.5 text-[11px] font-medium text-warning">Paused</span>}
                {offCategories?.has(category.id) && <span className="rounded bg-warning-soft px-1.5 py-0.5 text-[11px] font-medium text-warning">Off here</span>}
                <span className="text-xs font-normal text-muted">{category.itemCount}</span>
              </button>
              {editor && (
                <ActionMenu
                  label={`Actions for ${category.name}`}
                  className="mr-1 hidden lg:block"
                  items={[
                    { label: "Edit", icon: Pencil, onSelect: () => onEdit(category) },
                    { label: "Move up", icon: ArrowUp, disabled: index === 0, onSelect: () => move(category.id, index - 1) },
                    { label: "Move down", icon: ArrowDown, disabled: index === categories.length - 1, onSelect: () => move(category.id, index + 1) },
                    { label: "Archive", icon: Archive, onSelect: () => onArchive(category) },
                    ...(category.itemCount === 0 ? [{ label: "Delete", icon: Trash2, danger: true, onSelect: () => onDelete(category) }] : []),
                  ]}
                />
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function ItemRows({
  items,
  categories,
  showCategory,
  editor,
  outletPrices,
  view,
  onArchive,
  onRestore,
  onSell,
}: {
  items: Item[];
  categories: Category[];
  showCategory: boolean;
  editor: boolean;
  /** True when prices can differ by outlet for this person. */
  outletPrices: boolean;
  view?: OutletView;
  onArchive: (item: Item) => void;
  onRestore: (item: Item) => void;
  /** Switches the item on or off at the outlet the person is working at. */
  onSell: (item: Item, on: boolean) => void;
}) {
  const outletActions = (item: Item) => {
    if (!view) return [];
    // An item in a category the outlet does not sell is switched with the category.
    if (view.offCategories.has(item.categoryId)) return [{ label: `${view.name}'s menu`, icon: BookOpen, href: `/outlets/menu?id=${view.id}` }];
    return view.offItems.has(item.id)
      ? [{ label: `Sell at ${view.name}`, icon: CircleCheck, onSelect: () => onSell(item, true) }]
      : [{ label: `Stop selling at ${view.name}`, icon: CircleOff, onSelect: () => onSell(item, false) }];
  };
  const actions = (item: Item) =>
    item.archived
      ? editor
        ? [{ label: "Restore", icon: ArchiveRestore, onSelect: () => onRestore(item) }]
        : []
      : [
          ...(editor ? [{ label: "Edit", icon: Pencil, href: `/menu/item?id=${item.id}` }] : []),
          ...(outletPrices ? [{ label: "Prices by outlet", icon: Store, href: `/menu/prices?id=${item.id}` }] : []),
          ...outletActions(item),
          ...(editor ? [{ label: "Archive", icon: Archive, onSelect: () => onArchive(item) }] : []),
        ];
  const title = (item: Item) =>
    editor && !item.archived ? (
      <Link href={`/menu/item?id=${item.id}`} className="hover:underline">
        {item.name}
      </Link>
    ) : (
      item.name
    );

  return (
    <>
      <table className="hidden w-full table-fixed text-left md:table">
        <colgroup>
          <col />
          <col className="w-[16%]" />
          <col className="w-[16%]" />
          <col className="w-[19%]" />
          <col className="w-12" />
        </colgroup>
        <thead>
          <tr className="border-b border-line text-xs uppercase tracking-wide text-muted">
            <th scope="col" className="px-4 py-3 font-medium">Item</th>
            <th scope="col" className="px-4 py-3 text-right font-medium">Price</th>
            <th scope="col" className="px-4 py-3 font-medium">GST</th>
            <th scope="col" className="px-4 py-3 font-medium">Status</th>
            <th scope="col" className="px-2 py-3"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {items.map((item) => (
            <tr key={item.id} className={cn((!item.sellable || offAtOutlet(item, view)) && "bg-canvas/50")}>
              <td className="px-4 py-3">
                <div className="flex items-center gap-3">
                  <ItemPhoto src={item.image ? fileUrl(item.image.thumbUrl) : null} className="size-11" />
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-[15px] font-medium text-ink">
                      <FoodMark type={item.foodType} />
                      <span className="truncate">{title(item)}</span>
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                      {item.code && <span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-ink ring-1 ring-line">{item.code}</span>}
                      {showCategory && <span>{item.categoryName}</span>}
                      {extras(item) && <span>{extras(item)}</span>}
                    </p>
                  </div>
                </div>
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-right text-[15px] tabular-nums text-ink">{priceLabel(item)}</td>
              <td className="truncate px-4 py-3 text-sm text-muted">{item.tax.name}</td>
              <td className="px-4 py-3"><ItemState item={item} categories={categories} view={view} /></td>
              <td className="px-1 py-2"><ActionMenu label={`Actions for ${item.name}`} items={actions(item)} /></td>
            </tr>
          ))}
        </tbody>
      </table>

      <ul className="divide-y divide-line md:hidden">
        {items.map((item) => (
          <li key={item.id} className={cn("flex items-start gap-3 p-4", !item.sellable && "bg-canvas/50")}>
            <ItemPhoto src={item.image ? fileUrl(item.image.thumbUrl) : null} className="size-12" />
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <p className="flex items-start gap-2 text-[15px] font-medium text-ink">
                  <FoodMark type={item.foodType} className="mt-1" />
                  <span>{title(item)}</span>
                </p>
                <p className="shrink-0 text-[15px] tabular-nums text-ink">{priceLabel(item)}</p>
              </div>
              <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                {item.code && <span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-ink ring-1 ring-line">{item.code}</span>}
                {showCategory && <span>{item.categoryName}</span>}
                {extras(item) && <span>{extras(item)}</span>}
                <span>{item.tax.name}</span>
              </p>
              <div className="mt-2"><ItemState item={item} categories={categories} view={view} /></div>
            </div>
            <ActionMenu label={`Actions for ${item.name}`} items={actions(item)} className="-mr-2 -mt-1" />
          </li>
        ))}
      </ul>
    </>
  );
}

function Menu() {
  const { session } = useSession();
  // The menu is shared by every outlet, so a manager of one branch may look but not change it.
  const editor = session.sharedMenuEditor;
  const owner = can(session, "business.manage");
  // With one outlet there is one price. A manager who cannot edit the shared menu works in a restaurant with several outlets.
  const outletPrices = session.outlets.length > 1 || (!editor && session.outlets.length > 0);
  // The menu is shared, but each outlet chooses what it sells. With more than one outlet in play,
  // the list also says what the outlet the person is working at has switched off.
  const { outlet } = useSession();
  const showOutlet = Boolean(outlet) && outletPrices;
  const [off, setOff] = useState<{ outletId: string; categories: string[]; items: string[] }>();
  const [view, setView] = useState<View>("current");
  const [categories, setCategories] = useState<Category[]>();
  const [archivedCategories, setArchivedCategories] = useState<Category[]>([]);
  const [taxRates, setTaxRates] = useState<TaxRate[]>([]);
  const [selected, setSelected] = useState("all");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [food, setFood] = useState<FoodType | "all">("all");
  const [pageNumber, setPageNumber] = useState(1);
  const [items, setItems] = useState<Page<Item>>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState<Notice>();
  const [editing, setEditing] = useState<Category | "new">();
  const [confirm, setConfirm] = useState<{ kind: "archive-category" | "delete-category"; category: Category } | { kind: "archive-item"; item: Item }>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!outlet || !showOutlet) return;
    const controller = new AbortController();
    getOutletMenuSetup(outlet.id, null, controller.signal)
      .then((setup) => setOff({ outletId: outlet.id, categories: setup.categories.filter((c) => !c.on).map((c) => c.id), items: setup.items.filter((i) => !i.on).map((i) => i.id) }))
      // Without it the list still works; it just cannot say what the outlet has switched off.
      .catch(() => undefined);
    return () => controller.abort();
  }, [outlet, showOutlet, reload]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setPageNumber(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([listCategories(false, controller.signal), listCategories(true, controller.signal), listTaxRates(controller.signal)])
      .then(([current, archived, rates]) => {
        setCategories(current);
        setArchivedCategories(archived);
        setTaxRates(rates);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    const controller = new AbortController();
    listItems(
      {
        page: pageNumber,
        categoryId: view === "current" && selected !== "all" ? selected : undefined,
        q: query,
        foodType: food === "all" ? undefined : food,
        archived: view === "archived",
        sort: view === "current" && selected !== "all" ? "position:asc" : "name:asc",
      },
      controller.signal,
    )
      .then(setItems)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [view, selected, query, food, pageNumber, reload]);

  if (failed) {
    return (
      <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">The menu could not be loaded</p>
        <p className="mt-1 text-sm text-muted">Something went wrong. Please reload the page.</p>
      </div>
    );
  }
  if (!categories) return <Spinner label="Loading the menu" />;

  const refresh = () => setReload((n) => n + 1);
  const outletView: OutletView | undefined =
    outlet && showOutlet && off?.outletId === outlet.id ? { id: outlet.id, name: outlet.name, offCategories: new Set(off.categories), offItems: new Set(off.items), only: !editor } : undefined;
  const total = categories.reduce((sum, c) => sum + c.itemCount, 0);
  const current = categories.find((c) => c.id === selected);
  const filtered = query !== "" || food !== "all";

  async function run(work: () => Promise<unknown>, success: string) {
    setBusy(true);
    setNotice(undefined);
    try {
      await work();
      setNotice({ tone: "success", text: success });
      refresh();
    } catch (error) {
      setNotice({ tone: "danger", text: message(error) });
    } finally {
      setBusy(false);
      setConfirm(undefined);
    }
  }

  function reorder(ids: string[]) {
    // Show the new order at once; the server's answer replaces it.
    const before = categories!;
    setCategories(ids.map((id) => before.find((c) => c.id === id)!));
    setNotice(undefined);
    reorderCategories(ids)
      .then(setCategories)
      .catch((error: unknown) => {
        setCategories(before);
        setNotice({ tone: "danger", text: message(error) });
        refresh();
      });
  }

  const addItemHref = `/menu/item${current ? `?categoryId=${current.id}` : ""}`;
  const select = (id: string) => {
    setSelected(id);
    setPageNumber(1);
  };

  return (
    <>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <PageHeader title="Menu" description={editor ? "What you sell, in the order it appears when billing. The menu is shared by all your outlets." : "What your restaurant sells. The menu is shared by all outlets."} />
        <div className="flex flex-wrap gap-2">
          {owner && (
            <Link href="/menu/taxes" className={secondaryLink}>
              <Percent aria-hidden className="size-4" />
              GST rates
            </Link>
          )}
          <Link href="/menu/addons" className={secondaryLink}>
            <Puzzle aria-hidden className="size-4" />
            Add-ons
          </Link>
          {editor && (
            <>
              <Button variant="secondary" onClick={() => setEditing("new")}>
                <Plus aria-hidden className="size-4" />
                Add category
              </Button>
              {categories.length > 0 && (
                <Link href={addItemHref} className={primaryLink}>
                  <Plus aria-hidden className="size-4" />
                  Add item
                </Link>
              )}
            </>
          )}
        </div>
      </div>

      {!editor && (
        <div className="mb-4 flex gap-2.5 rounded-control border border-line bg-surface p-3 text-sm text-muted">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          <p>You can look at the menu here. Because it is shared by every outlet, only the owner, or a manager who works at every outlet, can change it. {outlet ? (
              <>
                {" "}
                What {outlet.name} sells and charges is yours to decide: use the “…” next to an item, or open{" "}
                <Link href={`/outlets/menu?id=${outlet.id}`} className="font-medium text-brand hover:text-brand-strong hover:underline">
                  {outlet.name}’s menu
                </Link>
                .
              </>
            ) : null}
          </p>
        </div>
      )}

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div role="tablist" aria-label="Which items" className="inline-flex self-start rounded-control border border-line bg-surface p-1">
          {(["current", "archived"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={view === value}
              onClick={() => {
                setView(value);
                setPageNumber(1);
                setNotice(undefined);
              }}
              className={cn("h-8 rounded px-3 text-sm font-medium", view === value ? "bg-sidebar text-white" : "text-muted hover:text-ink")}
            >
              {value === "current" ? "On the menu" : "Archived"}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div role="group" aria-label="Food type" className="flex gap-1.5 overflow-x-auto">
            <button type="button" aria-pressed={food === "all"} onClick={() => { setFood("all"); setPageNumber(1); }} className={cn("h-9 shrink-0 rounded-full border px-3 text-sm", food === "all" ? "border-brand bg-brand-soft font-medium text-brand-strong" : "border-line bg-surface text-muted hover:text-ink")}>
              All
            </button>
            {FOOD_TYPES.map((type) => (
              <button key={type.value} type="button" aria-pressed={food === type.value} onClick={() => { setFood(type.value); setPageNumber(1); }} className={cn("flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm", food === type.value ? "border-brand bg-brand-soft font-medium text-brand-strong" : "border-line bg-surface text-muted hover:text-ink")}>
                <FoodMark type={type.value} className="size-3.5" decorative />
                {type.label}
              </button>
            ))}
          </div>
          <label className="flex h-10 w-full items-center gap-2 rounded-control border border-line bg-surface px-3 focus-within:border-brand focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-brand sm:w-64">
            <Search aria-hidden className="size-4 shrink-0 text-muted" />
            <span className="sr-only">Search items</span>
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or short code" className="h-full min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-muted/70" />
          </label>
        </div>
      </div>

      {notice && (
        <div role="status" className={cn("mb-4 rounded-control border px-4 py-3 text-sm text-ink", notice.tone === "success" ? "border-success/25 bg-success-soft" : "border-danger/25 bg-danger-soft")}>
          {notice.text}
        </div>
      )}

      {view === "current" && categories.length === 0 ? (
        <div className="rounded-card border border-line bg-surface p-10 text-center">
          <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-canvas text-muted">
            <UtensilsCrossed aria-hidden className="size-5" />
          </span>
          <p className="mt-3 font-medium text-ink">Your menu is empty</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted">{editor ? "Start with a category such as Starters or Beverages, then add items to it." : "The owner has not added anything yet."}</p>
          {editor && (
            <Button className="mt-4" onClick={() => setEditing("new")}>
              <Plus aria-hidden className="size-4" />
              Add your first category
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[16rem_minmax(0,1fr)] lg:items-start">
          {view === "current" ? (
            <div className="min-w-0 lg:rounded-card lg:border lg:border-line lg:bg-surface lg:p-2">
              <CategoryList
                categories={categories}
                selected={selected}
                total={total}
                editor={editor}
                offCategories={outletView?.offCategories}
                onSelect={select}
                onEdit={setEditing}
                onArchive={(category) => setConfirm({ kind: "archive-category", category })}
                onDelete={(category) => setConfirm({ kind: "delete-category", category })}
                onReorder={reorder}
              />
            </div>
          ) : (
            <section className="rounded-card border border-line bg-surface">
              <h2 className="border-b border-line px-4 py-3 text-sm font-semibold text-ink">Archived categories</h2>
              {archivedCategories.length === 0 ? (
                <p className="px-4 py-4 text-sm text-muted">None.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {archivedCategories.map((category) => (
                    <li key={category.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-ink">{category.name}</span>
                        <span className="block text-xs text-muted">{category.itemCount === 1 ? "1 item" : `${category.itemCount} items`}</span>
                      </span>
                      {editor && (
                        <Button variant="secondary" size="sm" disabled={busy} onClick={() => void run(() => restoreCategory(category.id), `${category.name} is back on the menu, with its items.`)}>
                          Restore
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <section className="min-w-0 rounded-card border border-line bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
              <div className="min-w-0">
                <h2 className="truncate text-base font-semibold text-ink">{view === "archived" ? "Archived items" : current ? current.name : "All items"}</h2>
                {view === "current" && current?.description && <p className="mt-0.5 text-sm text-muted">{current.description}</p>}
              </div>
              <div className="flex items-center gap-1">
                {items && <p className="text-sm text-muted">{items.meta.total === 1 ? "1 item" : `${items.meta.total} items`}</p>}
                {/* On phones the category chips scroll sideways, so the actions for the open category live here. */}
                {view === "current" && current && editor && (
                  <ActionMenu
                    label={`Actions for category ${current.name}`}
                    className="lg:hidden"
                    items={[
                      { label: "Edit category", icon: Pencil, onSelect: () => setEditing(current) },
                      { label: "Move earlier", icon: ArrowUp, disabled: categories.indexOf(current) === 0, onSelect: () => reorder(shift(categories, current.id, -1)) },
                      { label: "Move later", icon: ArrowDown, disabled: categories.indexOf(current) === categories.length - 1, onSelect: () => reorder(shift(categories, current.id, 1)) },
                      { label: "Archive category", icon: Archive, onSelect: () => setConfirm({ kind: "archive-category", category: current }) },
                      ...(current.itemCount === 0 ? [{ label: "Delete category", icon: Trash2, danger: true, onSelect: () => setConfirm({ kind: "delete-category", category: current }) }] : []),
                    ]}
                  />
                )}
              </div>
            </div>
            {!items ? (
              <div className="p-8"><Spinner label="Loading items" /></div>
            ) : items.data.length === 0 ? (
              <div className="p-10 text-center">
                <p className="font-medium text-ink">{filtered ? "No item matches" : view === "archived" ? "No archived items" : current ? `No items in ${current.name} yet` : "No items yet"}</p>
                <p className="mt-1 text-sm text-muted">{filtered ? "Try a different search or filter." : view === "archived" ? "Items you archive are kept here and can be restored." : editor ? "Add the dishes and drinks you sell." : ""}</p>
                {!filtered && view === "current" && editor && (
                  <Link href={addItemHref} className={cn(primaryLink, "mt-4")}>
                    <Plus aria-hidden className="size-4" />
                    Add item
                  </Link>
                )}
              </div>
            ) : (
              <ItemRows
                items={items.data}
                categories={categories}
                showCategory={view === "archived" || selected === "all"}
                editor={editor}
                outletPrices={outletPrices}
                view={outletView}
                onSell={(item, on) => {
                  if (!outlet) return;
                  void run(() => setOutletMenuSwitches(outlet.id, { channel: null, items: [{ id: item.id, on }] }), on ? `${outlet.name} sells ${item.name} again.` : `${outlet.name} no longer sells ${item.name}. Other outlets are not affected.`);
                }}
                onArchive={(item) => setConfirm({ kind: "archive-item", item })}
                onRestore={(item) => void run(() => restoreItem(item.id), `${item.name} is back on the menu.`)}
              />
            )}
            {items && items.meta.totalPages > 1 && (
              <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm text-muted">
                <span>
                  Page {items.meta.page} of {items.meta.totalPages}
                </span>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" disabled={items.meta.page <= 1} onClick={() => setPageNumber((n) => n - 1)}>
                    Previous
                  </Button>
                  <Button variant="secondary" size="sm" disabled={items.meta.page >= items.meta.totalPages} onClick={() => setPageNumber((n) => n + 1)}>
                    Next
                  </Button>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {editing && (
        <CategoryDialog
          category={editing === "new" ? undefined : editing}
          taxRates={taxRates}
          onClose={() => setEditing(undefined)}
          onSaved={(category) => {
            const added = editing === "new";
            setEditing(undefined);
            setNotice({ tone: "success", text: added ? `${category.name} is added. Now add items to it.` : `${category.name} is saved.` });
            if (added) select(category.id);
            refresh();
          }}
        />
      )}

      {confirm && (
        <Dialog
          open
          onClose={() => setConfirm(undefined)}
          title={confirm.kind === "archive-item" ? `Archive ${confirm.item.name}?` : confirm.kind === "archive-category" ? `Archive ${confirm.category.name}?` : `Delete ${confirm.category.name}?`}
          description={
            confirm.kind === "archive-item"
              ? "It can no longer be ordered. Old orders and reports keep it, and you can restore it later."
              : confirm.kind === "archive-category"
                ? `${confirm.category.itemCount === 0 ? "It has no items." : confirm.category.itemCount === 1 ? "Its 1 item is hidden with it." : `Its ${confirm.category.itemCount} items are hidden with it.`} Nothing is deleted, and you can restore it later.`
                : "This removes the category for good. It has no items."
          }
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirm(undefined)} disabled={busy}>
                Cancel
              </Button>
              <Button
                loading={busy}
                className={confirm.kind === "delete-category" ? "bg-danger hover:bg-danger/90" : undefined}
                onClick={() => {
                  if (confirm.kind === "archive-item") void run(() => archiveItem(confirm.item.id), `${confirm.item.name} is archived.`);
                  else if (confirm.kind === "archive-category") {
                    if (selected === confirm.category.id) select("all");
                    void run(() => archiveCategory(confirm.category.id), `${confirm.category.name} is archived.`);
                  } else {
                    if (selected === confirm.category.id) select("all");
                    void run(() => deleteCategory(confirm.category.id), `${confirm.category.name} is deleted.`);
                  }
                }}
              >
                {confirm.kind === "delete-category" ? "Delete" : "Archive"}
              </Button>
            </>
          }
        />
      )}
    </>
  );
}

export function MenuPage() {
  return (
    <RequirePermission permission="menu.manage">
      <Menu />
    </RequirePermission>
  );
}
