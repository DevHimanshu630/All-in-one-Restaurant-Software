import type { Metadata } from "next";
import { Welcome } from "@/components/session/welcome";
import { FreshOnVisit } from "@/components/fresh-on-visit";

export const metadata: Metadata = { title: "Welcome" };

export default function WelcomePage() {
  return (
    <FreshOnVisit>
      <Welcome />
    </FreshOnVisit>
  );
}
