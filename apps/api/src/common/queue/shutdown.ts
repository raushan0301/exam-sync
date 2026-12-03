import { Logger } from '@nestjs/common';
import IORedis from 'ioredis';

/**
 * Upper bound for each shutdown step. Our Redis connection uses
 * `maxRetriesPerRequest: null`, so while Redis is unreachable every
 * command — including BullMQ's `close()` and ioredis's `quit()` — waits
 * forever. Without a limit a SIGTERM never finishes (`docker stop` /
 * Render deploys have to SIGKILL the process). Well under Render's 30 s
 * grace period.
 */
export const SHUTDOWN_STEP_TIMEOUT_MS = 5_000;

/**
 * Waits for `work` for at most `ms`. Resolves `true` when it finished,
 * `false` when it failed or ran out of time — shutdown carries on either way.
 */
export async function settleWithin(work: Promise<unknown>, ms: number, label: string, logger: Logger): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), ms);
    timer.unref();
  });
  try {
    const result = await Promise.race([work.then(() => 'done' as const), timeout]);
    if (result === 'timeout') {
      logger.warn(`${label} did not finish within ${ms} ms during shutdown; continuing.`);
      return false;
    }
    return true;
  } catch (err) {
    logger.warn(`${label} failed during shutdown: ${(err as Error).message}`);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Graceful `quit()` when Redis is connected; otherwise (or if quit hangs)
 * `disconnect()`, which drops the offline queue at once so any command
 * still waiting on Redis is rejected instead of hanging.
 */
export async function closeRedis(connection: IORedis, ms: number, logger: Logger): Promise<void> {
  if (connection.status === 'end') return;
  if (connection.status === 'ready' && (await settleWithin(connection.quit(), ms, 'Redis quit', logger))) return;
  connection.disconnect();
}
