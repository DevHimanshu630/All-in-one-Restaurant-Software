"use client";

import { Plus, Printer as PrinterIcon } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";
import { usePrint } from "@/components/pos/bill-print";
import { RequirePermission } from "@/components/session/require-permission";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { SelectField } from "@/components/ui/select-field";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { readFormError } from "@/lib/auth";
import type { Outlet } from "@/lib/outlets";
import { createPrinter, listPrinters, PAPER_LABELS, PAPERS, type PaperWidth, type Printer, type PrinterPurpose, PURPOSE_LABELS, PURPOSES, updatePrinter } from "@/lib/printers";
import { OutletHeader, WithOutlet } from "./outlet-tabs";

function PrinterDialog({ outletId, printer, onClose, onSaved }: { outletId: string; printer?: Printer; onClose: () => void; onSaved: (message: string) => void }) {
  const [name, setName] = useState(printer?.name ?? "");
  const [purpose, setPurpose] = useState<PrinterPurpose>(printer?.purpose ?? "receipt");
  const [paperWidth, setPaperWidth] = useState<PaperWidth>(printer?.paperWidth ?? "80mm");
  const [fields, setFields] = useState<Record<string, string | undefined>>({});
  const [formError, setFormError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim().length < 2) return setFields({ name: "Enter a name, for example Counter printer." });
    setBusy(true);
    setFormError(undefined);
    try {
      const input = { name: name.trim(), purpose, paperWidth };
      const saved = printer ? await updatePrinter(printer.id, input) : await createPrinter(outletId, input);
      onSaved(printer ? `${saved.name} is saved.` : `${saved.name} is added${saved.isDefault ? ` and is the printer for ${PURPOSE_LABELS[saved.purpose].toLowerCase()}` : ""}.`);
      onClose();
    } catch (error) {
      const read = readFormError(error);
      setFields(read.fields);
      setFormError(read.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={printer ? "Change printer" : "Add a printer"} description="The name is for your staff. The paper decides how the bill is laid out.">
      <form onSubmit={submit} noValidate className="space-y-4">
        {formError && <FormAlert message={formError} />}
        <TextField label="Name" autoFocus autoComplete="off" maxLength={40} placeholder="Counter printer" value={name} onChange={(e) => (setName(e.target.value), setFields((f) => ({ ...f, name: undefined })))} error={fields.name} />
        <SelectField label="Used for" value={purpose} onChange={(e) => setPurpose(e.target.value as PrinterPurpose)} error={fields.purpose} hint={PURPOSES.find((p) => p.value === purpose)?.description}>
          {PURPOSES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectField>
        <SelectField label="Paper" value={paperWidth} onChange={(e) => setPaperWidth(e.target.value as PaperWidth)} error={fields.paperWidth} hint={PAPERS.find((p) => p.value === paperWidth)?.description}>
          {PAPERS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectField>
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            {printer ? "Save" : "Add printer"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Printers({ outlet }: { outlet: Outlet }) {
  const [printers, setPrinters] = useState<Printer[]>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<Printer | "new">();
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string }>();
  const [busy, setBusy] = useState<string>();
  const { print, host } = usePrint();

  useEffect(() => {
    const controller = new AbortController();
    listPrinters(outlet.id, controller.signal)
      .then(setPrinters)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [outlet.id, reload]);

  async function change(printer: Printer, input: Parameters<typeof updatePrinter>[1], message: string) {
    setBusy(printer.id);
    setNotice(undefined);
    try {
      await updatePrinter(printer.id, input);
      setNotice({ tone: "success", text: message });
      setReload((n) => n + 1);
    } catch (error) {
      setNotice({ tone: "danger", text: readFormError(error).message ?? "Something went wrong. Please try again." });
    } finally {
      setBusy(undefined);
    }
  }

  if (failed) {
    return (
      <div role="alert" className="rounded-card border border-line bg-surface p-8 text-center">
        <p className="font-medium text-ink">The printers could not be loaded</p>
        <p className="mt-1 text-sm text-muted">Something went wrong. Please reload the page.</p>
      </div>
    );
  }
  if (!printers) return <Spinner label="Loading" />;

  return (
    <div className="space-y-5">
      <div className="rounded-card border border-line bg-surface p-5 text-sm text-ink">
        <p className="font-semibold">How printing works</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
          <li>Bills are printed through your browser. When the print window opens, choose the printer there, or &ldquo;Save as PDF&rdquo;.</li>
          <li>For one-tap printing, make the receipt printer the default printer of the billing computer, and in the print window turn off &ldquo;Headers and footers&rdquo;.</li>
          <li>
            The receipt can print by itself after each payment. Turn that on in{" "}
            <Link href={`/outlets/settings?id=${outlet.id}`} className="font-medium text-brand-strong underline-offset-2 hover:underline">
              Settings → Printing
            </Link>
            .
          </li>
        </ul>
      </div>

      {notice && (
        <div role={notice.tone === "danger" ? "alert" : "status"} className={notice.tone === "success" ? "rounded-control border border-success/25 bg-success-soft px-4 py-3 text-sm text-ink" : "rounded-control border border-danger/25 bg-danger-soft px-4 py-3 text-sm text-ink"}>
          {notice.text}
        </div>
      )}

      <section aria-label="Printers" className="rounded-card border border-line bg-surface">
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
          <h2 className="text-base font-semibold text-ink">Printers</h2>
          <Button onClick={() => setEditing("new")}>
            <Plus aria-hidden className="size-4" />
            Add printer
          </Button>
        </div>
        {printers.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-canvas text-muted ring-1 ring-line">
              <PrinterIcon aria-hidden className="size-5" />
            </span>
            <p className="mt-3 font-medium text-ink">No printers yet</p>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted">Until you add one, receipts are laid out for an 80 mm roll. Add your printer to print on 58 mm paper or A4, and to do a test print.</p>
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {printers.map((printer) => (
              <li key={printer.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-4">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-[15px] font-medium text-ink">
                    {printer.name}
                    {printer.isDefault && <Badge tone="success">Used for {PURPOSE_LABELS[printer.purpose].toLowerCase()}</Badge>}
                    {printer.status === "inactive" && <Badge>Switched off</Badge>}
                  </p>
                  <p className="mt-0.5 text-sm text-muted">
                    {PURPOSE_LABELS[printer.purpose]} · {PAPER_LABELS[printer.paperWidth]}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {printer.status === "active" && (
                    <Button variant="secondary" size="sm" aria-label={`${printer.name}: test print`} onClick={() => print({ kind: "test", paper: printer.paperWidth, printerName: printer.name, outletName: outlet.name })}>
                      Test print
                    </Button>
                  )}
                  {printer.status === "active" && !printer.isDefault && (
                    <Button variant="secondary" size="sm" loading={busy === printer.id} aria-label={`${printer.name}: use for ${PURPOSE_LABELS[printer.purpose].toLowerCase()}`} onClick={() => void change(printer, { isDefault: true }, `${printer.name} is now the printer for ${PURPOSE_LABELS[printer.purpose].toLowerCase()}.`)}>
                      Use this one
                    </Button>
                  )}
                  <Button variant="secondary" size="sm" aria-label={`${printer.name}: change`} onClick={() => setEditing(printer)}>
                    Change
                  </Button>
                  {printer.status === "active" ? (
                    <Button variant="ghost" size="sm" loading={busy === printer.id} aria-label={`${printer.name}: switch off`} onClick={() => void change(printer, { status: "inactive" }, `${printer.name} is switched off and will not be used.`)}>
                      Switch off
                    </Button>
                  ) : (
                    <Button variant="secondary" size="sm" loading={busy === printer.id} aria-label={`${printer.name}: switch on`} onClick={() => void change(printer, { status: "active" }, `${printer.name} is switched on.`)}>
                      Switch on
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {editing && (
        <PrinterDialog
          outletId={outlet.id}
          printer={editing === "new" ? undefined : editing}
          onClose={() => setEditing(undefined)}
          onSaved={(text) => {
            setNotice({ tone: "success", text });
            setReload((n) => n + 1);
          }}
        />
      )}
      {host}
    </div>
  );
}

export function OutletPrintersPage() {
  return (
    <RequirePermission permission="restaurant.manage">
      <div className="mx-auto max-w-4xl">
        <WithOutlet>
          {(outlet) => (
            <>
              <OutletHeader outlet={outlet} tab="printers" description="The printers of this outlet, and what each one prints on." />
              <Printers outlet={outlet} />
            </>
          )}
        </WithOutlet>
      </div>
    </RequirePermission>
  );
}
