import { api } from "./api";

export type PrinterPurpose = "receipt" | "kitchen";
export type PaperWidth = "58mm" | "80mm" | "a4";

export interface Printer {
  id: string;
  outletId: string;
  name: string;
  purpose: PrinterPurpose;
  paperWidth: PaperWidth;
  isDefault: boolean;
  status: "active" | "inactive";
}
export interface PrinterInput {
  name: string;
  purpose: PrinterPurpose;
  paperWidth: PaperWidth;
  isDefault?: boolean;
}

export const listPrinters = (outletId: string, signal?: AbortSignal) => api<Printer[]>(`/outlets/${outletId}/printers`, { signal });
export const createPrinter = (outletId: string, input: PrinterInput) => api<Printer>(`/outlets/${outletId}/printers`, { method: "POST", body: input });
export const updatePrinter = (id: string, input: Partial<PrinterInput & { status: "active" | "inactive" }>) => api<Printer>(`/printers/${id}`, { method: "PATCH", body: input });

export const PURPOSES: { value: PrinterPurpose; label: string; description: string }[] = [
  { value: "receipt", label: "Receipts", description: "Bills and receipts for guests, at the counter." },
  { value: "kitchen", label: "Kitchen tickets", description: "Order tickets for the kitchen." },
];
export const PAPERS: { value: PaperWidth; label: string; description: string }[] = [
  { value: "80mm", label: "80 mm roll", description: "The wider thermal paper. Most counter printers." },
  { value: "58mm", label: "58 mm roll", description: "The narrow thermal paper. Small and handheld printers." },
  { value: "a4", label: "A4 sheet", description: "An office printer. Prints a full-page invoice." },
];
export const PAPER_LABELS: Record<PaperWidth, string> = { "58mm": "58 mm roll", "80mm": "80 mm roll", a4: "A4 sheet" };
export const PURPOSE_LABELS: Record<PrinterPurpose, string> = { receipt: "Receipts", kitchen: "Kitchen tickets" };

/** The CSS page size and the printable width for a kind of paper. */
export function pageOf(paper: PaperWidth): { size: string; width: string } {
  if (paper === "58mm") return { size: "58mm auto", width: "48mm" };
  if (paper === "80mm") return { size: "80mm auto", width: "72mm" };
  return { size: "A4", width: "190mm" };
}
