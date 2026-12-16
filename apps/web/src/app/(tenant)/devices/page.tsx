import type { Metadata } from "next";
import { DevicesPage } from "@/components/session/devices-page";

export const metadata: Metadata = { title: "Signed-in devices" };

export default function Page() {
  return <DevicesPage />;
}
