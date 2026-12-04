import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { DetainReason, ExamSessionStatus, NotificationEventType, SeatingPlanStatus } from '@exam-sync/db';
import { StudentDetainService } from './student-detain.service';
import { AuthenticatedUser, ROLE } from '../../common/auth/auth.types';

const faculty: AuthenticatedUser = { id: 'user-fac', email: 'f@example.com', roles: [ROLE.FACULTY], mustChangePassword: false };
const admin: AuthenticatedUser = { id: 'user-admin', email: 'a@example.com', roles: [ROLE.ADMIN], mustChangePassword: false };

const session = {
  id: 's1',
  name: 'Mid-sem',
  status: ExamSessionStatus.ASSIGNING_STUDENTS,
  sessionDate: new Date('2026-12-10T00:00:00Z'),
};

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'qsa-1',
    quizId: 'quiz-1',
    studentId: 'stu-1',
    examSessionId: 's1',
    detainedAt: null,
    detainReason: null,
    detainNote: null,
    student: { userId: 'user-stu-1' },
    quiz: { title: 'DBMS' },
    ...overrides,
  };
}

function build() {
  const tx = {
    quizStudentAssignment: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), groupBy: jest.fn().mockResolvedValue([]) },
    seatingPlan: { count: jest.fn().mockResolvedValue(0), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    examSessionRoom: { findMany: jest.fn().mockResolvedValue([]), update: jest.fn() },
    examSessionRoomQuiz: { upsert: jest.fn() },
    examSessionRoomStudent: { create: jest.fn() },
    examSession: { findUniqueOrThrow: jest.fn().mockResolvedValue({ sessionDate: new Date(), startTime: new Date(), endTime: new Date(), emptyColumnsPlanned: false }) },
  };
  const prisma = {
    quizStudentAssignment: { findMany: jest.fn().mockResolvedValue([row()]) },
    $transaction: jest.fn((cb: any) => cb(tx)),
  };
  const auditHook = { record: jest.fn(), recordMany: jest.fn() };
  const outbox = { queueMany: jest.fn() };
  const sessions = { findById: jest.fn().mockResolvedValue(session) };
  const ownership = { isOwnerOrCoInstructor: jest.fn().mockResolvedValue(true) };
  const roomHolds = {
    usableSeatCounts: jest.fn().mockResolvedValue(new Map([['room-1', 60]])),
    heldSeatsByRoom: jest.fn().mockResolvedValue(new Map([['room-1', 0]])),
    sessionQuizIds: jest.fn().mockResolvedValue(['quiz-1']),
  };
  const service = new StudentDetainService(prisma as any, auditHook as any, outbox as any, sessions as any, ownership as any, roomHolds as any);
  return { service, prisma, tx, auditHook, outbox, sessions, ownership, roomHolds };
}

const entries = [{ student_id: 'stu-1', quiz_id: 'quiz-1' }];

