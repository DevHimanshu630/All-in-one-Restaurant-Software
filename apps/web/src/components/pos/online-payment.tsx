"use client";

import { Check, CircleCheck, Copy, RefreshCw, Share2, TriangleAlert } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { useLoad } from "@/components/platform/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { Spinner } from "@/components/ui/spinner";
import { ApiError } from "@/lib/api-client";
import { whenText } from "@/lib/cash-register";
import { formatInr } from "@/lib/money";
import { cancelOnlinePayment, checkOnlinePayment, countdownText, listOnlinePayments, msLeft, type OnlinePayment, onlineStatus, startOnlinePayment } from "@/lib/online-payments";

/** How often the till asks whether the guest has paid. */
const POLL_MS = 3000;

const errorText = (error: unknown) => (error instanceof ApiError ? (error.details[0]?.message ?? error.message) : "Something went wrong. Please try again.");

/** The time now, moving once a second while `active`, for a countdown. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

export interface OnlineLink {
  /** The payment being shown: open, or how it ended. */
  link: OnlinePayment | undefined;
  /** A link is being made. */
  starting: boolean;
  /** "cancel" or "check" while that is being asked. */
  acting: "cancel" | "check" | undefined;
  problem: string | undefined;
  /** Makes a link for what the bill still owes; the open one comes back if there is one. */
  start: () => Promise<void>;
  /** Shows a link that was already open when the window was opened. */
  adopt: (payment: OnlinePayment) => void;
  /** Closes the open link. Resolves to true when it is closed, false when the money had already been taken or it could not be closed. */
  cancel: () => Promise<boolean>;
  check: () => Promise<void>;
  /** Forgets the link, to take the payment another way. */
  clear: () => void;
}

/**
 * One online payment for a bill, kept up to date by itself: while the link is
 * open the server is asked every few seconds, so the till shows "Paid" the
 * moment the guest has paid. Every new link goes out with a new key; if the
 * reply is lost the same key goes again, so a second link is never made.
 */
export function useOnlineLink({ billId, onStarted, onPaid }: { billId: string | undefined; /** A link was made; a bill that was still open has been issued by it. */ onStarted: () => void; /** The gateway confirmed the money. */ onPaid: () => void }): OnlineLink {
  const [link, setLink] = useState<OnlinePayment>();
  const [starting, setStarting] = useState(false);
  const [acting, setActing] = useState<"cancel" | "check">();
  const [problem, setProblem] = useState<string>();
  const key = useRef<string | undefined>(undefined);
  /** The payment the bill was already told about, so it is told once. */
  const told = useRef<string | undefined>(undefined);
  const paid = useRef(onPaid);
  useEffect(() => {
    paid.current = onPaid;
  });

  const absorb = useRef((payment: OnlinePayment) => {
    setLink(payment);
    if (payment.status === "succeeded" && told.current !== payment.id) {
      told.current = payment.id;
      paid.current();
    }
  });

  const pendingId = link?.status === "pending" ? link.id : undefined;
  useEffect(() => {
    if (!billId || !pendingId) return;
    const controller = new AbortController();
    const timer = setInterval(() => {
      listOnlinePayments(billId, controller.signal)
        .then((all) => {
          const found = all.find((payment) => payment.id === pendingId);
          if (found && !controller.signal.aborted) absorb.current(found);
        })
        // A missed answer is asked for again in a few seconds.
        .catch(() => undefined);
    }, POLL_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [billId, pendingId]);

  async function start() {
    if (!billId || starting) return;
    key.current ??= crypto.randomUUID();
    setStarting(true);
    setProblem(undefined);
    try {
      const made = await startOnlinePayment(billId, key.current);
      key.current = undefined;
      absorb.current(made);
      onStarted();
    } catch (error) {
      // The server answered: the next try is a new payment. Without an answer the same key goes again.
      if (error instanceof ApiError && error.status !== 0) key.current = undefined;
      setProblem(error instanceof ApiError && error.status !== 0 ? errorText(error) : "The link may not have been made. Check your connection and try again: a second link will not be made.");
    } finally {
      setStarting(false);
    }
  }

  async function act(what: "cancel" | "check"): Promise<OnlinePayment | undefined> {
    if (!link || acting) return undefined;
    setActing(what);
    setProblem(undefined);
    try {
      const now = await (what === "cancel" ? cancelOnlinePayment(link.id) : checkOnlinePayment(link.id));
      absorb.current(now);
      return now;
    } catch (error) {
      setProblem(errorText(error));
      return undefined;
    } finally {
      setActing(undefined);
    }
  }

  return {
    link,
    starting,
    acting,
    problem,
    start,
    adopt: (payment) => absorb.current(payment),
    cancel: async () => {
      const status = (await act("cancel"))?.status;
      return status === "cancelled" || status === "expired" || status === "failed";
    },
    check: async () => void (await act("check")),
    clear: () => {
      setLink(undefined);
      setProblem(undefined);
    },
  };
}

/** The link itself, large enough to read out, with Copy and, on phones, Share. */
function LinkBox({ payment, title }: { payment: OnlinePayment; title: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const mayShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  // Drawn in the browser: the link never goes to another service to become a picture.
  const { latest: code } = useLoad(() => QRCode.toDataURL(payment.payUrl, { margin: 1, width: 440, errorCorrectionLevel: "M" }), [payment.payUrl]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(payment.payUrl);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2500);
    } catch {
      // No clipboard on this device: the link is on the screen and can be selected by hand.
    }
  }

  function share() {
    navigator.share({ title: "Pay your bill", text: `Pay ${formatInr(payment.amountPaise)} for ${title}`, url: payment.payUrl }).catch(() => undefined);
  }

  return (
    <div className="rounded-control border border-line bg-surface p-4">
      <p className="text-sm font-medium text-ink">The guest scans this with their phone camera</p>
      <div className="mt-3 flex justify-center">
        {code ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={code} alt="QR code of the payment link" width={220} height={220} className="size-[220px] rounded-control border border-line bg-white p-1" />
        ) : (
          <div aria-hidden className="size-[220px] animate-pulse rounded-control bg-canvas" />
        )}
      </div>
      <p className="mt-4 text-sm font-medium text-ink">Or send them the link</p>
      <p aria-label="Payment link" className="mt-1.5 select-all break-all rounded-control bg-canvas px-3 py-2.5 font-mono text-sm leading-relaxed text-ink">
        {payment.payUrl}
      </p>
      <div className={mayShare ? "mt-3 grid grid-cols-2 gap-2" : "mt-3 grid gap-2"}>
        <Button variant="secondary" size="lg" onClick={() => void copy()}>
          {copied ? <Check aria-hidden className="size-4 text-success" /> : <Copy aria-hidden className="size-4" />}
          <span aria-live="polite">{copied ? "Copied" : "Copy link"}</span>
        </Button>
        {mayShare && (
          <Button variant="secondary" size="lg" onClick={share}>
            <Share2 aria-hidden className="size-4" />
            Share
          </Button>
        )}
      </div>
    </div>
  );
}

