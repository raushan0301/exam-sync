import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ScheduledJobsController } from './scheduled-jobs.controller';

describe('ScheduledJobsController', () => {
  const relay = { pollAndDispatch: jest.fn().mockResolvedValue(undefined) };
  const check = { check: jest.fn().mockResolvedValue(undefined) };
  const controller = new ScheduledJobsController(relay as never, check as never);
  const original = process.env.CRON_SECRET;

  afterEach(() => {
    jest.clearAllMocks();
    if (original === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = original;
  });

  it('does not exist while CRON_SECRET is not set', async () => {
    delete process.env.CRON_SECRET;
    await expect(controller.notificationRelay('Bearer anything')).rejects.toBeInstanceOf(NotFoundException);
    expect(relay.pollAndDispatch).not.toHaveBeenCalled();
  });

  it('refuses a missing or wrong secret', async () => {
    process.env.CRON_SECRET = 's3cret-value';
    await expect(controller.notificationRelay(undefined)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.runConsistencyCheck('Bearer wrong-value')).rejects.toBeInstanceOf(ForbiddenException);
    expect(relay.pollAndDispatch).not.toHaveBeenCalled();
    expect(check.check).not.toHaveBeenCalled();
  });

  it('runs the job for the right secret', async () => {
    process.env.CRON_SECRET = 's3cret-value';
    await expect(controller.notificationRelay('Bearer s3cret-value')).resolves.toEqual({ ok: true });
    await expect(controller.runConsistencyCheck('Bearer s3cret-value')).resolves.toEqual({ ok: true });
    expect(relay.pollAndDispatch).toHaveBeenCalledTimes(1);
    expect(check.check).toHaveBeenCalledTimes(1);
  });
});
