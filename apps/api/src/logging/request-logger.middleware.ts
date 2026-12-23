import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

const logger = new Logger('HTTP');

/**
 * Writes one line per finished request: method, path, status and duration.
 * The query string and the body are left out on purpose: they can carry
 * tokens, OTPs or customer data.
 */
export function requestLoggerMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const startedAt = process.hrtime.bigint();
  // originalUrl, not req.path: Express shortens req.path inside mounted handlers.
  const path = req.originalUrl.split('?')[0];
  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
    const entry = {
      message: `${req.method} ${path} ${res.statusCode}`,
      method: req.method,
      path,
      status: res.statusCode,
      durationMs: Math.round(durationMs * 10) / 10,
    };
    // Health checks arrive every few seconds from monitors: keep them quiet.
    if (/\/health(\/live|\/ready)?$/.test(path) && res.statusCode < 400) {
      logger.debug(entry);
    } else if (res.statusCode >= 500) {
      logger.error(entry);
    } else {
      logger.log(entry);
    }
  });
  next();
}