/** A warning about a payment a person has to look at. */
export function ReviewBox({ payment }: { payment: Pick<OnlinePayment, "amountPaise" | "reviewNote" | "createdAt"> }) {
  return (
    <div role="alert" className="flex gap-3 rounded-control border border-warning/40 bg-warning-soft px-4 py-3 text-sm text-ink">
      <TriangleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-warning" />
      <div className="min-w-0">
        <p className="font-semibold">An online payment of {formatInr(payment.amountPaise)} needs checking</p>
        <p className="mt-0.5 break-words">{payment.reviewNote ?? "Something about this payment did not match the bill."}</p>
        <p className="mt-0.5 text-muted">Link made {whenText(payment.createdAt)}. Ask a manager or the owner to look at it before the guest leaves.</p>
      </div>
    </div>
  );
}

/**
 * What the payment window shows once "Online" is chosen: the link while the
 * guest pays, then plainly how it ended and what can be done next.
 */
export function OnlinePanel({ online, title, onOther, paidProblem, onShowPaid }: { online: OnlineLink; /** What the bill is called. */ title: string; /** Goes back to cash, UPI or card; left out when the outlet takes none of them. */ onOther?: () => void; /** The money came but the bill could not be loaded. */ paidProblem?: string; onShowPaid: () => void }) {
  const { link, starting, acting, problem } = online;
  const now = useNow(link?.status === "pending");

  if (!link) {
    return (
      <div className="space-y-3">
        {problem && <FormAlert message={problem} />}
        {starting ? (
          <div className="flex justify-center rounded-control border border-line px-4 py-8">
            <Spinner label="Making the payment link" />
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <Button size="lg" onClick={() => void online.start()}>
              {problem ? "Try again" : "Make a payment link"}
            </Button>
            {onOther && (
              <Button size="lg" variant="secondary" onClick={onOther}>
                Take payment another way
              </Button>
            )}
          </div>
        )}
      </div>
    );
  }

  if (link.status === "succeeded") {
    return (
      <div role="status" className="flex flex-col items-center rounded-control border border-success/25 bg-success-soft px-4 py-6 text-center">
        <CircleCheck aria-hidden className="size-12 text-success" />
        <p className="mt-2 text-2xl font-bold tabular-nums text-ink">Paid · {formatInr(link.amountPaise)}</p>
        <p className="mt-1 text-sm text-muted">The guest paid online.</p>
        {paidProblem ? (
          <>
            <p className="mt-3 text-sm text-ink">{paidProblem}</p>
            <Button className="mt-3" onClick={onShowPaid}>
              Show the receipt
            </Button>
          </>
        ) : (
          <div className="mt-3">
            <Spinner label="Loading the bill" />
          </div>
        )}
      </div>
    );
  }

  const left = msLeft(link.expiresAt, now);
  if (link.status === "pending" && left > 0) {
    return (
      <div className="space-y-3">
        {problem && <FormAlert message={problem} />}
        <div role="status" className="flex items-center justify-between gap-3 rounded-control border border-warning/30 bg-warning-soft/60 px-4 py-3">
          <span className="flex min-w-0 items-center gap-2.5 text-sm font-medium text-ink">
            <span aria-hidden className="size-4 shrink-0 animate-spin rounded-full border-2 border-warning/30 border-t-warning" />
            Waiting for the guest to pay {formatInr(link.amountPaise)}
          </span>
          <span className="shrink-0 text-right">
            <span className="block text-xs text-muted">Link works for</span>
            <span role="timer" aria-live="off" className="block text-lg font-bold tabular-nums text-ink">
              {countdownText(left)}
            </span>
          </span>
        </div>
        <LinkBox payment={link} title={title} />
        <p className="text-sm text-muted">Send the link to the guest, or let them type it in. This window shows &ldquo;Paid&rdquo; by itself as soon as they pay. The link is for everything still to pay on this bill.</p>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" size="lg" className="text-danger hover:bg-danger-soft" loading={acting === "cancel"} disabled={acting !== undefined} onClick={() => void online.cancel()}>
            Cancel link
          </Button>
          <Button variant="secondary" size="lg" loading={acting === "check"} disabled={acting !== undefined} onClick={() => void online.check()}>
            {acting !== "check" && <RefreshCw aria-hidden className="size-4" />}
            Check now
          </Button>
        </div>
      </div>
    );
  }

  // Failed, cancelled, or out of time. A link whose time ran out here is closed by the server within a minute.
  const ended = link.status === "pending" ? "expired" : link.status;
  const words = {
    failed: { title: "The payment did not go through", text: link.failureReason ?? "The guest's bank or app did not approve it." },
    cancelled: { title: "The link was cancelled", text: "It can no longer be paid at." },
    expired: { title: "The link ran out of time", text: "A link works for 15 minutes. The guest did not pay in that time." },
  }[ended];
  return (
    <div className="space-y-3">
      {problem && <FormAlert message={problem} />}
      <div role="alert" className={ended === "failed" ? "rounded-control border border-danger/25 bg-danger-soft px-4 py-3" : "rounded-control border border-line bg-canvas px-4 py-3"}>
        <p className="text-sm font-semibold text-ink">{words.title}</p>
        <p className="mt-0.5 break-words text-sm text-ink">{words.text}</p>
        <p className="mt-0.5 text-sm text-muted">The bill is still unpaid.</p>
      </div>
      {link.needsReview && <ReviewBox payment={link} />}
      <div className="flex flex-col gap-2">
        <Button size="lg" loading={starting} onClick={() => void online.start()}>
          Send a new link
        </Button>
        {onOther && (
          <Button size="lg" variant="secondary" disabled={starting} onClick={onOther}>
            Take payment another way
          </Button>
        )}
      </div>
    </div>
  );
}

