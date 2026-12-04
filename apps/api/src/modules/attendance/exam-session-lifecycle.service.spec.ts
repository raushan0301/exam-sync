import { ConflictException, NotFoundException } from '@nestjs/common';
import { ExamSessionStatus, SeatingPlanStatus } from '@exam-sync/db';
import { ExamSessionLifecycleService } from './exam-session-lifecycle.service';
import { ExamSessionsService, ExamSessionOwnershipService } from '../exam-session';
import { AuditHookService } from '../../common/audit/audit-hook.service';
import { AuthenticatedUser, ROLE } from '../../common/auth/auth.types';

function guardedMock(base: Record<string, jest.Mock>) {
  // The services write status changes with a guarded `updateMany` + `findUniqueOrThrow`; route both through `update`
  // so each test's `update.mockResolvedValue(...)` still decides the returned row.
  let last: unknown;
  const m: any = { ...base };
  m.updateMany = jest.fn(async ({ where, data }: any) => {
    last = await m.update({ where: { id: where.id }, data });
    return { count: last === null ? 0 : 1 };
  });
  m.findUniqueOrThrow = jest.fn(async () => last);
  return m;
}

function buildPrismaMock() {
  const tx = {
    examSession: guardedMock({ update: jest.fn() }),
    attendance: { updateMany: jest.fn() },
  };
  return {
    examSessionRoom: { findMany: jest.fn() },
    seatingPlan: { findMany: jest.fn() },
    examSession: { update: jest.fn() },
    $transaction: jest.fn((cb: any) => cb(tx)),
    __tx: tx,
  } as any;
}

const faculty: AuthenticatedUser = { id: 'fac-1', email: 'faculty@example.com', roles: [ROLE.FACULTY], mustChangePassword: false };

const scheduledInPast = { id: 's1', sessionDate: new Date('2026-01-01T00:00:00Z'), startTime: new Date('1970-01-01T09:00:00Z') };

