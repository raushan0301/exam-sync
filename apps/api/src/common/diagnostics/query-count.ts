import { AsyncLocalStorage } from 'node:async_hooks';
import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

/**
 * Development aid (off unless LOG_QUERY_COUNTS=true): logs every request's duration and how many database queries it
 * made. With the database far from the API each query is a full network round trip, so the count is what makes a page
 * slow — this shows which endpoints to batch.
 */
export const queryCountEnabled = process.env.LOG_QUERY_COUNTS === 'true';

const store = new AsyncLocalStorage<{ queries: number }>();
const logger = new Logger('QueryCount');
/** Every SQL statement sent (Prisma query events fire outside the request's async context, so this one is global). */
let sqlTotal = 0;

/** Prisma middleware hook: one model operation (a findMany with includes may send several SQL statements). */
export function countQuery(): void {
  const ctx = store.getStore();
  if (ctx) ctx.queries += 1;
}

export function countSql(): void {
  sqlTotal += 1;
}

export function queryCountMiddleware(req: Request, res: Response, next: NextFunction): void {
  const ctx = { queries: 0 };
  const started = process.hrtime.bigint();
  const sqlAtStart = sqlTotal;
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    // sql= is exact only when requests don't overlap.
    logger.log(`${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${ms.toFixed(0)}ms queries=${ctx.queries} sql=${sqlTotal - sqlAtStart}`);
  });
  store.run(ctx, next);
}
