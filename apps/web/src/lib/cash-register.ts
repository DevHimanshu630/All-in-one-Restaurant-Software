import { api } from "./api";
import { formatInr } from "./money";

export interface CashMovement {
  id: string;
  type: "in" | "out";
  amountPaise: number;
  reason: string;
  createdAt: string;
  createdByName: string;
}
export interface CashSession {
  id: string;
  status: "open" | "closed";
  openingPaise: number;
  openedAt: string;
  openedByName: string;
  cashSalesPaise: number;
  cashRefundsPaise: number;
  cashInPaise: number;
  cashOutPaise: number;
  /** Opening + cash sales - cash refunds + cash in - cash out. */
  expectedPaise: number;
  /** Taken this session by each way of paying. Online is money customers paid through a payment link. */
  totals: { cash: number; card: number; upi: number; online: number; payments: number };
  movements: CashMovement[];
  countedPaise: number | null;
  /** Counted minus expected: negative is short, positive is over. */
  differencePaise: number | null;
  closeNote: string | null;
  closedAt: string | null;
  closedByName: string | null;
}
export interface CashRegister {
  session: CashSession | null;
  lastClosed: { closedAt: string; countedPaise: number } | null;
}

const base = (outletId: string) => `/outlets/${outletId}/cash-register`;
export const getCashRegister = (outletId: string, signal?: AbortSignal) => api<CashRegister>(base(outletId), { signal });
export const openCashRegister = (outletId: string, openingPaise: number) => api<CashRegister>(`${base(outletId)}/open`, { method: "POST", body: { openingPaise } });
export const moveCash = (outletId: string, input: { type: "in" | "out"; amountPaise: number; reason: string }) =>
  api<CashRegister>(`${base(outletId)}/movements`, { method: "POST", body: input });
export const closeCashRegister = (outletId: string, input: { countedPaise: number; note?: string }) => api<CashSession>(`${base(outletId)}/close`, { method: "POST", body: input });
export const listCashSessions = (outletId: string, signal?: AbortSignal) => api<CashSession[]>(`${base(outletId)}/sessions`, { signal });

/** "Matches", "₹5.00 short" or "₹5.00 over": a count against what was expected. */
export function differenceText(differencePaise: number): string {
  if (differencePaise === 0) return "Matches";
  return `${formatInr(Math.abs(differencePaise))} ${differencePaise < 0 ? "short" : "over"}`;
}

const WHEN = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
/** "18 Dec, 10:42 am". */
export const whenText = (iso: string) => WHEN.format(new Date(iso)).replace("AM", "am").replace("PM", "pm");
