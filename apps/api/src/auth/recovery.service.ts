import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ApiException } from '../common/api-error.js';
import { ENV, type Env } from '../config/env.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import type { AuthTokenPurpose } from '../database/types.js';
import { MailService } from '../mail/mail.service.js';
import {
  emailVerificationEmail,
  passwordChangedEmail,
  passwordResetEmail,
} from '../mail/templates.js';
import type { ClientInfo } from './auth.service.js';
import type { AuthContext } from './auth.types.js';
import { hashPassword, passwordProblem } from './password.js';

export const RESET_VALID_MINUTES = 60;
export const VERIFICATION_VALID_HOURS = 48;
/** At most this many emails of one kind to one account… */
export const MAX_EMAILS_PER_WINDOW = 3;
/** …within this time. */
export const EMAIL_WINDOW_MS = 15 * 60 * 1000;

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

/**
 * Links sent by email: password reset and email verification. Like sign-in,
 * this runs before the tenant is known, so it uses the platform connection.
 */
@Injectable()
export class RecoveryService {
  constructor(
    private readonly platform: PlatformDbService,
    private readonly mail: MailService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * Starts a password reset. It always succeeds from the caller's point of
   * view, whether or not the email is registered, so the reply cannot be
   * used to find out which emails have accounts.
   */
  async requestPasswordReset(email: string, client: ClientInfo): Promise<void> {
    const db = this.platform.db;
    const user = await db
      .selectFrom('users')
      .innerJoin('tenants', 'tenants.id', 'users.tenant_id')
      .select([
        'users.id',
        'users.tenant_id',
        'users.name',
        'users.email',
        'users.status',
        'tenants.status as tenant_status',
      ])
      .where('users.email', '=', email)
      .executeTakeFirst();

    const audit = (reason?: string) =>
      db
        .insertInto('audit_logs')
        .values({
          tenant_id: user?.tenant_id ?? null,
          user_id: user?.id ?? null,
          action: 'auth.password_reset_requested',
          ip: client.ip ?? null,
          user_agent: client.userAgent ?? null,
          metadata: JSON.stringify(
            reason ? { sent: false, reason } : { sent: true },
          ),
        })
        .execute();

    if (!user?.email) {
      await audit('unknown_account');
      return;
    }
    if (user.status !== 'active' || user.tenant_status !== 'active') {
      await audit('account_not_active');
      return;
    }
    if (await this.tooMany(user.id, 'password_reset')) {
      await audit('too_many_requests');
      return;
    }

    const token = await this.issue(
      user.id,
      user.tenant_id,
      'password_reset',
      RESET_VALID_MINUTES * 60_000,
    );
    this.mail.sendLater(
      passwordResetEmail(
        user.email,
        user.name,
        `${this.env.WEB_URL}/reset-password?token=${token}`,
        RESET_VALID_MINUTES,
      ),
    );
    await audit();
  }

  /** Tells the reset page whether its link still works, before the form is shown. */
  async checkResetToken(token: string): Promise<void> {
    await this.findValid(token, 'password_reset');
  }

  /** Sets a new password from a reset link and signs the user out everywhere. */
  async resetPassword(
    token: string,
    newPassword: string,
    client: ClientInfo,
  ): Promise<void> {
    const row = await this.findValid(token, 'password_reset');
    const problem = passwordProblem(newPassword, [row.email, row.mobile]);
    if (problem) {
      throw new ApiException(
        400,
        'VALIDATION_FAILED',
        'Request validation failed',
        [{ field: 'newPassword', message: problem }],
      );
    }
    const passwordHash = await hashPassword(newPassword);

    await this.platform.db.transaction().execute(async (trx) => {
      // Claim the token first: if two requests race, only one gets a row back.
      const claimed = await trx
        .updateTable('auth_tokens')
        .set({ used_at: new Date() })
        .where('id', '=', row.token_id)
        .where('used_at', 'is', null)
        .returning('id')
        .executeTakeFirst();
      if (!claimed) throw invalidLink('RESET_LINK_INVALID');

      await trx
        .updateTable('users')
        .set({
          password_hash: passwordHash,
          must_change_password: false,
          failed_login_count: 0,
          locked_until: null,
          // Receiving the link proves the address belongs to them.
          email_verified_at: row.email_verified_at ?? new Date(),
        })
        .where('id', '=', row.user_id)
        .execute();
      await trx
        .updateTable('sessions')
        .set({ revoked_at: new Date() })
        .where('user_id', '=', row.user_id)
        .where('revoked_at', 'is', null)
        .execute();
      await trx
        .insertInto('audit_logs')
        .values({
          tenant_id: row.tenant_id,
          user_id: row.user_id,
          action: 'auth.password_reset_completed',
          ip: client.ip ?? null,
          user_agent: client.userAgent ?? null,
        })
        .execute();
    });

    if (row.email)
      this.mail.sendLater(passwordChangedEmail(row.email, row.name));
  }

  /** Sends the "confirm your email" link. Called after sign-up and by "send again". */
  async sendVerification(
    userId: string,
    options: { enforceLimit: boolean },
  ): Promise<void> {
    const user = await this.platform.db
      .selectFrom('users')
      .select(['id', 'tenant_id', 'name', 'email', 'email_verified_at'])
      .where('id', '=', userId)
      .executeTakeFirstOrThrow();
    if (!user.email) {
      throw new ApiException(
        409,
        'NO_EMAIL',
        'Your account has no email address.',
      );
    }
    if (user.email_verified_at) {
      throw new ApiException(
        409,
        'ALREADY_VERIFIED',
        'Your email is already confirmed.',
      );
    }
    if (
      options.enforceLimit &&
      (await this.tooMany(user.id, 'email_verification'))
    ) {
      throw new ApiException(
        429,
        'RATE_LIMITED',
        'We already sent several emails. Check your inbox and spam folder, or try again in 15 minutes.',
      );
    }
    const token = await this.issue(
      user.id,
      user.tenant_id,
      'email_verification',
      VERIFICATION_VALID_HOURS * 3_600_000,
    );
    this.mail.sendLater(
      emailVerificationEmail(
        user.email,
        user.name,
        `${this.env.WEB_URL}/verify-email?token=${token}`,
        VERIFICATION_VALID_HOURS,
      ),
    );
  }

  resendVerification(auth: AuthContext): Promise<void> {
    return this.sendVerification(auth.userId, { enforceLimit: true });
  }

  /** Marks the email as confirmed. The link identifies the user; no sign-in is needed. */
  async verifyEmail(token: string, client: ClientInfo): Promise<void> {
    const row = await this.findValid(token, 'email_verification');
    await this.platform.db.transaction().execute(async (trx) => {
      const claimed = await trx
        .updateTable('auth_tokens')
        .set({ used_at: new Date() })
        .where('id', '=', row.token_id)
        .where('used_at', 'is', null)
        .returning('id')
        .executeTakeFirst();
      if (!claimed) throw invalidLink('VERIFICATION_LINK_INVALID');
      await trx
        .updateTable('users')
        .set({ email_verified_at: new Date() })
        .where('id', '=', row.user_id)
        .where('tenant_id', '=', row.tenant_id)
        .execute();
      await trx
        .insertInto('audit_logs')
        .values({
          tenant_id: row.tenant_id,
          user_id: row.user_id,
          action: 'auth.email_verified',
          ip: client.ip ?? null,
          user_agent: client.userAgent ?? null,
        })
        .execute();
    });
  }

  /** Creates a token and cancels older ones of the same kind for that user. */
  private async issue(
    userId: string,
    tenantId: string,
    purpose: AuthTokenPurpose,
    validMs: number,
  ): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.platform.db.transaction().execute(async (trx) => {
      await trx
        .updateTable('auth_tokens')
        .set({ used_at: new Date() })
        .where('user_id', '=', userId)
        .where('purpose', '=', purpose)
        .where('used_at', 'is', null)
        .execute();
      await trx
        .insertInto('auth_tokens')
        .values({
          tenant_id: tenantId,
          user_id: userId,
          purpose,
          token_hash: hashToken(token),
          expires_at: new Date(Date.now() + validMs),
        })
        .execute();
    });
    return token;
  }

