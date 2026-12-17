import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { ItemFormPage } from "@/components/menu/item-form";

export const metadata: Metadata = { title: "Menu item" };

export default function Page() {
  return (
    <FreshOnVisit>
      <ItemFormPage />
    </FreshOnVisit>
  );
}
