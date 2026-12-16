import type { Metadata } from "next";
import { DevicesPage } from "@/components/session/devices-page";
import { FreshOnVisit } from "@/components/fresh-on-visit";

export const metadata: Metadata = { title: "Signed-in devices" };

export default function Page() {
  return (
    <FreshOnVisit>
      <DevicesPage />
    </FreshOnVisit>
  );
}
