import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import {
  NOTIFICATIONS_CRITICAL_QUEUE,
  NOTIFICATIONS_REDIS_CONNECTION,
  NOTIFICATIONS_STANDARD_QUEUE,
  REPORTS_QUEUE,
} from './queue.constants';
import { closeRedis, SHUTDOWN_STEP_TIMEOUT_MS, settleWithin } from './shutdown';

/**
 * `Queue` instances are plain objects from `useFactory` providers — Nest
 * has no built-in lifecycle hook for them, so without this they (and the
 * shared Redis connection backing both of them) leak past `app.close()`.
 * Every e2e spec boots the full `AppModule` (this module is `@Global()`),
 * so an unclosed connection here would otherwise leave Jest hanging ("A
 * worker process has failed to exit gracefully") across the ENTIRE e2e
 * suite, not just notification-specific specs.
 *
 * `queue.close()` alone is NOT sufficient when the connection was
 * supplied externally (as it is here, via `NOTIFICATIONS_REDIS_CONNECTION`)
 * — BullMQ only auto-closes a connection it created itself. The
 * connection must be explicitly `.quit()`ed here, once, after both queues
 * have finished closing.
 *
 * When Redis is unreachable, BullMQ's `close()` and ioredis's `quit()`
 * never settle (`maxRetriesPerRequest: null` queues commands forever), so
 * the connection is dropped FIRST — that rejects everything still waiting
 * — and each step is time-limited, so SIGTERM always completes.
 */
@Injectable()
export class QueueShutdownService implements OnModuleDestroy {
  constructor(
    @Inject(NOTIFICATIONS_CRITICAL_QUEUE) private readonly criticalQueue: Queue,
    @Inject(NOTIFICATIONS_STANDARD_QUEUE) private readonly standardQueue: Queue,
    @Inject(REPORTS_QUEUE) private readonly reportsQueue: Queue,
    @Inject(NOTIFICATIONS_REDIS_CONNECTION) private readonly connection: IORedis,
  ) {}

  private readonly logger = new Logger(QueueShutdownService.name);

  async onModuleDestroy(): Promise<void> {
    if (this.connection.status !== 'ready') this.connection.disconnect();
    await settleWithin(
      Promise.all([this.criticalQueue.close(), this.standardQueue.close(), this.reportsQueue.close()]),
      SHUTDOWN_STEP_TIMEOUT_MS,
      'Closing BullMQ queues',
      this.logger,
    );
    await closeRedis(this.connection, SHUTDOWN_STEP_TIMEOUT_MS, this.logger);
  }
}
