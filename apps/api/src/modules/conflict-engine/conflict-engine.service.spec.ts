import { ConflictEngineService } from './conflict-engine.service';
import { QuizzesService } from '../quiz';
import { EnrollmentsService } from '../enrollment';
import { ExamSessionStatus, QuizStudentAssignmentStatus, RoomStatus } from '@exam-sync/db';

/** RoomHoldsService stand-in: no session quizzes, no sharing issues unless a test says so. */
const roomHolds = { sessionQuizIds: jest.fn(), shareIssues: jest.fn() };
beforeEach(() => {
  roomHolds.sessionQuizIds.mockReset().mockResolvedValue([]);
  roomHolds.shareIssues.mockReset().mockResolvedValue([]);
});

function buildClientMock() {
  return {
    quizStudentAssignment: { findMany: jest.fn() },
    room: { findMany: jest.fn() },
    examSessionRoom: { findMany: jest.fn() },
    examInvigilator: { findMany: jest.fn() },
    faculty: { findUnique: jest.fn() },
  } as any;
}

const SESSION_DATE = new Date('2026-05-01T00:00:00Z');
const START_10 = new Date('1970-01-01T10:00:00Z');
const END_11 = new Date('1970-01-01T11:00:00Z');

describe('ConflictEngineService — Phase 10 (real BR-019 student-overlap detection)', () => {
  let client: ReturnType<typeof buildClientMock>;
  let quizzesService: { findById: jest.Mock; getBatchIds: jest.Mock };
  let enrollmentsService: { findEligibleStudentIds: jest.Mock };
  let service: ConflictEngineService;

  beforeEach(() => {
    client = buildClientMock();
    quizzesService = { findById: jest.fn(), getBatchIds: jest.fn() };
    enrollmentsService = { findEligibleStudentIds: jest.fn() };

    service = new ConflictEngineService(
      client, // used as the default `this.prisma` here — tests always pass `client` explicitly instead
      quizzesService as unknown as QuizzesService,
      enrollmentsService as unknown as EnrollmentsService,
      roomHolds as any,
    );
  });

  it('does not query assignments at all when the eligible roster is empty', async () => {
    quizzesService.findById.mockResolvedValue({ id: 'quiz-1', subjectId: 'subj-1', academicYear: '2026', semester: 1 });
    quizzesService.getBatchIds.mockResolvedValue(['batch-A']);
    enrollmentsService.findEligibleStudentIds.mockResolvedValue([]);

    const result = await service.checkSessionAssembly(
      { examSessionId: 's1', quizIds: ['quiz-1'], sessionDate: SESSION_DATE, startTime: START_10, endTime: END_11 },
      client,
    );

    expect(result).toEqual({ hard: [], warnings: [] });
    expect(client.quizStudentAssignment.findMany).not.toHaveBeenCalled();
  });

  it('returns no conflicts for an empty quiz list', async () => {
    const result = await service.checkSessionAssembly(
      { examSessionId: 's1', quizIds: [], sessionDate: SESSION_DATE, startTime: START_10, endTime: END_11 },
      client,
    );

    expect(result).toEqual({ hard: [], warnings: [] });
    expect(quizzesService.findById).not.toHaveBeenCalled();
  });

  it('queries for overlap using the union of every quiz\'s eligible roster, excluding the session itself and CANCELLED or COMPLETED sessions (a completed exam frees its students)', async () => {
    quizzesService.findById.mockImplementation((id: string) =>
      Promise.resolve({ id, subjectId: `subj-${id}`, academicYear: '2026', semester: 1 }),
    );
    quizzesService.getBatchIds.mockResolvedValue(['batch-A']);
    enrollmentsService.findEligibleStudentIds.mockImplementation((subjectId: string) =>
      Promise.resolve(subjectId === 'subj-quiz-1' ? ['student-1', 'student-2'] : ['student-2', 'student-3']),
    );
    client.quizStudentAssignment.findMany.mockResolvedValue([]);

    await service.checkSessionAssembly(
      { examSessionId: 's1', quizIds: ['quiz-1', 'quiz-2'], sessionDate: SESSION_DATE, startTime: START_10, endTime: END_11 },
      client,
    );

    expect(client.quizStudentAssignment.findMany).toHaveBeenCalledWith({
      where: {
        studentId: { in: expect.arrayContaining(['student-1', 'student-2', 'student-3']) },
        status: QuizStudentAssignmentStatus.ASSIGNED,
        examSessionId: { not: 's1' },
        examSession: {
          status: { notIn: [ExamSessionStatus.CANCELLED, ExamSessionStatus.COMPLETED] },
          sessionDate: SESSION_DATE,
          startTime: { lt: END_11 },
          endTime: { gt: START_10 },
        },
      },
      select: {
        studentId: true,
        examSessionId: true,
        student: { select: { name: true, rollNumber: true } },
        examSession: { select: { name: true } },
      },
      distinct: ['studentId'],
    });
    const calledWith = client.quizStudentAssignment.findMany.mock.calls[0][0];
    expect(calledWith.where.studentId.in.sort()).toEqual(['student-1', 'student-2', 'student-3']);
  });

  it('reports a STUDENT_OVERLAP hard conflict for each student with a conflicting active assignment elsewhere', async () => {
    quizzesService.findById.mockResolvedValue({ id: 'quiz-1', subjectId: 'subj-1', academicYear: '2026', semester: 1 });
    quizzesService.getBatchIds.mockResolvedValue(['batch-A']);
    enrollmentsService.findEligibleStudentIds.mockResolvedValue(['student-1', 'student-2']);
    client.quizStudentAssignment.findMany.mockResolvedValue([
      { studentId: 'student-1', examSessionId: 'other-session-1', student: { name: 'Jane Doe', rollNumber: 'R001' }, examSession: { name: 'Midterm' } },
    ]);

    const result = await service.checkSessionAssembly(
      { examSessionId: 's1', quizIds: ['quiz-1'], sessionDate: SESSION_DATE, startTime: START_10, endTime: END_11 },
      client,
    );

    expect(result.hard).toEqual([
      expect.objectContaining({
        type: 'STUDENT_OVERLAP',
        studentId: 'student-1',
        conflictingExamSessionId: 'other-session-1',
      }),
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('reports ONE STUDENT_OVERLAP per pair of quizzes in the same session that share students (they cannot sit both at once)', async () => {
    quizzesService.findById.mockImplementation((id: string) =>
      Promise.resolve({ id, title: id === 'quiz-1' ? 'DBMS' : id === 'quiz-2' ? 'Networks' : 'Maths', subjectId: `subj-${id}`, academicYear: '2026', semester: 1 }),
    );
    quizzesService.getBatchIds.mockResolvedValue(['batch-A']);
    enrollmentsService.findEligibleStudentIds.mockImplementation((subjectId: string) =>
      Promise.resolve(subjectId === 'subj-quiz-1' ? ['s1', 's2', 's3'] : subjectId === 'subj-quiz-2' ? ['s2', 's3'] : ['s9']),
    );
    client.quizStudentAssignment.findMany.mockResolvedValue([]);

    const result = await service.checkSessionAssembly(
      { examSessionId: 's1', quizIds: ['quiz-1', 'quiz-2', 'quiz-3'], sessionDate: SESSION_DATE, startTime: START_10, endTime: END_11 },
      client,
    );

    expect(result.hard).toEqual([
      expect.objectContaining({ type: 'STUDENT_OVERLAP', quizId: 'quiz-2', message: expect.stringContaining('2 student(s) take both "DBMS" and "Networks"') }),
    ]);
  });

  it('is a pure/deterministic function of its inputs — same inputs, same result, across repeated calls', async () => {
    quizzesService.findById.mockResolvedValue({ id: 'quiz-1', subjectId: 'subj-1', academicYear: '2026', semester: 1 });
    quizzesService.getBatchIds.mockResolvedValue(['batch-A']);
    enrollmentsService.findEligibleStudentIds.mockResolvedValue(['student-1']);
    client.quizStudentAssignment.findMany.mockResolvedValue([
      { studentId: 'student-1', examSessionId: 'other-session-1', student: { name: 'Jane Doe', rollNumber: 'R001' }, examSession: { name: 'Midterm' } },
    ]);

    const input = { examSessionId: 's1', quizIds: ['quiz-1'], sessionDate: SESSION_DATE, startTime: START_10, endTime: END_11 };
    const results = await Promise.all([1, 2, 3].map(() => service.checkSessionAssembly(input, client)));

    for (const result of results) {
      expect(result).toEqual(results[0]);
    }
  });

  it('defaults to `this.prisma` when no explicit client is passed (the read-only dry-run path)', async () => {
    quizzesService.findById.mockResolvedValue({ id: 'quiz-1', subjectId: 'subj-1', academicYear: '2026', semester: 1 });
    quizzesService.getBatchIds.mockResolvedValue(['batch-A']);
    enrollmentsService.findEligibleStudentIds.mockResolvedValue(['student-1']);
    client.quizStudentAssignment.findMany.mockResolvedValue([]);

    await service.checkSessionAssembly({
      examSessionId: 's1',
      quizIds: ['quiz-1'],
      sessionDate: SESSION_DATE,
      startTime: START_10,
      endTime: END_11,
    });

    expect(client.quizStudentAssignment.findMany).toHaveBeenCalled(); // the constructor's `client` IS `this.prisma` in this test
  });
});

describe('ConflictEngineService.checkRoomAllocation — Phase 12 (BR-018 room double-booking, BR-022 room unavailable)', () => {
  let client: ReturnType<typeof buildClientMock>;
  let service: ConflictEngineService;

  beforeEach(() => {
    client = buildClientMock();
    service = new ConflictEngineService(client, {} as unknown as QuizzesService, {} as unknown as EnrollmentsService, roomHolds as any);
  });

  const input = { examSessionId: 's1', roomIds: ['room-1'], sessionDate: SESSION_DATE, startTime: START_10, endTime: END_11 };

  it('returns no conflicts for an empty room list, without querying anything', async () => {
    const result = await service.checkRoomAllocation({ ...input, roomIds: [] }, client);
    expect(result).toEqual({ hard: [], warnings: [] });
    expect(client.room.findMany).not.toHaveBeenCalled();
    expect(client.examSessionRoom.findMany).not.toHaveBeenCalled();
  });

  it('reports ROOM_UNAVAILABLE for a non-ACTIVE room', async () => {
    client.room.findMany.mockResolvedValue([{ id: 'room-1', status: RoomStatus.MAINTENANCE, availabilityBlocks: [] }]);
    client.examSessionRoom.findMany.mockResolvedValue([]);

    const result = await service.checkRoomAllocation(input, client);

    expect(result.hard).toEqual([expect.objectContaining({ type: 'ROOM_UNAVAILABLE', roomId: 'room-1' })]);
  });

  it('reports ROOM_UNAVAILABLE for an ACTIVE room with an overlapping availability block', async () => {
    client.room.findMany.mockResolvedValue([
      { id: 'room-1', status: RoomStatus.ACTIVE, availabilityBlocks: [{ id: 'block-1' }] },
    ]);
    client.examSessionRoom.findMany.mockResolvedValue([]);

    const result = await service.checkRoomAllocation(input, client);

    expect(result.hard).toEqual([expect.objectContaining({ type: 'ROOM_UNAVAILABLE', roomId: 'room-1' })]);
  });

  it('reports ROOM_OVERLAP when another exam uses the room without agreeing to share (or two exams already share it)', async () => {
    client.room.findMany.mockResolvedValue([{ id: 'room-1', status: RoomStatus.ACTIVE, availabilityBlocks: [] }]);
    roomHolds.sessionQuizIds.mockResolvedValue(['quiz-1']);
    roomHolds.shareIssues.mockResolvedValue([{ roomId: 'room-1', message: 'Room "B · Room 101" is used by "Other Exam" — Dr X has to agree to share it.' }]);

    const result = await service.checkRoomAllocation(input, client);

    expect(result.hard).toEqual([expect.objectContaining({ type: 'ROOM_OVERLAP', roomId: 'room-1', message: expect.stringContaining('has to agree') })]);
    // Checked for this session's own quizzes, in this session's window, leaving this session out.
    expect(roomHolds.shareIssues).toHaveBeenCalledWith(client, ['room-1'], { date: SESSION_DATE, start: START_10, end: END_11 }, ['quiz-1'], 's1');
  });

  it('uses the quizzes the caller names (quiz stage, no session yet) and skips rooms already unavailable', async () => {
    client.room.findMany.mockResolvedValue([
      { id: 'room-1', status: RoomStatus.ACTIVE, availabilityBlocks: [] },
      { id: 'room-2', status: RoomStatus.MAINTENANCE, availabilityBlocks: [] },
    ]);

    await service.checkRoomAllocation({ ...input, quizIds: ['q-x'], roomIds: ['room-1', 'room-2'] }, client);

    expect(roomHolds.sessionQuizIds).not.toHaveBeenCalled();
    expect(roomHolds.shareIssues).toHaveBeenCalledWith(client, ['room-1'], expect.anything(), ['q-x'], 's1');
  });

  it('returns no conflicts for an ACTIVE, unblocked, unallocated room', async () => {
    client.room.findMany.mockResolvedValue([{ id: 'room-1', status: RoomStatus.ACTIVE, availabilityBlocks: [] }]);
    client.examSessionRoom.findMany.mockResolvedValue([]);

    const result = await service.checkRoomAllocation(input, client);

    expect(result).toEqual({ hard: [], warnings: [] });
  });

  it('checks multiple candidate rooms independently, reporting a conflict only for the affected one', async () => {
    client.room.findMany.mockResolvedValue([
      { id: 'room-1', status: RoomStatus.ACTIVE, availabilityBlocks: [] },
      { id: 'room-2', status: RoomStatus.MAINTENANCE, availabilityBlocks: [] },
    ]);
    client.examSessionRoom.findMany.mockResolvedValue([]);

    const result = await service.checkRoomAllocation({ ...input, roomIds: ['room-1', 'room-2'] }, client);

    expect(result.hard).toHaveLength(1);
    expect(result.hard[0].roomId).toBe('room-2');
  });
});

describe('ConflictEngineService.checkInvigilatorAssignment — Phase 16 (BR-020/BR-031 faculty double-booking)', () => {
  let client: ReturnType<typeof buildClientMock>;
  let service: ConflictEngineService;

  beforeEach(() => {
    client = buildClientMock();
    service = new ConflictEngineService(client, {} as unknown as QuizzesService, {} as unknown as EnrollmentsService, roomHolds as any);
  });

  const input = {
    facultyId: 'fac-1',
    examSessionId: 's1',
    roomId: 'room-1',
    sessionDate: SESSION_DATE,
    startTime: START_10,
    endTime: END_11,
  };

  it('returns no conflicts when the faculty has no overlapping invigilation assignment', async () => {
    client.examInvigilator.findMany.mockResolvedValue([]);

    const result = await service.checkInvigilatorAssignment(input, client);

    expect(result).toEqual({ hard: [], warnings: [] });
  });

  it('reports FACULTY_OVERLAP for an overlapping assignment in a DIFFERENT session', async () => {
    client.examInvigilator.findMany.mockResolvedValue([
      {
        examSessionId: 'other-session',
        roomId: 'room-9',
        room: { building: 'B', roomNumber: '209' },
        examSession: { name: 'Other Exam' },
      },
    ]);
    client.faculty.findUnique.mockResolvedValue({ name: 'Dr. Kapoor' });

    const result = await service.checkInvigilatorAssignment(input, client);

    expect(result.hard).toEqual([
      expect.objectContaining({
        type: 'FACULTY_OVERLAP',
        facultyId: 'fac-1',
        roomId: 'room-9',
        conflictingExamSessionId: 'other-session',
        message: expect.stringContaining('Dr. Kapoor'),
      }),
    ]);
  });

  it('does not count watching the SAME room for another exam that shares it as a double booking', async () => {
    client.examInvigilator.findMany.mockResolvedValue([]);

    await service.checkInvigilatorAssignment(input, client);

    expect(client.examInvigilator.findMany.mock.calls[0][0].where.NOT).toEqual({ roomId: 'room-1' });
  });

  it('reports FACULTY_OVERLAP for a DIFFERENT room within the SAME session (identical time window)', async () => {
    client.examInvigilator.findMany.mockResolvedValue([
      {
        examSessionId: 's1',
        roomId: 'room-2',
        room: { building: 'B', roomNumber: '210' },
        examSession: { name: 'Test Exam' },
      },
    ]);
    client.faculty.findUnique.mockResolvedValue({ name: 'Dr. Kapoor' });

    const result = await service.checkInvigilatorAssignment(input, client);

    expect(result.hard).toEqual([
      expect.objectContaining({ type: 'FACULTY_OVERLAP', roomId: 'room-2', conflictingExamSessionId: 's1' }),
    ]);
  });

  it('excludes the exact same (session, room) pair being requested — not a FACULTY_OVERLAP, the caller handles it as "already assigned"', async () => {
    client.examInvigilator.findMany.mockResolvedValue([]);

    await service.checkInvigilatorAssignment(input, client);

    expect(client.examInvigilator.findMany).toHaveBeenCalledWith({
      where: {
        facultyId: 'fac-1',
        NOT: { roomId: 'room-1' },
        examSession: {
          status: { notIn: [ExamSessionStatus.CANCELLED, ExamSessionStatus.COMPLETED] },
          sessionDate: SESSION_DATE,
          startTime: { lt: END_11 },
          endTime: { gt: START_10 },
        },
      },
      select: {
        examSessionId: true,
        roomId: true,
        room: { select: { building: true, roomNumber: true } },
        examSession: { select: { name: true } },
      },
    });
  });

  it('excludes CANCELLED and COMPLETED sessions from the overlap check (neither still occupies the faculty)', async () => {
    client.examInvigilator.findMany.mockResolvedValue([]);

    await service.checkInvigilatorAssignment(input, client);

    const where = client.examInvigilator.findMany.mock.calls[0][0].where;
    expect(where.examSession.status).toEqual({ notIn: [ExamSessionStatus.CANCELLED, ExamSessionStatus.COMPLETED] });
  });
});
