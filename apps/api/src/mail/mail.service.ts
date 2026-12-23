import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationShutdown,
  Optional,
} from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { reportError } from '../common/error-reporter.js';
import { ENV, type Env } from '../config/env.js';
import { MonitoringService } from '../platform/monitoring.service.js';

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

  constructor(
    @Inject(ENV) private readonly env: Env,
    // Absent in tests that put the app together without the platform area.
    @Optional() private readonly monitoring?: MonitoringService,
  ) {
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
    const started = Date.now();
    try {
      await this.transporter.sendMail({ from: this.env.MAIL_FROM, ...email });
    } catch (error) {
      // Shown on the platform's integration health screen.
      await this.monitoring?.integration('email', false, {
        error,
        durationMs: Date.now() - started,
      });
      throw error;
    }
    await this.monitoring?.integration('email', true, {
      durationMs: Date.now() - started,
    });
    // The address is personal data; the subject is enough to follow what happened.
    this.logger.log({ message: 'Email sent', subject: email.subject });
  }

  onApplicationShutdown(): void {
    this.transporter?.close();
  }
}
