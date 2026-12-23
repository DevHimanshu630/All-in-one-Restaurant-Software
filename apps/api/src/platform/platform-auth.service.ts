import { createHash, randomBytes, randomInt } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ApiException } from '../common/api-error.js';
import {
  DUMMY_HASH,
  hashPassword,
  passwordProblem,
  verifyPassword,
} from '../auth/password.js';
import { LOCK_MS, MAX_FAILED_LOGINS } from '../auth/auth.types.js';
import { ENV, type Env } from '../config/env.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import { type Email, MailService } from '../mail/mail.service.js';
import { noticeEmail } from '../mail/templates.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { PLATFORM_ROLE_PERMISSIONS } from './platform.permissions.js';
import type {
  PlatformLoginInput,
  PlatformMe,
  PlatformVerifyInput,
  SetPasswordInput,
} from './platform.schemas.js';
import {
  LOGIN_CODE_ATTEMPTS,
  LOGIN_CODE_MS,
  PLATFORM_IDLE_MS,
  PLATFORM_MAX_MS,
  type PlatformAuth,
  SET_PASSWORD_MS,
} from './platform.types.js';

const TOUCH_AFTER_MS = 5 * 60 * 1000;
const hash = (value: string) =>
  createHash('sha256').update(value).digest('hex');

export interface PlatformSignedIn {
  token: string;
  expiresAt: Date;
  user: PlatformMe;
}

/**
 * Sign-in for the platform team. Always two steps: the password, then a
 * six-digit code sent to the person's email. Platform accounts can see every
 * restaurant, so a stolen password alone must not be enough.
 */
