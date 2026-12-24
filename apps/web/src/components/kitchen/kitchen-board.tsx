"use client";

import { Ban, BellOff, BellRing, Check, Flame, History, Maximize2, Minimize2, Printer, RotateCcw, StickyNote, Wifi, WifiOff } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { type PrintJob, usePrint } from "@/components/pos/bill-print";
import { RequirePermission } from "@/components/session/require-permission";
import { useSession } from "@/components/session/session-provider";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { readFormError } from "@/lib/auth";
import { cn } from "@/lib/cn";
import {
  type Board,
  byStation,
  clock,
  getBoard,
  type KitchenItem,
  type KitchenTicket,
  KOT_STATUS_LABELS,
  type KotStatus,
  liveQuantity,
  markSeen,
  nextKitchenStep,
  recordTicketPrint,
  type TicketAction,
  ticketAction,
  ticketPlace,
  ticketSeconds,
  urgency,
} from "@/lib/kitchen";
import { beep, type LiveEvent, readFlag, useOutletEvents, writeFlag } from "@/lib/live";
import { CHANNEL_LABELS } from "@/lib/outlet-menu";

/** The screen still asks now and then, in case a live update was lost on a poor network. */
const FALLBACK_MS = 30_000;
const SOUND_KEY = "rms:kitchen-sound";
const PRINT_KEY = "rms:kitchen-autoprint";
const stationKey = (outletId: string) => `rms:kitchen-station:${outletId}`;

/** Statuses in which cooking had begun: only then can cancelled food have been wasted. */
const STARTED: KotStatus[] = ["preparing", "ready", "served"];

const HEAD: Record<"ok" | "soon" | "late", string> = {
  ok: "bg-sidebar text-white",
  soon: "bg-warning text-white",
  late: "bg-danger text-white",
};

function ItemLine({ item, busy, onReady, onReopen }: { item: KitchenItem; busy: boolean; onReady?: () => void; onReopen?: () => void }) {
  const cancelled = item.status === "cancelled";
  const done = item.status === "ready" || item.status === "served";
  const quantity = cancelled ? item.quantity : liveQuantity(item);
  return (
    <li className={cn("flex items-start gap-3 px-4 py-2.5", done && "bg-success-soft/50", cancelled && "bg-danger-soft/60")}>
      <span className={cn("w-10 shrink-0 text-right text-2xl font-bold leading-7 tabular-nums", cancelled ? "text-danger line-through" : done ? "text-success" : "text-ink")}>{quantity}</span>
      <div className="min-w-0 flex-1">
        <p className={cn("text-lg font-semibold leading-7", cancelled ? "text-danger line-through" : done ? "text-success" : "text-ink")}>{item.name}</p>
        {item.detail && <p className="text-[15px] text-muted">{item.detail}</p>}
        {item.note && (
          <p className="mt-1 flex items-start gap-1.5 rounded-control bg-warning-soft px-2 py-1 text-[15px] font-semibold text-warning">
            <StickyNote aria-hidden className="mt-0.5 size-4 shrink-0" />
            {item.note}
          </p>
        )}
        {cancelled ? (
          <p className="mt-0.5 text-sm font-semibold text-danger">
            <span className="uppercase tracking-wide">Cancelled</span>
            {item.cancelReason ? ` · ${item.cancelReason}` : ""}
          </p>
        ) : (
          item.cancelledQuantity > 0 && (
            <p className="mt-0.5 text-sm font-semibold text-danger">
              {item.cancelledQuantity} cancelled{item.cancelReason ? ` · ${item.cancelReason}` : ""}
            </p>
          )
        )}
      </div>
      {onReady && !cancelled && !done && (
        <button type="button" disabled={busy} onClick={onReady} aria-label={`Mark ${item.name} ready`} className="flex size-11 shrink-0 items-center justify-center rounded-control border-2 border-line bg-surface text-muted hover:border-success hover:text-success focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-50">
          <Check aria-hidden className="size-6" />
        </button>
      )}
      {item.status === "ready" && onReopen && (
        <button type="button" disabled={busy} onClick={onReopen} aria-label={`${item.name} is not ready yet`} title="Not ready yet" className="flex size-11 shrink-0 items-center justify-center rounded-control bg-success text-white hover:opacity-90 focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-50">
          <Check aria-hidden className="size-6" />
        </button>
      )}
    </li>
  );
}

