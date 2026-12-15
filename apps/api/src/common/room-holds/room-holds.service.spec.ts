import { ConflictException } from '@nestjs/common';
import { RoomHoldsService, apportion, quizWindow, sameWindow, QuizForHold } from './room-holds.service';

const DATE = new Date('2027-03-01T00:00:00Z');
const NINE = new Date('1970-01-01T09:00:00Z');

/** The time a share was agreed for: exactly the quiz's own hour. */
const SLOT = { shareDate: DATE, startTime: NINE, endTime: new Date('1970-01-01T10:00:00Z') };

const quiz = (over: Partial<QuizForHold> = {}): QuizForHold => ({
  id: 'q1',
  title: 'DBMS',
  studentCount: 30,
  preferredDate: DATE,
  preferredTime: NINE,
  durationMinutes: 60,
  requestedRoomIds: ['r1', 'r2'],
  backupRoomId: null,
  backupRoomLocked: false,
  ...over,
});

/** An ACTIVE hold row as the occupancy query selects it. */
const hold = (roomId: string, seatsHeld: number, quizId = 'qx', facultyId = 'fac-2', title = 'Other quiz') => ({
  roomId,
  quizId,
  seatsHeld,
  quiz: { title, createdByFacultyId: facultyId },
});

/** A room allocated to another exam session, as the occupancy query selects it. */
const allocation = (roomId: string, seats: number, quizId = 'qs', facultyId = 'fac-2', title = 'Session quiz') => ({
  roomId,
  examSessionId: `s-${quizId}`,
  allocatedCapacity: seats,
  quizBreakdown: [{ quizId, studentCount: seats, quiz: { title, createdByFacultyId: facultyId } }],
  examSession: { quizzes: [{ quizId }] },
});

function build() {
  const tx: any = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    room: { findMany: jest.fn().mockResolvedValue([
      { id: 'r1', building: 'B', roomNumber: '101', status: 'ACTIVE', availabilityBlocks: [] },
      { id: 'r2', building: 'B', roomNumber: '102', status: 'ACTIVE', availabilityBlocks: [] },
      { id: 'r3', building: 'B', roomNumber: '201', status: 'ACTIVE', availabilityBlocks: [] },
    ]) },
    examSessionRoom: { findMany: jest.fn().mockResolvedValue([]) },
    examSession: { findMany: jest.fn().mockResolvedValue([]) },
    quizStudentAssignment: { groupBy: jest.fn().mockResolvedValue([]) },
    roomSeat: {
      groupBy: jest.fn().mockResolvedValue([
        { roomId: 'r1', _count: { id: 20 } },
        { roomId: 'r2', _count: { id: 20 } },
        { roomId: 'r3', _count: { id: 30 } },
      ]),
      findMany: jest.fn(),
    },
    roomHold: {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: `h-${data.roomId}`, ...data })),
      updateMany: jest.fn(),
    },
    quiz: { findMany: jest.fn().mockResolvedValue([{ id: 'q1', title: 'DBMS', createdByFacultyId: 'fac-1' }]) },
    faculty: { findMany: jest.fn().mockResolvedValue([{ id: 'fac-1', userId: 'user-fac-1', name: 'Dr A' }, { id: 'fac-2', userId: 'user-fac-2', name: 'Dr B' }]) },
    roomShareRequest: { findMany: jest.fn().mockResolvedValue([]) },
    examSessionQuiz: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const outbox = { queue: jest.fn() };
  return { tx, outbox, service: new RoomHoldsService(tx, outbox as any) };
}

describe('quizWindow / sameWindow', () => {
  it('lasts the quiz duration (default 2 hours) and is capped at the end of the day', () => {
    expect(quizWindow(quiz())!.end.toISOString().slice(11, 16)).toBe('10:00');
    expect(quizWindow(quiz({ durationMinutes: null }))!.end.toISOString().slice(11, 16)).toBe('11:00');
    expect(quizWindow(quiz({ preferredTime: new Date('1970-01-01T23:30:00Z'), durationMinutes: 120 }))!.end.toISOString().slice(11, 19)).toBe('23:59:59');
  });

  it('is null without a date or time, and compares windows exactly', () => {
    expect(quizWindow(quiz({ preferredDate: null }))).toBeNull();
    const w = quizWindow(quiz())!;
    expect(sameWindow(w, { ...w })).toBe(true);
    expect(sameWindow(w, { ...w, date: new Date('2027-03-02T00:00:00Z') })).toBe(false);
  });
});

