"use client";

import { Minus, Plus } from "lucide-react";
import { useState } from "react";
import { FoodMark } from "@/components/menu/food-mark";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { cn } from "@/lib/cn";
import { formatInr } from "@/lib/money";
import type { OutletMenuGroup, OutletMenuItem } from "@/lib/outlet-menu";

export interface Chosen {
  variantId: string | null;
  modifiers: { groupId: string; optionIds: string[] }[];
  quantity: number;
}

/** "Choose 1", "Choose up to 2", "Choose 1 to 3": what a group asks for. */
export function groupRule(group: Pick<OutletMenuGroup, "minSelect" | "maxSelect">): string {
  if (group.minSelect === 0) return group.maxSelect === 1 ? "Optional" : `Optional · up to ${group.maxSelect}`;
  if (group.minSelect === group.maxSelect) return `Choose ${group.minSelect}`;
  return `Choose ${group.minSelect} to ${group.maxSelect}`;
}

const choiceClass = (on: boolean) =>
  cn(
    "flex min-h-11 w-full items-center justify-between gap-3 rounded-control border px-3.5 py-2 text-left text-[15px] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand",
    on ? "border-brand bg-brand-soft font-medium text-brand-strong" : "border-line bg-surface text-ink hover:bg-canvas",
  );

/** Asks for the size and the add-ons of an item before it goes on the bill. */
export function ItemChooser({ item, onClose, onAdd }: { item: OutletMenuItem; onClose: () => void; onAdd: (chosen: Chosen) => void }) {
  const groups = (item.modifierGroups ?? []).filter((g) => g.options.length > 0);
  const [variantId, setVariantId] = useState<string | null>(() => item.variants.find((v) => v.isDefault)?.id ?? item.variants[0]?.id ?? null);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [quantity, setQuantity] = useState(1);
  const [checked, setChecked] = useState(false);

  const toggle = (group: OutletMenuGroup, optionId: string) =>
    setPicked((current) => {
      const now = current[group.id] ?? [];
      if (now.includes(optionId)) {
        // The one choice of a required single-choice group can be swapped, not cleared.
        return { ...current, [group.id]: now.filter((id) => id !== optionId) };
      }
      if (group.maxSelect === 1) return { ...current, [group.id]: [optionId] };
      if (now.length >= group.maxSelect) return current;
      return { ...current, [group.id]: [...now, optionId] };
    });

  const missing = groups.filter((g) => (picked[g.id] ?? []).length < g.minSelect);
  const base = item.variants.find((v) => v.id === variantId)?.pricePaise ?? item.pricePaise;
  const extras = groups.reduce((sum, g) => sum + g.options.filter((o) => (picked[g.id] ?? []).includes(o.id)).reduce((a, o) => a + o.pricePaise, 0), 0);
  const total = (base + extras) * quantity;

  function add() {
    setChecked(true);
    if (missing.length > 0) return;
    onAdd({
      variantId,
      modifiers: groups.map((g) => ({ groupId: g.id, optionIds: picked[g.id] ?? [] })).filter((m) => m.optionIds.length > 0),
      quantity,
    });
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={item.name}
      description={item.description ?? undefined}
      footer={
        <div className="flex w-full items-center gap-3">
          <div className="flex h-11 items-center rounded-control border border-line bg-surface">
            <button type="button" aria-label="One less" disabled={quantity <= 1} onClick={() => setQuantity((q) => Math.max(1, q - 1))} className="flex size-11 items-center justify-center rounded-l-control text-ink hover:bg-canvas disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-brand">
              <Minus aria-hidden className="size-4" />
            </button>
            <span aria-live="polite" aria-label={`Quantity ${quantity}`} className="w-8 text-center text-[15px] font-semibold tabular-nums">
              {quantity}
            </span>
            <button type="button" aria-label="One more" onClick={() => setQuantity((q) => Math.min(999, q + 1))} className="flex size-11 items-center justify-center rounded-r-control text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand">
              <Plus aria-hidden className="size-4" />
            </button>
          </div>
          <Button size="lg" className="flex-1" onClick={add}>
            Add to bill · {formatInr(total, { trim: true })}
          </Button>
        </div>
      }
    >
      <div className="max-h-[55vh] space-y-5 overflow-y-auto pb-1 pr-1">
        {item.variants.length > 0 && (
          <fieldset>
            <legend className="mb-2 flex w-full items-baseline justify-between text-sm font-semibold text-ink">
              Size <span className="text-xs font-normal text-muted">Choose 1</span>
            </legend>
            <div className="grid grid-cols-2 gap-2">
              {item.variants.map((variant) => (
                <button key={variant.id} type="button" role="radio" aria-checked={variantId === variant.id} onClick={() => setVariantId(variant.id)} className={choiceClass(variantId === variant.id)}>
                  <span className="truncate">{variant.name}</span>
                  <span className="shrink-0 tabular-nums">{formatInr(variant.pricePaise, { trim: true })}</span>
                </button>
              ))}
            </div>
          </fieldset>
        )}
        {groups.map((group) => {
          const now = picked[group.id] ?? [];
          const short = checked && now.length < group.minSelect;
          return (
            <fieldset key={group.id}>
              <legend className="mb-2 flex w-full items-baseline justify-between text-sm font-semibold text-ink">
                {group.name}
                <span className={cn("text-xs font-normal", short ? "font-medium text-danger" : "text-muted")}>{short ? `${groupRule(group)} — needed` : groupRule(group)}</span>
              </legend>
              <div className="space-y-2">
                {group.options.map((option) => {
                  const on = now.includes(option.id);
                  const full = !on && group.maxSelect > 1 && now.length >= group.maxSelect;
                  return (
                    <button key={option.id} type="button" role={group.maxSelect === 1 ? "radio" : "checkbox"} aria-checked={on} disabled={full} onClick={() => toggle(group, option.id)} className={cn(choiceClass(on), full && "cursor-not-allowed opacity-50")}>
                      <span className="flex min-w-0 items-center gap-2">
                        {option.foodType && <FoodMark type={option.foodType} decorative />}
                        <span className="truncate">{option.name}</span>
                      </span>
                      <span className="shrink-0 tabular-nums text-sm">{option.pricePaise > 0 ? `+ ${formatInr(option.pricePaise, { trim: true })}` : "Free"}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          );
        })}
      </div>
    </Dialog>
  );
}
