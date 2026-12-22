import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationShutdown,
} from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { reportError } from '../common/error-reporter.js';
import { ENV, type Env } from '../config/env.js';

export interface Email {
  to: string;
  subject: string;
  /** Plain-text body. Every email has one; many phones show it in previews. */
  text: string;
  html: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
}

/**
 * Sends email through SMTP, which every email provider supports, so changing
 * provider is a change to SMTP_URL only.
 *
 * Without SMTP_URL nothing is sent: emails are kept in `outbox` instead.
 * Tests and CI run that way and read the outbox.
 */
@Injectable()
export class MailService implements OnApplicationShutdown {
  private readonly logger = new Logger('Mail');
  private readonly transporter?: Transporter;
  /** The most recent emails when no SMTP server is configured. */
  readonly outbox: Email[] = [];

  constructor(@Inject(ENV) private readonly env: Env) {
    if (env.SMTP_URL)
      this.transporter = nodemailer.createTransport(env.SMTP_URL);
  }

  /**
   * Queues an email and returns at once. A slow or failing mail server must
   * not slow down or break sign-up, and the time a reply takes must not
   * reveal whether an email was sent.
   */
  sendLater(email: Email): void {
    void this.send(email).catch((error: unknown) => {
      this.logger.error(
        { message: 'Email could not be sent', subject: email.subject },
        error instanceof Error ? error.stack : String(error),
      );
      reportError(error, {});
    });
  }

  async send(email: Email): Promise<void> {
    if (!this.transporter) {
      this.outbox.push(email);
      if (this.outbox.length > 50) this.outbox.shift();
      this.logger.debug({
        message: 'Email kept in outbox (SMTP_URL is not set)',
        subject: email.subject,
      });
      return;
    }
    await this.transporter.sendMail({ from: this.env.MAIL_FROM, ...email });
    // The address is personal data; the subject is enough to follow what happened.
    this.logger.log({ message: 'Email sent', subject: email.subject });
  }

  onApplicationShutdown(): void {
    this.transporter?.close();
  }
}
