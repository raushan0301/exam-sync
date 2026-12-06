import { ConflictException, NotFoundException } from '@nestjs/common';
import { ExamSessionStatus, Prisma, QuizStatus, QuizStudentAssignmentStatus } from '@exam-sync/db';
import { RoomHoldsService } from '../../common/room-holds/room-holds.service';
import { StudentAssignmentService } from './student-assignment.service';
import { ExamSessionsService, ExamSessionOwnershipService } from '../exam-session';
import { ConflictEngineService } from '../conflict-engine';
import { QuizzesService } from '../quiz';
import { StudentsService } from '../students';
import { EnrollmentsService } from '../enrollment';
import { AuditHookService } from '../../common/audit/audit-hook.service';
import { ImportJobsService } from '../../common/import-jobs/import-jobs.service';
import { AuthenticatedUser } from '../../common/auth/auth.types';

function buildPrismaMock() {
  // `tx` shares the SAME `quizStudentAssignment` mock as the top-level
  // object, so assertions against `prisma.quizStudentAssignment.*` see
  // calls made through `runSerializable`'s transaction client too — the
  // service always writes assignments via `tx`, never `this.prisma`
  // directly, now that Phase 10 wraps every assignment write in
  // `runSerializable`.
  const quizStudentAssignment = {
    upsert: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn().mockResolvedValue(null),
    groupBy: jest.fn().mockResolvedValue([]),
    count: jest.fn().mockResolvedValue(0),
  };
  // `examSession` is likewise shared between the top-level mock and `tx` —
  // Phase 20 now wraps `assignStudents`'s session status update in its own
  // `$transaction`, writing via `tx.examSession.update`, so assertions
  // against `prisma.examSession.update` must see calls made through that
  // transaction client too.
  const examSession = {
    update: jest.fn(),
    findUniqueOrThrow: jest.fn().mockResolvedValue({ sessionDate: new Date(), startTime: new Date(), endTime: new Date(), emptyColumnsPlanned: false }),
  };
  // Roster adds check seating/room space through the same transaction (see roster-seating-guards.ts).
  const seatingPlan = { count: jest.fn().mockResolvedValue(0), updateMany: jest.fn().mockResolvedValue({ count: 0 }) };
  const examSessionRoom = { findMany: jest.fn().mockResolvedValue([]), update: jest.fn() };
  const examSessionRoomQuiz = { upsert: jest.fn(), updateMany: jest.fn() };
  const examSessionRoomStudent = { findMany: jest.fn().mockResolvedValue([]), create: jest.fn(), delete: jest.fn() };
  const tx = { quizStudentAssignment, examSession, seatingPlan, examSessionRoom, examSessionRoomQuiz, examSessionRoomStudent };
  return {
    examSessionQuiz: { findMany: jest.fn(), findFirst: jest.fn() },
    examSession,
    quizStudentAssignment,
    seatingAssignment: { findMany: jest.fn().mockResolvedValue([]) },
    student: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn((cb: any) => cb(tx)),
    __tx: tx,
  } as any;
}

function p2002(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '5.22.0',
  });
}

/** An allocated room whose 9 places all go to quiz-1. */
function fullRoom() {
  return { id: 'esr-1', roomId: 'room-1', allocatedCapacity: 9, quizBreakdown: [{ quizId: 'quiz-1', studentCount: 9 }], students: [] as { quizId: string; studentId: string }[] };
}

const admin: AuthenticatedUser = { id: 'admin-1', email: 'admin@example.com', roles: ['ADMIN'], mustChangePassword: false };

