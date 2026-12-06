import { ConflictException, NotFoundException } from '@nestjs/common';
import { ExamSessionStatus, InvigilatorRole, Prisma } from '@exam-sync/db';
import { InvigilationService } from './invigilation.service';
import { ExamSessionsService, ExamSessionOwnershipService } from '../exam-session';
import { FacultyService } from '../faculty';
import { ConflictEngineService } from '../conflict-engine';
import { AuditHookService } from '../../common/audit/audit-hook.service';
import { NotificationsOutboxService } from '../../common/notifications-outbox/notifications-outbox.service';
import { AuthenticatedUser, ROLE } from '../../common/auth/auth.types';

function p2002(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '5.22.0',
  });
}

function buildPrismaMock() {
  const tx = {
    $queryRaw: jest.fn(),
    examInvigilator: { findUnique: jest.fn(), create: jest.fn(), delete: jest.fn(), createMany: jest.fn(), deleteMany: jest.fn(), count: jest.fn().mockResolvedValue(1), findMany: jest.fn().mockResolvedValue([]) },
    examSession: { updateMany: jest.fn(), findUnique: jest.fn().mockResolvedValue({ name: 'Finals', status: 'SEATING_GENERATION' }) },
    examSessionRoom: { findMany: jest.fn().mockResolvedValue([]) }, // no other exam shares the room
    room: { findUnique: jest.fn().mockResolvedValue({ building: 'B', roomNumber: '107' }) },
  };
  return {
    examSessionRoom: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    examSessionRoomQuiz: { findMany: jest.fn().mockResolvedValue([]) },
    examInvigilator: { findMany: jest.fn(), findUnique: jest.fn() },
    attendance: { findMany: jest.fn().mockResolvedValue([]) },
    notification: { findMany: jest.fn().mockResolvedValue([]) },
    faculty: { findMany: jest.fn().mockResolvedValue([]) },
    room: { findUnique: jest.fn().mockResolvedValue({ building: 'B', roomNumber: '107' }) },
    $transaction: jest.fn((cb: any) => cb(tx)),
    __tx: tx,
  } as any;
}

const admin: AuthenticatedUser = { id: 'admin-1', email: 'admin@example.com', roles: [ROLE.ADMIN], mustChangePassword: false };
const facultyActor: AuthenticatedUser = { id: 'user-fac-1', email: 'f@example.com', roles: [ROLE.FACULTY], mustChangePassword: false };
const studentActor: AuthenticatedUser = { id: 'user-stu-1', email: 's@example.com', roles: [ROLE.STUDENT], mustChangePassword: false };

const activeSession = {
  id: 's1',
  name: 'Finals',
  status: ExamSessionStatus.SEATING_GENERATION,
  sessionDate: new Date('2026-05-01'),
  startTime: new Date('1970-01-01T10:00:00Z'),
  endTime: new Date('1970-01-01T11:00:00Z'),
};