  private async tooMany(
    userId: string,
    purpose: AuthTokenPurpose,
  ): Promise<boolean> {
    const { count } = await this.platform.db
      .selectFrom('auth_tokens')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('user_id', '=', userId)
      .where('purpose', '=', purpose)
      .where('created_at', '>', new Date(Date.now() - EMAIL_WINDOW_MS))
      .executeTakeFirstOrThrow();
    return Number(count) >= MAX_EMAILS_PER_WINDOW;
  }

  private async findValid(token: string, purpose: AuthTokenPurpose) {
    const code =
      purpose === 'password_reset'
        ? 'RESET_LINK_INVALID'
        : 'VERIFICATION_LINK_INVALID';
    const row = await this.platform.db
      .selectFrom('auth_tokens')
      .innerJoin('users', 'users.id', 'auth_tokens.user_id')
      .innerJoin('tenants', 'tenants.id', 'auth_tokens.tenant_id')
      .select([
        'auth_tokens.id as token_id',
        'auth_tokens.expires_at',
        'auth_tokens.used_at',
        'users.id as user_id',
        'users.tenant_id',
        'users.name',
        'users.email',
        'users.mobile',
        'users.status',
        'users.email_verified_at',
        'tenants.status as tenant_status',
      ])
      .where('auth_tokens.token_hash', '=', hashToken(token))
      .where('auth_tokens.purpose', '=', purpose)
      .executeTakeFirst();
    if (
      !row ||
      row.used_at ||
      row.expires_at.getTime() <= Date.now() ||
      row.status !== 'active' ||
      row.tenant_status !== 'active'
    ) {
      throw invalidLink(code);
    }
    return row;
  }
}

function invalidLink(
  code: 'RESET_LINK_INVALID' | 'VERIFICATION_LINK_INVALID',
): ApiException {
  return new ApiException(
    400,
    code,
    code === 'RESET_LINK_INVALID'
      ? 'This reset link has expired or was already used. Request a new one.'
      : 'This confirmation link has expired or was already used. Sign in and send a new one.',
  );
}