describe('apportion', () => {
  it('splits proportionally with largest remainders and never exceeds a weight', () => {
    expect(apportion(30, [20, 20])).toEqual([15, 15]);
    expect(apportion(31, [20, 20])).toEqual([16, 15]);
    expect(apportion(40, [20, 20])).toEqual([20, 20]);
    expect(apportion(10, [0, 0])).toEqual([0, 0]);
  });
});

describe('RoomHoldsService.placeForApprovedQuiz', () => {
  it('holds the quiz\'s students across its rooms in proportion to free seats, under a row lock', async () => {
    const { tx, service } = build();

    const holds = await service.placeForApprovedQuiz(tx, quiz());

    expect(tx.$queryRaw).toHaveBeenCalled(); // SELECT ... FOR UPDATE on the rooms
    expect(holds.map((h) => [h.roomId, h.kind, h.seatsHeld])).toEqual([['r1', 'MAIN', 15], ['r2', 'MAIN', 15]]);
    expect(tx.roomHold.create.mock.calls[0][0].data).toMatchObject({ quizId: 'q1', holdDate: DATE, startTime: NINE });
  });

  it('does nothing for a quiz without requested rooms, a head count, or a slot', async () => {
    const { tx, service } = build();
    expect(await service.placeForApprovedQuiz(tx, quiz({ requestedRoomIds: [] }))).toEqual([]);
    expect(await service.placeForApprovedQuiz(tx, quiz({ studentCount: null }))).toEqual([]);
    expect(await service.placeForApprovedQuiz(tx, quiz({ preferredTime: null }))).toEqual([]);
    expect(tx.roomHold.create).not.toHaveBeenCalled();
  });

  it('refuses (409) when other quizzes already hold the seats, saying how many are free', async () => {
    const { tx, service } = build();
    tx.roomHold.findMany.mockResolvedValue([hold('r1', 15), hold('r2', 15)]); // only 5 + 5 free
    tx.roomShareRequest.findMany.mockResolvedValue([
      { roomId: 'r1', requesterQuizId: 'q1', ownerQuizId: 'qx', status: 'ACCEPTED', ...SLOT },
      { roomId: 'r2', requesterQuizId: 'q1', ownerQuizId: 'qx', status: 'ACCEPTED', ...SLOT },
    ]);

    await expect(service.placeForApprovedQuiz(tx, quiz())).rejects.toThrow(/Only 10 free seats/);
    expect(tx.roomHold.create).not.toHaveBeenCalled();
  });

  it('lets several quizzes share a room as long as the seats fit (the other quiz holds 10 of 20)', async () => {
    const { tx, service } = build();
    tx.roomHold.findMany.mockResolvedValue([hold('r1', 10)]);
    tx.roomShareRequest.findMany.mockResolvedValue([{ roomId: 'r1', requesterQuizId: 'q1', ownerQuizId: 'qx', status: 'ACCEPTED', ...SLOT }]);

    const holds = await service.placeForApprovedQuiz(tx, quiz({ studentCount: 20 }));

    expect(holds.map((h) => [h.roomId, h.seatsHeld])).toEqual([['r1', 7], ['r2', 13]]); // r1 has 10 free, r2 has 20
  });

  it('refuses a room that is inactive, blocked, or used by another faculty\'s exam that has not agreed to share', async () => {
    const { tx, service } = build();
    tx.room.findMany.mockResolvedValue([
      { id: 'r1', building: 'B', roomNumber: '101', status: 'MAINTENANCE', availabilityBlocks: [] },
      { id: 'r2', building: 'B', roomNumber: '102', status: 'ACTIVE', availabilityBlocks: [{ id: 'blk' }] },
    ]);
    await expect(service.placeForApprovedQuiz(tx, quiz())).rejects.toBeInstanceOf(ConflictException);

    tx.room.findMany.mockResolvedValue([
      { id: 'r1', building: 'B', roomNumber: '101', status: 'ACTIVE', availabilityBlocks: [] },
      { id: 'r2', building: 'B', roomNumber: '102', status: 'ACTIVE', availabilityBlocks: [] },
    ]);
    tx.examSessionRoom.findMany.mockResolvedValue([allocation('r1', 5)]);
    await expect(service.placeForApprovedQuiz(tx, quiz())).rejects.toThrow(/Some of the requested rooms cannot be held/);
  });

  it('shares a room already allocated to another session once its faculty agreed, counting that session\'s seats as taken', async () => {
    const { tx, service } = build();
    tx.examSessionRoom.findMany.mockResolvedValue([allocation('r1', 12)]);
    tx.roomShareRequest.findMany.mockResolvedValue([{ roomId: 'r1', requesterQuizId: 'q1', ownerQuizId: 'qs', status: 'ACCEPTED', ...SLOT }]);

    const holds = await service.placeForApprovedQuiz(tx, quiz({ studentCount: 28 }));

    expect(holds.map((h) => [h.roomId, h.seatsHeld])).toEqual([['r1', 8], ['r2', 20]]); // r1: 20 seats - 12 taken
  });

  it('an agreement given for another time does not count: the exam moved, so its faculty has to agree again', async () => {
    const { tx, service } = build();
    tx.examSessionRoom.findMany.mockResolvedValue([allocation('r1', 5)]);
    const agreed = { roomId: 'r1', requesterQuizId: 'q1', ownerQuizId: 'qs', status: 'ACCEPTED', ...SLOT };
    tx.roomShareRequest.findMany.mockResolvedValue([agreed]);
    expect(await service.shareIssues(tx, ['r1'], quizWindow(quiz())!, ['q1'])).toEqual([]);

    const later = { date: DATE, start: new Date('1970-01-01T09:30:00Z'), end: new Date('1970-01-01T10:30:00Z') };
    expect(await service.shareIssues(tx, ['r1'], later, ['q1'])).toEqual([expect.objectContaining({ roomId: 'r1', code: 'NEEDS_AGREEMENT' })]);
  });

  it('needs no agreement to share with the same faculty\'s own other exam', async () => {
    const { tx, service } = build();
    tx.roomHold.findMany.mockImplementation(({ where }: any) => Promise.resolve(where.AND ? [hold('r1', 5, 'q-mine', 'fac-1')] : []));

    const holds = await service.placeForApprovedQuiz(tx, quiz());

    expect(holds.map((h) => h.roomId)).toEqual(['r1', 'r2']);
  });

  it('refuses a room two other exams already share', async () => {
    const { tx, service } = build();
    tx.roomHold.findMany.mockImplementation(({ where }: any) => Promise.resolve(where.AND ? [hold('r1', 2, 'qa'), hold('r1', 2, 'qb', 'fac-3')] : []));
    tx.roomShareRequest.findMany.mockResolvedValue([
      { roomId: 'r1', requesterQuizId: 'q1', ownerQuizId: 'qa', status: 'ACCEPTED', ...SLOT },
      { roomId: 'r1', requesterQuizId: 'q1', ownerQuizId: 'qb', status: 'ACCEPTED', ...SLOT },
    ]);

    await expect(service.placeForApprovedQuiz(tx, quiz())).rejects.toThrow(/Some of the requested rooms cannot be held/);
  });

  it('also holds the backup room when it is locked — enough seats to replace the biggest main room', async () => {
    const { tx, service } = build();

    const holds = await service.placeForApprovedQuiz(tx, quiz({ backupRoomId: 'r3', backupRoomLocked: true }));

    expect(holds.map((h) => [h.roomId, h.kind, h.seatsHeld])).toEqual([['r1', 'MAIN', 15], ['r2', 'MAIN', 15], ['r3', 'BACKUP', 15]]);
  });

  it('does not hold the backup when it is not locked', async () => {
    const { tx, service } = build();
    const holds = await service.placeForApprovedQuiz(tx, quiz({ backupRoomId: 'r3', backupRoomLocked: false }));
    expect(holds.some((h) => h.kind === 'BACKUP')).toBe(false);
  });

  it('refuses when the locked backup cannot stand in for a main room', async () => {
    const { tx, service } = build();
    tx.roomHold.findMany.mockImplementation(({ where }: any) => Promise.resolve(where.AND ? [hold('r3', 25, 'qx', 'fac-1')] : [])); // backup has 5 free, needs 15

    await expect(service.placeForApprovedQuiz(tx, quiz({ backupRoomId: 'r3', backupRoomLocked: true }))).rejects.toThrow(/backup room has only 5 free seats/);
  });

  it('releases the quiz\'s earlier holds first, so approving again replaces them', async () => {
    const { tx, service } = build();
    tx.roomHold.findMany.mockImplementation(({ where }: any) => (where.status === 'ACTIVE' ? Promise.resolve([{ id: 'old', quizId: 'q1', roomId: 'r1', seatsHeld: 99, holdDate: DATE, startTime: NINE }]) : Promise.resolve([])));

    await service.placeForApprovedQuiz(tx, quiz());

    expect(tx.roomHold.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'RELEASED', releaseReason: 'REPLACED' }) }));
  });
});