function TicketCard({
  ticket,
  now,
  acceptStep,
  showStations,
  busy,
  onAction,
  onPrint,
}: {
  ticket: KitchenTicket;
  now: number;
  acceptStep: boolean;
  showStations: boolean;
  busy: boolean;
  onAction: (action: TicketAction, itemIds?: string[]) => void;
  onPrint: () => void;
}) {
  const seconds = ticketSeconds(ticket, now);
  const open = ["new", "accepted", "preparing"].includes(ticket.status);
  const level = open ? urgency(seconds, ticket.targetMinutes) : "ok";
  const step = nextKitchenStep(ticket.status, acceptStep);
  const groups = byStation(ticket.items);
  const urgent = ticket.order.priority === "urgent";
  return (
    <article aria-label={`Ticket ${ticket.number}, ${ticketPlace(ticket)}, ${KOT_STATUS_LABELS[ticket.status]}`} data-status={ticket.status} data-level={level} className={cn("flex flex-col overflow-hidden rounded-card border bg-surface shadow-sm", urgent && open ? "border-danger ring-2 ring-danger/30" : "border-line")}>
      <header className={cn("flex items-center justify-between gap-3 px-4 py-2.5", ticket.status === "ready" ? "bg-success text-white" : HEAD[level])}>
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-xl font-bold leading-6">
            <span className="truncate">{ticketPlace(ticket)}</span>
            {urgent && (
              <span className="flex shrink-0 items-center gap-1 rounded-full bg-white px-2 py-0.5 text-xs font-bold uppercase text-danger">
                <Flame aria-hidden className="size-3" />
                Urgent
              </span>
            )}
          </p>
          <p className="text-sm opacity-90">
            KOT #{ticket.number} · Order #{ticket.order.number} · {ticket.order.source ?? CHANNEL_LABELS[ticket.order.orderType]}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p role="timer" aria-label="Time since the ticket was sent" className="text-2xl font-bold leading-6 tabular-nums">
            {clock(seconds)}
          </p>
          <p className="text-xs font-semibold uppercase tracking-wide opacity-90">{level === "late" ? "Late" : KOT_STATUS_LABELS[ticket.status]}</p>
        </div>
      </header>
      {ticket.order.notes && <p className="border-b border-line bg-warning-soft px-4 py-1.5 text-[15px] font-semibold text-warning">{ticket.order.notes}</p>}
      <div className="flex-1">
        {groups.map((group) => (
          <section key={group.station} aria-label={group.station}>
            {showStations && <h3 className="bg-canvas px-4 py-1 text-xs font-semibold uppercase tracking-wide text-muted">{group.station}</h3>}
            <ul className="divide-y divide-line">
              {group.items.map((item) => (
                <ItemLine key={item.id} item={item} busy={busy} onReady={open ? () => onAction("ready", [item.id]) : undefined} onReopen={() => onAction("reopen", [item.id])} />
              ))}
            </ul>
          </section>
        ))}
      </div>
      <footer className="flex items-center gap-2 border-t border-line bg-canvas/60 p-3">
        <button type="button" onClick={onPrint} aria-label={`Print ticket ${ticket.number}`} title={ticket.printCount > 0 ? "Print a duplicate" : "Print"} className="flex size-12 shrink-0 items-center justify-center rounded-control border border-line bg-surface text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-brand">
          <Printer aria-hidden className="size-5" />
        </button>
        {step ? (
          <Button size="lg" loading={busy} onClick={() => onAction(step.action)} className={cn("h-12 flex-1 text-base font-semibold", step.action === "ready" && "bg-success hover:bg-success hover:opacity-90")}>
            {step.label}
          </Button>
        ) : ticket.status === "ready" ? (
          <Button size="lg" variant="secondary" loading={busy} onClick={() => onAction("reopen")} className="h-12 flex-1 text-base">
            <RotateCcw aria-hidden className="size-4" />
            Not ready yet
          </Button>
        ) : (
          <p className="flex-1 text-center text-sm text-muted">{KOT_STATUS_LABELS[ticket.status]}</p>
        )}
      </footer>
    </article>
  );
}

