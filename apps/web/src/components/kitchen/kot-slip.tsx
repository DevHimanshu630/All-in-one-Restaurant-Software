import { billTime } from "@/lib/bills";
import { cn } from "@/lib/cn";
import { byStation, type KitchenTicket, liveQuantity, ticketPlace } from "@/lib/kitchen";
import { CHANNEL_LABELS } from "@/lib/outlet-menu";
import { type PaperWidth, pageOf } from "@/lib/printers";

const Rule = () => <div className="my-1.5 border-t border-dashed border-black" />;

/**
 * A kitchen ticket for a thermal roll. Large and plain, because it is read
 * at arm's length in a hot kitchen: quantities first, notes in bold. A
 * cancellation is unmistakable, and a reprint says it is a copy.
 */
export function KotSlip({ ticket, paper, duplicate, outletName }: { ticket: KitchenTicket; paper: PaperWidth; duplicate: boolean; outletName: string }) {
  const narrow = paper === "58mm";
  const cancel = ticket.kind === "cancel";
  const groups = byStation(ticket.items);
  return (
    <div data-print="kot" style={{ width: pageOf(paper === "a4" ? "80mm" : paper).width }} className={cn("mx-auto bg-white font-sans leading-snug text-black", narrow ? "text-[11px]" : "text-[13px]")}>
      <p className="text-center">{outletName}</p>
      <p className="text-center text-[1.35em] font-bold uppercase tracking-wide">{cancel ? "Cancelled" : "Kitchen ticket"}</p>
      {cancel && <p className="text-center font-bold tracking-widest">*** DO NOT PREPARE ***</p>}
      {duplicate && <p className="text-center font-bold tracking-widest">*** DUPLICATE ***</p>}
      {ticket.order.priority === "urgent" && !cancel && <p className="text-center font-bold tracking-widest">*** URGENT ***</p>}
      <Rule />
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[1.5em] font-bold">KOT #{ticket.number}</span>
        <span className="text-[1.2em] font-bold">{ticketPlace(ticket)}</span>
      </div>
      <div className="flex justify-between gap-2">
        <span>
          Order #{ticket.order.number} · {CHANNEL_LABELS[ticket.order.orderType]}
          {ticket.order.source ? ` · ${ticket.order.source}` : ""}
        </span>
        <span className="shrink-0">{billTime(ticket.createdAt)}</span>
      </div>
      {ticket.order.waiterName && <p>Waiter: {ticket.order.waiterName}</p>}
      {cancel && ticket.reason && <p className="font-bold">Reason: {ticket.reason}</p>}
      {groups.map((group) => (
        <div key={group.station}>
          <Rule />
          {groups.length > 1 || group.station !== "Kitchen" ? <p className="font-bold uppercase">{group.station}</p> : null}
          <ul>
            {group.items.map((item) => {
              const quantity = cancel ? item.quantity : liveQuantity(item);
              const gone = !cancel && item.status === "cancelled";
              return (
                <li key={item.id} className="mt-1 flex gap-2">
                  <span className="w-[2.6em] shrink-0 text-[1.25em] font-bold tabular-nums">{gone ? "0" : quantity} ×</span>
                  <span className="min-w-0">
                    <span className={cn("text-[1.25em] font-bold", (gone || cancel) && "line-through")}>{item.name}</span>
                    {item.detail && <span className="block">{item.detail}</span>}
                    {item.note && <span className="block font-bold">** {item.note} **</span>}
                    {!cancel && item.cancelledQuantity > 0 && <span className="block font-bold">{gone ? "CANCELLED" : `${item.cancelledQuantity} CANCELLED`}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {ticket.order.notes && !cancel && (
        <>
          <Rule />
          <p className="font-bold">Note: {ticket.order.notes}</p>
        </>
      )}
      <Rule />
      <p className="text-center">Sent by {ticket.createdByName}</p>
      <div className="h-6" />
    </div>
  );
}
