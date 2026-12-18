import {
  type CanActivate,
  Controller,
  type ExecutionContext,
  Injectable,
  type MessageEvent,
  Param,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { interval, map, merge, type Observable, of } from 'rxjs';
import { CurrentAuth } from '../auth/auth.decorators.js';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { ApiException } from '../common/api-error.js';
import { OutletAccessService } from '../outlets/outlet-access.service.js';
import { outletIdSchema } from '../outlets/outlets.schemas.js';
import { RealtimeService } from './realtime.service.js';

/** Often enough that proxies and browsers keep an idle connection open. */
const HEARTBEAT_MS = 20_000;

/**
 * Checks the person may work at the outlet before the stream opens. A stream
 * answers "200" as soon as its handler starts, so a refusal has to come
 * from a guard to reach the browser as a 403 or 404.
 */
@Injectable()
export class OutletStreamGuard implements CanActivate {
  constructor(private readonly outletAccess: OutletAccessService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const outletId = outletIdSchema.safeParse(req.params.outletId);
    if (!req.auth || !outletId.success) {
      throw new ApiException(404, 'NOT_FOUND', 'Outlet not found.');
    }
    await this.outletAccess.assert(req.auth, outletId.data);
    return true;
  }
}

@ApiTags('Live updates')
@Controller('outlets/:outletId/stream')
export class RealtimeController {
  constructor(private readonly realtime: RealtimeService) {}

  @Sse()
  @UseGuards(OutletStreamGuard)
  @ApiOperation({
    summary: 'Live updates of an outlet',
    description:
      "A server-sent event stream. It needs a signed-in user who is assigned to the outlet, and carries only that outlet's events. The first event is `hello`; a screen loads its data when it arrives, which also covers anything missed while it was disconnected. Each later event names what changed (`topic`, `action` and ids) so the screen can load it again. A `ping` arrives every 20 seconds.",
  })
  stream(
    @CurrentAuth() auth: AuthContext,
    @Param('outletId', { schema: outletIdSchema }) outletId: string,
  ): Observable<MessageEvent> {
    return merge(
      of<MessageEvent>({
        type: 'hello',
        data: { at: new Date().toISOString() },
      }),
      this.realtime
        .listen(auth.tenantId, outletId)
        .pipe(map((event): MessageEvent => ({ type: 'change', data: event }))),
      interval(HEARTBEAT_MS).pipe(
        map((): MessageEvent => ({ type: 'ping', data: '' })),
      ),
    );
  }
}