describe('RoomHoldsService.releaseForQuizzes / consumeForQuizzes', () => {
  const active = [{ id: 'h1', quizId: 'q1', roomId: 'r1', holdDate: DATE, startTime: NINE }];

  it('marks ACTIVE holds RELEASED with the reason, and tells the quiz\'s faculty when asked', async () => {
    const { tx, outbox, service } = build();
    tx.roomHold.findMany.mockResolvedValue(active);

    const released = await service.releaseForQuizzes(tx, ['q1'], 'TIME_CHANGED', { notify: true });

    expect(released).toEqual(['q1']);
    expect(tx.roomHold.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['h1'] } },
      data: expect.objectContaining({ status: 'RELEASED', releaseReason: 'TIME_CHANGED' }),
    });
    expect(outbox.queue).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        recipientId: 'user-fac-1',
        eventType: 'ROOM_HOLD_RELEASED',
        payload: expect.objectContaining({ quiz_title: 'DBMS', hold_date: '2027-03-01', start_time: '09:00', reason: 'TIME_CHANGED' }),
      }),
    );
  });

  it('stays silent when notify is off, and does nothing when there are no active holds', async () => {
    const { tx, outbox, service } = build();
    tx.roomHold.findMany.mockResolvedValue(active);
    await service.releaseForQuizzes(tx, ['q1'], 'SESSION_CANCELLED', { notify: false });
    expect(outbox.queue).not.toHaveBeenCalled();

    tx.roomHold.findMany.mockResolvedValue([]);
    tx.roomHold.updateMany.mockClear();
    expect(await service.releaseForQuizzes(tx, ['q1'], 'X', { notify: true })).toEqual([]);
    expect(tx.roomHold.updateMany).not.toHaveBeenCalled();
  });

  it('turns ACTIVE holds into CONSUMED when the rooms are allocated', async () => {
    const { tx, service } = build();
    await service.consumeForQuizzes(tx, ['q1', 'q2']);
    expect(tx.roomHold.updateMany).toHaveBeenCalledWith({
      where: { quizId: { in: ['q1', 'q2'] }, status: 'ACTIVE' },
      data: expect.objectContaining({ status: 'CONSUMED' }),
    });
  });
});

