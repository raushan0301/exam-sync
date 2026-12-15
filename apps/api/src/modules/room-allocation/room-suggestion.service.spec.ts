import { QuizStatus } from '@exam-sync/db';
import { RoomSuggestionService } from './room-suggestion.service';
import { RoomHoldsService } from '../../common/room-holds/room-holds.service';
import { AuthenticatedUser, ROLE } from '../../common/auth/auth.types';

const faculty: AuthenticatedUser = { id: 'u1', email: 'f@example.com', roles: [ROLE.FACULTY], mustChangePassword: false };

const rooms = [
  { id: 'r1', building: 'B', floor: 0, roomNumber: '101' },
  { id: 'r2', building: 'B', floor: 0, roomNumber: '102' },
  { id: 'r3', building: 'B', floor: 1, roomNumber: '201' },
  { id: 'r4', building: 'C', floor: 0, roomNumber: '101' },
  { id: 'r5', building: 'D', floor: 0, roomNumber: '101' },
];
/** B has three 25-seat rooms (4 columns... see below), C and D have one 40-seat room each. */
const seatsFor = (roomId: string, count: number, cols: number) =>
  Array.from({ length: count }, (_, i) => ({ roomId, colIndex: i % cols }));

describe('RoomSuggestionService — building/floor rule, retired Sequential, empty-column sizing', () => {
  let prisma: any;
  let conflictEngine: any;
  let roomsService: any;
  let quizzesService: any;
  let service: RoomSuggestionService;

  const quiz = {
    id: 'q1',
    status: QuizStatus.DRAFT,
    studentCount: 70,
    preferredDate: new Date('2027-03-01'),
    preferredTime: new Date('1970-01-01T09:00:00Z'),
    durationMinutes: 60,
  };

  beforeEach(() => {
    const seats = [
      ...seatsFor('r1', 25, 5), ...seatsFor('r2', 25, 5), ...seatsFor('r3', 25, 5),
      ...seatsFor('r4', 40, 8), ...seatsFor('r5', 40, 8),
    ];
    prisma = {
      roomHold: { findMany: jest.fn().mockResolvedValue([]) },
      examSessionQuiz: { findMany: jest.fn().mockResolvedValue([]) },
      examSessionRoom: { findMany: jest.fn().mockResolvedValue([]) },
      examSession: { findMany: jest.fn().mockResolvedValue([]) },
      quizStudentAssignment: { count: jest.fn().mockResolvedValue(30) },
      // Quizzes waiting for approval (none) and the faculty of this quiz.
      quiz: { findMany: jest.fn().mockImplementation(({ where }: any) => Promise.resolve(where.status ? [] : [{ createdByFacultyId: 'fac-me' }])) },
      faculty: { findMany: jest.fn().mockResolvedValue([{ id: 'fac-c', name: 'Dr C' }]) },
      room: { findMany: jest.fn().mockResolvedValue([]) },
      roomShareRequest: { findMany: jest.fn().mockResolvedValue([]) },
      roomAvailability: { findMany: jest.fn().mockResolvedValue([]) },
      roomSeat: {
        groupBy: jest.fn().mockImplementation(({ where }: any) => {
          const ids: string[] = where.roomId.in;
          return Promise.resolve(ids.map((roomId) => ({ roomId, _count: { id: seats.filter((s) => s.roomId === roomId).length } })));
        }),
        findMany: jest.fn().mockImplementation(({ where }: any) => Promise.resolve(seats.filter((s) => where.roomId.in.includes(s.roomId)))),
      },
    };
    conflictEngine = { checkRoomAllocation: jest.fn().mockResolvedValue({ hard: [], warnings: [] }) };
    roomsService = { findAvailable: jest.fn().mockResolvedValue(rooms) };
    quizzesService = { findById: jest.fn().mockResolvedValue(quiz) };
    service = new RoomSuggestionService(
      prisma,
      {} as any,
      {} as any,
      conflictEngine,
      roomsService,
      quizzesService,
      { isOwnerOrCoInstructor: jest.fn().mockResolvedValue(true) } as any,
      new RoomHoldsService(prisma, { queue: jest.fn() } as any),
    );
  });

  it('offers only Fewest Classes and Balanced Spread — Sequential is retired', async () => {
    const result = await service.suggestForQuiz('q1', faculty);
    expect(result.strategies.map((s) => s.strategy)).toEqual(['FEWEST_ROOMS', 'BALANCED_SPREAD']);
  });

  it('stays in one building, floor by floor, and offers fewest-rooms as an alternative when that needs fewer rooms', async () => {
    const result = await service.suggestForQuiz('q1', faculty); // 70 students: only building B alone fits (75 seats)
    const fewest = result.strategies[0];

    expect(fewest.rooms.map((r) => `${r.building}-${r.roomNumber}`)).toEqual(['B-101', 'B-102', 'B-201']);
    expect(fewest.location).toBe('Building B · floors 0–1');
    expect(fewest.spansBuildings).toBe(false);
    expect(fewest.alternative).toMatchObject({ label: 'Fewest rooms overall', roomCount: 2, spansBuildings: true });
    expect(fewest.alternative?.rooms.map((r) => `${r.building}-${r.roomNumber}`)).toEqual(['C-101', 'D-101']);
  });

  it('asks nothing extra (no alternative) when staying together already uses the fewest rooms', async () => {
    quizzesService.findById.mockResolvedValue({ ...quiz, studentCount: 30 });
    const result = await service.suggestForQuiz('q1', faculty);
    expect(result.strategies.every((s) => s.alternative === undefined)).toBe(true);
  });

  it('reports a shortfall when even every room is not enough', async () => {
    quizzesService.findById.mockResolvedValue({ ...quiz, studentCount: 500 });
    expect((await service.suggestForQuiz('q1', faculty)).shortfall).toBe(true);
  });

  it('does not suggest seats other quizzes already hold (and ignores this quiz\'s own holds)', async () => {
    prisma.roomHold.findMany.mockResolvedValue([
      { roomId: 'r1', quizId: 'qc', seatsHeld: 20, quiz: { title: 'Quiz C', createdByFacultyId: 'fac-c' } },
      { roomId: 'r2', quizId: 'qc', seatsHeld: 25, quiz: { title: 'Quiz C', createdByFacultyId: 'fac-c' } },
    ]); // r2 fully held by others
    const result = await service.suggestForQuiz('q1', faculty);

    const capacityOf = (id: string) => result.allRooms.find((x) => x.roomId === id)?.capacity;
    expect(capacityOf('r1')).toBe(5); // 25 seats - 20 held
    expect(capacityOf('r2')).toBeUndefined(); // nothing left, so not offered at all
    const whereArg = prisma.roomHold.findMany.mock.calls[0][0].where.AND[1];
    expect(whereArg.quizId).toEqual({ notIn: ['q1'] }); // the quiz's own holds do not count against it
  });

  it('says which other quiz a suggested room is shared with, in every list it appears in', async () => {
    prisma.roomHold.findMany.mockResolvedValue([{ roomId: 'r1', quizId: 'qc', seatsHeld: 20, quiz: { title: 'Quiz C', createdByFacultyId: 'fac-c' } }]);
    const result = await service.suggestForQuiz('q1', faculty);

    // Before submitting, a room another faculty uses is still offered — submitting will ask Dr C to agree.
    const shared = [{ quizId: 'qc', quizTitle: 'Quiz C', seats: 20, ownerName: 'Dr C', stage: 'APPROVED', needsAgreement: true, agreement: null }];
    expect(result.allRooms.find((r) => r.roomId === 'r1')?.sharedWith).toEqual(shared);
    // The other rooms seat all 70, so nobody's permission is needed by default…
    expect(result.strategies.flatMap((s) => [...s.rooms, ...(s.alternative?.rooms ?? [])]).some((r) => r.roomId === 'r1')).toBe(false);
    // …but when every room is needed, the shared one is suggested and says so.
    quizzesService.findById.mockResolvedValue({ ...quiz, studentCount: 135 });
    const full = await service.suggestForQuiz('q1', faculty);
    expect(full.strategies.flatMap((s) => s.rooms).find((r) => r.roomId === 'r1')?.sharedWith).toEqual(shared);
    expect(result.allRooms.find((r) => r.roomId === 'r3')?.sharedWith).toBeUndefined();
  });

  it('also counts a quiz still waiting for approval that asked for the same room, and never offers a room two exams already share', async () => {
    prisma.quiz.findMany.mockImplementation(({ where }: any) =>
      Promise.resolve(
        where.status
          ? [{ id: 'qp', title: 'Pending quiz', createdByFacultyId: 'fac-c', studentCount: 10, preferredDate: quiz.preferredDate, preferredTime: quiz.preferredTime, durationMinutes: 60, requestedRoomIds: ['r1'] }]
          : [{ createdByFacultyId: 'fac-me' }],
      ),
    );
    prisma.room.findMany.mockResolvedValue([{ id: 'r1', capacity: 25 }]);
    prisma.roomHold.findMany.mockResolvedValue([
      { roomId: 'r3', quizId: 'qa', seatsHeld: 5, quiz: { title: 'A', createdByFacultyId: 'fac-c' } },
      { roomId: 'r3', quizId: 'qb', seatsHeld: 5, quiz: { title: 'B', createdByFacultyId: 'fac-c' } },
    ]);

    const result = await service.suggestForQuiz('q1', faculty);

    const r1 = result.allRooms.find((r) => r.roomId === 'r1');
    expect(r1?.capacity).toBe(15); // 25 - the pending quiz's 10
    expect(r1?.sharedWith).toEqual([expect.objectContaining({ quizTitle: 'Pending quiz', stage: 'REQUESTED', needsAgreement: true })]);
    expect(result.allRooms.find((r) => r.roomId === 'r3')).toBeUndefined(); // already shared by two exams
    expect(result.closedRooms).toEqual([expect.objectContaining({ roomId: 'r3', reason: 'TWO_EXAMS' })]); // …and said so
  });

  it('names a room that vanished because another exam fills it, with who uses it', async () => {
    prisma.roomHold.findMany.mockResolvedValue([{ roomId: 'r2', quizId: 'qc', seatsHeld: 25, quiz: { title: 'Quiz C', createdByFacultyId: 'fac-c' } }]);
    const { closedRooms } = await service.suggestForQuiz('q1', faculty);
    expect(closedRooms).toEqual([expect.objectContaining({ roomId: 'r2', reason: 'FULL', sharedWith: [expect.objectContaining({ ownerName: 'Dr C', quizTitle: 'Quiz C' })] })]);
  });

  it('exam-session stage: a room another faculty uses is offered too, and an approved room that now needs their agreement is reported', async () => {
    const session = { id: 's1', status: 'ASSIGNING_STUDENTS', sessionDate: quiz.preferredDate, startTime: quiz.preferredTime, endTime: new Date('1970-01-01T10:00:00Z'), requestedRoomIds: [] };
    const atSession = new RoomSuggestionService(
      prisma,
      { findById: jest.fn().mockResolvedValue(session) } as any,
      { isOwnerOrCoInstructor: jest.fn().mockResolvedValue(true) } as any,
      conflictEngine,
      roomsService,
      quizzesService,
      {} as any,
      new RoomHoldsService(prisma, { queue: jest.fn() } as any),
    );
    prisma.examSessionQuiz.findMany.mockResolvedValue([{ quizId: 'q1', quiz: { requestedRoomIds: ['r1'] } }]);
    prisma.room.findMany.mockResolvedValue([{ id: 'r1', building: 'B', roomNumber: '101', status: 'ACTIVE', availabilityBlocks: [] }]);
    prisma.roomHold.findMany.mockResolvedValue([{ roomId: 'r1', quizId: 'qc', seatsHeld: 20, quiz: { title: 'Quiz C', createdByFacultyId: 'fac-c' } }]);

    const result = await atSession.suggest('s1', faculty);

    expect(result.allRooms.find((r) => r.roomId === 'r1')).toMatchObject({ capacity: 5, sharedWith: [expect.objectContaining({ ownerName: 'Dr C', needsAgreement: true })] });
    expect(result.approvedRoomIssues).toEqual([{ roomId: 'r1', message: expect.stringContaining('Dr C has to agree to share it') }]);
  });

  describe('saved rooms — say what happened to each room already in the request', () => {
    const roomRows = (overrides: Record<string, Partial<{ status: string }>> = {}) =>
      rooms.map((r) => ({ ...r, status: 'ACTIVE', capacity: 25, ...(overrides[r.id] ?? {}) }));

    it('is empty when nothing is saved yet', async () => {
      expect((await service.suggestForQuiz('q1', faculty)).savedRooms).toEqual([]);
    });

    it('names a room still free (OK), one partly used by another exam (SHARED), and one fully used (FULL)', async () => {
      quizzesService.findById.mockResolvedValue({ ...quiz, requestedRoomIds: ['r3', 'r1', 'r2'] });
      prisma.room.findMany.mockResolvedValue(roomRows());
      prisma.roomHold.findMany.mockResolvedValue([
        { roomId: 'r1', quizId: 'qc', seatsHeld: 20, quiz: { title: 'Quiz C', createdByFacultyId: 'fac-c' } },
        { roomId: 'r2', quizId: 'qc', seatsHeld: 25, quiz: { title: 'Quiz C', createdByFacultyId: 'fac-c' } },
      ]);

      const { savedRooms } = await service.suggestForQuiz('q1', faculty);

      expect(savedRooms.map((r) => [r.roomId, r.state, r.fullSeats, r.freeSeats])).toEqual([
        ['r3', 'OK', 25, 25],
        ['r1', 'SHARED', 25, 5],
        ['r2', 'FULL', 25, 0],
      ]);
      expect(savedRooms[1].heldBy).toEqual([{ quizTitle: 'Quiz C', seats: 20 }]);
    });

    it('gives the block reason for a blocked room and flags a room taken out of use', async () => {
      quizzesService.findById.mockResolvedValue({ ...quiz, requestedRoomIds: ['r1', 'r4'] });
      prisma.room.findMany.mockResolvedValue(roomRows({ r4: { status: 'MAINTENANCE' } }));
      prisma.roomAvailability.findMany.mockResolvedValue([{ roomId: 'r1', reason: 'Projector repair' }]);
      roomsService.findAvailable.mockResolvedValue(rooms.filter((r) => r.id !== 'r1' && r.id !== 'r4'));

      const { savedRooms } = await service.suggestForQuiz('q1', faculty);

      expect(savedRooms).toEqual([
        expect.objectContaining({ roomId: 'r1', state: 'BLOCKED', reason: 'Projector repair', freeSeats: 0 }),
        expect.objectContaining({ roomId: 'r4', state: 'INACTIVE', freeSeats: 0 }),
      ]);
    });

    it('explains a room that two exams already share', async () => {
      quizzesService.findById.mockResolvedValue({ ...quiz, requestedRoomIds: ['r3'] });
      prisma.room.findMany.mockResolvedValue(roomRows());
      prisma.roomHold.findMany.mockResolvedValue([
        { roomId: 'r3', quizId: 'qa', seatsHeld: 5, quiz: { title: 'A', createdByFacultyId: 'fac-c' } },
        { roomId: 'r3', quizId: 'qb', seatsHeld: 5, quiz: { title: 'B', createdByFacultyId: 'fac-c' } },
      ]);

      const [r3] = (await service.suggestForQuiz('q1', faculty)).savedRooms;
      expect(r3).toMatchObject({ state: 'NOT_SHARABLE', freeSeats: 0 });
      expect(r3.reason).toMatch(/at most 2/);
    });
  });
});
