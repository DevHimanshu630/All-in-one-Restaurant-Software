import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { type Observable, tap } from 'rxjs';
import { RequestContext } from '../logging/request-context.js';
import { RealtimeService } from './realtime.service.js';

/**
 * Holds back the live updates a request announces until the request has
 * succeeded. A request that fails announces nothing.
 */
@Injectable()
export class RealtimeInterceptor implements NestInterceptor {
  constructor(private readonly realtime: RealtimeService) {}

  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    const store = RequestContext.get();
    if (store && !store.events) store.events = [];
    return next.handle().pipe(tap(() => this.realtime.flush()));
  }
}
