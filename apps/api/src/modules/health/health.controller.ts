import { Controller, Get, HttpCode, HttpStatus, Inject } from '@nestjs/common';
import IORedis from 'ioredis';
import { Public } from '../../common/auth/public.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { ROLE } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NOTIFICATIONS_REDIS_CONNECTION } from '../../common/queue/queue.constants';

interface DependencyCheck {
  status: 'ok' | 'error';
  error?: string;
}

// Bounded so a dead dependency reports `error` instead of hanging the probe —
// the shared Redis connection retries forever by design (BullMQ requirement).
const CHECK_TIMEOUT_MS = 2000;

function withTimeout<T>(promise: PromiseLike<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer));
}

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICATIONS_REDIS_CONNECTION) private readonly redis: IORedis,
  ) {}

  // Phase 1 makes JwtAuthGuard global (auth.module.ts) — health checks
  // (load-balancer probes) must stay reachable without a token, so this is
  // explicitly marked @Public() rather than accidentally locked out.
  @Public()
  @Get()
  @HttpCode(HttpStatus.OK)
  async check() {
    // Phase 20 (ARCHITECTURE.md §AP observability hooks, "without
    // introducing unrelated monitoring infrastructure") — extends this
    // Phase 0 liveness check with real dependency readiness, exactly the
    // extension point this controller's own Phase 0 doc comment invited
    // ("A DB-readiness check can be added once Phase 1+ gives the app
    // something real to check connectivity against"). Deliberately does
    // NOT introduce a new APM/tracing SDK or a parallel metrics
    // endpoint — this is the one, already-established `GET /health`
    // route, now reporting on the two real external dependencies this
    // process has (Postgres via PrismaService, Redis via the shared
    // BullMQ connection) instead of a new monitoring surface.
    const [database, redis] = await Promise.all([this.checkDatabase(), this.checkRedis()]);
    const status = database.status === 'ok' && redis.status === 'ok' ? 'ok' : 'error';

    return {
      status,
      service: 'exam-sync-api',
      timestamp: new Date().toISOString(),
      dependencies: { database, redis },
    };
  }

  // Phase 24 (production deployment) — pure liveness probe: "is the Node
  // process up and answering HTTP", no dependency checks. Distinct from
  // GET /health above, which is really a READINESS check (DB + Redis).
  // Container orchestrators restart a process that fails liveness; if
  // liveness were coupled to DB/Redis, a slow-starting Postgres would get
  // a perfectly healthy API process kill-looped for no reason. Keep this
  // route trivial on purpose — no dependency calls, ever.
  @Public()
  @Get('live')
  @HttpCode(HttpStatus.OK)
  live() {
    return { status: 'ok', service: 'exam-sync-api', timestamp: new Date().toISOString() };
  }

  /**
   * `GET /health/details` (ADMIN) — the System health page: timed DB and Redis checks, the notification outbox, report
   * jobs of the last 24 hours, and recent failures. Everything comes from what the app already stores; nothing is
   * estimated. Scheduled-job runs are not recorded anywhere, so the outbox's newest send stands in for the relay.
   */
  @Roles(ROLE.ADMIN)
  @Get('details')
  @HttpCode(HttpStatus.OK)
  async details() {
    const timed = async <T,>(fn: () => PromiseLike<T>) => {
      const t0 = Date.now();
      try {
        const value = await withTimeout(fn(), CHECK_TIMEOUT_MS);
        return { status: 'ok' as const, latencyMs: Date.now() - t0, value };
      } catch (err) {
        return { status: 'error' as const, latencyMs: Date.now() - t0, error: (err as Error).message, value: undefined };
      }
    };
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const since7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const [db, redis, redisInfo, outbox, oldestPending, lastSent, reportGroups, reportDurations, failedReports, failedNotifications] = await Promise.all([
      timed(() => this.prisma.$queryRaw`SELECT 1`),
      timed(() => this.redis.ping()),
      timed(() => this.redis.info('memory')),
      this.prisma.notification.groupBy({ by: ['status'], where: { status: { in: ['PENDING', 'RETRYING', 'DEAD_LETTER'] } }, _count: { _all: true } }),
      this.prisma.notification.findFirst({ where: { status: { in: ['PENDING', 'RETRYING'] } }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
      this.prisma.notification.findFirst({ where: { status: 'SENT', sentAt: { not: null } }, orderBy: { sentAt: 'desc' }, select: { sentAt: true } }),
      this.prisma.reportJob.groupBy({ by: ['status'], where: { createdAt: { gte: since24h } }, _count: { _all: true } }),
      this.prisma.reportJob.findMany({ where: { createdAt: { gte: since24h }, status: 'COMPLETED', completedAt: { not: null } }, select: { createdAt: true, completedAt: true } }),
      this.prisma.reportJob.findMany({
        where: { status: 'FAILED', createdAt: { gte: since7d } },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: { createdAt: true, errorMessage: true, reportType: true },
      }),
      this.prisma.notification.findMany({
        where: { status: { in: ['RETRYING', 'DEAD_LETTER'] }, lastError: { not: null }, createdAt: { gte: since7d } },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: { createdAt: true, lastError: true, status: true },
      }),
    ]);

    // From the raw byte count: some hosts (Upstash) report `used_memory_human` oddly, e.g. "783.000B".
    const memoryBytes = typeof redisInfo.value === 'string' ? Number(/used_memory:(\d+)/.exec(redisInfo.value)?.[1] ?? NaN) : NaN;
    const memory = Number.isFinite(memoryBytes) ? formatBytes(memoryBytes) : null;
    const outboxCount = (s: string) => outbox.find((g) => g.status === s)?._count._all ?? 0;
    const reportCount = (s: string) => reportGroups.find((g) => g.status === s)?._count._all ?? 0;
    const durations = reportDurations.map((r) => r.completedAt!.getTime() - r.createdAt.getTime());

    // Same message from the same source collapses into one row with a count.
    const errors = new Map<string, { source: string; message: string; lastAt: Date; count: number; critical: boolean }>();
    const note = (source: string, message: string, at: Date, critical: boolean) => {
      const key = `${source}|${message}`;
      const e = errors.get(key);
      if (e) {
        e.count += 1;
        if (at > e.lastAt) e.lastAt = at;
        e.critical ||= critical;
      } else errors.set(key, { source, message, lastAt: at, count: 1, critical });
    };
    for (const r of failedReports) note('Reports', r.errorMessage ?? `${r.reportType} report failed`, r.createdAt, false);
    for (const n of failedNotifications) note('Notifications', n.lastError!, n.createdAt, n.status === 'DEAD_LETTER');

    return {
      checkedAt: new Date().toISOString(),
      api: { status: 'ok', uptimeSeconds: Math.round(process.uptime()), node: process.version },
      database: { status: db.status, latencyMs: db.latencyMs, error: db.error },
      redis: { status: redis.status, latencyMs: redis.latencyMs, error: redis.error, usedMemory: memory },
      notifications: {
        pending: outboxCount('PENDING'),
        retrying: outboxCount('RETRYING'),
        deadLetter: outboxCount('DEAD_LETTER'),
        oldestPendingAt: oldestPending?.createdAt ?? null,
        lastSentAt: lastSent?.sentAt ?? null,
      },
      reports24h: {
        completed: reportCount('COMPLETED'),
        failed: reportCount('FAILED'),
        pending: reportCount('PENDING'),
        running: reportCount('RUNNING'),
        avgDurationMs: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null,
      },
      recentErrors: [...errors.values()].sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime()).slice(0, 10),
    };
  }

  private async checkDatabase(): Promise<DependencyCheck> {
    try {
      await withTimeout(this.prisma.$queryRaw`SELECT 1`, CHECK_TIMEOUT_MS);
      return { status: 'ok' };
    } catch (err) {
      return { status: 'error', error: (err as Error).message };
    }
  }

  private async checkRedis(): Promise<DependencyCheck> {
    try {
      await withTimeout(this.redis.ping(), CHECK_TIMEOUT_MS);
      return { status: 'ok' };
    } catch (err) {
      return { status: 'error', error: (err as Error).message };
    }
  }
}

/** 783 → "783 B", 1_532_000 → "1.5 MB". */
export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`;
}