function CancelCard({ ticket, busy, onSeen }: { ticket: KitchenTicket; busy: boolean; onSeen: () => void }) {
  return (
    <article aria-label={`Cancellation for ${ticketPlace(ticket)}`} className="flex flex-col overflow-hidden rounded-card border-2 border-danger bg-surface">
      <header className="flex items-center gap-3 bg-danger px-4 py-2.5 text-white">
        <Ban aria-hidden className="size-6 shrink-0" />
        <div className="min-w-0">
          <p className="truncate text-xl font-bold leading-6">Cancelled · {ticketPlace(ticket)}</p>
          <p className="text-sm opacity-90">
            Order #{ticket.order.number} · {ticket.reason}
          </p>
        </div>
      </header>
      <ul className="flex-1 divide-y divide-line">
        {ticket.items.map((item) => (
          <li key={item.id} className="flex items-start gap-3 px-4 py-2.5">
            <span className="w-10 shrink-0 text-right text-2xl font-bold leading-7 tabular-nums text-danger">{item.quantity}</span>
            <div className="min-w-0">
              <p className="text-lg font-semibold leading-7 text-danger line-through">{item.name}</p>
              {item.detail && <p className="text-[15px] text-muted">{item.detail}</p>}
              {item.wasStatus && STARTED.includes(item.wasStatus) && <p className="text-sm font-semibold text-warning">Was already {KOT_STATUS_LABELS[item.wasStatus].toLowerCase()}</p>}
            </div>
          </li>
        ))}
      </ul>
      <footer className="border-t border-line bg-danger-soft/50 p-3">
        <Button size="lg" loading={busy} onClick={onSeen} className="h-12 w-full bg-danger text-base font-semibold hover:bg-danger hover:opacity-90">
          Seen
        </Button>
      </footer>
    </article>
  );
}