describe('InvigilationService', () => {
  let prisma: ReturnType<typeof buildPrismaMock>;
  let auditHook: { record: jest.Mock; recordMany: jest.Mock };
  let examSessionsService: { findById: jest.Mock; findByIdScoped: jest.Mock; maybeAdvanceToReadyForFinalization: jest.Mock };
  let facultyService: { findById: jest.Mock; findByUserId: jest.Mock };
  let conflictEngine: { checkInvigilatorAssignment: jest.Mock };
  let examSessionOwnershipService: { isOwnerOrCoInstructor: jest.Mock };
  let notificationsOutbox: { queue: jest.Mock };
  let service: InvigilationService;

  beforeEach(() => {
    prisma = buildPrismaMock();
    auditHook = { record: jest.fn(), recordMany: jest.fn() };
    examSessionsService = { findById: jest.fn(), findByIdScoped: jest.fn(), maybeAdvanceToReadyForFinalization: jest.fn() };
    facultyService = { findById: jest.fn(), findByUserId: jest.fn() };
    conflictEngine = { checkInvigilatorAssignment: jest.fn() };
    examSessionOwnershipService = { isOwnerOrCoInstructor: jest.fn().mockResolvedValue(true) };
    notificationsOutbox = { queue: jest.fn() };

    service = new InvigilationService(
      prisma,
      auditHook as unknown as AuditHookService,
      examSessionsService as unknown as ExamSessionsService,
      facultyService as unknown as FacultyService,
      conflictEngine as unknown as ConflictEngineService,
      examSessionOwnershipService as unknown as ExamSessionOwnershipService,
      notificationsOutbox as unknown as NotificationsOutboxService,
    );
  });

  it('rejects (404) a faculty who owns/co-instructs none of the session\'s attached quizzes — faculty-lifecycle-ownership gate', async () => {
    examSessionsService.findById.mockResolvedValue(activeSession);
    examSessionOwnershipService.isOwnerOrCoInstructor.mockResolvedValue(false);

    await expect(
      service.assign('s1', { room_id: 'room-1', faculty_id: 'fac-1', role: InvigilatorRole.LEAD_INVIGILATOR }, facultyActor),
    ).rejects.toThrow(NotFoundException);
  });

  describe('assignMany — several rooms at once, all or nothing', () => {
    const a1 = { room_id: 'room-1', faculty_id: 'fac-1', role: InvigilatorRole.LEAD_INVIGILATOR };
    const a2 = { room_id: 'room-2', faculty_id: 'fac-2', role: InvigilatorRole.LEAD_INVIGILATOR };

    beforeEach(() => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      facultyService.findById.mockImplementation((id: string) => Promise.resolve({ id, userId: `user-${id}` }));
      prisma.examSessionRoom.findUnique.mockResolvedValue({ id: 'esr' });
      prisma.__tx.$queryRaw.mockResolvedValue([{ id: 'locked' }]);
      prisma.__tx.examInvigilator.findUnique.mockResolvedValue(null);
      conflictEngine.checkInvigilatorAssignment.mockResolvedValue({ hard: [], warnings: [] });
      prisma.__tx.examInvigilator.create.mockImplementation(({ data }: any) => Promise.resolve({ id: `inv-${data.roomId}`, ...data }));
    });

    it('assigns every room in ONE transaction and notifies each faculty', async () => {
      const rows = await service.assignMany('s1', [a2, a1], facultyActor);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(rows.map((r) => r.id)).toEqual(['inv-room-1', 'inv-room-2']); // faculty locked in id order
      expect(notificationsOutbox.queue).toHaveBeenCalledTimes(2);
      expect(examSessionsService.maybeAdvanceToReadyForFinalization).toHaveBeenCalledWith('s1');
    });

    it('fails as a whole when one room fails, naming that room, and does not advance the session', async () => {
      conflictEngine.checkInvigilatorAssignment
        .mockResolvedValueOnce({ hard: [], warnings: [] })
        .mockResolvedValueOnce({ hard: [{ type: 'FACULTY_OVERLAP', message: 'overlap' }], warnings: [] });

      const err = await service.assignMany('s1', [a1, a2], facultyActor).catch((e) => e);

      expect(err.getStatus()).toBe(409);
      expect(err.getResponse().message).toBe(
        'Room B-107: This faculty is already invigilating an overlapping session (BR-031). Nothing was assigned.',
      );
      expect(err.getResponse().details).toEqual([{ type: 'FACULTY_OVERLAP', message: 'overlap' }]);
      expect(examSessionsService.maybeAdvanceToReadyForFinalization).not.toHaveBeenCalled();
    });

    it('checks every room is in the session before writing anything', async () => {
      prisma.examSessionRoom.findUnique.mockResolvedValueOnce({ id: 'esr' }).mockResolvedValueOnce(null);

      const err = await service.assignMany('s1', [a1, a2], facultyActor).catch((e) => e);

      expect(err.getStatus()).toBe(404);
      expect(err.getResponse().message).toMatch(/^Room B-107: This room is not allocated/);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses the same faculty twice for the same room, and a CANCELLED session', async () => {
      await expect(service.assignMany('s1', [a1, a1], facultyActor)).rejects.toThrow(/listed twice/);
      examSessionsService.findById.mockResolvedValue({ ...activeSession, status: ExamSessionStatus.CANCELLED });
      await expect(service.assignMany('s1', [a1], facultyActor)).rejects.toThrow(ConflictException);
    });
  });

  describe('assign — BR-030 (any subject), BR-020/BR-031 (overlap), FR-035', () => {
    const dto = { room_id: 'room-1', faculty_id: 'fac-1', role: InvigilatorRole.LEAD_INVIGILATOR };

    it('rejects assigning to a CANCELLED session with 409', async () => {
      examSessionsService.findById.mockResolvedValue({ ...activeSession, status: ExamSessionStatus.CANCELLED });

      await expect(service.assign('s1', dto, admin)).rejects.toThrow(ConflictException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('404s when the target room is not allocated to this session', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      facultyService.findById.mockResolvedValue({ id: 'fac-1', userId: 'user-fac-1' });
      prisma.examSessionRoom.findUnique.mockResolvedValue(null);

      await expect(service.assign('s1', dto, admin)).rejects.toThrow(NotFoundException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('404s when the faculty does not exist', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      facultyService.findById.mockRejectedValue(new NotFoundException());

      await expect(service.assign('s1', dto, admin)).rejects.toThrow(NotFoundException);
    });

    it('locks the faculty row before checking/inserting (ADR-003-style concurrency guard)', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      facultyService.findById.mockResolvedValue({ id: 'fac-1', userId: 'user-fac-1' });
      prisma.examSessionRoom.findUnique.mockResolvedValue({ id: 'esr-1' });
      prisma.__tx.$queryRaw.mockResolvedValue([{ id: 'fac-1' }]);
      prisma.__tx.examInvigilator.findUnique.mockResolvedValue(null);
      conflictEngine.checkInvigilatorAssignment.mockResolvedValue({ hard: [], warnings: [] });
      prisma.__tx.examInvigilator.create.mockResolvedValue({ id: 'inv-1', ...dto, examSessionId: 's1' });

      await service.assign('s1', dto, admin);

      expect(prisma.__tx.$queryRaw).toHaveBeenCalled();
      const sqlCall = prisma.__tx.$queryRaw.mock.calls[0][0];
      expect(sqlCall.values).toContain('fac-1');
      expect(conflictEngine.checkInvigilatorAssignment).toHaveBeenCalledWith(
        expect.objectContaining({ facultyId: 'fac-1', examSessionId: 's1', roomId: 'room-1' }),
        prisma.__tx,
      );
    });

    it('409s when the exact (session, room, faculty) triple already exists — "already assigned", not a conflict-engine hit', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      facultyService.findById.mockResolvedValue({ id: 'fac-1', userId: 'user-fac-1' });
      prisma.examSessionRoom.findUnique.mockResolvedValue({ id: 'esr-1' });
      prisma.__tx.$queryRaw.mockResolvedValue([{ id: 'fac-1' }]);
      prisma.__tx.examInvigilator.findUnique.mockResolvedValue({ id: 'existing-inv' });

      await expect(service.assign('s1', dto, admin)).rejects.toThrow(ConflictException);
      expect(conflictEngine.checkInvigilatorAssignment).not.toHaveBeenCalled();
      expect(prisma.__tx.examInvigilator.create).not.toHaveBeenCalled();
    });

    it('409s with BR-031 details when the Conflict Engine reports a FACULTY_OVERLAP', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      facultyService.findById.mockResolvedValue({ id: 'fac-1', userId: 'user-fac-1' });
      prisma.examSessionRoom.findUnique.mockResolvedValue({ id: 'esr-1' });
      prisma.__tx.$queryRaw.mockResolvedValue([{ id: 'fac-1' }]);
      prisma.__tx.examInvigilator.findUnique.mockResolvedValue(null);
      conflictEngine.checkInvigilatorAssignment.mockResolvedValue({
        hard: [{ type: 'FACULTY_OVERLAP', facultyId: 'fac-1', message: 'overlap' }],
        warnings: [],
      });

      await expect(service.assign('s1', dto, admin)).rejects.toThrow(ConflictException);
      expect(prisma.__tx.examInvigilator.create).not.toHaveBeenCalled();
    });

    it('in a room shared with another exam, the same invigilator is assigned to that exam too (one duty)', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      facultyService.findById.mockResolvedValue({ id: 'fac-1', userId: 'user-fac-1' });
      prisma.examSessionRoom.findUnique.mockResolvedValue({ id: 'esr-1' });
      prisma.__tx.$queryRaw.mockResolvedValue([{ id: 'fac-1' }]);
      prisma.__tx.examInvigilator.findUnique.mockResolvedValue(null);
      conflictEngine.checkInvigilatorAssignment.mockResolvedValue({ hard: [], warnings: [] });
      prisma.__tx.examInvigilator.create.mockResolvedValue({ id: 'inv-1' });
      prisma.__tx.examSessionRoom.findMany.mockResolvedValue([{ examSessionId: 's-os' }]);
      prisma.examSessionRoom.findMany.mockResolvedValue([{ examSessionId: 's-os' }]);

      await service.assign('s1', dto, admin);

      expect(prisma.__tx.examInvigilator.createMany).toHaveBeenCalledWith({
        data: [{ examSessionId: 's-os', roomId: 'room-1', facultyId: 'fac-1', role: dto.role }],
        skipDuplicates: true,
      });
      // The shared room's other session may be ready to finalize now too.
      expect(examSessionsService.maybeAdvanceToReadyForFinalization).toHaveBeenCalledWith('s-os');
      // Only one notification — it is one duty.
      expect(notificationsOutbox.queue.mock.calls.filter((c: any[]) => c[1].eventType === 'INVIGILATOR_ASSIGNED')).toHaveLength(1);
    });

    it('creates the invigilator assignment and audits it when everything checks out', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      facultyService.findById.mockResolvedValue({ id: 'fac-1', userId: 'user-fac-1' });
      prisma.examSessionRoom.findUnique.mockResolvedValue({ id: 'esr-1' });
      prisma.__tx.$queryRaw.mockResolvedValue([{ id: 'fac-1' }]);
      prisma.__tx.examInvigilator.findUnique.mockResolvedValue(null);
      conflictEngine.checkInvigilatorAssignment.mockResolvedValue({ hard: [], warnings: [] });
      const created = { id: 'inv-1', examSessionId: 's1', roomId: 'room-1', facultyId: 'fac-1', role: dto.role };
      prisma.__tx.examInvigilator.create.mockResolvedValue(created);

      const result = await service.assign('s1', dto, admin);

      expect(result).toEqual(created);
      expect(prisma.__tx.examInvigilator.create).toHaveBeenCalledWith({
        data: { examSessionId: 's1', roomId: 'room-1', facultyId: 'fac-1', role: dto.role },
      });
      expect(auditHook.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'CREATE', entityType: 'ExamInvigilator', entityId: 'inv-1' }),
        expect.anything(),
      );
      // This assignment might be the LAST piece (every room already had a
      // validated/finalized plan, just no invigilator yet) that makes the
      // session ready to finalize — see ExamSessionsService's own spec for
      // the actual readiness decision.
      expect(examSessionsService.maybeAdvanceToReadyForFinalization).toHaveBeenCalledWith('s1');
    });

    it('notifies the assigned faculty member (in the same transaction) with exam, room, date, time and role', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      facultyService.findById.mockResolvedValue({ id: 'fac-1', userId: 'user-fac-1' });
      prisma.examSessionRoom.findUnique.mockResolvedValue({ id: 'esr-1' });
      prisma.__tx.$queryRaw.mockResolvedValue([{ id: 'fac-1' }]);
      prisma.__tx.examInvigilator.findUnique.mockResolvedValue(null);
      conflictEngine.checkInvigilatorAssignment.mockResolvedValue({ hard: [], warnings: [] });
      prisma.__tx.examInvigilator.create.mockResolvedValue({ id: 'inv-1', examSessionId: 's1', roomId: 'room-1', facultyId: 'fac-1', role: dto.role });

      await service.assign('s1', dto, admin);

      expect(notificationsOutbox.queue).toHaveBeenCalledWith(
        prisma.__tx,
        expect.objectContaining({
          recipientType: 'FACULTY',
          recipientId: 'user-fac-1',
          eventType: 'INVIGILATOR_ASSIGNED',
          entityId: 'inv-1',
          payload: expect.objectContaining({
            session_name: 'Finals',
            room_label: 'B-107',
            session_date: '2026-05-01',
            start_time: '10:00',
            end_time: '11:00',
            role: dto.role,
          }),
        }),
      );
    });

    it('does NOT notify when the assignment is rejected (overlap conflict)', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      facultyService.findById.mockResolvedValue({ id: 'fac-1', userId: 'user-fac-1' });
      prisma.examSessionRoom.findUnique.mockResolvedValue({ id: 'esr-1' });
      prisma.__tx.$queryRaw.mockResolvedValue([{ id: 'fac-1' }]);
      prisma.__tx.examInvigilator.findUnique.mockResolvedValue(null);
      conflictEngine.checkInvigilatorAssignment.mockResolvedValue({ hard: [{ type: 'FACULTY_OVERLAP', message: 'x' }], warnings: [] });

      await expect(service.assign('s1', dto, admin)).rejects.toThrow(ConflictException);
      expect(notificationsOutbox.queue).not.toHaveBeenCalled();
    });

    it('maps a concurrent unique-constraint race (P2002) to a clean 409, never a raw 500 (ADR-003 backstop)', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      facultyService.findById.mockResolvedValue({ id: 'fac-1', userId: 'user-fac-1' });
      prisma.examSessionRoom.findUnique.mockResolvedValue({ id: 'esr-1' });
      prisma.$transaction.mockRejectedValue(p2002());

      await expect(service.assign('s1', dto, admin)).rejects.toThrow(ConflictException);
    });

    it('lets an unrelated transaction error propagate unmapped', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      facultyService.findById.mockResolvedValue({ id: 'fac-1', userId: 'user-fac-1' });
      prisma.examSessionRoom.findUnique.mockResolvedValue({ id: 'esr-1' });
      const genuinelyUnexpected = new Error('db exploded');
      prisma.$transaction.mockRejectedValue(genuinelyUnexpected);

      await expect(service.assign('s1', dto, admin)).rejects.toBe(genuinelyUnexpected);
    });
  });

  describe('listDuties — self/ADMIN, 404-not-403 (BR-045-style IDOR posture)', () => {
    it('ADMIN can list any faculty\'s duties', async () => {
      facultyService.findById.mockResolvedValue({ id: 'fac-1', userId: 'user-fac-1' });
      prisma.examInvigilator.findMany.mockResolvedValue([]);

      const result = await service.listDuties('fac-1', admin, {});

      expect(result.items).toEqual([]);
      expect(facultyService.findByUserId).not.toHaveBeenCalled();
    });

    it('includes the exam session name/schedule and room label — an invigilator on someone else\'s session cannot GET that session directly to learn this', async () => {
      facultyService.findById.mockResolvedValue({ id: 'fac-1', userId: 'user-fac-1' });
      prisma.examInvigilator.findMany.mockResolvedValue([
        {
          id: 'inv-1',
          examSession: { name: 'Midterm', sessionDate: new Date('2026-05-01'), startTime: new Date(), endTime: new Date() },
          room: { building: 'B', roomNumber: '201' },
        },
      ]);

      const result = await service.listDuties('fac-1', admin, {});

      expect(prisma.examInvigilator.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: {
            examSession: { select: { name: true, sessionDate: true, startTime: true, endTime: true, status: true } },
            room: { select: { building: true, roomNumber: true, floor: true } },
          },
        }),
      );
      expect(result.items[0].examSession.name).toBe('Midterm');
      expect(result.items[0].room.building).toBe('B');
    });

    it('404s for ADMIN when the target faculty does not exist', async () => {
      facultyService.findById.mockRejectedValue(new NotFoundException());

      await expect(service.listDuties('missing', admin, {})).rejects.toThrow(NotFoundException);
    });

    it('lists the quizzes sat in each duty\'s room, so a shared room shows both exams', async () => {
      facultyService.findByUserId.mockResolvedValue({ id: 'fac-1' });
      prisma.examInvigilator.findMany.mockResolvedValue([{ id: 'inv-1', examSessionId: 's1', roomId: 'room-1' }]);
      prisma.examSessionRoomQuiz.findMany.mockResolvedValue([
        { studentCount: 30, quiz: { id: 'q-db', title: 'DBMS' }, examSessionRoom: { examSessionId: 's1', roomId: 'room-1' } },
        { studentCount: 9, quiz: { id: 'q-x', title: 'Elsewhere' }, examSessionRoom: { examSessionId: 's1', roomId: 'room-2' } },
      ]);

      const result = await service.listDuties('fac-1', facultyActor, {});

      expect(result.items[0].quizzes).toEqual([{ quizId: 'q-db', title: 'DBMS', students: 30, subjectCode: null, subjectName: null }]);
    });

    it('adds co-invigilators and, once the exam has started, the attendance marked in that room', async () => {
      facultyService.findByUserId.mockResolvedValue({ id: 'fac-1' });
      prisma.examInvigilator.findMany
        .mockResolvedValueOnce([
          { id: 'inv-1', examSessionId: 's1', roomId: 'room-1', examSession: { status: 'COMPLETED' } },
          { id: 'inv-2', examSessionId: 's2', roomId: 'room-1', examSession: { status: 'FINALIZED' } },
        ])
        .mockResolvedValueOnce([{ examSessionId: 's1', roomId: 'room-1', role: 'ASSISTANT_INVIGILATOR', faculty: { name: 'Prof. Iyer' } }]);
      prisma.attendance.findMany.mockResolvedValue([
        { status: 'PRESENT', seat: { roomId: 'room-1' }, quizStudentAssignment: { examSessionId: 's1' } },
        { status: 'PRESENT', seat: { roomId: 'room-1' }, quizStudentAssignment: { examSessionId: 's1' } },
        { status: 'ABSENT', seat: { roomId: 'room-1' }, quizStudentAssignment: { examSessionId: 's1' } },
      ]);

      const result = await service.listDuties('fac-1', facultyActor, {});

      expect(prisma.examInvigilator.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ facultyId: { not: 'fac-1' } }) }),
      );
      expect(result.items[0].coInvigilators).toEqual([{ name: 'Prof. Iyer', role: 'ASSISTANT_INVIGILATOR' }]);
      expect(result.items[0].attendance).toEqual({ present: 2, absent: 1, marked: 3 });
      expect(result.items[1].coInvigilators).toEqual([]);
      expect(result.items[1].attendance).toBeNull();
    });

    it('a faculty can list their OWN duties', async () => {
      facultyService.findByUserId.mockResolvedValue({ id: 'fac-1' });
      prisma.examInvigilator.findMany.mockResolvedValue([{ id: 'inv-1' }]);

      const result = await service.listDuties('fac-1', facultyActor, {});

      expect(result.items).toHaveLength(1);
    });

    it('404s (not 403) when a faculty tries to list a DIFFERENT faculty\'s duties', async () => {
      facultyService.findByUserId.mockResolvedValue({ id: 'fac-1' });

      await expect(service.listDuties('fac-2', facultyActor, {})).rejects.toThrow(NotFoundException);
    });

    it('404s for a non-faculty actor (e.g. a student) regardless of the id requested', async () => {
      facultyService.findByUserId.mockResolvedValue(null);

      await expect(service.listDuties('fac-1', studentActor, {})).rejects.toThrow(NotFoundException);
    });

    it('cursor-paginates using the shared pagination helpers', async () => {
      facultyService.findById.mockResolvedValue({ id: 'fac-1', userId: 'user-fac-1' });
      const rows = Array.from({ length: 26 }, (_, i) => ({ id: `inv${i}` }));
      prisma.examInvigilator.findMany.mockResolvedValue(rows);

      const result = await service.listDuties('fac-1', admin, {});

      expect(result.items).toHaveLength(25);
      expect(result.next_cursor).toBe('inv24');
    });
  });

  describe('listForSession — recovers InvigilatorPanel\'s "current assignments" list across a page reload', () => {
    it('returns every invigilator assignment for the session, newest first', async () => {
      examSessionsService.findByIdScoped.mockResolvedValue(activeSession);
      prisma.examInvigilator.findMany.mockResolvedValueOnce([{ id: 'inv-2', faculty: { name: 'B' } }, { id: 'inv-1', faculty: { name: 'A' } }]).mockResolvedValueOnce([]);

      const result = await service.listForSession('s1', admin, {});

      expect(examSessionsService.findByIdScoped).toHaveBeenCalledWith('s1', admin);
      expect(prisma.examInvigilator.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { examSessionId: 's1' }, orderBy: { assignedAt: 'desc' } }),
      );
      expect(result.items).toHaveLength(2);
      expect(result.items.map((i) => i.facultyName)).toEqual(['B', 'A']); // names come with the rows
    });

    it('names the other exam a shared room\'s invigilator also covers', async () => {
      examSessionsService.findByIdScoped.mockResolvedValue(activeSession);
      prisma.examInvigilator.findMany
        .mockResolvedValueOnce([{ id: 'inv-1', roomId: 'room-1', facultyId: 'fac-1', faculty: { name: 'A' } }, { id: 'inv-2', roomId: 'room-2', facultyId: 'fac-2', faculty: { name: 'B' } }])
        .mockResolvedValueOnce([{ roomId: 'room-1', facultyId: 'fac-1', examSession: { name: 'ML Sessional 1' } }]);

      const result = await service.listForSession('s1', facultyActor, {});

      expect(prisma.examInvigilator.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            examSessionId: { not: 's1' },
            OR: [{ roomId: 'room-1', facultyId: 'fac-1' }, { roomId: 'room-2', facultyId: 'fac-2' }],
          }),
        }),
      );
      expect(result.items.map((i) => i.sharedWith)).toEqual([['ML Sessional 1'], []]);
    });

    it('propagates the 404 a non-owning faculty member would get from findByIdScoped (IDOR-safe)', async () => {
      examSessionsService.findByIdScoped.mockRejectedValue(new NotFoundException());

      await expect(service.listForSession('s1', facultyActor, {})).rejects.toThrow(NotFoundException);
    });

    it('adds the department and whether the in-app assignment notice was read', async () => {
      examSessionsService.findByIdScoped.mockResolvedValue(activeSession);
      const dept = { code: 'CSE', name: 'Computer Science' };
      prisma.examInvigilator.findMany
        .mockResolvedValueOnce([
          { id: 'inv-1', roomId: 'r1', facultyId: 'f1', faculty: { name: 'A', userId: 'u1', department: dept } },
          { id: 'inv-2', roomId: 'r2', facultyId: 'f2', faculty: { name: 'B', userId: 'u2', department: dept } },
          { id: 'inv-3', roomId: 'r3', facultyId: 'f3', faculty: { name: 'C', userId: 'u3', department: dept } },
        ])
        .mockResolvedValueOnce([]);
      prisma.notification.findMany.mockResolvedValue([
        { idempotencyKey: 'INVIGILATOR_ASSIGNED:IN_APP:FACULTY:u1:inv-1:ASSIGNED', readAt: new Date() },
        { idempotencyKey: 'INVIGILATOR_ASSIGNED:IN_APP:FACULTY:u2:inv-2:ASSIGNED', readAt: null },
      ]);

      const result = await service.listForSession('s1', admin, {});

      expect(result.items.map((i) => i.notification)).toEqual(['SEEN', 'NOTIFIED', 'NONE']);
      expect(result.items[0].facultyDepartment).toEqual(dept);
    });
  });

  describe('listCandidates — the faculty picker', () => {
    it('marks who invigilates here and who is busy in another exam at an overlapping time', async () => {
      examSessionsService.findByIdScoped.mockResolvedValue(activeSession);
      prisma.faculty.findMany.mockResolvedValue([
        { id: 'f1', name: 'A', employeeCode: 'E1', department: null },
        { id: 'f2', name: 'B', employeeCode: 'E2', department: null },
        { id: 'f3', name: 'C', employeeCode: 'E3', department: null },
      ]);
      prisma.examInvigilator.findMany
        .mockResolvedValueOnce([{ facultyId: 'f1', roomId: 'r1' }])
        .mockResolvedValueOnce([{ facultyId: 'f2', roomId: 'r9', room: { building: 'B', roomNumber: 'B-9' }, examSession: { name: 'OS Mid-Term' } }]);

      const { items } = await service.listCandidates('s1', facultyActor);

      expect(examSessionsService.findByIdScoped).toHaveBeenCalledWith('s1', facultyActor);
      expect(items.map((i) => [i.id, i.assignedRoomId, i.busy.map((b) => b.examSessionName)])).toEqual([
        ['f1', 'r1', []],
        ['f2', null, ['OS Mid-Term']],
        ['f3', null, []],
      ]);
      expect(prisma.examInvigilator.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ examSessionId: { not: 's1' } }) }),
      );
    });
  });

  describe('remove — the only way to correct a wrong/outdated invigilator assignment', () => {
    const row = { id: 'inv-1', examSessionId: 's1', roomId: 'room-1', facultyId: 'fac-1', role: InvigilatorRole.LEAD_INVIGILATOR, faculty: { userId: 'user-fac-1' } };

    it('sends a ready session (and the shared exam) back a step when the removed invigilator was the room\'s last one', async () => {
      examSessionsService.findById.mockResolvedValue({ ...activeSession, status: ExamSessionStatus.READY_FOR_FINALIZATION });
      prisma.examInvigilator.findUnique.mockResolvedValue(row);
      prisma.__tx.examSessionRoom.findMany.mockResolvedValueOnce([{ examSessionId: 's2' }]); // shared with s2
      prisma.__tx.examInvigilator.findMany.mockResolvedValueOnce([{ id: 'inv-s2', examSessionId: 's2', roomId: 'room-1', facultyId: 'fac-1' }]);
      prisma.__tx.examInvigilator.count.mockResolvedValue(0);
      prisma.__tx.examSession.findUnique.mockResolvedValue({ name: 'Finals', status: ExamSessionStatus.READY_FOR_FINALIZATION });

      await service.remove('s1', 'inv-1', facultyActor);

      // The shared exam's copy of the duty goes too, and is audited.
      expect(prisma.__tx.examInvigilator.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['inv-s2'] } } });
      expect(auditHook.recordMany).toHaveBeenCalledWith([expect.objectContaining({ entityId: 'inv-s2', newValue: null })], prisma.__tx);
      for (const id of ['s1', 's2']) {
        expect(prisma.__tx.examSession.updateMany).toHaveBeenCalledWith({
          where: { id, status: ExamSessionStatus.READY_FOR_FINALIZATION },
          data: { status: ExamSessionStatus.SEATING_GENERATION, version: { increment: 1 } },
        });
      }
    });

    it('never touches a shared exam that is already over', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      prisma.examInvigilator.findUnique.mockResolvedValue(row);
      prisma.__tx.examSessionRoom.findMany.mockResolvedValueOnce([{ examSessionId: 's2' }]);

      await service.remove('s1', 'inv-1', facultyActor);

      expect(prisma.__tx.examInvigilator.findMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ examSessionId: { in: ['s2'] }, examSession: { status: { notIn: [ExamSessionStatus.COMPLETED, ExamSessionStatus.CANCELLED] } } }),
      });
      expect(prisma.__tx.examInvigilator.deleteMany).not.toHaveBeenCalled();
    });

    it.each([ExamSessionStatus.FINALIZED, ExamSessionStatus.NOTIFIED, ExamSessionStatus.IN_PROGRESS])(
      'refuses to leave a room with no invigilator once the session is %s (assign a replacement first)',
      async (status) => {
        examSessionsService.findById.mockResolvedValue({ ...activeSession, status });
        prisma.examInvigilator.findUnique.mockResolvedValue(row);
        prisma.__tx.examInvigilator.count.mockResolvedValue(0);
        prisma.__tx.examSession.findUnique.mockResolvedValue({ name: 'Finals', status });

        await expect(service.remove('s1', 'inv-1', facultyActor)).rejects.toThrow(/Assign another invigilator to this room first/);
        expect(notificationsOutbox.queue).not.toHaveBeenCalled();
      },
    );

    it('lets a running session remove one of two invigilators in a room', async () => {
      examSessionsService.findById.mockResolvedValue({ ...activeSession, status: ExamSessionStatus.IN_PROGRESS });
      prisma.examInvigilator.findUnique.mockResolvedValue(row);
      prisma.__tx.examInvigilator.count.mockResolvedValue(1);

      await expect(service.remove('s1', 'inv-1', facultyActor)).resolves.toBeUndefined();
      expect(prisma.__tx.examInvigilator.delete).toHaveBeenCalledWith({ where: { id: 'inv-1' } });
    });

    it.each([ExamSessionStatus.COMPLETED, ExamSessionStatus.CANCELLED])('refuses any removal once the session is %s', async (status) => {
      examSessionsService.findById.mockResolvedValue({ ...activeSession, status });
      prisma.examInvigilator.findUnique.mockResolvedValue(row);

      await expect(service.remove('s1', 'inv-1', facultyActor)).rejects.toThrow(ConflictException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('keeps the session ready when the room still has another invigilator', async () => {
      examSessionsService.findById.mockResolvedValue({ ...activeSession, status: ExamSessionStatus.READY_FOR_FINALIZATION });
      prisma.examInvigilator.findUnique.mockResolvedValue({ id: 'inv-1', examSessionId: 's1', roomId: 'room-1', facultyId: 'fac-1', role: InvigilatorRole.LEAD_INVIGILATOR, faculty: { userId: 'user-fac-1' } });

      await service.remove('s1', 'inv-1', facultyActor);

      expect(prisma.__tx.examSession.updateMany).not.toHaveBeenCalled();
    });

    it('deletes the assignment and audits it', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      prisma.examInvigilator.findUnique.mockResolvedValue({ id: 'inv-1', examSessionId: 's1', roomId: 'room-1', facultyId: 'fac-1', role: InvigilatorRole.LEAD_INVIGILATOR, faculty: { userId: 'user-fac-1' } });

      await service.remove('s1', 'inv-1', facultyActor);

      expect(prisma.__tx.examInvigilator.delete).toHaveBeenCalledWith({ where: { id: 'inv-1' } });
      expect(auditHook.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'UPDATE', entityType: 'ExamInvigilator', entityId: 'inv-1', newValue: null }),
        expect.anything(),
      );
      // The faculty member is told the duty is gone.
      expect(notificationsOutbox.queue).toHaveBeenCalledWith(
        prisma.__tx,
        expect.objectContaining({
          recipientId: 'user-fac-1',
          eventType: 'INVIGILATOR_REMOVED',
          payload: expect.objectContaining({ session_name: 'Finals', room_label: 'B-107', cause: 'REMOVED' }),
        }),
      );
    });

    it('in a shared room, removes the same invigilator from the other exam too', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      prisma.examInvigilator.findUnique.mockResolvedValue({ id: 'inv-1', examSessionId: 's1', roomId: 'room-1', facultyId: 'fac-1', role: InvigilatorRole.LEAD_INVIGILATOR, faculty: { userId: 'user-fac-1' } });
      prisma.__tx.examSessionRoom.findMany.mockResolvedValue([{ examSessionId: 's-os' }]);
      prisma.__tx.examInvigilator.findMany.mockResolvedValueOnce([{ id: 'inv-os', examSessionId: 's-os', roomId: 'room-1', facultyId: 'fac-1' }]);

      await service.remove('s1', 'inv-1', facultyActor);

      expect(prisma.__tx.examInvigilator.findMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ examSessionId: { in: ['s-os'] }, roomId: 'room-1', facultyId: 'fac-1' }),
      });
      expect(prisma.__tx.examInvigilator.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['inv-os'] } } });
    });

    it('404s when the invigilator row does not exist', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      prisma.examInvigilator.findUnique.mockResolvedValue(null);

      await expect(service.remove('s1', 'missing', facultyActor)).rejects.toThrow(NotFoundException);
    });

    it('404s when the invigilator row belongs to a DIFFERENT session (IDOR-safe)', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      prisma.examInvigilator.findUnique.mockResolvedValue({ id: 'inv-1', examSessionId: 's-other', roomId: 'room-1', facultyId: 'fac-1', role: InvigilatorRole.LEAD_INVIGILATOR });

      await expect(service.remove('s1', 'inv-1', facultyActor)).rejects.toThrow(NotFoundException);
    });

    it('propagates the 404 a non-owning faculty member would get (IDOR-safe)', async () => {
      examSessionsService.findById.mockResolvedValue(activeSession);
      examSessionOwnershipService.isOwnerOrCoInstructor.mockResolvedValue(false);

      await expect(service.remove('s1', 'inv-1', facultyActor)).rejects.toThrow(NotFoundException);
      expect(prisma.__tx.examInvigilator.delete).not.toHaveBeenCalled();
    });
  });
});
