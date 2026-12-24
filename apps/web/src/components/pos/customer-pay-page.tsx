"use client";

import { CircleCheck, CircleX, Clock, FlaskConical, LinkIcon, Wrench } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { Spinner } from "@/components/ui/spinner";
import { ApiError } from "@/lib/api-client";
import { billTime } from "@/lib/bills";
import { formatInr } from "@/lib/money";
import { cancelPayPage, countdownText, getPayPage, isPayToken, msLeft, type PayPage, pretendPayPage, retryPayPage } from "@/lib/online-payments";
import { useNow } from "./online-payment";

/** How often an open page asks whether anything changed, for example the bill being paid at the counter. */
const POLL_MS = 4000;

type Loaded = { phase: "loading" } | { phase: "ready"; page: PayPage } | { phase: "invalid" } | { phase: "failed" };
type Action = "pay" | "fail" | "cancel" | "retry";

function Frame({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center bg-canvas px-4 py-6 sm:justify-center sm:py-10">
      <div className="w-full max-w-sm">{children}</div>
      <p className="mt-6 text-center text-xs text-muted">Payments by RMS</p>
    </main>
  );
}

function Card({ children }: { children: ReactNode }) {
  return <div className="overflow-hidden rounded-card border border-line bg-surface shadow-sm">{children}</div>;
}

/** A result in place of the payment: an icon, a line saying what happened, and what to do next. */
function Result({ tone, icon: Icon, title, children }: { tone: "success" | "danger" | "neutral"; icon: typeof CircleCheck; title: string; children?: ReactNode }) {
  const colours = { success: "bg-success-soft text-success", danger: "bg-danger-soft text-danger", neutral: "bg-canvas text-muted" }[tone];
  return (
    <div role={tone === "danger" ? "alert" : "status"} className="flex flex-col items-center px-5 py-8 text-center">
      <span className={`flex size-16 items-center justify-center rounded-full ${colours}`}>
        <Icon aria-hidden className="size-9" />
      </span>
      <h2 className="mt-4 text-xl font-semibold text-ink">{title}</h2>
      {children}
    </div>
  );
}

