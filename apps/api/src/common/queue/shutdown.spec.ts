import { Logger } from '@nestjs/common';
import IORedis from 'ioredis';
import { Queue } from 'bullmq';
import { closeRedis, settleWithin } from './shutdown';
import { QueueShutdownService } from './queue-shutdown.service';

const never = () => new Promise<never>(() => undefined);
const logger = new Logger('test');

beforeEach(() => jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined));
afterEach(() => jest.restoreAllMocks());

function fakeRedis(status: string, quit: () => Promise<unknown> = () => Promise.resolve('OK')) {
  return { status, quit: jest.fn(quit), disconnect: jest.fn() } as unknown as IORedis & {
    quit: jest.Mock;
    disconnect: jest.Mock;
  };
}

describe('settleWithin', () => {
  it('returns true when the work finishes in time', async () => {
    await expect(settleWithin(Promise.resolve(), 50, 'x', logger)).resolves.toBe(true);
  });

  it('gives up (false) when the work never settles — e.g. Redis is down', async () => {
    await expect(settleWithin(never(), 20, 'x', logger)).resolves.toBe(false);
  });

  it('returns false instead of throwing when the work fails', async () => {
    await expect(settleWithin(Promise.reject(new Error('boom')), 50, 'x', logger)).resolves.toBe(false);
  });
});

describe('closeRedis', () => {
  it('quits gracefully when connected', async () => {
    const conn = fakeRedis('ready');
    await closeRedis(conn, 50, logger);
    expect(conn.quit).toHaveBeenCalled();
    expect(conn.disconnect).not.toHaveBeenCalled();
  });

  it('disconnects without quitting when Redis is not connected', async () => {
    const conn = fakeRedis('reconnecting');
    await closeRedis(conn, 50, logger);
    expect(conn.quit).not.toHaveBeenCalled();
    expect(conn.disconnect).toHaveBeenCalled();
  });

  it('falls back to disconnect when quit hangs', async () => {
    const conn = fakeRedis('ready', never);
    await closeRedis(conn, 20, logger);
    expect(conn.disconnect).toHaveBeenCalled();
  });
});

describe('QueueShutdownService', () => {
  it('finishes even when every queue close hangs because Redis is down', async () => {
    const hanging = { close: jest.fn(never) } as unknown as Queue;
    const conn = fakeRedis('reconnecting');
    const service = new QueueShutdownService(hanging, hanging, hanging, conn);
    jest.useFakeTimers();
    try {
      const done = service.onModuleDestroy();
      await jest.advanceTimersByTimeAsync(5_000);
      await expect(done).resolves.toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
    expect(conn.disconnect).toHaveBeenCalled();
    expect(conn.quit).not.toHaveBeenCalled();
  });

  it('closes queues and then quits the connection when Redis is up', async () => {
    const queue = { close: jest.fn().mockResolvedValue(undefined) } as unknown as Queue;
    const conn = fakeRedis('ready');
    await new QueueShutdownService(queue, queue, queue, conn).onModuleDestroy();
    expect((queue.close as jest.Mock).mock.calls).toHaveLength(3);
    expect(conn.quit).toHaveBeenCalled();
    expect(conn.disconnect).not.toHaveBeenCalled();
  });
});
