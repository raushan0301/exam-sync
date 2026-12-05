import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@exam-sync/db';
import { countQuery, countSql, queryCountEnabled } from '../diagnostics/query-count';

/**
 * Shared Prisma connection, wired into Nest's lifecycle (Phase 0's "DB
 * connection" backend-work item, made real here in Phase 1 since this is
 * the first module with actual tables to connect to).
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    // Prisma's 5 s default for interactive transactions is too short for the deployed API, which is far from the
    // database (every query is a slow round trip). Calls that pass their own options still override this.
    super({
      transactionOptions: { maxWait: 10_000, timeout: 30_000 },
      ...(queryCountEnabled ? { log: [{ emit: 'event' as const, level: 'query' as const }] } : {}),
    });
    if (queryCountEnabled) {
      (this as unknown as { $on(e: 'query', cb: () => void): void }).$on('query', countSql);
      this.$use(async (params, next) => {
        countQuery();
        return next(params);
      });
    }
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.logger.log('Database connection established.');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