describe('StudentDetainService', () => {
  describe('detain', () => {
    it('detains with the reason, audits it and notifies the student', async () => {
      const { service, tx, auditHook, outbox } = build();

      await expect(
        service.detain('s1', { entries, reason: DetainReason.ATTENDANCE_SHORTAGE, note: ' below 75% ' }, faculty),
      ).resolves.toEqual({ changed: 1, seatingReset: false });

      expect(tx.quizStudentAssignment.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['qsa-1'] }, detainedAt: null },
        data: expect.objectContaining({ detainReason: 'ATTENDANCE_SHORTAGE', detainNote: 'below 75%', detainedByUserId: 'user-fac' }),
      });
      expect(auditHook.recordMany).toHaveBeenCalledTimes(1);
      expect(auditHook.recordMany.mock.calls[0][0]).toHaveLength(1);
      const [notice] = outbox.queueMany.mock.calls[0][1];
      expect(notice).toMatchObject({
        recipientId: 'user-stu-1',
        eventType: NotificationEventType.STUDENT_DETAINED,
        payload: expect.objectContaining({ quiz_title: 'DBMS', reason_label: 'Attendance shortage', note: 'below 75%' }),
      });
    });

    it('needs a note when the reason is Other', async () => {
      const { service } = build();
      await expect(service.detain('s1', { entries, reason: DetainReason.OTHER, note: '  ' }, faculty)).rejects.toThrow(BadRequestException);
    });

    it('hides the session from faculty who do not own it (404), but lets an admin through', async () => {
      const { service, ownership } = build();
      ownership.isOwnerOrCoInstructor.mockResolvedValue(false);
      await expect(service.detain('s1', { entries, reason: DetainReason.FEE_DUES }, faculty)).rejects.toThrow(NotFoundException);
      await expect(service.detain('s1', { entries, reason: DetainReason.FEE_DUES }, admin)).resolves.toEqual({ changed: 1, seatingReset: false });
    });

    it('is refused once the session is past seating (e.g. in progress)', async () => {
      const { service, sessions } = build();
      sessions.findById.mockResolvedValue({ ...session, status: ExamSessionStatus.IN_PROGRESS });
      await expect(service.detain('s1', { entries, reason: DetainReason.FEE_DUES }, faculty)).rejects.toThrow(ConflictException);
    });

    it('is refused once any room has finalized seating', async () => {
      const { service, tx } = build();
      tx.seatingPlan.count.mockResolvedValue(1);
      await expect(service.detain('s1', { entries, reason: DetainReason.FEE_DUES }, faculty)).rejects.toThrow(/finalized/);
      expect(tx.quizStudentAssignment.updateMany).not.toHaveBeenCalled();
    });

    it('clears seating that was generated but not finalized, so it is generated again', async () => {
      const { service, tx } = build();
      tx.seatingPlan.updateMany.mockResolvedValue({ count: 2 });
      await expect(service.detain('s1', { entries, reason: DetainReason.FEE_DUES }, faculty)).resolves.toEqual({ changed: 1, seatingReset: true });
      expect(tx.seatingPlan.updateMany).toHaveBeenCalledWith({
        where: { examSessionId: 's1', status: { notIn: [SeatingPlanStatus.SUPERSEDED, SeatingPlanStatus.FINALIZED] } },
        data: { status: SeatingPlanStatus.SUPERSEDED, version: { increment: 1 } },
      });
    });

    it('404s for a student not on this session\'s roster', async () => {
      const { service, prisma } = build();
      prisma.quizStudentAssignment.findMany.mockResolvedValue([]);
      await expect(service.detain('s1', { entries, reason: DetainReason.FEE_DUES }, faculty)).rejects.toThrow(NotFoundException);
    });

    it('does nothing for a student already detained', async () => {
      const { service, prisma, outbox } = build();
      prisma.quizStudentAssignment.findMany.mockResolvedValue([row({ detainedAt: new Date() })]);
      await expect(service.detain('s1', { entries, reason: DetainReason.FEE_DUES }, faculty)).resolves.toEqual({ changed: 0, seatingReset: false });
      expect(outbox.queueMany).not.toHaveBeenCalled();
    });
  });

  describe('allow', () => {
    const detained = row({ detainedAt: new Date(), detainReason: 'FEE_DUES' });

    it('lifts the detain and notifies the student', async () => {
      const { service, prisma, tx, outbox } = build();
      prisma.quizStudentAssignment.findMany.mockResolvedValue([detained]);

      await expect(service.allow('s1', { entries }, faculty)).resolves.toEqual({ changed: 1, seatingReset: false });
      expect(tx.quizStudentAssignment.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['qsa-1'] } },
        data: { detainedAt: null, detainReason: null, detainNote: null, detainedByUserId: null },
      });
      expect(outbox.queueMany.mock.calls[0][1][0].eventType).toBe(NotificationEventType.STUDENT_DETAIN_LIFTED);
    });

    it('is refused when the allocated rooms have no space left for the student', async () => {
      const { service, prisma, tx } = build();
      prisma.quizStudentAssignment.findMany.mockResolvedValue([detained]);
      tx.examSessionRoom.findMany.mockResolvedValue([{ id: 'esr-1', roomId: 'room-1', allocatedCapacity: 60, quizBreakdown: [{ quizId: 'quiz-1', studentCount: 60 }], students: [] }]);
      tx.quizStudentAssignment.groupBy.mockResolvedValue([{ quizId: 'quiz-1', _count: { _all: 60 } }]); // rooms already full with the students who sit
      await expect(service.allow('s1', { entries }, faculty)).rejects.toThrow(/Ask for more rooms/);
      expect(tx.quizStudentAssignment.updateMany).not.toHaveBeenCalled();
    });

    it('fits when the rooms still have space (student was detained after rooms were allocated)', async () => {
      const { service, prisma, tx } = build();
      prisma.quizStudentAssignment.findMany.mockResolvedValue([detained]);
      tx.examSessionRoom.findMany.mockResolvedValue([{ id: 'esr-1', roomId: 'room-1', allocatedCapacity: 60, quizBreakdown: [{ quizId: 'quiz-1', studentCount: 60 }], students: [] }]);
      tx.quizStudentAssignment.groupBy.mockResolvedValue([{ quizId: 'quiz-1', _count: { _all: 59 } }]);
      await expect(service.allow('s1', { entries }, faculty)).resolves.toEqual({ changed: 1, seatingReset: false });
    });
  });
});
