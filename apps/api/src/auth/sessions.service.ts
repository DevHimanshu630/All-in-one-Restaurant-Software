import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ApiException } from '../common/api-error.js';
import { describeDevice } from '../common/device.js';
import { TenantDbService } from '../database/tenant-db.service.js';
import { RequestContext } from '../logging/request-context.js';
import type { AuthContext } from './auth.types.js';

export const sessionSchema = z.object({
  id: z.uuid(),
  /** For example "Chrome on Windows". */
  device: z.string(),
  ip: z.string().nullable(),
  signedInAt: z.iso.datetime(),
  lastActiveAt: z.iso.datetime(),
  /** True for the session making this request. */
  current: z.boolean(),
});
export type SessionInfo = z.infer<typeof sessionSchema>;

export const sessionListSchema = z.object({ data: z.array(sessionSchema) });

export const SESSION_EXAMPLE: SessionInfo = {
  id: '5e0d1c2b-3a4f-4b6c-9d7e-8f9a0b1c2d3e',
  device: 'Chrome on Windows',
  ip: '203.0.113.24',
  signedInAt: '2026-12-16T04:30:00.000Z',
  lastActiveAt: '2026-12-16T09:12:00.000Z',
  current: true,
};

/** The devices a user is signed in on, and ending them. */
@Injectable()
export class SessionsService {
  constructor(private readonly tenantDb: TenantDbService) {}

  /** The signed-in user's own active sessions, most recently used first. */
  async list(auth: AuthContext): Promise<SessionInfo[]> {
    const rows = await this.tenantDb.run((trx) =>
      trx
        .selectFrom('sessions')
        .select(['id', 'ip', 'user_agent', 'created_at', 'last_seen_at'])
        .where('user_id', '=', auth.userId)
        .where('revoked_at', 'is', null)
        .where('expires_at', '>', new Date())
        .orderBy('last_seen_at', 'desc')
        .execute(),
    );
    return rows
      .map((row) => ({
        id: row.id,
        device: describeDevice(row.user_agent),
        ip: row.ip,
        signedInAt: row.created_at.toISOString(),
        lastActiveAt: row.last_seen_at.toISOString(),
        current: row.id === auth.sessionId,
      }))
      .sort((a, b) => Number(b.current) - Number(a.current));
  }

  /** Ends one of the user's own sessions. Someone else's session is "not found". */
  async end(auth: AuthContext, sessionId: string): Promise<void> {
    await this.tenantDb.run(async (trx) => {
      const ended = await trx
        .updateTable('sessions')
        .set({ revoked_at: new Date() })
        .where('id', '=', sessionId)
        .where('user_id', '=', auth.userId)
        .where('revoked_at', 'is', null)
        .returning('id')
        .executeTakeFirst();
      if (!ended)
        throw new ApiException(404, 'NOT_FOUND', 'Session not found.');
      await this.audit(trx, auth, 'auth.session_ended', { sessionId });
    });
  }

  /** Ends every session of the user except the one making the request. */
  async endOthers(auth: AuthContext): Promise<number> {
    return this.tenantDb.run(async (trx) => {
      const ended = await trx
        .updateTable('sessions')
        .set({ revoked_at: new Date() })
        .where('user_id', '=', auth.userId)
        .where('id', '!=', auth.sessionId)
        .where('revoked_at', 'is', null)
        .returning('id')
        .execute();
      if (ended.length > 0) {
        await this.audit(trx, auth, 'auth.other_sessions_ended', {
          count: ended.length,
        });
      }
      return ended.length;
    });
  }

  private async audit(
    trx: Parameters<Parameters<TenantDbService['run']>[0]>[0],
    auth: AuthContext,
    action: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    const request = RequestContext.get();
    await trx
      .insertInto('audit_logs')
      .values({
        tenant_id: auth.tenantId,
        user_id: auth.userId,
        action,
        ip: request?.ip ?? null,
        user_agent: request?.userAgent ?? null,
        metadata: JSON.stringify(metadata),
      })
      .execute();
  }
}
