import type { Metadata } from "next";
import { Suspense } from "react";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { UpgradePage } from "@/components/subscription/entitlements";

export const metadata: Metadata = { title: "Not in your plan" };

export default function Page() {
  return (
    <FreshOnVisit>
      {/* The page reads which part was asked for from the address. */}
      <Suspense>
        <UpgradePage />
      </Suspense>
    </FreshOnVisit>
  );
}
