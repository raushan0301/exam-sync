import { Controller, ForbiddenException, Get, Headers, HttpCode, HttpStatus, NotFoundException } from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import { Public } from '../../common/auth/public.decorator';
import { NotificationRelayService } from '../../common/queue/notification-relay.service';
import { Br053ConsistencyCheckService } from './br053-consistency-check.service';

/**
 * Cron entry points for the two background jobs that run on timers in the long-running server
 * (`NotificationRelayService`, `Br053ConsistencyCheckService`). On serverless there is no process between requests, so
 * Vercel Cron (or any scheduler) calls these instead. They are closed unless `CRON_SECRET` is set, and then need
 * `Authorization: Bearer <CRON_SECRET>` — Vercel Cron sends exactly that header when the variable is set.
 */
@Controller('internal/cron')
export class ScheduledJobsController {
  constructor(
    private readonly relay: NotificationRelayService,
    private readonly consistencyCheck: Br053ConsistencyCheckService,
  ) {}

  @Public()
  @Get('notification-relay')
  @HttpCode(HttpStatus.OK)
  async notificationRelay(@Headers('authorization') authorization?: string) {
    assertCronCaller(authorization);
    await this.relay.pollAndDispatch();
    return { ok: true };
  }

  @Public()
  @Get('consistency-check')
  @HttpCode(HttpStatus.OK)
  async runConsistencyCheck(@Headers('authorization') authorization?: string) {
    assertCronCaller(authorization);
    await this.consistencyCheck.check();
    return { ok: true };
  }
}

function assertCronCaller(authorization: string | undefined): void {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new NotFoundException(); // not configured: the routes do not exist
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(authorization ?? '');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new ForbiddenException();
}
