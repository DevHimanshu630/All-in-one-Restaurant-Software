import type { Metadata } from "next";
import { Suspense } from "react";
import { FreshOnVisit } from "@/components/fresh-on-visit";
import { CustomerPayPage } from "@/components/pos/customer-pay-page";

export const metadata: Metadata = { title: "Pay your bill", robots: { index: false, follow: false } };

// The page a guest opens from a payment link. It is public: no sign-in and none of the staff screens around it.
export default function Page() {
  return (
    <FreshOnVisit>
      <Suspense fallback={null}>
        <CustomerPayPage />
      </Suspense>
    </FreshOnVisit>
  );
}
