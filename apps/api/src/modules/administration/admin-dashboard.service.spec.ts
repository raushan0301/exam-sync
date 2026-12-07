import { BadRequestException } from '@nestjs/common';
import { AdminDashboardService } from './admin-dashboard.service';

const d = (iso: string) => new Date(iso);

function buildPrisma() {
  return {
    quiz: {
      count: jest.fn().mockResolvedValue(3),
      findFirst: jest.fn().mockResolvedValue({ updatedAt: d('2026-12-01T09:00:00Z') }),
      findMany: jest.fn().mockResolvedValue([
        { id: 'q1', title: 'Unit test 1', updatedAt: d('2026-12-05T09:00:00Z'), subject: { code: 'CS301' }, createdByFaculty: { name: 'Dr. Rao' } },
      ]),
    },
    examSessionSuspensionRequest: {
      count: jest.fn().mockResolvedValue(1),
      findFirst: jest.fn().mockResolvedValue({ createdAt: d('2026-12-04T09:00:00Z') }),
      findMany: jest.fn().mockResolvedValue([
        { id: 's1', createdAt: d('2026-12-04T09:00:00Z'), examSession: { name: 'DBMS mid-sem' }, requestedByFaculty: { name: 'Dr. Iyer' } },
      ]),
    },
    examSessionRoomRequest: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
    incident: {
      groupBy: jest.fn().mockResolvedValue([
        { severity: 'CRITICAL', _count: { _all: 1 } },
        { severity: 'LOW', _count: { _all: 4 } },
      ]),
      findMany: jest.fn().mockResolvedValue([
        { id: 'i1', severity: 'CRITICAL', createdAt: d('2026-12-06T09:00:00Z'), room: { roomNumber: 'A-101' }, examSession: { name: 'OS end-term' } },
      ]),
    },
    examSession: { groupBy: jest.fn().mockResolvedValue([{ sessionDate: d('2026-12-07T00:00:00Z'), _count: { _all: 2 } }]) },
  } as any;
}

describe('AdminDashboardService', () => {
  it('returns counts from the database and the newest attention items, newest first', async () => {
    const prisma = buildPrisma();
    const res = await new AdminDashboardService(prisma).summary('2026-12-07', '2026-12-13');

    expect(res.approvals).toEqual({ waiting: 3, oldestAt: d('2026-12-01T09:00:00Z') });
    expect(res.suspensions.pending).toBe(1);
    expect(res.incidents).toEqual({ open: 5, bySeverity: { CRITICAL: 1, HIGH: 0, MEDIUM: 0, LOW: 4 } });
    expect(res.week).toEqual({ '2026-12-07': 2 });
    expect(res.attention.map((a) => `${a.kind}:${a.id}`)).toEqual(['incident:i1', 'quiz:q1', 'suspension:s1']);
    expect(res.attention[0]).toMatchObject({ severity: 'CRITICAL', roomNumber: 'A-101', examSessionName: 'OS end-term' });
  });

  it('never downloads whole queues: every list read is capped at 5 rows', async () => {
    const prisma = buildPrisma();
    await new AdminDashboardService(prisma).summary('2026-12-07', '2026-12-13');
    for (const fn of [prisma.quiz.findMany, prisma.incident.findMany, prisma.examSessionRoomRequest.findMany, prisma.examSessionSuspensionRequest.findMany]) {
      expect(fn.mock.calls[0][0].take).toBe(5);
    }
  });

  it('rejects a malformed week range', async () => {
    await expect(new AdminDashboardService(buildPrisma()).summary('next week', '2026-12-13')).rejects.toThrow(BadRequestException);
  });
});
