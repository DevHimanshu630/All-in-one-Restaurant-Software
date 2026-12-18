import type { Metadata } from "next";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { CashRegisterPage } from "@/components/pos/cash-register";

export const metadata: Metadata = { title: "Cash register" };

export default function Page() {
  return (
    <FreshOnVisit>
      <CashRegisterPage />
    </FreshOnVisit>
  );
}