describe('RoomHoldsService.heldSeatsByRoom', () => {
  it('sums held seats per room for an overlapping window, excluding the given quizzes, and only holds still running', async () => {
    const { tx, service } = build();
    tx.roomHold.findMany.mockResolvedValue([hold('r1', 10), hold('r1', 5, 'qy'), hold('r2', 7)]);
    tx.examSessionRoom.findMany.mockResolvedValue([allocation('r3', 4), { ...allocation('r3', 9, 'q-own'), examSession: { quizzes: [{ quizId: 'q-own' }] } }]);

    const held = await service.heldSeatsByRoom(tx, ['r1', 'r2', 'r3'], { date: DATE, start: NINE, end: new Date('1970-01-01T10:00:00Z') }, ['q-own']);

    expect(held.get('r1')).toBe(15);
    expect(held.get('r2')).toBe(7);
    expect(held.get('r3')).toBe(4); // another session's allocated seats count; the caller's own session does not
    const where = tx.roomHold.findMany.mock.calls[0][0].where.AND;
    expect(where[0]).toMatchObject({ status: 'ACTIVE' }); // lapsed windows are ignored
    expect(where[1]).toMatchObject({ roomId: { in: ['r1', 'r2', 'r3'] }, holdDate: DATE, quizId: { notIn: ['q-own'] } });
    expect(where[1].startTime).toEqual({ lt: new Date('1970-01-01T10:00:00Z') }); // overlap test: starts before the window ends...
    expect(where[1].endTime).toEqual({ gt: NINE }); // ...and ends after it starts
  });
});

