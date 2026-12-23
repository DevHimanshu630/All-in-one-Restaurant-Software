import { createHash, randomBytes } from 'node:crypto';
import { Injectable, Optional } from '@nestjs/common';
import { ApiException } from '../common/api-error.js';
import { PlatformDbService } from '../database/platform-db.service.js';
import type {
  ChangePasswordInput,
  LoginInput,
  SessionUser,
  SignupInput,
} from './auth.schemas.js';
import {
  type AuthContext,
  LOCK_MS,
  MAX_FAILED_LOGINS,
  SESSION_IDLE_MS,
  SESSION_MAX_MS,
} from './auth.types.js';
import { parseIdentifier } from './identifiers.js';
import {
  DUMMY_HASH,
  hashPassword,
  passwordProblem,
  verifyPassword,
} from './password.js';
import type { UserRole } from '../database/types.js';
import { effectivePermissions, permissionsFor } from './permissions.js';
import { PlatformSettingsService } from '../platform/platform-settings.service.js';
import { startSubscription } from '../subscriptions/start-subscription.js';

export interface ClientInfo {
  ip?: string;
  userAgent?: string;
}

export interface SignedIn {
  /** The secret session token. Sent to the browser once, in a cookie. */
  token: string;
  expiresAt: Date;
  session: SessionUser;
}

const TOUCH_AFTER_MS = 5 * 60 * 1000;

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return `${base || 'restaurant'}-${randomBytes(3).toString('hex')}`;
}

function isUniqueViolation(error: unknown, constraint: string): boolean {
  const e = error as { code?: string; constraint?: string };
  return e.code === '23505' && e.constraint === constraint;
}

