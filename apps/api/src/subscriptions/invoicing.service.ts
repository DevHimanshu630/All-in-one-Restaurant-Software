import { Injectable } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import PDFDocument from 'pdfkit';
import { financialYear } from '../billing/invoice-number.js';
import { ApiException } from '../common/api-error.js';
import { stateName } from '../common/india.js';
import type {
  BillingCycle,
  Database,
  SubscriptionInvoiceKind,
} from '../database/types.js';
import { PlatformSettingsService } from '../platform/platform-settings.service.js';
import { rupees } from '../purchasing/po-pdf.js';
import { gstFor, platformInvoiceNumber } from './subscription-calc.js';

export interface Party {
  legalName: string;
  addressLines: string[];
  stateCode: string;
  state: string;
  gstin: string | null;
}

type Trx = Transaction<Database>;
type InvoiceRow = Awaited<ReturnType<InvoicingService['issue']>>;

const INDIA = 5.5 * 3_600_000;
/** The calendar date in India of an instant, YYYY-MM-DD. */
export const indiaDate = (when: Date) =>
  new Date(when.getTime() + INDIA).toISOString().slice(0, 10);
const DATE = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});
export const showDate = (when: Date) => DATE.format(when);

/**
 * The platform's own tax invoices, one for every subscription charge.
 *
 * An invoice is written once and never changed: the seller, the buyer, the
 * plan and the amounts are copied onto it on the day. A mistake is put right
 * by voiding it and issuing another; its number is never used again.
 */
@Injectable()
export class InvoicingService {
  constructor(private readonly settings: PlatformSettingsService) {}

  /** Who the invoice is from. Refuses when the platform's own details are not set up. */
  async seller(): Promise<Party> {
    const billing = await this.settings.get('billing');
    if (!billing.legalName || !billing.stateCode)
      throw new ApiException(
        409,
        'PLATFORM_BILLING_NOT_SET',
        'Invoices cannot be made yet: RMS has not finished setting up its own billing details. Please contact support.',
      );
    return {
      legalName: billing.legalName,
      addressLines: [
        billing.addressLine1,
        billing.addressLine2,
        [billing.city, billing.pinCode].filter(Boolean).join(' '),
      ].filter(Boolean),
      stateCode: billing.stateCode,
      state: stateName(billing.stateCode) ?? billing.stateCode,
      gstin: billing.gstin || null,
    };
  }

  /** Who the invoice is to. Refuses, naming the fields, when the restaurant has not given them. */
  async buyer(trx: Trx, tenantId: string): Promise<Party> {
    const row = await trx
      .selectFrom('subscriptions')
      .select([
        'billing_legal_name',
        'billing_address_line1',
        'billing_address_line2',
        'billing_city',
        'billing_state_code',
        'billing_pin_code',
        'billing_gstin',
      ])
      .where('tenant_id', '=', tenantId)
      .executeTakeFirstOrThrow();
    const missing = [
      !row.billing_legal_name && {
        field: 'legalName',
        message: 'Enter the name to put on the invoice.',
      },
      !row.billing_state_code && {
        field: 'state',
        message: 'Choose the state.',
      },
    ].filter((v): v is { field: string; message: string } => Boolean(v));
    if (missing.length > 0)
      throw new ApiException(
        400,
        'BILLING_DETAILS_NEEDED',
        'Add your billing details first: they go on the invoice.',
        missing,
      );
    return {
      legalName: row.billing_legal_name!,
      addressLines: [
        row.billing_address_line1,
        row.billing_address_line2,
        [row.billing_city, row.billing_pin_code].filter(Boolean).join(' '),
      ].filter((line): line is string => Boolean(line)),
      stateCode: row.billing_state_code!,
      state: stateName(row.billing_state_code) ?? row.billing_state_code!,
      gstin: row.billing_gstin,
    };
  }