function BoardScreen({ outletId, outletName }: { outletId: string; outletName: string }) {
  const [board, setBoard] = useState<Board>();
  const [failed, setFailed] = useState(false);
  const [stationId, setStationId] = useState<string>();
  const [stationRead, setStationRead] = useState(false);
  const [tab, setTab] = useState<"cook" | "ready">("cook");
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [sound, setSound] = useState(true);
  const [autoPrint, setAutoPrint] = useState(false);
  const [full, setFull] = useState(false);
  const [seeing, setSeeing] = useState<KitchenTicket>();
  const [queue, setQueue] = useState<PrintJob[]>([]);
  // How far this screen's clock is from the server's, so timers are right on any device.
  const [offset, setOffset] = useState(0);
  const frame = useRef<HTMLDivElement>(null);
  const wanted = useRef<Set<string>>(new Set());
  const { print, host } = usePrint();

  // What this device chose last time.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSound(readFlag(SOUND_KEY, true));
      setAutoPrint(readFlag(PRINT_KEY, false));
      try {
        setStationId(window.localStorage.getItem(stationKey(outletId)) || undefined);
      } catch {
        // No storage: start with all stations.
      }
      setStationRead(true);
    }, 0);
    return () => clearTimeout(timer);
  }, [outletId]);

  const settings = useRef({ sound, autoPrint, stationId });
  useEffect(() => {
    settings.current = { sound, autoPrint, stationId };
  });

  const queuePrint = useCallback(
    async (ticket: KitchenTicket, paper: Board["settings"]["paperWidth"]) => {
      try {
        const { duplicate } = await recordTicketPrint(ticket.id);
        setQueue((jobs) => [...jobs, { kind: "kot", ticket, paper, duplicate, outletName }]);
      } catch {
        setMessage(`Ticket ${ticket.number} could not be printed. It is still on the screen.`);
      }
    },
    [outletName],
  );

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const loaded = await getBoard(outletId, settings.current.stationId, signal);
        setOffset(new Date(loaded.serverTime).getTime() - Date.now());
        setBoard(loaded);
        setFailed(false);
        // Tickets that arrived while this screen was listening, and are to be printed here.
        if (wanted.current.size > 0) {
          const all = [...loaded.tickets, ...loaded.cancellations];
          for (const id of [...wanted.current]) {
            const ticket = all.find((t) => t.id === id);
            wanted.current.delete(id);
            if (ticket) void queuePrint(ticket, loaded.settings.paperWidth);
          }
        }
      } catch (error) {
        if (signal?.aborted) return;
        // A station that was removed: go back to all stations.
        if (settings.current.stationId && readFormError(error).message?.includes("station")) {
          setStationId(undefined);
          return;
        }
        setFailed(true);
      }
    },
    [outletId, queuePrint],
  );

  useEffect(() => {
    if (!stationRead) return;
    const controller = new AbortController();
    void load(controller.signal);
    const timer = setInterval(() => document.visibilityState === "visible" && void load(controller.signal), FALLBACK_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [load, stationId, stationRead]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // One ticket at a time goes to the printer.
  useEffect(() => {
    if (host || queue.length === 0) return;
    const timer = setTimeout(() => {
      print(queue[0]);
      setQueue((jobs) => jobs.slice(1));
    }, 0);
    return () => clearTimeout(timer);
  }, [host, queue, print]);

  const pending = useRef<ReturnType<typeof setTimeout>>(undefined);
  const live = useOutletEvents(
    outletId,
    useCallback(
      (event: LiveEvent) => {
        if (!["hello", "kot", "order"].includes(event.topic)) return;
        const current = settings.current;
        if (event.topic === "kot" && (event.action === "created" || event.action === "cancelled")) {
          const stations = Array.isArray(event.stationIds) ? (event.stationIds as string[]) : undefined;
          const mine = !current.stationId || !stations || stations.includes(current.stationId);
          if (mine) {
            if (current.sound) beep(event.action === "created" ? "new" : "cancel");
            if (current.autoPrint && typeof event.kotId === "string") wanted.current.add(event.kotId);
          }
        }
        // Several updates often come together: load once for all of them.
        clearTimeout(pending.current);
        pending.current = setTimeout(() => void load(), 150);
      },
      [load],
    ),
  );

  useEffect(() => {
    const changed = () => setFull(document.fullscreenElement === frame.current);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);

  const act = async (ticket: KitchenTicket, action: TicketAction, itemIds?: string[]) => {
    setBusy(ticket.id);
    setMessage(undefined);
    try {
      await ticketAction(ticket.id, action, { itemIds, stationId: itemIds ? undefined : stationId });
    } catch (error) {
      setMessage(readFormError(error).message ?? "That did not work. Please try again.");
    }
    await load();
    setBusy(undefined);
  };
  const seen = async (ticket: KitchenTicket, wasted: boolean) => {
    setSeeing(undefined);
    setBusy(ticket.id);
    try {
      await markSeen(ticket.id, { stationId, wasted });
    } catch (error) {
      setMessage(readFormError(error).message ?? "That did not work. Please try again.");
    }
    await load();
    setBusy(undefined);
  };
  const chooseStation = (id: string | undefined) => {
    setStationId(id);
    try {
      if (id) window.localStorage.setItem(stationKey(outletId), id);
      else window.localStorage.removeItem(stationKey(outletId));
    } catch {
      // The choice lasts until the page is closed.
    }
  };
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void frame.current?.requestFullscreen?.().catch(() => undefined);
  };

  const stations = (board?.stations ?? []).filter((s) => s.status === "active");
  const serverNow = now + offset;
  const chip = (on: boolean) => cn("h-11 shrink-0 rounded-full border px-4 text-[15px] font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand", on ? "border-brand bg-brand text-on-brand" : "border-line bg-surface text-ink hover:bg-canvas");
  const toggle = "flex h-11 items-center gap-2 rounded-control border border-line bg-surface px-3 text-sm font-medium text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand";
  const list = tab === "cook" ? (board?.tickets ?? []) : (board?.ready ?? []);
  const showStations = !stationId && stations.length > 1;

  return (
    <div ref={frame} className={cn("bg-canvas", full && "h-screen overflow-y-auto p-4")}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-ink">Kitchen</h1>
          <p className="flex items-center gap-2 text-sm text-muted">
            {outletName}
            <span role="status" className={cn("flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold", live ? "bg-success-soft text-success" : "bg-warning-soft text-warning")}>
              {live ? <Wifi aria-hidden className="size-3.5" /> : <WifiOff aria-hidden className="size-3.5" />}
              {live ? "Live" : "Reconnecting…"}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={sound}
            onClick={() => {
              const next = !sound;
              setSound(next);
              writeFlag(SOUND_KEY, next);
              if (next) beep("new");
            }}
            className={toggle}
          >
            {sound ? <BellRing aria-hidden className="size-4 text-brand" /> : <BellOff aria-hidden className="size-4 text-muted" />}
            Sound {sound ? "on" : "off"}
          </button>
          {board?.settings.kotPrinting && (
            <button
              type="button"
              aria-pressed={autoPrint}
              onClick={() => {
                setAutoPrint(!autoPrint);
                writeFlag(PRINT_KEY, !autoPrint);
              }}
              className={toggle}
            >
              <Printer aria-hidden className={cn("size-4", autoPrint ? "text-brand" : "text-muted")} />
              Print new tickets {autoPrint ? "on" : "off"}
            </button>
          )}
          <Link href="/kitchen/history" className={toggle}>
            <History aria-hidden className="size-4 text-muted" />
            History
          </Link>
          <button type="button" onClick={toggleFull} className={toggle} aria-label={full ? "Leave full screen" : "Full screen"}>
            {full ? <Minimize2 aria-hidden className="size-4 text-muted" /> : <Maximize2 aria-hidden className="size-4 text-muted" />}
            <span className="hidden sm:inline">{full ? "Exit" : "Full screen"}</span>
          </button>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-3">
        <div role="tablist" aria-label="Tickets" className="flex gap-2">
          <button type="button" role="tab" aria-selected={tab === "cook"} onClick={() => setTab("cook")} className={chip(tab === "cook")}>
            To cook · {board?.tickets.length ?? 0}
          </button>
          <button type="button" role="tab" aria-selected={tab === "ready"} onClick={() => setTab("ready")} className={chip(tab === "ready")}>
            Ready · {board?.ready.length ?? 0}
          </button>
        </div>
        {stations.length > 1 && (
          <div role="group" aria-label="Station" className="-mx-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:px-0">
            <button type="button" aria-pressed={!stationId} onClick={() => chooseStation(undefined)} className={chip(!stationId)}>
              All stations
            </button>
            {stations.map((station) => (
              <button key={station.id} type="button" aria-pressed={stationId === station.id} onClick={() => chooseStation(station.id)} className={chip(stationId === station.id)}>
                {station.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {message && (
        <p role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-card border border-danger/40 bg-danger-soft px-4 py-3 text-[15px] font-medium text-danger">
          {message}
          <button type="button" onClick={() => setMessage(undefined)} className="shrink-0 rounded underline focus-visible:outline-2 focus-visible:outline-danger">
            Dismiss
          </button>
        </p>
      )}

      {failed && !board ? (
        <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
          <p className="font-medium text-ink">The kitchen tickets could not be loaded</p>
          <p className="mt-1 text-sm text-muted">Check the connection. The screen keeps trying.</p>
        </div>
      ) : !board ? (
        <Spinner label="Loading" />
      ) : (
        <>
          {board.cancellations.length > 0 && (
            <section aria-label="Cancellations to confirm" className="mb-5">
              <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-danger">Cancelled · stop preparing · tap Seen</h2>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                {board.cancellations.map((ticket) => (
                  <CancelCard key={ticket.id} ticket={ticket} busy={busy === ticket.id} onSeen={() => (ticket.items.some((i) => i.wasStatus && STARTED.includes(i.wasStatus)) ? setSeeing(ticket) : void seen(ticket, false))} />
                ))}
              </div>
            </section>
          )}
          {list.length === 0 ? (
            <div className="rounded-card border border-line bg-surface p-12 text-center">
              <p className="text-lg font-medium text-ink">{tab === "cook" ? "Nothing to cook right now" : "Nothing is waiting to be served"}</p>
              <p className="mt-1 text-muted">{tab === "cook" ? "New tickets appear here by themselves, with a sound." : "Tickets stay here from ready until the food has gone out."}</p>
            </div>
          ) : (
            <div aria-label={tab === "cook" ? "Tickets to cook" : "Ready tickets"} className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {list.map((ticket) => (
                <TicketCard
                  key={ticket.id}
                  ticket={ticket}
                  now={serverNow}
                  acceptStep={board.settings.acceptStep}
                  showStations={showStations}
                  busy={busy === ticket.id}
                  onAction={(action, itemIds) => void act(ticket, action, itemIds)}
                  onPrint={() => void queuePrint(ticket, board.settings.paperWidth)}
                />
              ))}
            </div>
          )}
        </>
      )}

      <Dialog
        open={!!seeing}
        onClose={() => setSeeing(undefined)}
        title="Was the food already made?"
        description="It is noted for the owner, so wasted food can be found later."
        footer={
          <>
            <Button variant="secondary" size="lg" onClick={() => seeing && void seen(seeing, false)}>
              No, not made
            </Button>
            <Button size="lg" onClick={() => seeing && void seen(seeing, true)}>
              Yes, it was made
            </Button>
          </>
        }
      />
      {host}
    </div>
  );
}

function BoardForOutlet() {
  const { outlet } = useSession();
  return outlet ? (
    <BoardScreen key={outlet.id} outletId={outlet.id} outletName={outlet.name} />
  ) : (
    <div className="rounded-card border border-line bg-surface p-8 text-center">
      <p className="font-medium text-ink">You are not assigned to an outlet</p>
      <p className="mt-1 text-sm text-muted">Ask your manager or the owner to assign you to one. The kitchen screen belongs to an outlet.</p>
    </div>
  );
}

export function KitchenPage() {
  return (
    <RequirePermission permission="kitchen.use">
      <BoardForOutlet />
    </RequirePermission>
  );
}