describe('ExamSessionLifecycleService', () => {
  let prisma: ReturnType<typeof buildPrismaMock>;
  let auditHook: { record: jest.Mock };
  let examSessionsService: { findById: jest.Mock; closePendingSuspensions: jest.Mock };
  let examSessionOwnershipService: { isOwnerOrCoInstructor: jest.Mock };
  let service: ExamSessionLifecycleService;

  beforeEach(() => {
    prisma = buildPrismaMock();
    auditHook = { record: jest.fn() };
    examSessionsService = { findById: jest.fn(), closePendingSuspensions: jest.fn().mockResolvedValue(0) };
    examSessionOwnershipService = { isOwnerOrCoInstructor: jest.fn().mockResolvedValue(true) };
    service = new ExamSessionLifecycleService(
      prisma,
      auditHook as unknown as AuditHookService,
      examSessionsService as unknown as ExamSessionsService,
      examSessionOwnershipService as unknown as ExamSessionOwnershipService,
    );
  });

  describe('start', () => {
    it('refuses to start more than 30 minutes before the scheduled start (India time), naming when it can start', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-04T11:09:00Z')); // 4:39 PM IST
      try {
        examSessionsService.findById.mockResolvedValue({
          id: 's1',
          status: ExamSessionStatus.READY_FOR_FINALIZATION,
          sessionDate: new Date('2026-12-04T00:00:00Z'),
          startTime: new Date('1970-01-01T17:10:00Z'), // 5:10 PM as typed
        });
        await expect(service.start('s1', faculty)).rejects.toThrow(
          'This exam is scheduled for 2026-12-04 at 5:10 PM. It can be started from 4:40 PM on 2026-12-04 (30 minutes before).',
        );
        expect(prisma.examSessionRoom.findMany).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    it('allows starting from 30 minutes before the scheduled start', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-04T11:10:00Z')); // 4:40 PM IST
      try {
        examSessionsService.findById.mockResolvedValue({
          id: 's1',
          status: ExamSessionStatus.READY_FOR_FINALIZATION,
          sessionDate: new Date('2026-12-04T00:00:00Z'),
          startTime: new Date('1970-01-01T17:10:00Z'),
        });
        prisma.examSessionRoom.findMany.mockResolvedValue([]);
        prisma.seatingPlan.findMany.mockResolvedValue([]);
        // Past the time check: fails later only because this mock session has no rooms.
        await expect(service.start('s1', faculty)).rejects.toThrow(/FINALIZED seating plan/);
      } finally {
        jest.useRealTimers();
      }
    });

    it('rejects starting from a non-READY_FOR_FINALIZATION status', async () => {
      examSessionsService.findById.mockResolvedValue({ id: 's1', status: ExamSessionStatus.DRAFT });

      await expect(service.start('s1', faculty)).rejects.toThrow(ConflictException);
    });

    it('rejects when a session has zero allocated rooms', async () => {
      examSessionsService.findById.mockResolvedValue({ ...scheduledInPast, status: ExamSessionStatus.READY_FOR_FINALIZATION });
      prisma.examSessionRoom.findMany.mockResolvedValue([]);
      prisma.seatingPlan.findMany.mockResolvedValue([]);

      await expect(service.start('s1', faculty)).rejects.toThrow(ConflictException);
    });

    it('rejects when a room\'s seating plan is not FINALIZED', async () => {
      examSessionsService.findById.mockResolvedValue({ ...scheduledInPast, status: ExamSessionStatus.READY_FOR_FINALIZATION });
      prisma.examSessionRoom.findMany.mockResolvedValue([{ roomId: 'room-1' }, { roomId: 'room-2' }]);
      prisma.seatingPlan.findMany.mockResolvedValue([
        { roomId: 'room-1', status: SeatingPlanStatus.FINALIZED },
        { roomId: 'room-2', status: SeatingPlanStatus.VALIDATED },
      ]);

      await expect(service.start('s1', faculty)).rejects.toThrow(ConflictException);
      expect(prisma.examSession.update).not.toHaveBeenCalled();
    });

    it('transitions to IN_PROGRESS when every allocated room has a FINALIZED plan', async () => {
      examSessionsService.findById.mockResolvedValue({ ...scheduledInPast, status: ExamSessionStatus.READY_FOR_FINALIZATION });
      prisma.examSessionRoom.findMany.mockResolvedValue([{ roomId: 'room-1' }]);
      prisma.seatingPlan.findMany.mockResolvedValue([{ roomId: 'room-1', status: SeatingPlanStatus.FINALIZED }]);
      prisma.__tx.examSession.update.mockResolvedValue({ id: 's1', status: ExamSessionStatus.IN_PROGRESS, version: 2 });

      const result = await service.start('s1', faculty);

      expect(result.status).toBe(ExamSessionStatus.IN_PROGRESS);
      expect(prisma.__tx.examSession.update).toHaveBeenCalledWith({
        where: { id: 's1' },
        data: { status: ExamSessionStatus.IN_PROGRESS, version: { increment: 1 } },
      });
      expect(auditHook.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'UPDATE', entityType: 'ExamSession' }),
        expect.anything(),
      );
    });

    it('closes any suspension request still waiting, in the same transaction (a running exam cannot be suspended)', async () => {
      examSessionsService.findById.mockResolvedValue({ ...scheduledInPast, status: ExamSessionStatus.READY_FOR_FINALIZATION });
      prisma.examSessionRoom.findMany.mockResolvedValue([{ roomId: 'room-1' }]);
      prisma.seatingPlan.findMany.mockResolvedValue([{ roomId: 'room-1', status: SeatingPlanStatus.FINALIZED }]);
      prisma.__tx.examSession.update.mockResolvedValue({ id: 's1', status: ExamSessionStatus.IN_PROGRESS, version: 2 });

      await service.start('s1', faculty);

      expect(examSessionsService.closePendingSuspensions).toHaveBeenCalledWith(prisma.__tx, 's1', expect.stringMatching(/exam started/), faculty);
    });

    it('propagates the 404 a non-owning faculty member would get (IDOR-safe — faculty-lifecycle-ownership fix)', async () => {
      examSessionsService.findById.mockResolvedValue({ ...scheduledInPast, status: ExamSessionStatus.READY_FOR_FINALIZATION });
      examSessionOwnershipService.isOwnerOrCoInstructor.mockResolvedValue(false);

      await expect(service.start('s1', faculty)).rejects.toThrow(NotFoundException);
      expect(prisma.examSession.update).not.toHaveBeenCalled();
    });
  });

  describe('complete', () => {
    it('rejects completing a non-IN_PROGRESS session', async () => {
      examSessionsService.findById.mockResolvedValue({ id: 's1', status: ExamSessionStatus.NOTIFIED });

      await expect(service.complete('s1', faculty)).rejects.toThrow(ConflictException);
    });

    it('a second "complete" racing the first gets a 409 and writes nothing else', async () => {
      examSessionsService.findById.mockResolvedValue({ id: 's1', status: ExamSessionStatus.IN_PROGRESS });
      prisma.__tx.examSession.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(service.complete('s1', faculty)).rejects.toThrow('just completed by someone else');
      expect(prisma.__tx.examSession.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 's1', status: ExamSessionStatus.IN_PROGRESS } }),
      );
      expect(prisma.__tx.attendance.updateMany).not.toHaveBeenCalled();
      expect(auditHook.record).not.toHaveBeenCalled();
    });

    it('transitions to COMPLETED and locks every attendance row for the session in the same transaction (BR-034)', async () => {
      examSessionsService.findById.mockResolvedValue({ id: 's1', status: ExamSessionStatus.IN_PROGRESS });
      prisma.__tx.examSession.update.mockResolvedValue({ id: 's1', status: ExamSessionStatus.COMPLETED, version: 3 });

      const result = await service.complete('s1', faculty);

      expect(result.status).toBe(ExamSessionStatus.COMPLETED);
      expect(prisma.__tx.attendance.updateMany).toHaveBeenCalledWith({
        where: { quizStudentAssignment: { examSessionId: 's1' } },
        data: { locked: true },
      });
      expect(auditHook.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'UPDATE', entityType: 'ExamSession' }),
        expect.anything(),
      );
    });

    it('propagates the 404 a non-owning faculty member would get (IDOR-safe — faculty-lifecycle-ownership fix)', async () => {
      examSessionsService.findById.mockResolvedValue({ id: 's1', status: ExamSessionStatus.IN_PROGRESS });
      examSessionOwnershipService.isOwnerOrCoInstructor.mockResolvedValue(false);

      await expect(service.complete('s1', faculty)).rejects.toThrow(NotFoundException);
      expect(prisma.examSession.update).not.toHaveBeenCalled();
    });
  });
});
