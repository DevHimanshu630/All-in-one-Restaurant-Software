import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { MenuPage } from "@/components/menu/menu-page";

export const metadata: Metadata = { title: "Menu" };

export default function Page() {
  return (
    <FreshOnVisit>
      <MenuPage />
    </FreshOnVisit>
  );
}
