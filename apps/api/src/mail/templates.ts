import type { Email } from './mail.service.js';

const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );

interface Layout {
  heading: string;
  paragraphs: string[];
  button?: { label: string; url: string };
  footnote?: string;
}

function render({
  heading,
  paragraphs,
  button,
  footnote,
}: Layout): Pick<Email, 'text' | 'html'> {
  const text = [
    heading,
    '',
    ...paragraphs,
    ...(button ? ['', `${button.label}: ${button.url}`] : []),
    ...(footnote ? ['', footnote] : []),
    '',
    'RMS',
  ].join('\n');

  const html = `<!doctype html>
<html lang="en"><body style="margin:0;padding:24px;background:#f6f7f9;font-family:Arial,Helvetica,sans-serif;color:#16191d">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #e3e6ea;border-radius:12px">
<tr><td style="background:#142d4e;border-radius:12px 12px 0 0;padding:16px 24px;color:#ffffff;font-size:18px;font-weight:bold">RMS</td></tr>
<tr><td style="padding:24px">
<h1 style="margin:0 0 12px;font-size:20px">${escape(heading)}</h1>
${paragraphs.map((p) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.5">${escape(p)}</p>`).join('\n')}
${
  button
    ? `<p style="margin:20px 0"><a href="${escape(button.url)}" style="display:inline-block;background:#0e7c78;color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;padding:12px 20px;border-radius:8px">${escape(button.label)}</a></p>
<p style="margin:0 0 12px;font-size:13px;line-height:1.5;color:#5f6873">If the button does not work, copy this address into your browser:<br><span style="word-break:break-all">${escape(button.url)}</span></p>`
    : ''
}
${footnote ? `<p style="margin:16px 0 0;font-size:13px;line-height:1.5;color:#5f6873">${escape(footnote)}</p>` : ''}
</td></tr></table>
</td></tr></table>
</body></html>`;
  return { text, html };
}

export function passwordResetEmail(
  to: string,
  name: string,
  url: string,
  validMinutes: number,
): Email {
  return {
    to,
    subject: 'Reset your RMS password',
    ...render({
      heading: 'Reset your password',
      paragraphs: [
        `Hello ${name},`,
        `We received a request to reset your password. This link works once and for ${validMinutes} minutes.`,
      ],
      button: { label: 'Choose a new password', url },
      footnote:
        'If you did not ask for this, ignore this email. Your password stays the same.',
    }),
  };
}

export function passwordChangedEmail(to: string, name: string): Email {
  return {
    to,
    subject: 'Your RMS password was changed',
    ...render({
      heading: 'Your password was changed',
      paragraphs: [
        `Hello ${name},`,
        'The password of your RMS account was just changed, and you were signed out on all devices.',
      ],
      footnote:
        'If this was not you, reset your password now from the sign-in page and tell your restaurant owner.',
    }),
  };
}

export function emailVerificationEmail(
  to: string,
  name: string,
  url: string,
  validHours: number,
): Email {
  return {
    to,
    subject: 'Confirm your email for RMS',
    ...render({
      heading: 'Confirm your email',
      paragraphs: [
        `Hello ${name},`,
        `Confirm that this email address is yours. This link works once and for ${validHours} hours.`,
      ],
      button: { label: 'Confirm email', url },
      footnote: 'If you did not create an RMS account, ignore this email.',
    }),
  };
}

export function purchaseOrderEmail(
  to: string,
  order: {
    number: string;
    buyer: string;
    outlet: string;
    supplier: string;
    total: string;
    expectedOn: string | null;
    sender: string | null;
  },
  pdf: Buffer,
): Email {
  return {
    to,
    subject: `Purchase order ${order.number} from ${order.buyer}`,
    ...render({
      heading: `Purchase order ${order.number}`,
      paragraphs: [
        `Hello ${order.supplier},`,
        `Please find attached purchase order ${order.number} from ${order.buyer} (${order.outlet}), for a total of ${order.total}.`,
        ...(order.expectedOn
          ? [`We would like the delivery by ${order.expectedOn}.`]
          : []),
        'Please quote the order number on your invoice.',
      ],
      footnote: order.sender
        ? `Sent by ${order.sender}. Reply to the restaurant directly with any question about this order.`
        : undefined,
    }),
    attachments: [
      {
        filename: `${order.number.replace(/[^A-Za-z0-9-]+/g, '-')}.pdf`,
        content: pdf,
        contentType: 'application/pdf',
      },
    ],
  };
}

/** A plain message: a heading, some paragraphs and an optional button. */
export function noticeEmail(
  to: string,
  message: {
    subject: string;
    heading: string;
    paragraphs: string[];
    button?: { label: string; url: string };
    footnote?: string;
  },
): Email {
  const { subject, ...layout } = message;
  return { to, subject, ...render(layout) };
}