  /** The amounts an invoice for `chargePaise` would carry, without making one. */
  async quote(trx: Trx, tenantId: string, chargePaise: number) {
    const [seller, buyer, subscription] = await Promise.all([
      this.seller(),
      this.buyer(trx, tenantId),
      this.settings.get('subscription'),
    ]);
    return {
      seller,
      buyer,
      rateBps: subscription.gstRateBps,
      sac: subscription.sac,
      tax: gstFor(
        chargePaise,
        subscription.gstRateBps,
        seller.stateCode === buyer.stateCode,
        subscription.pricesIncludeGst,
      ),
    };
  }

  /**
   * Makes an invoice and gives it the next number. The number comes from a
   * counter that is locked while it is read, so two invoices made at the same
   * moment get two numbers, and because it is taken in the same transaction
   * as the invoice a failure leaves no gap.
   */
  async issue(
    trx: Trx,
    invoice: {
      tenantId: string;
      kind: SubscriptionInvoiceKind;
      plan: { id: string; name: string };
      cycle: BillingCycle;
      /** The plan's price for one cycle. */
      pricePaise: number;
      /** What is charged now, before GST (unless prices include it). */
      chargePaise: number;
      period: { start: Date; end: Date };
      description: string;
      dueAt: Date;
      now?: Date;
    },
  ) {
    const now = invoice.now ?? new Date();
    const { seller, buyer, rateBps, sac, tax } = await this.quote(
      trx,
      invoice.tenantId,
      invoice.chargePaise,
    );
    const fy = financialYear(indiaDate(now));
    const sequence = await trx
      .insertInto('subscription_invoice_sequences')
      .values({ fy, last_seq: 1 })
      .onConflict((oc) =>
        oc.column('fy').doUpdateSet({
          last_seq: sql<number>`subscription_invoice_sequences.last_seq + 1`,
        }),
      )
      .returning('last_seq')
      .executeTakeFirstOrThrow();
    return trx
      .insertInto('subscription_invoices')
      .values({
        tenant_id: invoice.tenantId,
        number: platformInvoiceNumber(fy, sequence.last_seq),
        fy,
        seq: sequence.last_seq,
        kind: invoice.kind,
        plan_id: invoice.plan.id,
        plan_name: invoice.plan.name,
        cycle: invoice.cycle,
        period_start: invoice.period.start,
        period_end: invoice.period.end,
        description: invoice.description,
        price_paise: invoice.pricePaise,
        taxable_paise: tax.taxablePaise,
        gst_rate_bps: rateBps,
        cgst_paise: tax.cgstPaise,
        sgst_paise: tax.sgstPaise,
        igst_paise: tax.igstPaise,
        total_paise: tax.totalPaise,
        sac,
        seller: JSON.stringify(seller),
        buyer: JSON.stringify(buyer),
        issued_at: now,
        due_at: invoice.dueAt,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  /** Gives up an unpaid invoice. Its number stays used. */
  async void(trx: Trx, invoiceId: string, reason: string): Promise<void> {
    await trx
      .updateTable('subscription_invoices')
      .set({ status: 'void', voided_at: new Date(), void_reason: reason })
      .where('id', '=', invoiceId)
      .where('status', '=', 'issued')
      .execute();
  }

  /** The invoice as an A4 page for the restaurant's accounts. */
  pdf(invoice: InvoiceRow): Promise<Buffer> {
    const seller = invoice.seller as Party;
    const buyer = invoice.buyer as Party;
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', margin: 40 });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      const INK = '#16191d';
      const MUTED = '#5f6873';
      const RULE = '#d5d9de';
      const left = 40;
      const right = 555;
      const width = right - left;
      const rule = (y: number) =>
        doc
          .moveTo(left, y)
          .lineTo(right, y)
          .lineWidth(0.7)
          .strokeColor(RULE)
          .stroke();
      const label = (text: string, x: number, y: number) =>
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor(MUTED)
          .text(text.toUpperCase(), x, y);

      doc
        .font('Helvetica-Bold')
        .fontSize(18)
        .fillColor(INK)
        .text('Tax invoice', left, 40);
      doc
        .font('Helvetica')
        .fontSize(10)
        .fillColor(MUTED)
        .text(
          invoice.status === 'paid'
            ? `Paid on ${showDate(invoice.paid_at ?? invoice.issued_at)}`
            : invoice.status === 'void'
              ? 'Void: not to be paid'
              : `Due by ${showDate(invoice.due_at)}`,
          left,
          64,
        );
      doc
        .font('Helvetica-Bold')
        .fontSize(11)
        .fillColor(INK)
        .text(invoice.number, left, 40, {
          width,
          align: 'right',
        });
      doc
        .font('Helvetica')
        .fontSize(10)
        .fillColor(MUTED)
        .text(`Date ${showDate(invoice.issued_at)}`, left, 56, {
          width,
          align: 'right',
        });
      rule(88);

      const party = (title: string, who: Party, x: number) => {
        label(title, x, 100);
        doc
          .font('Helvetica-Bold')
          .fontSize(11)
          .fillColor(INK)
          .text(who.legalName, x, 113, { width: 240 });
        doc.font('Helvetica').fontSize(10).fillColor(INK);
        for (const line of who.addressLines)
          doc.text(line, x, doc.y + 1, { width: 240 });
        doc.text(`${who.state} (state code ${who.stateCode})`, x, doc.y + 1, {
          width: 240,
        });
        doc.text(
          who.gstin ? `GSTIN ${who.gstin}` : 'GSTIN not registered',
          x,
          doc.y + 1,
          { width: 240 },
        );
        return doc.y;
      };
      const y =
        Math.max(
          party('From', seller, left),
          party('Billed to', buyer, left + 275),
        ) + 18;
      label(`Place of supply: ${buyer.state}`, left, y);
      rule(y + 16);

      const cols = { what: left, sac: left + 300, amount: right - 110 };
      let rowY = y + 26;
      label('Description', cols.what, rowY);
      label('SAC', cols.sac, rowY);
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor(MUTED)
        .text('AMOUNT', cols.amount, rowY, { width: 110, align: 'right' });
      rowY += 16;
      doc
        .font('Helvetica')
        .fontSize(10)
        .fillColor(INK)
        .text(invoice.description, cols.what, rowY, { width: 285 });
      const after = doc.y;
      doc.text(invoice.sac, cols.sac, rowY);
      doc.text(rupees(invoice.taxable_paise), cols.amount, rowY, {
        width: 110,
        align: 'right',
      });
      doc
        .fontSize(9)
        .fillColor(MUTED)
        .text(
          `${showDate(invoice.period_start)} to ${showDate(invoice.period_end)}`,
          cols.what,
          after + 2,
        );
      rowY = doc.y + 12;
      rule(rowY);

      const rate = invoice.gst_rate_bps / 100;
      const totals: [string, number][] = [
        ['Taxable amount', invoice.taxable_paise],
      ];
      if (invoice.igst_paise > 0)
        totals.push([`IGST ${rate}%`, invoice.igst_paise]);
      else if (invoice.cgst_paise > 0 || invoice.sgst_paise > 0)
        totals.push(
          [`CGST ${rate / 2}%`, invoice.cgst_paise],
          [`SGST ${rate / 2}%`, invoice.sgst_paise],
        );
      rowY += 12;
      for (const [name, paise] of totals) {
        doc
          .font('Helvetica')
          .fontSize(10)
          .fillColor(MUTED)
          .text(name, right - 280, rowY, { width: 160, align: 'right' });
        doc.fillColor(INK).text(rupees(paise), cols.amount, rowY, {
          width: 110,
          align: 'right',
        });
        rowY += 17;
      }
      rule(rowY + 2);
      rowY += 12;
      doc
        .font('Helvetica-Bold')
        .fontSize(12)
        .fillColor(INK)
        .text('Total', right - 280, rowY, { width: 160, align: 'right' });
      doc.text(rupees(invoice.total_paise), cols.amount, rowY, {
        width: 110,
        align: 'right',
      });

      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor(MUTED)
        .text(
          'This is a computer-generated invoice and needs no signature.',
          left,
          780,
          { width, align: 'center' },
        );
      doc.end();
    });
  }
}