/** The tries at paying online that did not become a payment, on the page of a bill. */
export function OnlineAttempts({ attempts, checking, onCheck }: { attempts: OnlinePayment[]; /** The id being checked with the gateway. */ checking: string | undefined; onCheck: (payment: OnlinePayment) => void }) {
  if (attempts.length === 0) return null;
  return (
    <section aria-label="Online payment attempts" className="rounded-card border border-line bg-surface">
      <h2 className="border-b border-line px-5 py-3 text-base font-semibold text-ink">Online payment attempts</h2>
      <ul className="divide-y divide-line text-sm">
        {attempts.map((attempt) => {
          const state = onlineStatus(attempt.status);
          return (
            <li key={attempt.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 py-3">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 font-medium text-ink">
                  <span className="tabular-nums">Payment link · {formatInr(attempt.amountPaise)}</span>
                  <Badge tone={state.tone}>{state.label}</Badge>
                </p>
                <p className="text-muted">
                  {whenText(attempt.createdAt)} · {attempt.createdByName}
                  {attempt.status === "pending" ? ` · works until ${whenText(attempt.expiresAt)}` : ""}
                </p>
                {attempt.failureReason && <p className="break-words text-danger">{attempt.failureReason}</p>}
              </div>
              {attempt.status === "pending" && (
                <Button variant="secondary" size="sm" loading={checking === attempt.id} disabled={checking !== undefined} onClick={() => onCheck(attempt)}>
                  Check now
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="border-t border-line bg-canvas/50 px-5 py-3 text-xs text-muted">None of these put money on the bill. Payments that went through are listed under payments.</p>
    </section>
  );
}
