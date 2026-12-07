import { AuditLogsService } from './audit-logs.service';

function buildPrismaMock(rows: any[]) {
  return {
    auditLog: {
      findMany: jest.fn().mockResolvedValue(rows),
    },
  } as any;
}

describe('AuditLogsService', () => {
  it('applies entity_type/entity_id/actor_id filters', async () => {
    const prisma = buildPrismaMock([]);
    const service = new AuditLogsService(prisma);

    await service.list({ entityType: 'Quiz', entityId: 'quiz-1', actorId: 'admin-1' });

    const args = prisma.auditLog.findMany.mock.calls[0][0];
    expect(args.where.entityType).toBe('Quiz');
    expect(args.where.entityId).toBe('quiz-1');
    expect(args.where.actorId).toBe('admin-1');
  });

  it('applies a date range filter', async () => {
    const prisma = buildPrismaMock([]);
    const service = new AuditLogsService(prisma);

    await service.list({ dateFrom: '2026-01-01', dateTo: '2026-01-31' });

    const args = prisma.auditLog.findMany.mock.calls[0][0];
    expect(args.where.createdAt.gte).toEqual(new Date('2026-01-01'));
    expect(args.where.createdAt.lte).toEqual(new Date('2026-01-31'));
  });

  it('paginates via cursor and returns next_cursor when more rows exist than the limit', async () => {
    const rows = Array.from({ length: 3 }, (_, i) => ({
      id: `log-${i}`,
      createdAt: new Date(),
      actor: { email: `user${i}@dev.local` },
    }));
    const prisma = buildPrismaMock(rows);
    const service = new AuditLogsService(prisma);

    const result = await service.list({ limit: 2 });

    expect(result.items).toHaveLength(2);
    expect(result.next_cursor).toBe('log-1');
  });

  it('flattens the joined actor relation into a plain actorEmail field', async () => {
    const rows = [{ id: 'log-1', createdAt: new Date(), actor: { email: 'admin@dev.local' } }];
    const prisma = buildPrismaMock(rows);
    const service = new AuditLogsService(prisma);

    const result = await service.list({});

    expect(result.items[0]).toEqual(expect.objectContaining({ id: 'log-1', actorEmail: 'admin@dev.local' }));
    expect(result.items[0]).not.toHaveProperty('actor');
  });

  it('includes the actor relation (email and role names only) in the Prisma query', async () => {
    const prisma = buildPrismaMock([]);
    const service = new AuditLogsService(prisma);

    await service.list({});

    const args = prisma.auditLog.findMany.mock.calls[0][0];
    expect(args.include).toEqual({ actor: { select: { email: true, roles: { select: { role: { select: { name: true } } } } } } });
  });

  it('filters by action, actor email (partial, any case) and request id', async () => {
    const prisma = buildPrismaMock([]);
    const service = new AuditLogsService(prisma);

    await service.list({ action: 'UPDATE', actorEmail: 'examcell', requestId: 'req_1' });

    const args = prisma.auditLog.findMany.mock.calls[0][0];
    expect(args.where).toMatchObject({
      action: 'UPDATE',
      requestId: 'req_1',
      actor: { email: { contains: 'examcell', mode: 'insensitive' } },
    });
  });

  it('orders by createdAt descending (most recent audit activity first)', async () => {
    const prisma = buildPrismaMock([]);
    const service = new AuditLogsService(prisma);

    await service.list({});

    const args = prisma.auditLog.findMany.mock.calls[0][0];
    expect(args.orderBy).toEqual({ createdAt: 'desc' });
  });

  it('names a roster row by roll number and quiz, not by its id', async () => {
    const prisma = buildPrismaMock([{ id: 'log-1', createdAt: new Date(), entityType: 'QuizStudentAssignment', entityId: 'qsa-1', actor: { email: 'a@dev.local' } }]);
    prisma.quizStudentAssignment = {
      findMany: jest.fn().mockResolvedValue([{ id: 'qsa-1', student: { rollNumber: '102403981' }, quiz: { title: 'DBMS Mid-term' } }]),
    };
    const service = new AuditLogsService(prisma);

    const result = await service.list({});

    expect(result.items[0]).toEqual(expect.objectContaining({ entityLabel: '102403981 · DBMS Mid-term' }));
  });
});
