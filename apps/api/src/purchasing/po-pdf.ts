import PDFDocument from 'pdfkit';

export interface PdfOrder {
  number: string;
  date: string;
  expectedOn: string | null;
  status: string;
  buyer: {
    name: string;
    outlet: string;
    addressLines: string[];
    gstin: string | null;
    phone: string | null;
  };
  supplier: {
    name: string;
    addressLines: string[];
    gstin: string | null;
    contact: string | null;
    phone: string | null;
  };
  lines: {
    name: string;
    quantity: string;
    unit: string;
    pricePaise: number;
    gstRate: number;
    amountPaise: number;
  }[];
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  note: string | null;
  approvedBy: string | null;
}

/** Rupees as they are written in India: Rs 1,23,456.50. */
export function rupees(paise: number): string {
  const [whole, fraction] = (Math.abs(paise) / 100).toFixed(2).split('.');
  const last = whole.slice(-3);
  const rest = whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${paise < 0 ? '-' : ''}Rs ${rest ? `${rest},` : ''}${last}.${fraction}`;
}

const INK = '#16191d';
const MUTED = '#5f6873';
const RULE = '#d5d9de';

/** The purchase order as an A4 page a supplier can read and file. */
export function purchaseOrderPdf(order: PdfOrder): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = 40;
    const right = 555;
    const width = right - left;

    doc.fillColor(INK).font('Helvetica-Bold').fontSize(18);
    doc.text('PURCHASE ORDER', left, 40);
    doc.font('Helvetica').fontSize(10).fillColor(MUTED);
    doc.text(`No. ${order.number}`, left, 40, { width, align: 'right' });
    doc.text(`Date: ${order.date}`, left, 54, { width, align: 'right' });
    if (order.expectedOn) {
      doc.text(`Deliver by: ${order.expectedOn}`, left, 68, {
        width,
        align: 'right',
      });
    }
    doc.moveTo(left, 90).lineTo(right, 90).strokeColor(RULE).stroke();

    const party = (
      heading: string,
      x: number,
      name: string,
      rows: (string | null)[],
    ) => {
      doc.font('Helvetica').fontSize(8).fillColor(MUTED);
      doc.text(heading.toUpperCase(), x, 102, { width: 245 });
      doc.font('Helvetica-Bold').fontSize(11).fillColor(INK);
      doc.text(name, x, 114, { width: 245 });
      doc.font('Helvetica').fontSize(9).fillColor(INK);
      for (const row of rows) if (row) doc.text(row, { width: 245 });
      return doc.y;
    };
    const a = party('From', left, order.buyer.name, [
      order.buyer.outlet,
      ...order.buyer.addressLines,
      order.buyer.gstin ? `GSTIN: ${order.buyer.gstin}` : null,
      order.buyer.phone ? `Phone: ${order.buyer.phone}` : null,
    ]);
    const b = party('To', left + 270, order.supplier.name, [
      ...order.supplier.addressLines,
      order.supplier.gstin ? `GSTIN: ${order.supplier.gstin}` : 'Unregistered',
      order.supplier.contact ? `Attn: ${order.supplier.contact}` : null,
      order.supplier.phone ? `Phone: ${order.supplier.phone}` : null,
    ]);

    const columns = [
      { label: '#', x: left, width: 20, align: 'left' as const },
      { label: 'Item', x: left + 22, width: 208, align: 'left' as const },
      { label: 'Qty', x: left + 232, width: 60, align: 'right' as const },
      { label: 'Unit', x: left + 298, width: 42, align: 'left' as const },
      { label: 'Rate', x: left + 340, width: 68, align: 'right' as const },
      { label: 'GST', x: left + 410, width: 32, align: 'right' as const },
      { label: 'Amount', x: left + 444, width: 71, align: 'right' as const },
    ];
    let y = Math.max(a, b) + 18;
    const header = () => {
      doc.rect(left, y, width, 18).fill('#f1f3f5');
      doc.font('Helvetica-Bold').fontSize(8).fillColor(MUTED);
      for (const column of columns) {
        doc.text(column.label.toUpperCase(), column.x + 4, y + 6, {
          width: column.width - 4,
          align: column.align,
        });
      }
      y += 22;
    };
    header();
    doc.font('Helvetica').fontSize(9).fillColor(INK);
    order.lines.forEach((line, index) => {
      const height =
        Math.max(
          doc.heightOfString(line.name, { width: columns[1].width - 4 }),
          11,
        ) + 7;
      if (y + height > 760) {
        doc.addPage();
        y = 40;
        header();
        doc.font('Helvetica').fontSize(9).fillColor(INK);
      }
      const cells = [
        String(index + 1),
        line.name,
        line.quantity,
        line.unit,
        rupees(line.pricePaise).slice(3),
        `${line.gstRate}%`,
        rupees(line.amountPaise).slice(3),
      ];
      cells.forEach((cell, i) => {
        doc.text(cell, columns[i].x + 4, y, {
          width: columns[i].width - 4,
          align: columns[i].align,
        });
      });
      y += height;
      doc
        .moveTo(left, y - 4)
        .lineTo(right, y - 4)
        .strokeColor(RULE)
        .lineWidth(0.5)
        .stroke();
    });

    if (y > 690) {
      doc.addPage();
      y = 40;
    }
    y += 6;
    const total = (label: string, value: string, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 9);
      doc.fillColor(bold ? INK : MUTED).text(label, left + 330, y, {
        width: 100,
      });
      doc.fillColor(INK).text(value, left + 430, y, {
        width: 85,
        align: 'right',
      });
      y += bold ? 18 : 14;
    };
    total('Taxable amount', rupees(order.subtotalPaise));
    total('GST', rupees(order.taxPaise));
    total('Total', rupees(order.totalPaise), true);

    if (order.note) {
      y += 6;
      doc.font('Helvetica').fontSize(8).fillColor(MUTED);
      doc.text('NOTE', left, y);
      doc
        .fontSize(9)
        .fillColor(INK)
        .text(order.note, left, y + 11, { width });
      y = doc.y + 6;
    }
    doc.font('Helvetica').fontSize(8).fillColor(MUTED);
    doc.text(
      [
        'Prices are before GST. Please quote the order number on your invoice.',
        order.approvedBy ? `Approved by ${order.approvedBy}.` : null,
      ]
        .filter(Boolean)
        .join(' '),
      left,
      Math.max(y + 10, 770),
      { width },
    );
    doc.end();
  });
}
