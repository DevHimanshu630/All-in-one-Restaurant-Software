"use client";

import type { ComponentProps } from "react";
import { type Section, SectionPage } from "@/components/inventory/shared";

export type RecipeTab = "dishes" | "addons" | "preparations" | "production" | "substitutes" | "deductions" | "costs" | "profit" | "consumption";

const SEE = ["recipes.view", "recipes.manage"];

export const RECIPES: Section<RecipeTab> = {
  name: "recipes",
  tabs: [
    { key: "dishes", label: "Dishes", href: "/recipes", any: SEE },
    { key: "addons", label: "Add-ons", href: "/recipes/addons", any: SEE },
    { key: "preparations", label: "Preparations", href: "/recipes/preparations", any: SEE },
    { key: "production", label: "Made in kitchen", href: "/recipes/production", any: SEE },
    { key: "substitutes", label: "Substitutes", href: "/recipes/substitutes", any: SEE },
    { key: "deductions", label: "Not deducted", href: "/recipes/deductions", any: SEE },
    { key: "costs", label: "Cost changes", href: "/recipes/costs", any: ["inventory.costs"] },
    { key: "profit", label: "Profit by dish", href: "/recipes/profit", any: ["inventory.costs"] },
    { key: "consumption", label: "Consumption", href: "/recipes/consumption", any: SEE },
  ],
};

export function RecipesPage(props: Omit<ComponentProps<typeof SectionPage<RecipeTab>>, "section">) {
  return <SectionPage section={RECIPES} {...props} />;
}