@Injectable()
export class PlatformAuthService {
  constructor(
    private readonly platform: PlatformDbService,
    private readonly audit: PlatformAuditService,
    private readonly mail: MailService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private readonly logger = new Logger('PlatformAuth');

  /**
   * Sends an email that carries a one-time secret (a sign-in code or a
   * password link). A server with no mail server cannot deliver it:
   * - in production that is refused outright, because the only other place
   *   for the secret would be a log;
   * - on a developer's machine or a team server the secret is written to the
   *   API's log instead, so the area can be used before email is set up.
   */
  deliver(email: Email, secret: string): void {
    if (!this.env.SMTP_URL && this.env.NODE_ENV === 'production')
      throw new ApiException(
        503,
        'MAIL_NOT_SET_UP',
        'Email is not set up on this server, so the platform area cannot be used yet.',
      );
    this.mail.sendLater(email);
    if (!this.env.SMTP_URL && this.env.NODE_ENV !== 'test')
      this.logger.warn(
        `No mail server is set. For ${email.to}: ${secret} (shown here only because this is not production)`,
      );
  }

  /** Step one. Unknown email and wrong password give the same answer. */
  async login(input: PlatformLoginInput): Promise<{ challengeId: string }> {
    const db = this.platform.db;
    const invalid = () =>
      new ApiException(
        401,
        'INVALID_CREDENTIALS',
        'The email or password is incorrect.',
      );
    const user = await db
      .selectFrom('platform_users')
      .selectAll()
      .where('email', '=', input.email)
      .executeTakeFirst();
    const failed = (reason: string) =>
      this.audit.record(db, {
        actor: user ? { userId: user.id, name: user.name } : null,
        action: 'auth.sign_in_failed',
        note: reason,
      });

    if (!user?.password_hash) {
      await verifyPassword(input.password, DUMMY_HASH);
      await failed(user ? 'Invitation not accepted yet' : 'Unknown email');
      throw invalid();
    }
    if (user.locked_until && user.locked_until > new Date()) {
      await failed('Locked after too many wrong passwords');
      throw new ApiException(
        429,
        'ACCOUNT_LOCKED',
        'Too many wrong attempts. Wait 15 minutes and try again.',
      );
    }
    if (!(await verifyPassword(input.password, user.password_hash))) {
      const count = user.failed_login_count + 1;
      const lock = count >= MAX_FAILED_LOGINS;
      await db
        .updateTable('platform_users')
        .set({
          failed_login_count: lock ? 0 : count,
          locked_until: lock ? new Date(Date.now() + LOCK_MS) : null,
        })
        .where('id', '=', user.id)
        .execute();
      await failed(lock ? 'Wrong password; account locked' : 'Wrong password');
      throw invalid();
    }
    // Only someone who knows the password is told the account is switched off.
    if (user.status !== 'active') {
      await failed('Account deactivated');
      throw new ApiException(
        403,
        'ACCOUNT_DISABLED',
        'This account is not active. Ask a platform owner.',
      );
    }

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const challenge = await db.transaction().execute(async (trx) => {
      // A new code replaces any earlier one.
      await trx
        .updateTable('platform_auth_tokens')
        .set({ used_at: new Date() })
        .where('user_id', '=', user.id)
        .where('purpose', '=', 'login_code')
        .where('used_at', 'is', null)
        .execute();
      const row = await trx
        .insertInto('platform_auth_tokens')
        .values({
          user_id: user.id,
          purpose: 'login_code',
          token_hash: '',
          expires_at: new Date(Date.now() + LOGIN_CODE_MS),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await trx
        .updateTable('platform_auth_tokens')
        .set({ token_hash: hash(`${row.id}:${code}`) })
        .where('id', '=', row.id)
        .execute();
      return row;
    });
    this.deliver(
      noticeEmail(user.email, {
        subject: `${code} is your RMS Platform sign-in code`,
        heading: 'Your sign-in code',
        paragraphs: [
          `Hello ${user.name},`,
          `Enter this code to finish signing in: ${code}`,
          `It works once and for ${LOGIN_CODE_MS / 60_000} minutes.`,
        ],
        footnote:
          'If you did not try to sign in, someone knows your password. Change it and tell a platform owner.',
      }),
      `sign-in code ${code}`,
    );
    return { challengeId: challenge.id };
  }

  /** Step two: the code from the email. */
  async verify(
    input: PlatformVerifyInput,
    client: { ip?: string; userAgent?: string },
  ): Promise<PlatformSignedIn> {
    const db = this.platform.db;
    const expired = () =>
      new ApiException(
        401,
        'CODE_EXPIRED',
        'This code no longer works. Sign in again to get a new one.',
      );
    const row = await db
      .selectFrom('platform_auth_tokens')
      .innerJoin(
        'platform_users',
        'platform_users.id',
        'platform_auth_tokens.user_id',
      )
      .select([
        'platform_auth_tokens.id',
        'platform_auth_tokens.token_hash',
        'platform_auth_tokens.attempts',
        'platform_auth_tokens.expires_at',
        'platform_auth_tokens.used_at',
        'platform_users.id as user_id',
        'platform_users.name',
        'platform_users.email',
        'platform_users.role',
        'platform_users.status',
      ])
      .where('platform_auth_tokens.id', '=', input.challengeId)
      .where('platform_auth_tokens.purpose', '=', 'login_code')
      .executeTakeFirst();
    if (
      !row ||
      row.used_at ||
      row.expires_at <= new Date() ||
      row.status !== 'active'
    )
      throw expired();

    if (row.token_hash !== hash(`${row.id}:${input.code}`)) {
      const attempts = row.attempts + 1;
      const spent = attempts >= LOGIN_CODE_ATTEMPTS;
      await db
        .updateTable('platform_auth_tokens')
        .set({ attempts, ...(spent ? { used_at: new Date() } : {}) })
        .where('id', '=', row.id)
        .execute();
      await this.audit.record(db, {
        actor: { userId: row.user_id, name: row.name },
        action: 'auth.sign_in_failed',
        note: spent ? 'Wrong code; code cancelled' : 'Wrong code',
      });
      if (spent) throw expired();
      throw new ApiException(401, 'WRONG_CODE', 'That code is not right.');
    }

    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + PLATFORM_MAX_MS);
    await db.transaction().execute(async (trx) => {
      // The code is spent only if nobody spent it a moment ago.
      const spent = await trx
        .updateTable('platform_auth_tokens')
        .set({ used_at: new Date() })
        .where('id', '=', row.id)
        .where('used_at', 'is', null)
        .returning('id')
        .executeTakeFirst();
      if (!spent) throw expired();
      await trx
        .insertInto('platform_sessions')
        .values({
          user_id: row.user_id,
          token_hash: hash(token),
          ip: client.ip ?? null,
          user_agent: client.userAgent ?? null,
          expires_at: expiresAt,
        })
        .execute();
      await trx
        .updateTable('platform_users')
        .set({
          failed_login_count: 0,
          locked_until: null,
          last_login_at: new Date(),
        })
        .where('id', '=', row.user_id)
        .execute();
      await this.audit.record(trx, {
        actor: { userId: row.user_id, name: row.name },
        action: 'auth.signed_in',
      });
    });
    return {
      token,
      expiresAt,
      user: {
        id: row.user_id,
        name: row.name,
        email: row.email,
        role: row.role,
        permissions: [...PLATFORM_ROLE_PERMISSIONS[row.role]],
      },
    };
  }

  /** Who the cookie belongs to, or nothing when it is no longer good. */
  async resolveSession(token: string): Promise<PlatformAuth | undefined> {
    const db = this.platform.db;
    const row = await db
      .selectFrom('platform_sessions')
      .innerJoin(
        'platform_users',
        'platform_users.id',
        'platform_sessions.user_id',
      )
      .select([
        'platform_sessions.id',
        'platform_sessions.last_seen_at',
        'platform_sessions.expires_at',
        'platform_sessions.revoked_at',
        'platform_users.id as user_id',
        'platform_users.name',
        'platform_users.email',
        'platform_users.role',
        'platform_users.status',
      ])
      .where('platform_sessions.token_hash', '=', hash(token))
      .executeTakeFirst();
    if (!row || row.revoked_at || row.status !== 'active') return undefined;
    const now = Date.now();
    if (row.expires_at.getTime() <= now) return undefined;
    if (now - row.last_seen_at.getTime() > PLATFORM_IDLE_MS) return undefined;
    if (now - row.last_seen_at.getTime() > TOUCH_AFTER_MS) {
      await db
        .updateTable('platform_sessions')
        .set({ last_seen_at: new Date(now) })
        .where('id', '=', row.id)
        .execute();
    }
    return {
      userId: row.user_id,
      sessionId: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
      permissions: PLATFORM_ROLE_PERMISSIONS[row.role],
    };
  }

  async logout(auth: PlatformAuth): Promise<void> {
    await this.platform.db
      .updateTable('platform_sessions')
      .set({ revoked_at: new Date() })
      .where('id', '=', auth.sessionId)
      .execute();
    await this.audit.record(this.platform.db, {
      actor: auth,
      action: 'auth.signed_out',
    });
  }

  me(auth: PlatformAuth): PlatformMe {
    return {
      id: auth.userId,
      name: auth.name,
      email: auth.email,
      role: auth.role,
      permissions: [...auth.permissions],
    };
  }

  /** Makes the one-time link with which a person chooses their password. */
  async passwordLink(userId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.platform.db.transaction().execute(async (trx) => {
      await trx
        .updateTable('platform_auth_tokens')
        .set({ used_at: new Date() })
        .where('user_id', '=', userId)
        .where('purpose', '=', 'set_password')
        .where('used_at', 'is', null)
        .execute();
      await trx
        .insertInto('platform_auth_tokens')
        .values({
          user_id: userId,
          purpose: 'set_password',
          token_hash: hash(token),
          expires_at: new Date(Date.now() + SET_PASSWORD_MS),
        })
        .execute();
    });
    return `${this.env.WEB_URL}/platform/set-password?token=${token}`;
  }

  private async linkOwner(token: string) {
    const row = await this.platform.db
      .selectFrom('platform_auth_tokens')
      .innerJoin(
        'platform_users',
        'platform_users.id',
        'platform_auth_tokens.user_id',
      )
      .select([
        'platform_auth_tokens.id',
        'platform_users.id as user_id',
        'platform_users.name',
        'platform_users.email',
        'platform_users.status',
      ])
      .where('platform_auth_tokens.token_hash', '=', hash(token))
      .where('platform_auth_tokens.purpose', '=', 'set_password')
      .where('platform_auth_tokens.used_at', 'is', null)
      .where('platform_auth_tokens.expires_at', '>', new Date())
      .executeTakeFirst();
    if (!row || row.status === 'deactivated')
      throw new ApiException(
        400,
        'LINK_EXPIRED',
        'This link no longer works. Ask a platform owner for a new one.',
      );
    return row;
  }

  /** Tells the set-password page whose link it is, before they type anything. */
  async checkLink(token: string): Promise<{ name: string; email: string }> {
    const row = await this.linkOwner(token);
    return { name: row.name, email: row.email };
  }

  /** Accepts an invitation or a reset: stores the password and signs out every device. */
  async setPassword(input: SetPasswordInput): Promise<void> {
    const row = await this.linkOwner(input.token);
    const problem = passwordProblem(input.password, [row.email]);
    if (problem)
      throw new ApiException(400, 'VALIDATION_FAILED', problem, [
        { field: 'password', message: problem },
      ]);
    const passwordHash = await hashPassword(input.password);
    await this.platform.db.transaction().execute(async (trx) => {
      const spent = await trx
        .updateTable('platform_auth_tokens')
        .set({ used_at: new Date() })
        .where('id', '=', row.id)
        .where('used_at', 'is', null)
        .returning('id')
        .executeTakeFirst();
      if (!spent)
        throw new ApiException(
          400,
          'LINK_EXPIRED',
          'This link no longer works.',
        );
      await trx
        .updateTable('platform_users')
        .set({
          password_hash: passwordHash,
          status: 'active',
          failed_login_count: 0,
          locked_until: null,
        })
        .where('id', '=', row.user_id)
        .execute();
      await trx
        .updateTable('platform_sessions')
        .set({ revoked_at: new Date() })
        .where('user_id', '=', row.user_id)
        .where('revoked_at', 'is', null)
        .execute();
      await this.audit.record(trx, {
        actor: { userId: row.user_id, name: row.name },
        action:
          row.status === 'invited'
            ? 'team.invitation_accepted'
            : 'auth.password_chosen',
      });
    });
  }
}
