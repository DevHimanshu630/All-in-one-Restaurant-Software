"use client";

import type { ComponentProps } from "react";
import { type Section, SectionPage } from "@/components/inventory/shared";

export type PurchasingTab = "orders" | "requests" | "suppliers";

/** The purchasing screens and who may open each. */
export const PURCHASING: Section<PurchasingTab> = {
  name: "purchasing",
  tabs: [
    { key: "orders", label: "Purchase orders", href: "/purchasing", any: ["purchasing.manage", "purchasing.approve"] },
    { key: "requests", label: "Requests", href: "/purchasing/requests", any: ["purchasing.request", "purchasing.manage"] },
    // Whoever records a purchase picks the supplier, so they see the list too.
    { key: "suppliers", label: "Suppliers", href: "/purchasing/suppliers", any: ["purchasing.manage", "inventory.manage"] },
  ],
};

export function PurchasingPage(props: Omit<ComponentProps<typeof SectionPage<PurchasingTab>>, "section">) {
  return <SectionPage section={PURCHASING} {...props} />;
}

/** A tick box with a line of explanation, as a card that lights up when ticked. */
export const checkCard = "flex cursor-pointer items-start gap-3 rounded-control border border-line p-3 has-[:checked]:border-brand has-[:checked]:bg-brand-soft";