function Pay({ token }: { token: string }) {
  const router = useRouter();
  const valid = isPayToken(token);
  const [loaded, setLoaded] = useState<Loaded>(valid ? { phase: "loading" } : { phase: "invalid" });
  const [turn, setTurn] = useState(0);
  const [acting, setActing] = useState<Action>();
  const [problem, setProblem] = useState<string>();
  const page = loaded.phase === "ready" ? loaded.page : undefined;
  const pending = page?.status === "pending";
  const now = useNow(pending);

  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    const load = () =>
      getPayPage(token, controller.signal)
        .then((fresh) => setLoaded({ phase: "ready", page: fresh }))
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          if (error instanceof ApiError && (error.status === 404 || error.status === 400)) return setLoaded({ phase: "invalid" });
          // A missed answer while the page is already showing is asked for again; only the first load can fail outright.
          setLoaded((was) => (was.phase === "ready" ? was : { phase: "failed" }));
        });
    void load();
    // Keep asking while the payment is open, so the page settles by itself.
    const timer = pending ? setInterval(() => void load(), POLL_MS) : undefined;
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [token, valid, turn, pending]);

  async function act(action: Action) {
    if (acting) return;
    setActing(action);
    setProblem(undefined);
    try {
      if (action === "retry") {
        const next = await retryPayPage(token);
        // The new try has its own link.
        return router.replace(`/pay?token=${encodeURIComponent(next.token)}`);
      }
      const fresh = action === "cancel" ? await cancelPayPage(token) : await pretendPayPage(token, action === "pay" ? "succeeded" : "failed");
      setLoaded({ phase: "ready", page: fresh });
    } catch (error) {
      setProblem(error instanceof ApiError ? error.message : "Something went wrong. Please try again.");
      // What the server says now is what is true: the bill may have been paid meanwhile.
      setTurn((n) => n + 1);
    } finally {
      setActing(undefined);
    }
  }

  if (loaded.phase === "loading") {
    return (
      <Frame>
        <div className="flex justify-center py-16">
          <Spinner label="Opening your bill" />
        </div>
      </Frame>
    );
  }
  if (loaded.phase === "invalid") {
    return (
      <Frame>
        <Card>
          <Result tone="neutral" icon={LinkIcon} title="This payment link is not valid">
            <p className="mt-2 text-[15px] leading-relaxed text-muted">Check that you opened the whole link. If it still does not work, ask the restaurant to send you a new one.</p>
          </Result>
        </Card>
      </Frame>
    );
  }
  if (loaded.phase === "failed" || !page) {
    return (
      <Frame>
        <Card>
          <Result tone="danger" icon={CircleX} title="We could not open your bill">
            <p className="mt-2 text-[15px] leading-relaxed text-muted">Check your internet connection and try again. Nothing has been charged.</p>
            <Button size="lg" className="mt-5 w-full" onClick={() => (setLoaded({ phase: "loading" }), setTurn((n) => n + 1))}>
              Try again
            </Button>
          </Result>
        </Card>
      </Frame>
    );
  }

  const amount = formatInr(page.amountPaise);
  const left = msLeft(page.expiresAt, now);
  const retry = page.canRetry && (
    <Button size="lg" className="mt-5 w-full" loading={acting === "retry"} onClick={() => void act("retry")}>
      Try again
    </Button>
  );
  const askRestaurant = !page.canRetry && <p className="mt-2 text-sm text-muted">Please ask the restaurant if you still need to pay.</p>;

  return (
    <Frame>
      <Card>
        <header className="border-b border-line px-5 py-4 text-center">
          <p className="text-lg font-semibold text-ink">{page.restaurantName}</p>
          {page.outletName && page.outletName !== page.restaurantName && <p className="text-sm text-muted">{page.outletName}</p>}
        </header>

        {page.status !== "succeeded" && (
          <div className="px-5 pt-6 text-center">
            <p className="text-sm text-muted">{page.billNumber ? `Bill no. ${page.billNumber}` : "Your bill"}</p>
            <p aria-label={`Amount ${amount}`} className={`mt-1 text-4xl font-bold tabular-nums tracking-tight ${pending ? "text-ink" : "text-muted"}`}>
              {amount}
            </p>
          </div>
        )}

        {problem && (
          <div className="px-5 pt-4">
            <FormAlert message={problem} />
          </div>
        )}

        {page.status === "pending" && page.pretend && (
          <div className="space-y-4 px-5 py-6">
            <div className="rounded-control border border-warning/40 bg-warning-soft p-4">
              <p className="flex items-center gap-2 text-sm font-semibold text-ink">
                <FlaskConical aria-hidden className="size-4 text-warning" />
                Test mode — no money moves
              </p>
              <p className="mt-1 text-sm text-muted">This restaurant is trying out online payment. Choose how this payment should end. Nothing is charged to anyone.</p>
              <div className="mt-3 flex flex-col gap-2">
                <Button size="lg" loading={acting === "pay"} disabled={acting !== undefined} onClick={() => void act("pay")}>
                  Pay successfully
                </Button>
                <Button size="lg" variant="secondary" loading={acting === "fail"} disabled={acting !== undefined} onClick={() => void act("fail")}>
                  Fail the payment
                </Button>
              </div>
            </div>
            <p className="flex items-center justify-center gap-1.5 text-sm text-muted">
              <Clock aria-hidden className="size-4" />
              {left > 0 ? (
                <>
                  Pay {amount} within <span className="font-semibold tabular-nums text-ink">{countdownText(left)}</span>
                </>
              ) : (
                "This link is running out of time"
              )}
            </p>
            <Button variant="ghost" className="w-full" loading={acting === "cancel"} disabled={acting !== undefined} onClick={() => void act("cancel")}>
              Cancel
            </Button>
          </div>
        )}

        {page.status === "pending" && !page.pretend && (
          <div className="px-5 py-6">
            <div role="status" className="rounded-control border border-line bg-canvas p-4 text-center">
              <Wrench aria-hidden className="mx-auto size-6 text-muted" />
              <p className="mt-2 text-base font-semibold text-ink">Online payment is being set up</p>
              <p className="mt-1 text-sm leading-relaxed text-muted">You cannot pay {amount} on this page yet. Please pay at the counter. Nothing has been charged.</p>
            </div>
          </div>
        )}

        {page.status === "succeeded" && (
          <Result tone="success" icon={CircleCheck} title="Payment received">
            <p className="mt-2 text-4xl font-bold tabular-nums tracking-tight text-ink">{amount}</p>
            <dl className="mt-5 w-full space-y-2 border-t border-line pt-4 text-sm">
              {page.billNumber && (
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">Bill no.</dt>
                  <dd className="font-medium text-ink">{page.billNumber}</dd>
                </div>
              )}
              {page.paidAt && (
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">Paid</dt>
                  <dd className="font-medium text-ink">{billTime(page.paidAt)}</dd>
                </div>
              )}
            </dl>
            <p className="mt-5 text-sm text-muted">Thank you. You can close this page; the restaurant has been told.</p>
          </Result>
        )}

        {page.status === "failed" && (
          <Result tone="danger" icon={CircleX} title="The payment did not go through">
            <p className="mt-2 break-words text-[15px] leading-relaxed text-ink">{page.failureReason ?? "Your bank or app did not approve it."}</p>
            <p className="mt-1 text-sm text-muted">The bill is still unpaid.</p>
            {retry}
            {askRestaurant}
          </Result>
        )}

        {(page.status === "cancelled" || page.status === "expired") && (
          <Result tone="neutral" icon={Clock} title="This link has expired">
            <p className="mt-2 text-[15px] leading-relaxed text-muted">{page.status === "cancelled" ? "This payment was cancelled. Nothing was charged." : "A payment link works for 15 minutes. Nothing was charged."}</p>
            {retry}
            {askRestaurant}
          </Result>
        )}
      </Card>
    </Frame>
  );
}

/** The page a guest pays a bill at. The link in the address is the key; there is no sign-in. */
export function CustomerPayPage() {
  const token = useSearchParams().get("token") ?? "";
  // A new try has a new link: start clean for it.
  return <Pay key={token} token={token} />;
}