/**
 * Sign-up, sign-in and sessions. This service works before the tenant is
 * known (it is what finds out the tenant), so it uses the platform database
 * connection. Everything after sign-in runs through the tenant connection.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly platform: PlatformDbService,
    @Optional() private readonly settings?: PlatformSettingsService,
  ) {}

  /** Creates a restaurant (tenant) and its owner in one transaction, and signs the owner in. */
  async signup(input: SignupInput, client: ClientInfo): Promise<SignedIn> {
    const problem = passwordProblem(input.password, [
      input.email,
      input.mobile,
    ]);
    if (problem) {
      throw new ApiException(
        400,
        'VALIDATION_FAILED',
        'Request validation failed',
        [{ field: 'password', message: problem }],
      );
    }
    const passwordHash = await hashPassword(input.password);
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + SESSION_MAX_MS);

    const subscription = await this.settings?.get('subscription');

    try {
      const session = await this.platform.db
        .transaction()
        .execute(async (trx) => {
          const tenant = await trx
            .insertInto('tenants')
            .values({
              name: input.restaurantName,
              slug: slugify(input.restaurantName),
            })
            .returning(['id', 'name'])
            .executeTakeFirstOrThrow();
          // The free trial (or, with no trial, the wait for a first payment).
          if (subscription)
            await startSubscription(trx, tenant.id, subscription);
          // Every restaurant starts with one outlet, so an owner with a single
          // location never has to set one up.
          const outlet = await trx
            .insertInto('outlets')
            .values({
              tenant_id: tenant.id,
              name: input.restaurantName,
              code: 'MAIN',
            })
            .returning(['id', 'name', 'code'])
            .executeTakeFirstOrThrow();
          // The GST rates most restaurants start with; the owner can change them.
          await trx
            .insertInto('tax_rates')
            .values([
              {
                tenant_id: tenant.id,
                name: 'GST 5%',
                rate_bps: 500,
                is_default: true,
              },
              { tenant_id: tenant.id, name: 'GST 18%', rate_bps: 1800 },
              { tenant_id: tenant.id, name: 'No GST', rate_bps: 0 },
            ])
            .execute();
          const user = await trx
            .insertInto('users')
            .values({
              tenant_id: tenant.id,
              name: input.name,
              email: input.email,
              mobile: input.mobile ?? null,
              password_hash: passwordHash,
              role: 'owner',
              last_login_at: new Date(),
            })
            .returning(['id', 'name', 'email', 'mobile', 'role'])
            .executeTakeFirstOrThrow();
          await trx
            .insertInto('sessions')
            .values({
              tenant_id: tenant.id,
              user_id: user.id,
              token_hash: hashToken(token),
              ip: client.ip ?? null,
              user_agent: client.userAgent ?? null,
              expires_at: expiresAt,
            })
            .execute();
          await trx
            .insertInto('audit_logs')
            .values(
              ['tenant.created', 'user.registered', 'auth.login'].map(
                (action) => ({
                  tenant_id: tenant.id,
                  user_id: user.id,
                  action,
                  ip: client.ip ?? null,
                  user_agent: client.userAgent ?? null,
                }),
              ),
            )
            .execute();
          return {
            user,
            tenant,
            permissions: [...permissionsFor(user.role)],
            outlets: [outlet],
            sharedMenuEditor: true,
            onboardingComplete: false,
            mustChangePassword: false,
            emailVerified: false,
          };
        });
      return { token, expiresAt, session };
    } catch (error) {
      if (isUniqueViolation(error, 'users_email_key')) {
        throw new ApiException(
          409,
          'EMAIL_TAKEN',
          'This email is already registered.',
          [
            {
              field: 'email',
              message: 'This email is already registered. Sign in instead.',
            },
          ],
        );
      }
      if (isUniqueViolation(error, 'users_mobile_key')) {
        throw new ApiException(
          409,
          'MOBILE_TAKEN',
          'This mobile number is already registered.',
          [
            {
              field: 'mobile',
              message:
                'This mobile number is already registered. Sign in instead.',
            },
          ],
        );
      }
      throw error;
    }
  }

  /**
   * Checks an email or mobile number and password. Unknown account and wrong
   * password give the same answer and take the same time, so the reply never
   * reveals whether an account exists.
   */
  async login(input: LoginInput, client: ClientInfo): Promise<SignedIn> {
    const db = this.platform.db;
    const invalid = () =>
      new ApiException(
        401,
        'INVALID_CREDENTIALS',
        'The email, mobile number or password is incorrect.',
      );

    const identifier = parseIdentifier(input.identifier);
    const user = identifier
      ? await db
          .selectFrom('users')
          .innerJoin('tenants', 'tenants.id', 'users.tenant_id')
          .select([
            'users.id',
            'users.tenant_id',
            'users.name',
            'users.email',
            'users.mobile',
            'users.role',
            'users.status',
            'users.password_hash',
            'users.failed_login_count',
            'users.locked_until',
            'users.must_change_password',
            'users.email_verified_at',
            'tenants.name as tenant_name',
            'tenants.onboarding_completed_at',
            'tenants.status as tenant_status',
          ])
          .where((eb) =>
            'email' in identifier
              ? eb('users.email', '=', identifier.email)
              : eb('users.mobile', '=', identifier.mobile),
          )
          .executeTakeFirst()
      : undefined;

    const audit = (action: string, reason?: string) =>
      db
        .insertInto('audit_logs')
        .values({
          tenant_id: user?.tenant_id ?? null,
          user_id: user?.id ?? null,
          action,
          ip: client.ip ?? null,
          user_agent: client.userAgent ?? null,
          metadata: JSON.stringify(reason ? { reason } : {}),
        })
        .execute();

    if (!user) {
      await verifyPassword(input.password, DUMMY_HASH);
      await audit('auth.login_failed', 'unknown_account');
      throw invalid();
    }

    if (user.locked_until && user.locked_until > new Date()) {
      await audit('auth.login_failed', 'locked');
      throw new ApiException(
        429,
        'ACCOUNT_LOCKED',
        'Too many wrong attempts. Wait 15 minutes and try again, or reset your password.',
      );
    }

    if (!(await verifyPassword(input.password, user.password_hash))) {
      const count = user.failed_login_count + 1;
      const lock = count >= MAX_FAILED_LOGINS;
      await db
        .updateTable('users')
        .set({
          failed_login_count: lock ? 0 : count,
          locked_until: lock ? new Date(Date.now() + LOCK_MS) : null,
        })
        .where('id', '=', user.id)
        .execute();
      await audit(
        'auth.login_failed',
        lock ? 'wrong_password_locked' : 'wrong_password',
      );
      throw invalid();
    }

    // Only someone who knows the password is told the account is switched off.
    if (user.status !== 'active' || user.tenant_status !== 'active') {
      await audit(
        'auth.login_failed',
        user.status !== 'active' ? 'user_deactivated' : 'tenant_not_active',
      );
      if (user.status === 'active' && user.tenant_status === 'suspended') {
        const support = await this.settings?.get('support');
        const contact = [support?.email, support?.phone]
          .filter(Boolean)
          .join(' or ');
        throw new ApiException(
          403,
          'RESTAURANT_SUSPENDED',
          `This restaurant's account is suspended. ${
            contact
              ? `Contact support: ${contact}.`
              : 'The owner has been told why by email.'
          }`,
        );
      }
      throw new ApiException(
        403,
        'ACCOUNT_DISABLED',
        'This account is not active. Contact your restaurant owner or support.',
      );
    }

    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + SESSION_MAX_MS);
    await db.transaction().execute(async (trx) => {
      await trx
        .insertInto('sessions')
        .values({
          tenant_id: user.tenant_id,
          user_id: user.id,
          token_hash: hashToken(token),
          ip: client.ip ?? null,
          user_agent: client.userAgent ?? null,
          expires_at: expiresAt,
        })
        .execute();
      await trx
        .updateTable('users')
        .set({
          failed_login_count: 0,
          locked_until: null,
          last_login_at: new Date(),
        })
        .where('id', '=', user.id)
        .execute();
    });
    await audit('auth.login');

    return {
      token,
      expiresAt,
      session: {
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          mobile: user.mobile,
          role: user.role,
        },
        tenant: { id: user.tenant_id, name: user.tenant_name },
        permissions: await this.permissionsOf(user.tenant_id, user.role),
        outlets: await this.outletsOf(user.tenant_id, user.id, user.role),
        sharedMenuEditor: await this.sharedMenuEditor(
          user.tenant_id,
          user.id,
          user.role,
        ),
        onboardingComplete: user.onboarding_completed_at !== null,
        mustChangePassword: user.must_change_password,
        emailVerified: !user.email || user.email_verified_at !== null,
      },
    };
  }

  /**
   * Turns a session token into the signed-in user, or undefined when the
   * session is unknown, ended or expired, or the user or restaurant has been
   * switched off. Runs on every request.
   */
  async resolveSession(token: string): Promise<AuthContext | undefined> {
    const db = this.platform.db;
    const row = await db
      .selectFrom('sessions')
      .innerJoin('users', 'users.id', 'sessions.user_id')
      .innerJoin('tenants', 'tenants.id', 'sessions.tenant_id')
      // What the owner has allowed this person's role, if it was ever changed.
      .leftJoin('role_permissions', (join) =>
        join
          .onRef('role_permissions.tenant_id', '=', 'sessions.tenant_id')
          .onRef('role_permissions.role', '=', 'users.role'),
      )
      .select([
        'role_permissions.permissions as role_permissions',
        'sessions.id',
        'sessions.user_id',
        'sessions.tenant_id',
        'sessions.last_seen_at',
        'sessions.expires_at',
        'sessions.revoked_at',
        'users.role',
        'users.must_change_password',
        'users.status',
        'tenants.status as tenant_status',
      ])
      .where('sessions.token_hash', '=', hashToken(token))
      .executeTakeFirst();
    if (!row || row.revoked_at) return undefined;

    const now = Date.now();
    const idleFor = now - row.last_seen_at.getTime();
    if (row.expires_at.getTime() <= now || idleFor > SESSION_IDLE_MS)
      return undefined;
    if (row.status !== 'active' || row.tenant_status !== 'active')
      return undefined;

    // Recording every request would mean a write per request; once every few
    // minutes is enough to measure idle time.
    if (idleFor > TOUCH_AFTER_MS) {
      await db
        .updateTable('sessions')
        .set({ last_seen_at: new Date() })
        .where('id', '=', row.id)
        .execute();
    }
    return {
      userId: row.user_id,
      tenantId: row.tenant_id,
      sessionId: row.id,
      role: row.role,
      permissions: effectivePermissions(row.role, row.role_permissions),
      mustChangePassword: row.must_change_password,
    };
  }

  /** What a role may do in one restaurant. */
  async permissionsOf(tenantId: string, role: UserRole): Promise<string[]> {
    const row = await this.platform.db
      .selectFrom('role_permissions')
      .select('permissions')
      .where('tenant_id', '=', tenantId)
      .where('role', '=', role)
      .executeTakeFirst();
    return effectivePermissions(role, row?.permissions);
  }

  /** Ends one session. Other devices of the same user stay signed in. */
  async logout(auth: AuthContext, client: ClientInfo): Promise<void> {
    const db = this.platform.db;
    await db
      .updateTable('sessions')
      .set({ revoked_at: new Date() })
      .where('id', '=', auth.sessionId)
      .where('revoked_at', 'is', null)
      .execute();
    await db
      .insertInto('audit_logs')
      .values({
        tenant_id: auth.tenantId,
        user_id: auth.userId,
        action: 'auth.logout',
        ip: client.ip ?? null,
        user_agent: client.userAgent ?? null,
      })
      .execute();
  }

  /** The active outlets a person may work at: all of them for an owner, the assigned ones for staff. */
  private async outletsOf(
    tenantId: string,
    userId: string,
    role: UserRole,
  ): Promise<SessionUser['outlets']> {
    let query = this.platform.db
      .selectFrom('outlets')
      .select(['outlets.id', 'outlets.name', 'outlets.code'])
      .where('outlets.tenant_id', '=', tenantId)
      .where('outlets.status', '=', 'active');
    if (role !== 'owner') {
      query = query.where('outlets.id', 'in', (eb) =>
        eb
          .selectFrom('user_outlets')
          .select('user_outlets.outlet_id')
          .where('user_outlets.user_id', '=', userId),
      );
    }
    return query.orderBy('outlets.name').execute();
  }

  /** Mirrors `maySharedMenu` in the menu module, for the screens. */
  private async sharedMenuEditor(
    tenantId: string,
    userId: string,
    role: UserRole,
  ): Promise<boolean> {
    if (role === 'owner') return true;
    if (role !== 'manager') return false;
    const missing = await this.platform.db
      .selectFrom('outlets')
      .select('outlets.id')
      .where('outlets.tenant_id', '=', tenantId)
      .where('outlets.status', '=', 'active')
      .where('outlets.id', 'not in', (eb) =>
        eb
          .selectFrom('user_outlets')
          .select('user_outlets.outlet_id')
          .where('user_outlets.user_id', '=', userId),
      )
      .limit(1)
      .executeTakeFirst();
    return !missing;
  }

  async currentUser(auth: AuthContext): Promise<SessionUser> {
    const row = await this.platform.db
      .selectFrom('users')
      .innerJoin('tenants', 'tenants.id', 'users.tenant_id')
      .select([
        'users.id',
        'users.name',
        'users.email',
        'users.mobile',
        'users.role',
        'users.must_change_password',
        'users.email_verified_at',
        'tenants.id as tenant_id',
        'tenants.name as tenant_name',
        'tenants.onboarding_completed_at',
      ])
      .where('users.id', '=', auth.userId)
      .where('users.tenant_id', '=', auth.tenantId)
      .executeTakeFirstOrThrow();
    return {
      user: {
        id: row.id,
        name: row.name,
        email: row.email,
        mobile: row.mobile,
        role: row.role,
      },
      tenant: { id: row.tenant_id, name: row.tenant_name },
      permissions: await this.permissionsOf(row.tenant_id, row.role),
      outlets: await this.outletsOf(row.tenant_id, row.id, row.role),
      sharedMenuEditor: await this.sharedMenuEditor(
        row.tenant_id,
        row.id,
        row.role,
      ),
      onboardingComplete: row.onboarding_completed_at !== null,
      mustChangePassword: row.must_change_password,
      emailVerified: !row.email || row.email_verified_at !== null,
    };
  }

  /**
   * Replaces the signed-in user's password. Every other device of that user
   * is signed out, so a password change also locks out anyone who had the
   * old one.
   */
  async changePassword(
    auth: AuthContext,
    input: ChangePasswordInput,
    client: ClientInfo,
  ): Promise<void> {
    const db = this.platform.db;
    const user = await db
      .selectFrom('users')
      .select(['id', 'email', 'mobile', 'password_hash'])
      .where('id', '=', auth.userId)
      .where('tenant_id', '=', auth.tenantId)
      .executeTakeFirstOrThrow();

    if (!(await verifyPassword(input.currentPassword, user.password_hash))) {
      throw new ApiException(
        400,
        'VALIDATION_FAILED',
        'Request validation failed',
        [
          {
            field: 'currentPassword',
            message: 'This is not your current password.',
          },
        ],
      );
    }
    const problem =
      input.newPassword === input.currentPassword
        ? 'Choose a password that is different from the current one.'
        : passwordProblem(input.newPassword, [user.email, user.mobile]);
    if (problem) {
      throw new ApiException(
        400,
        'VALIDATION_FAILED',
        'Request validation failed',
        [{ field: 'newPassword', message: problem }],
      );
    }

    const passwordHash = await hashPassword(input.newPassword);
    await db.transaction().execute(async (trx) => {
      await trx
        .updateTable('users')
        .set({ password_hash: passwordHash, must_change_password: false })
        .where('id', '=', user.id)
        .execute();
      await trx
        .updateTable('sessions')
        .set({ revoked_at: new Date() })
        .where('user_id', '=', user.id)
        .where('id', '!=', auth.sessionId)
        .where('revoked_at', 'is', null)
        .execute();
      await trx
        .insertInto('audit_logs')
        .values({
          tenant_id: auth.tenantId,
          user_id: auth.userId,
          action: 'auth.password_changed',
          ip: client.ip ?? null,
          user_agent: client.userAgent ?? null,
        })
        .execute();
    });
  }
}