describe('StudentAssignmentService — eligibility-derived assignment, roster add/remove, real BR-019 conflict-checking (Phase 10)', () => {
  let prisma: ReturnType<typeof buildPrismaMock>;
  let auditHook: { record: jest.Mock };
  let importJobsService: { create: jest.Mock };
  let examSessionsService: { findById: jest.Mock; findByIdScoped: jest.Mock };
  let conflictEngine: { checkSessionAssembly: jest.Mock };
  let quizzesService: { findById: jest.Mock; getBatchIds: jest.Mock };
  let studentsService: { findById: jest.Mock };
  let enrollmentsService: { findEligibleStudentIds: jest.Mock };
  let examSessionOwnershipService: { isOwnerOrCoInstructor: jest.Mock };
  let roomHolds: { usableSeatCounts: jest.Mock; heldSeatsByRoom: jest.Mock; sessionQuizIds: jest.Mock };
  let service: StudentAssignmentService;

  beforeEach(() => {
    prisma = buildPrismaMock();
    auditHook = { record: jest.fn() };
    importJobsService = { create: jest.fn() };
    examSessionsService = { findById: jest.fn(), findByIdScoped: jest.fn() };
    conflictEngine = { checkSessionAssembly: jest.fn().mockResolvedValue({ hard: [], warnings: [] }) };
    quizzesService = { findById: jest.fn(), getBatchIds: jest.fn() };
    studentsService = { findById: jest.fn() };
    enrollmentsService = { findEligibleStudentIds: jest.fn() };
    examSessionOwnershipService = { isOwnerOrCoInstructor: jest.fn().mockResolvedValue(true) };
    roomHolds = {
      usableSeatCounts: jest.fn().mockResolvedValue(new Map([['room-1', 9]])),
      heldSeatsByRoom: jest.fn().mockResolvedValue(new Map([['room-1', 0]])),
      sessionQuizIds: jest.fn().mockResolvedValue(['quiz-1']),
    };

    service = new StudentAssignmentService(
      prisma,
      auditHook as unknown as AuditHookService,
      importJobsService as unknown as ImportJobsService,
      examSessionsService as unknown as ExamSessionsService,
      conflictEngine as unknown as ConflictEngineService,
      quizzesService as unknown as QuizzesService,
      studentsService as unknown as StudentsService,
      enrollmentsService as unknown as EnrollmentsService,
      examSessionOwnershipService as unknown as ExamSessionOwnershipService,
      roomHolds as unknown as RoomHoldsService,
    );
  });

  describe('assignStudents', () => {
    const draftSession = { id: 's1', status: ExamSessionStatus.DRAFT };

    it('rejects a non-DRAFT session with 409', async () => {
      examSessionsService.findById.mockResolvedValue({ ...draftSession, status: ExamSessionStatus.CANCELLED });

      await expect(service.assignStudents('s1', admin)).rejects.toThrow(ConflictException);
      expect(prisma.examSessionQuiz.findMany).not.toHaveBeenCalled();
    });

    it('404s a faculty who owns/co-instructs none of the session\'s attached quizzes — faculty-lifecycle-ownership gate', async () => {
      examSessionsService.findById.mockResolvedValue(draftSession);
      examSessionOwnershipService.isOwnerOrCoInstructor.mockResolvedValue(false);

      await expect(service.assignStudents('s1', admin)).rejects.toThrow(NotFoundException);
      expect(prisma.examSessionQuiz.findMany).not.toHaveBeenCalled();
    });

    it('rejects a DRAFT session with no actively-attached quizzes with 409', async () => {
      examSessionsService.findById.mockResolvedValue(draftSession);
      prisma.examSessionQuiz.findMany.mockResolvedValue([]);

      await expect(service.assignStudents('s1', admin)).rejects.toThrow(ConflictException);
      expect(prisma.examSession.update).not.toHaveBeenCalled();
    });

    it('derives eligible students per attached quiz, upserts one assignment per (quiz, student), never seats a student in two quizzes of one session, and transitions DRAFT -> ASSIGNING_STUDENTS', async () => {
      examSessionsService.findById.mockResolvedValue(draftSession);
      prisma.examSessionQuiz.findMany.mockResolvedValue([{ quizId: 'quiz-1' }, { quizId: 'quiz-2' }]);
      quizzesService.findById.mockImplementation((id: string) =>
        Promise.resolve({ id, subjectId: `subj-${id}`, academicYear: '2026', semester: 1, status: QuizStatus.APPROVED }),
      );
      quizzesService.getBatchIds.mockResolvedValue(['batch-A']);
      enrollmentsService.findEligibleStudentIds.mockImplementation((subjectId: string) =>
        Promise.resolve(subjectId === 'subj-quiz-1' ? ['student-1', 'student-2'] : ['student-2']),
      );
      prisma.quizStudentAssignment.upsert.mockImplementation(({ create }: any) =>
        Promise.resolve({ id: `${create.quizId}:${create.studentId}`, ...create }),
      );
      prisma.examSession.update.mockResolvedValue({ ...draftSession, status: ExamSessionStatus.ASSIGNING_STUDENTS, version: 2 });
      importJobsService.create.mockResolvedValue({
        id: 'job-1',
        status: 'COMPLETED',
        totalRows: 3,
        successCount: 3,
        failureCount: 0,
      });

      const result = await service.assignStudents('s1', admin);

      // (quiz-1,student-1), (quiz-1,student-2) — student-2 is NOT also put in quiz-2: same session, same time (BR-019).
      expect(prisma.quizStudentAssignment.upsert).toHaveBeenCalledTimes(2);
      expect(prisma.quizStudentAssignment.upsert).not.toHaveBeenCalledWith(
        expect.objectContaining({ create: expect.objectContaining({ quizId: 'quiz-2', studentId: 'student-2' }) }),
      );
      expect(prisma.examSession.update).toHaveBeenCalledWith({
        where: { id: 's1' },
        data: { status: ExamSessionStatus.ASSIGNING_STUDENTS, version: { increment: 1 } },
      });
      expect(importJobsService.create).toHaveBeenCalledWith(
        expect.objectContaining({ resourceType: 'quiz_student_assignments', totalRows: 3, successCount: 2, failureCount: 1 }),
      );
      expect(result.examSession.status).toBe(ExamSessionStatus.ASSIGNING_STUDENTS);
      expect(result.importJob.id).toBe('job-1');
    });

    it('a student with a DROPPED enrollment is excluded — never even attempted', async () => {
      examSessionsService.findById.mockResolvedValue(draftSession);
      prisma.examSessionQuiz.findMany.mockResolvedValue([{ quizId: 'quiz-1' }]);
      quizzesService.findById.mockResolvedValue({ id: 'quiz-1', subjectId: 'subj-1', academicYear: '2026', semester: 1 });
      quizzesService.getBatchIds.mockResolvedValue(['batch-A']);
      enrollmentsService.findEligibleStudentIds.mockResolvedValue([]); // EnrollmentsService itself excludes DROPPED (BR-006) — asserted in its own spec
      prisma.examSession.update.mockResolvedValue({ ...draftSession, status: ExamSessionStatus.ASSIGNING_STUDENTS, version: 2 });
      importJobsService.create.mockResolvedValue({ id: 'job-1', status: 'COMPLETED', totalRows: 0, successCount: 0, failureCount: 0 });

      await service.assignStudents('s1', admin);

      expect(prisma.quizStudentAssignment.upsert).not.toHaveBeenCalled();
    });

    it('one duplicate-assignment race (P2002) is recorded as a row failure, not a thrown error that aborts the whole batch', async () => {
      examSessionsService.findById.mockResolvedValue(draftSession);
      prisma.examSessionQuiz.findMany.mockResolvedValue([{ quizId: 'quiz-1' }]);
      quizzesService.findById.mockResolvedValue({ id: 'quiz-1', subjectId: 'subj-1', academicYear: '2026', semester: 1 });
      quizzesService.getBatchIds.mockResolvedValue(['batch-A']);
      enrollmentsService.findEligibleStudentIds.mockResolvedValue(['student-1', 'student-2']);
      prisma.quizStudentAssignment.upsert
        .mockRejectedValueOnce(p2002())
        .mockResolvedValueOnce({ id: 'quiz-1:student-2' });
      prisma.examSession.update.mockResolvedValue({ ...draftSession, status: ExamSessionStatus.ASSIGNING_STUDENTS, version: 2 });
      importJobsService.create.mockResolvedValue({ id: 'job-1', status: 'COMPLETED', totalRows: 2, successCount: 1, failureCount: 1 });

      await service.assignStudents('s1', admin);

      expect(importJobsService.create).toHaveBeenCalledWith(
        expect.objectContaining({ successCount: 1, failureCount: 1 }),
      );
      // Still transitions the session even with one row-level failure — EC-044's "partial, not all-or-nothing" semantics.
      expect(prisma.examSession.update).toHaveBeenCalled();
    });

    it('re-running assign-students on the same session after it left DRAFT is rejected (session-level idempotency guard)', async () => {
      examSessionsService.findById.mockResolvedValue({ id: 's1', status: ExamSessionStatus.ASSIGNING_STUDENTS });

      await expect(service.assignStudents('s1', admin)).rejects.toThrow(ConflictException);
    });

    it('BR-019: a student the real Conflict Engine flags as STUDENT_OVERLAP is skipped (row-level FAILURE), never assigned', async () => {
      examSessionsService.findById.mockResolvedValue(draftSession);
      prisma.examSessionQuiz.findMany.mockResolvedValue([{ quizId: 'quiz-1' }]);
      quizzesService.findById.mockResolvedValue({ id: 'quiz-1', subjectId: 'subj-1', academicYear: '2026', semester: 1 });
      quizzesService.getBatchIds.mockResolvedValue(['batch-A']);
      enrollmentsService.findEligibleStudentIds.mockResolvedValue(['student-1', 'student-2']);
      conflictEngine.checkSessionAssembly.mockResolvedValue({
        hard: [
          {
            type: 'STUDENT_OVERLAP',
            studentId: 'student-1',
            conflictingExamSessionId: 'other-session',
            message: 'Test Student (100001) already has an active assignment in "Other Exam", whose time window overlaps this session (BR-019).',
          },
        ],
        warnings: [],
      });
      prisma.__tx.quizStudentAssignment.upsert.mockResolvedValue({ id: 'quiz-1:student-2' });
      prisma.examSession.update.mockResolvedValue({ ...draftSession, status: ExamSessionStatus.ASSIGNING_STUDENTS, version: 2 });
      importJobsService.create.mockResolvedValue({ id: 'job-1', status: 'COMPLETED', totalRows: 2, successCount: 1, failureCount: 1 });

      await service.assignStudents('s1', admin);

      expect(prisma.quizStudentAssignment.upsert).toHaveBeenCalledTimes(1);
      expect(prisma.quizStudentAssignment.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ create: expect.objectContaining({ studentId: 'student-2' }) }),
      );
      expect(importJobsService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          successCount: 1,
          failureCount: 1,
          results: expect.arrayContaining([
            expect.objectContaining({ status: 'FAILURE', error: expect.stringContaining('BR-019') }),
          ]),
        }),
      );
    });

    it('opens one SERIALIZABLE transaction per attached quiz, checking the real Conflict Engine INSIDE it before writing', async () => {
      examSessionsService.findById.mockResolvedValue(draftSession);
      prisma.examSessionQuiz.findMany.mockResolvedValue([{ quizId: 'quiz-1' }]);
      quizzesService.findById.mockResolvedValue({ id: 'quiz-1', subjectId: 'subj-1', academicYear: '2026', semester: 1 });
      quizzesService.getBatchIds.mockResolvedValue(['batch-A']);
      enrollmentsService.findEligibleStudentIds.mockResolvedValue(['student-1']);
      prisma.__tx.quizStudentAssignment.upsert.mockResolvedValue({ id: 'quiz-1:student-1' });
      prisma.examSession.update.mockResolvedValue({ ...draftSession, status: ExamSessionStatus.ASSIGNING_STUDENTS, version: 2 });
      importJobsService.create.mockResolvedValue({ id: 'job-1', status: 'COMPLETED', totalRows: 1, successCount: 1, failureCount: 0 });

      await service.assignStudents('s1', admin);

      expect(prisma.$transaction).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({ isolationLevel: 'Serializable' }),
      );
      expect(conflictEngine.checkSessionAssembly).toHaveBeenCalledWith(
        expect.objectContaining({ examSessionId: 's1', quizIds: ['quiz-1'] }),
        prisma.__tx,
      );
    });
  });

  describe('addRosterEntries — bulk add from the roster side panel', () => {
    it('adds the addable students and reports the rest as skipped (ineligible, clash, other quiz here, already on roster)', async () => {
      examSessionsService.findById.mockResolvedValue({ id: 's1', status: ExamSessionStatus.ASSIGNING_STUDENTS });
      prisma.examSessionQuiz.findFirst.mockResolvedValue({ examSessionId: 's1', quizId: 'quiz-1' });
      quizzesService.findById.mockResolvedValue({ id: 'quiz-1', title: 'DBMS Quiz', subjectId: 'subj-1', academicYear: '2026', semester: 1 });
      quizzesService.getBatchIds.mockResolvedValue(['batch-A']);
      enrollmentsService.findEligibleStudentIds.mockResolvedValue(['ok', 'clash', 'other', 'already']);
      prisma.student.findMany.mockResolvedValue(
        ['ok', 'clash', 'other', 'already', 'outsider'].map((id) => ({ id, name: `Name ${id}`, rollNumber: `R-${id}` })),
      );
      prisma.quizStudentAssignment.findMany
        .mockResolvedValueOnce([{ id: 'qsa-already', studentId: 'already', quizId: 'quiz-1', examSessionId: 's1', status: QuizStudentAssignmentStatus.ASSIGNED }])
        .mockResolvedValueOnce([{ studentId: 'other', quiz: { title: 'OS Quiz' } }]);
      conflictEngine.checkSessionAssembly.mockResolvedValue({
        hard: [{ type: 'STUDENT_OVERLAP', studentId: 'clash', message: 'Name clash already sits Physics at this time.' }],
        warnings: [],
      });
      prisma.quizStudentAssignment.upsert.mockImplementation(async ({ create }: any) => ({ id: `qsa-${create.studentId}`, ...create }));

      const result = await service.addRosterEntries(
        's1',
        { quiz_id: 'quiz-1', student_ids: ['ok', 'clash', 'other', 'already', 'outsider'] },
        admin,
      );

      expect(result.added).toBe(1);
      expect(result.already_on_roster).toBe(1);
      expect(result.skipped.map((s) => [s.student_id, s.reason])).toEqual([
        ['outsider', 'NOT_ELIGIBLE'],
        ['clash', 'CLASH'],
        ['other', 'OTHER_QUIZ'],
      ]);
      expect(prisma.quizStudentAssignment.upsert).toHaveBeenCalledTimes(1);
      expect(prisma.quizStudentAssignment.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ studentId: 'ok' }) }));
      expect(auditHook.record).toHaveBeenCalledTimes(1);
    });

    it('refuses once seating is finalized (session past the roster steps)', async () => {
      examSessionsService.findById.mockResolvedValue({ id: 's1', status: ExamSessionStatus.FINALIZED });
      await expect(service.addRosterEntries('s1', { quiz_id: 'quiz-1', student_ids: ['ok'] }, admin)).rejects.toThrow(ConflictException);
    });
  });

  describe('addRosterEntry — manual add (EC-015), still BR-005-eligibility-gated', () => {
    const activeSession = { id: 's1', status: ExamSessionStatus.DRAFT };

    it('404s if the target quiz is not actively attached to this session', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      prisma.examSessionQuiz.findFirst.mockResolvedValue(null);

      await expect(
        service.addRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1' }, admin),
      ).rejects.toThrow(NotFoundException);
    });

    it('rejects modifying the roster of a CANCELLED session', async () => {
      examSessionsService.findById.mockResolvedValue({ ...activeSession, status: ExamSessionStatus.CANCELLED });

      await expect(
        service.addRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1' }, admin),
      ).rejects.toThrow(ConflictException);
      expect(prisma.examSessionQuiz.findFirst).not.toHaveBeenCalled();
    });

    it('404s a faculty who owns/co-instructs none of the session\'s attached quizzes — faculty-lifecycle-ownership gate', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      examSessionOwnershipService.isOwnerOrCoInstructor.mockResolvedValue(false);

      await expect(
        service.addRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1' }, admin),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.examSessionQuiz.findFirst).not.toHaveBeenCalled();
    });

    it('rejects an ineligible student (not ENROLLED in the quiz subject/batch) with 409', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      prisma.examSessionQuiz.findFirst.mockResolvedValue({ examSessionId: 's1', quizId: 'quiz-1' });
      studentsService.findById.mockResolvedValue({ id: 'student-1' });
      quizzesService.findById.mockResolvedValue({ id: 'quiz-1', subjectId: 'subj-1', academicYear: '2026', semester: 1 });
      quizzesService.getBatchIds.mockResolvedValue(['batch-A']);
      enrollmentsService.findEligibleStudentIds.mockResolvedValue(['some-other-student']);

      await expect(
        service.addRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1' }, admin),
      ).rejects.toThrow(ConflictException);
      expect(prisma.quizStudentAssignment.upsert).not.toHaveBeenCalled();
    });

    it('adds an eligible student and audits it as CREATE when no prior row existed', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      prisma.examSessionQuiz.findFirst.mockResolvedValue({ examSessionId: 's1', quizId: 'quiz-1' });
      studentsService.findById.mockResolvedValue({ id: 'student-1' });
      quizzesService.findById.mockResolvedValue({ id: 'quiz-1', subjectId: 'subj-1', academicYear: '2026', semester: 1 });
      quizzesService.getBatchIds.mockResolvedValue(['batch-A']);
      enrollmentsService.findEligibleStudentIds.mockResolvedValue(['student-1']);
      prisma.quizStudentAssignment.findUnique.mockResolvedValue(null);
      prisma.quizStudentAssignment.upsert.mockResolvedValue({
        id: 'a1',
        quizId: 'quiz-1',
        studentId: 'student-1',
        status: QuizStudentAssignmentStatus.ASSIGNED,
      });

      await service.addRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1' }, admin);

      expect(auditHook.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'CREATE', entityType: 'QuizStudentAssignment' }),
        expect.anything(),
      );
    });

    function mockEligibleAdd() {
      prisma.examSessionQuiz.findFirst.mockResolvedValue({ examSessionId: 's1', quizId: 'quiz-1' });
      studentsService.findById.mockResolvedValue({ id: 'student-1', name: 'Asha', rollNumber: 'R1' });
      quizzesService.findById.mockResolvedValue({ id: 'quiz-1', title: 'DBMS', subjectId: 'subj-1', academicYear: '2026', semester: 1 });
      quizzesService.getBatchIds.mockResolvedValue(['batch-A']);
      enrollmentsService.findEligibleStudentIds.mockResolvedValue(['student-1']);
      prisma.quizStudentAssignment.findUnique.mockResolvedValue(null);
    }

    it('refuses once the session is past seating (a late student would have no seat)', async () => {
      examSessionsService.findById.mockResolvedValue({ ...activeSession, status: ExamSessionStatus.READY_FOR_FINALIZATION });
      mockEligibleAdd();

      await expect(service.addRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1' }, admin)).rejects.toThrow(/before seating is finalized/);
      expect(prisma.quizStudentAssignment.upsert).not.toHaveBeenCalled();
    });

    it('refuses when the student already sits another quiz of this session (same time)', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      mockEligibleAdd();
      prisma.quizStudentAssignment.findFirst.mockResolvedValue({ quiz: { title: 'Networks' } });

      await expect(service.addRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1' }, admin)).rejects.toThrow(/already sits "Networks"/);
      expect(prisma.quizStudentAssignment.upsert).not.toHaveBeenCalled();
    });

    it('refuses when the allocated rooms have no space left for this quiz', async () => {
      examSessionsService.findById.mockResolvedValue({ ...activeSession, status: ExamSessionStatus.SEATING_GENERATION });
      mockEligibleAdd();
      prisma.__tx.examSessionRoom.findMany.mockResolvedValue([fullRoom()]);
      prisma.quizStudentAssignment.groupBy.mockResolvedValue([{ quizId: 'quiz-1', _count: { _all: 9 } }]);

      await expect(service.addRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1' }, admin)).rejects.toThrow(/cannot be added\. Ask for more rooms/);
      expect(prisma.quizStudentAssignment.upsert).not.toHaveBeenCalled();
    });

    it('takes a physically free seat in an allocated room (e.g. one more seat than the share) and reserves it', async () => {
      examSessionsService.findById.mockResolvedValue({ ...activeSession, status: ExamSessionStatus.SEATING_GENERATION });
      mockEligibleAdd();
      prisma.__tx.examSessionRoom.findMany.mockResolvedValue([fullRoom()]);
      roomHolds.usableSeatCounts.mockResolvedValue(new Map([['room-1', 12]]));
      roomHolds.heldSeatsByRoom.mockResolvedValue(new Map([['room-1', 2]])); // another exam holds 2: 12 - 2 - 9 = 1 free
      prisma.quizStudentAssignment.groupBy.mockResolvedValue([{ quizId: 'quiz-1', _count: { _all: 9 } }]);
      prisma.quizStudentAssignment.upsert.mockResolvedValue({ id: 'a1', quizId: 'quiz-1', studentId: 'student-1', status: QuizStudentAssignmentStatus.ASSIGNED });

      await service.addRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1' }, admin);

      expect(prisma.__tx.examSessionRoom.update).toHaveBeenCalledWith({ where: { id: 'esr-1' }, data: { allocatedCapacity: { increment: 1 } } });
      expect(prisma.__tx.examSessionRoomQuiz.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { studentCount: { increment: 1 } } }));
    });

    it('puts a new student on a room list (rooms with recorded students) into the free seat', async () => {
      examSessionsService.findById.mockResolvedValue({ ...activeSession, status: ExamSessionStatus.SEATING_GENERATION });
      mockEligibleAdd();
      prisma.__tx.examSessionRoom.findMany.mockResolvedValue([
        { ...fullRoom(), students: Array.from({ length: 9 }, (_, i) => ({ quizId: 'quiz-1', studentId: `s-${i}` })) },
      ]);
      roomHolds.usableSeatCounts.mockResolvedValue(new Map([['room-1', 10]]));
      prisma.quizStudentAssignment.upsert.mockResolvedValue({ id: 'a1', quizId: 'quiz-1', studentId: 'student-1', status: QuizStudentAssignmentStatus.ASSIGNED });

      await service.addRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1' }, admin);

      expect(prisma.__tx.examSessionRoomStudent.create).toHaveBeenCalledWith({ data: { examSessionRoomId: 'esr-1', quizId: 'quiz-1', studentId: 'student-1' } });
    });

    it('clears generated-but-unfinalized seating after adding a student into a room with space', async () => {
      examSessionsService.findById.mockResolvedValue({ ...activeSession, status: ExamSessionStatus.SEATING_GENERATION });
      mockEligibleAdd();
      prisma.__tx.examSessionRoom.findMany.mockResolvedValue([{ ...fullRoom(), allocatedCapacity: 10, quizBreakdown: [{ quizId: 'quiz-1', studentCount: 10 }] }]);
      prisma.quizStudentAssignment.groupBy.mockResolvedValue([{ quizId: 'quiz-1', _count: { _all: 9 } }]);
      prisma.quizStudentAssignment.upsert.mockResolvedValue({ id: 'a1', quizId: 'quiz-1', studentId: 'student-1', status: QuizStudentAssignmentStatus.ASSIGNED });

      await service.addRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1' }, admin);

      expect(prisma.__tx.seatingPlan.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'SUPERSEDED' }) }),
      );
    });

    it('is idempotent: re-adding an already-ASSIGNED student is a no-op, no upsert call', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      prisma.examSessionQuiz.findFirst.mockResolvedValue({ examSessionId: 's1', quizId: 'quiz-1' });
      studentsService.findById.mockResolvedValue({ id: 'student-1' });
      quizzesService.findById.mockResolvedValue({ id: 'quiz-1', subjectId: 'subj-1', academicYear: '2026', semester: 1 });
      quizzesService.getBatchIds.mockResolvedValue(['batch-A']);
      enrollmentsService.findEligibleStudentIds.mockResolvedValue(['student-1']);
      const existing = { id: 'a1', quizId: 'quiz-1', studentId: 'student-1', status: QuizStudentAssignmentStatus.ASSIGNED };
      prisma.quizStudentAssignment.findUnique.mockResolvedValue(existing);

      const result = await service.addRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1' }, admin);

      expect(result).toBe(existing);
      expect(prisma.quizStudentAssignment.upsert).not.toHaveBeenCalled();
      expect(auditHook.record).not.toHaveBeenCalled();
    });

    it('reactivates a previously-CANCELLED assignment and audits it as REACTIVATE', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      prisma.examSessionQuiz.findFirst.mockResolvedValue({ examSessionId: 's1', quizId: 'quiz-1' });
      studentsService.findById.mockResolvedValue({ id: 'student-1' });
      quizzesService.findById.mockResolvedValue({ id: 'quiz-1', subjectId: 'subj-1', academicYear: '2026', semester: 1 });
      quizzesService.getBatchIds.mockResolvedValue(['batch-A']);
      enrollmentsService.findEligibleStudentIds.mockResolvedValue(['student-1']);
      const existing = { id: 'a1', quizId: 'quiz-1', studentId: 'student-1', status: QuizStudentAssignmentStatus.CANCELLED };
      prisma.quizStudentAssignment.findUnique.mockResolvedValue(existing);
      prisma.quizStudentAssignment.upsert.mockResolvedValue({ ...existing, status: QuizStudentAssignmentStatus.ASSIGNED, cancelledAt: null });

      await service.addRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1' }, admin);

      expect(prisma.quizStudentAssignment.upsert).toHaveBeenCalledWith({
        where: { quizId_studentId: { quizId: 'quiz-1', studentId: 'student-1' } },
        create: { quizId: 'quiz-1', examSessionId: 's1', studentId: 'student-1', status: QuizStudentAssignmentStatus.ASSIGNED },
        update: { examSessionId: 's1', status: QuizStudentAssignmentStatus.ASSIGNED, assignedAt: expect.any(Date), cancelledAt: null },
      });
      expect(auditHook.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'REACTIVATE' }),
        expect.anything(),
      );
    });

    it('translates a genuine duplicate-assignment race (P2002) into a ConflictException (ADR-003 item b)', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      prisma.examSessionQuiz.findFirst.mockResolvedValue({ examSessionId: 's1', quizId: 'quiz-1' });
      studentsService.findById.mockResolvedValue({ id: 'student-1' });
      quizzesService.findById.mockResolvedValue({ id: 'quiz-1', subjectId: 'subj-1', academicYear: '2026', semester: 1 });
      quizzesService.getBatchIds.mockResolvedValue(['batch-A']);
      enrollmentsService.findEligibleStudentIds.mockResolvedValue(['student-1']);
      prisma.quizStudentAssignment.findUnique.mockResolvedValue(null);
      prisma.quizStudentAssignment.upsert.mockRejectedValue(p2002());

      await expect(
        service.addRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1' }, admin),
      ).rejects.toThrow(ConflictException);
    });

    it('BR-019: rejects a manual add when the real Conflict Engine reports STUDENT_OVERLAP for this student — checked INSIDE the same SERIALIZABLE transaction as the write', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      prisma.examSessionQuiz.findFirst.mockResolvedValue({ examSessionId: 's1', quizId: 'quiz-1' });
      studentsService.findById.mockResolvedValue({ id: 'student-1' });
      quizzesService.findById.mockResolvedValue({ id: 'quiz-1', subjectId: 'subj-1', academicYear: '2026', semester: 1 });
      quizzesService.getBatchIds.mockResolvedValue(['batch-A']);
      enrollmentsService.findEligibleStudentIds.mockResolvedValue(['student-1']);
      prisma.quizStudentAssignment.findUnique.mockResolvedValue(null);
      conflictEngine.checkSessionAssembly.mockResolvedValue({
        hard: [{ type: 'STUDENT_OVERLAP', studentId: 'student-1', conflictingExamSessionId: 'other-session', message: 'Student "student-1" overlaps.' }],
        warnings: [],
      });

      await expect(
        service.addRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1' }, admin),
      ).rejects.toThrow(ConflictException);
      expect(prisma.quizStudentAssignment.upsert).not.toHaveBeenCalled();
      expect(conflictEngine.checkSessionAssembly).toHaveBeenCalledWith(
        expect.objectContaining({ examSessionId: 's1', quizIds: ['quiz-1'] }),
        prisma.__tx,
      );
    });

    it('a STUDENT_OVERLAP conflict for a DIFFERENT student does not block this add', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      prisma.examSessionQuiz.findFirst.mockResolvedValue({ examSessionId: 's1', quizId: 'quiz-1' });
      studentsService.findById.mockResolvedValue({ id: 'student-1' });
      quizzesService.findById.mockResolvedValue({ id: 'quiz-1', subjectId: 'subj-1', academicYear: '2026', semester: 1 });
      quizzesService.getBatchIds.mockResolvedValue(['batch-A']);
      enrollmentsService.findEligibleStudentIds.mockResolvedValue(['student-1']);
      prisma.quizStudentAssignment.findUnique.mockResolvedValue(null);
      conflictEngine.checkSessionAssembly.mockResolvedValue({
        hard: [{ type: 'STUDENT_OVERLAP', studentId: 'SOME-OTHER-STUDENT', message: 'unrelated' }],
        warnings: [],
      });
      prisma.__tx.quizStudentAssignment.upsert.mockResolvedValue({
        id: 'a1', quizId: 'quiz-1', studentId: 'student-1', status: QuizStudentAssignmentStatus.ASSIGNED,
      });

      const result = await service.addRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1' }, admin);

      expect(result.studentId).toBe('student-1');
    });
  });

  describe('removeRosterEntry — cancellation (EC-016), status change only, never a delete', () => {
    it('404s a faculty who owns/co-instructs none of the session\'s attached quizzes — faculty-lifecycle-ownership gate', async () => {
      examSessionsService.findById.mockResolvedValue({ id: 's1', status: ExamSessionStatus.ASSIGNING_STUDENTS });
      examSessionOwnershipService.isOwnerOrCoInstructor.mockResolvedValue(false);

      await expect(
        service.removeRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1', reason: 'Withdrew' }, admin),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.quizStudentAssignment.findUnique).not.toHaveBeenCalled();
    });

    it('404s when no assignment exists for (quiz, student) in this session', async () => {
      examSessionsService.findById.mockResolvedValue({ id: 's1', status: ExamSessionStatus.ASSIGNING_STUDENTS });
      prisma.quizStudentAssignment.findUnique.mockResolvedValue(null);

      await expect(
        service.removeRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1', reason: 'Withdrew' }, admin),
      ).rejects.toThrow(NotFoundException);
    });

    it('404s when the assignment exists but belongs to a DIFFERENT exam session', async () => {
      examSessionsService.findById.mockResolvedValue({ id: 's1', status: ExamSessionStatus.ASSIGNING_STUDENTS });
      prisma.quizStudentAssignment.findUnique.mockResolvedValue({
        id: 'a1', examSessionId: 'OTHER-SESSION', quizId: 'quiz-1', studentId: 'student-1', status: QuizStudentAssignmentStatus.ASSIGNED,
      });

      await expect(
        service.removeRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1', reason: 'Withdrew' }, admin),
      ).rejects.toThrow(NotFoundException);
    });

    it('rejects cancelling an already-CANCELLED assignment with 409', async () => {
      examSessionsService.findById.mockResolvedValue({ id: 's1', status: ExamSessionStatus.ASSIGNING_STUDENTS });
      prisma.quizStudentAssignment.findUnique.mockResolvedValue({
        id: 'a1', examSessionId: 's1', quizId: 'quiz-1', studentId: 'student-1', status: QuizStudentAssignmentStatus.CANCELLED,
      });

      await expect(
        service.removeRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1', reason: 'Withdrew' }, admin),
      ).rejects.toThrow(ConflictException);
    });

    it('cancels an ASSIGNED entry — status change, audited with the given reason, never a physical delete', async () => {
      examSessionsService.findById.mockResolvedValue({ id: 's1', status: ExamSessionStatus.ASSIGNING_STUDENTS });
      const existing = { id: 'a1', examSessionId: 's1', quizId: 'quiz-1', studentId: 'student-1', status: QuizStudentAssignmentStatus.ASSIGNED };
      prisma.quizStudentAssignment.findUnique.mockResolvedValue(existing);
      prisma.quizStudentAssignment.update.mockResolvedValue({ ...existing, status: QuizStudentAssignmentStatus.CANCELLED, cancelledAt: new Date() });

      const result = await service.removeRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1', reason: 'Dropped subject' }, admin);

      expect(result.status).toBe(QuizStudentAssignmentStatus.CANCELLED);
      expect(prisma.quizStudentAssignment.update).toHaveBeenCalledWith({
        where: { id: 'a1' },
        data: { status: QuizStudentAssignmentStatus.CANCELLED, cancelledAt: expect.any(Date) },
      });
      expect(auditHook.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'DEACTIVATE', entityType: 'QuizStudentAssignment', reason: 'Dropped subject' }),
        expect.anything(),
      );
    });
    it('refuses once seating is finalized (the student already has a fixed seat)', async () => {
      examSessionsService.findById.mockResolvedValue({ id: 's1', status: ExamSessionStatus.SEATING_GENERATION });
      prisma.quizStudentAssignment.findUnique.mockResolvedValue({ id: 'a1', examSessionId: 's1', quizId: 'quiz-1', studentId: 'student-1', status: QuizStudentAssignmentStatus.ASSIGNED });
      prisma.__tx.seatingPlan.count.mockResolvedValue(1);

      await expect(
        service.removeRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1', reason: 'Withdrew' }, admin),
      ).rejects.toThrow(/students can no longer be removed/);
      expect(prisma.quizStudentAssignment.update).not.toHaveBeenCalled();
    });

    it('frees the student\'s listed place in a room and clears generated seating', async () => {
      examSessionsService.findById.mockResolvedValue({ id: 's1', status: ExamSessionStatus.SEATING_GENERATION });
      const existing = { id: 'a1', examSessionId: 's1', quizId: 'quiz-1', studentId: 'student-1', status: QuizStudentAssignmentStatus.ASSIGNED };
      prisma.quizStudentAssignment.findUnique.mockResolvedValue(existing);
      prisma.quizStudentAssignment.update.mockResolvedValue({ ...existing, status: QuizStudentAssignmentStatus.CANCELLED });
      prisma.__tx.examSessionRoomStudent.findMany.mockResolvedValue([{ examSessionRoomId: 'esr-1', quizId: 'quiz-1', studentId: 'student-1' }]);

      await service.removeRosterEntry('s1', 'student-1', { quiz_id: 'quiz-1', reason: 'Withdrew' }, admin);

      expect(prisma.__tx.examSessionRoomStudent.delete).toHaveBeenCalled();
      expect(prisma.__tx.examSessionRoomQuiz.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ examSessionRoomId: 'esr-1', quizId: 'quiz-1' }), data: { studentCount: { decrement: 1 } } }),
      );
      expect(prisma.__tx.seatingPlan.updateMany).toHaveBeenCalled();
    });
  });

  describe('getRoster — scoped listing', () => {
    it('delegates authorization to ExamSessionsService.findByIdScoped before listing anything', async () => {
      examSessionsService.findByIdScoped.mockRejectedValue(new NotFoundException());
      prisma.quizStudentAssignment.findMany.mockResolvedValue([]);

      await expect(service.getRoster('s1', admin, {})).rejects.toThrow(NotFoundException);
      expect(prisma.quizStudentAssignment.findMany).not.toHaveBeenCalled();
    });

    it('returns a paginated page of roster rows for the session', async () => {
      examSessionsService.findByIdScoped.mockResolvedValue({ id: 's1' });
      prisma.quizStudentAssignment.findMany.mockResolvedValue([
        {
          id: 'a1',
          quizId: 'quiz-1',
          studentId: 'student-1',
          status: QuizStudentAssignmentStatus.ASSIGNED,
          quiz: { title: 'DBMS Quiz', subject: { code: 'CS301' } },
          student: { name: 'Test Student', rollNumber: '100001', batch: { year: '2024', section: 'A', subsection: 'A1' } },
        },
      ]);

      const result = await service.getRoster('s1', admin, {});

      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toEqual(
        expect.objectContaining({ quizTitle: 'DBMS Quiz', studentName: 'Test Student', studentRollNumber: '100001' }),
      );
      expect(result.items[0]).not.toHaveProperty('quiz');
      expect(result.items[0]).not.toHaveProperty('student');
      expect(result.next_cursor).toBeNull();
    });

    it('filters by status when provided', async () => {
      examSessionsService.findByIdScoped.mockResolvedValue({ id: 's1' });
      prisma.quizStudentAssignment.findMany.mockResolvedValue([]);

      await service.getRoster('s1', admin, { status: QuizStudentAssignmentStatus.CANCELLED });

      expect(prisma.quizStudentAssignment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { examSessionId: 's1', status: QuizStudentAssignmentStatus.CANCELLED },
        }),
      );
    });

    it('searches name/roll number, narrows by view, returns chip counts and the seat from generated seating', async () => {
      examSessionsService.findByIdScoped.mockResolvedValue({ id: 's1' });
      prisma.quizStudentAssignment.findMany.mockResolvedValue([
        {
          id: 'a1',
          quizId: 'quiz-1',
          studentId: 'student-1',
          status: QuizStudentAssignmentStatus.ASSIGNED,
          detainedAt: null,
          quiz: { title: 'DBMS Quiz', subject: { code: 'CS301' } },
          student: { name: 'Aarav', rollNumber: 'CS24-018', batch: { year: '2024', section: 'A', subsection: 'A1' } },
        },
      ]);
      prisma.quizStudentAssignment.groupBy.mockResolvedValue([
        { status: QuizStudentAssignmentStatus.ASSIGNED, _count: { _all: 5 } },
        { status: QuizStudentAssignmentStatus.CANCELLED, _count: { _all: 2 } },
      ]);
      prisma.quizStudentAssignment.count.mockResolvedValue(1);
      prisma.seatingAssignment.findMany.mockResolvedValue([
        {
          studentId: 'student-1',
          quizId: 'quiz-1',
          seat: { seatLabel: 'R2-C3' },
          seatingPlan: { status: 'VALIDATED', room: { building: 'Hall', roomNumber: 'A-204' } },
        },
      ]);

      const result = await service.getRoster('s1', admin, { view: 'active', q: ' aar ' });

      expect(prisma.quizStudentAssignment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            examSessionId: 's1',
            status: QuizStudentAssignmentStatus.ASSIGNED,
            detainedAt: null,
            student: { OR: [{ name: { contains: 'aar', mode: 'insensitive' } }, { rollNumber: { contains: 'aar', mode: 'insensitive' } }] },
          },
        }),
      );
      expect(result.counts).toEqual({ all: 5, active: 4, detained: 1, removed: 2 });
      expect(result.items[0]).toEqual(
        expect.objectContaining({ batchLabel: '2024 A/A1', subjectCode: 'CS301', seat: { room: 'A-204', seatLabel: 'R2-C3', finalized: false } }),
      );
    });

    it("resolves the quiz's title off this row's own quiz relation — stays correct even after cancellation detaches the quiz from the session's active-attachment list", async () => {
      examSessionsService.findByIdScoped.mockResolvedValue({ id: 's1', status: 'CANCELLED', quizzes: [] });
      prisma.quizStudentAssignment.findMany.mockResolvedValue([
        {
          id: 'a1',
          quizId: 'quiz-1',
          studentId: 'student-1',
          status: QuizStudentAssignmentStatus.ASSIGNED,
          quiz: { title: 'DBMS Quiz', subject: { code: 'CS301' } },
          student: { name: 'Test Student', rollNumber: '100001', batch: { year: '2024', section: 'A', subsection: 'A1' } },
        },
      ]);

      const result = await service.getRoster('s1', admin, {});

      expect(result.items[0].quizTitle).toBe('DBMS Quiz');
    });
  });
});
