import { SessionProvider } from "@/components/session/session-provider";

// Screens about the signed-in person's own account, shown without the app menu.
export default function AccountLayout({ children }: { children: React.ReactNode }) {
  return <SessionProvider>{children}</SessionProvider>;
}
