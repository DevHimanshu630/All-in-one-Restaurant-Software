import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { RequestContext } from '../logging/request-context.js';

export const REQUEST_ID_HEADER = 'x-request-id';

const SAFE_ID = /^[\w-]{8,64}$/;

/**
 * Gives every request an id, reusing a well-formed one sent by a proxy, and
 * returns it in the response header so a user can quote it to support.
 */
export function requestIdMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const incoming = req.header(REQUEST_ID_HEADER);
  const id = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
  req.headers[REQUEST_ID_HEADER] = id;
  res.setHeader(REQUEST_ID_HEADER, id);
  // Everything that runs for this request can now read its id (see the logger).
  RequestContext.run(
    {
      requestId: id,
      ip: req.ip,
      userAgent: req.header('user-agent')?.slice(0, 300),
    },
    next,
  );
}
