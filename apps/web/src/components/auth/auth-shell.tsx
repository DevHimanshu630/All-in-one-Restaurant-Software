import { ChefHat, ChartColumn, Receipt, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";

const POINTS = [
  { icon: Receipt, title: "Fast billing", text: "Bills, GST and payments at the counter in a few taps." },
  { icon: ChefHat, title: "Kitchen in sync", text: "Orders reach the kitchen screen the moment they are placed." },
  { icon: ChartColumn, title: "Clear numbers", text: "Sales and stock for every outlet, in one place." },
];

function Wordmark({ light }: { light?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <span className="flex size-8 items-center justify-center rounded-control bg-sidebar-active text-sm font-bold text-white">
        R
      </span>
      <span className={`text-lg font-semibold tracking-tight ${light ? "text-white" : "text-ink"}`}>
        RMS
      </span>
    </span>
  );
}

/**
 * The frame of the sign-in and sign-up screens: the form on the right and,
 * on wide screens, a brand panel on the left. On phones the panel is
 * replaced by a slim brand bar so the form starts at the top.
 */
export function AuthShell({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <div className="flex min-h-screen">
      <aside className="relative hidden w-[44%] max-w-xl flex-col justify-between overflow-hidden bg-sidebar p-10 text-sidebar-text lg:flex xl:p-12">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-24 -top-24 size-80 rounded-full bg-sidebar-active/15"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-32 -left-20 size-96 rounded-full bg-sidebar-hover/60"
        />
        <div className="relative">
          <Wordmark light />
        </div>
        <div className="relative">
          <h2 className="max-w-sm text-3xl font-semibold leading-tight tracking-tight text-white">
            Run your whole restaurant from one screen
          </h2>
          <ul className="mt-8 space-y-5">
            {POINTS.map(({ icon: Icon, title: pointTitle, text }) => (
              <li key={pointTitle} className="flex gap-3.5">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-control bg-sidebar-hover text-sidebar-active">
                  <Icon aria-hidden className="size-5" />
                </span>
                <span>
                  <span className="block font-medium text-white">{pointTitle}</span>
                  <span className="block text-sm leading-relaxed text-sidebar-text">{text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative flex items-center gap-2 text-sm text-sidebar-icon">
          <ShieldCheck aria-hidden className="size-4" />
          Each restaurant&apos;s data is kept private and separate.
        </p>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center bg-sidebar px-5 lg:hidden">
          <Wordmark light />
        </header>
        <main className="flex flex-1 items-center justify-center px-5 py-10 sm:px-8">
          <div className="w-full max-w-[400px]">
            <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
            <p className="mt-1.5 text-[15px] text-muted">{subtitle}</p>
            <div className="mt-8">{children}</div>
            <p className="mt-6 text-center text-sm text-muted">{footer}</p>
          </div>
        </main>
      </div>
    </div>
  );
}
