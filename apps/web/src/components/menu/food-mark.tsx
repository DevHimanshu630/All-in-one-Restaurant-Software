import { cn } from "@/lib/cn";
import { FOOD_LABELS, type FoodType } from "@/lib/menu";

const COLOURS: Record<FoodType, string> = {
  veg: "#0a8a3a",
  non_veg: "#8b3a1e",
  egg: "#c27a00",
};

/**
 * The food mark printed on menus in India: a green dot in a green square for
 * vegetarian, a brown triangle in a brown square for non-vegetarian. Egg has
 * no official mark; an amber dot is the common convention.
 */
export function FoodMark({ type, className, decorative }: { type: FoodType; className?: string; /** Set when the food type is already written next to the mark. */ decorative?: boolean }) {
  const colour = COLOURS[type];
  const shape = (
    <>
      <rect x="1" y="1" width="14" height="14" rx="2" fill="#fff" stroke={colour} strokeWidth="1.6" />
      {type === "non_veg" ? <path d="M8 4.4 12 11.2H4z" fill={colour} /> : <circle cx="8" cy="8" r="3.4" fill={colour} />}
    </>
  );
  if (decorative) {
    return (
      <svg viewBox="0 0 16 16" aria-hidden className={cn("size-4 shrink-0", className)}>
        {shape}
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" role="img" aria-label={FOOD_LABELS[type]} className={cn("size-4 shrink-0", className)}>
      <title>{FOOD_LABELS[type]}</title>
      {shape}
    </svg>
  );
}
