import { redirect } from "next/navigation";

// /platform itself opens the overview.
export default function PlatformHome() {
  redirect("/platform/overview");
}