describe('sharedHoldsByRoom / runningHoldsOnDay — who else is in the room', () => {
  it('lists one entry per other quiz in each room, adding up a quiz\'s seats, and leaves the excluded quizzes out', async () => {
    const { tx, service } = build();
    tx.roomHold.findMany.mockResolvedValue([
      hold('r1', 2, 'qc', 'fac-2', 'Quiz C'),
      hold('r1', 1, 'qc', 'fac-2', 'Quiz C'),
      hold('r1', 4, 'qd', 'fac-2', 'Quiz D'),
      hold('r2', 5, 'qc', 'fac-2', 'Quiz C'),
    ]);
    tx.quiz.findMany.mockResolvedValue([]); // no quizzes waiting for approval, and q1's faculty lookup
    tx.quiz.findMany.mockImplementation(({ select }: any) => Promise.resolve(select?.createdByFacultyId && !select?.title ? [{ createdByFacultyId: 'fac-1' }] : []));
    tx.roomShareRequest.findMany.mockResolvedValue([{ roomId: 'r2', requesterQuizId: 'q1', ownerQuizId: 'qc', status: 'ACCEPTED', ...SLOT }]);

    const shared = await service.sharedHoldsByRoom(tx, ['r1', 'r2', 'r3'], quizWindow(quiz())!, ['q1']);

    expect(shared.get('r1')).toEqual([
      expect.objectContaining({ quizId: 'qc', quizTitle: 'Quiz C', seats: 3, ownerName: 'Dr B', stage: 'APPROVED', needsAgreement: true }),
      expect.objectContaining({ quizId: 'qd', quizTitle: 'Quiz D', seats: 4, needsAgreement: true }),
    ]);
    expect(shared.get('r2')).toEqual([expect.objectContaining({ quizId: 'qc', seats: 5, needsAgreement: false, agreement: 'ACCEPTED' })]);
    expect(shared.has('r3')).toBe(false);
    expect(tx.roomHold.findMany.mock.calls[0][0].where.AND[1].quizId).toEqual({ notIn: ['q1'] });
  });

  it('counts an exam session still waiting for its rooms: students split over the rooms it asked for, with its subject and time', async () => {
    const { tx, service } = build();
    tx.quiz.findMany.mockImplementation(({ select }: any) => Promise.resolve(select?.title ? [] : [{ createdByFacultyId: 'fac-1' }]));
    tx.examSession.findMany.mockResolvedValue([
      {
        id: 's9',
        startTime: NINE,
        endTime: new Date('1970-01-01T10:30:00Z'),
        requestedRoomIds: ['r1'],
        quizzes: [{ quizId: 'qz', quiz: { title: 'Networks', createdByFacultyId: 'fac-2', subject: { code: 'CS301' } } }],
      },
    ]);
    tx.room.findMany.mockResolvedValue([{ id: 'r1', capacity: 20 }]);
    tx.quizStudentAssignment.groupBy.mockResolvedValue([{ examSessionId: 's9', quizId: 'qz', _count: { _all: 8 } }]);

    const shared = await service.sharedHoldsByRoom(tx, ['r1'], quizWindow(quiz())!, ['q1']);

    expect(shared.get('r1')).toEqual([
      expect.objectContaining({ quizId: 'qz', seats: 8, stage: 'REQUESTED', subjectCode: 'CS301', startTime: '09:00', endTime: '10:30', ownerName: 'Dr B', needsAgreement: true }),
    ]);
  });

  it('timeline: merges holds with the same window in a room into one block with the total seats and all quiz titles', async () => {
    const { tx, service } = build();
    const start = new Date('1970-01-01T09:30:00Z');
    const end = new Date('1970-01-01T11:00:00Z');
    tx.roomHold.findMany.mockResolvedValue([
      { roomId: 'r1', startTime: start, endTime: end, seatsHeld: 2, quiz: { title: 'Quiz C' } },
      { roomId: 'r1', startTime: start, endTime: end, seatsHeld: 3, quiz: { title: 'Quiz D' } },
      { roomId: 'r1', startTime: new Date('1970-01-01T14:00:00Z'), endTime: new Date('1970-01-01T15:00:00Z'), seatsHeld: 1, quiz: { title: 'Quiz E' } },
    ]);

    const blocks = await service.runningHoldsOnDay(tx, ['r1'], DATE);

    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ roomId: 'r1', seats: 5, quizTitles: ['Quiz C', 'Quiz D'] });
    expect(blocks[1]).toMatchObject({ seats: 1, quizTitles: ['Quiz E'] });
  });
});
