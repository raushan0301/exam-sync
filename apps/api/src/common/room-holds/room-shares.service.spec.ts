import { ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { RoomSharesService } from './room-shares.service';
import { RoomOccupant } from './room-holds.service';

const DATE = new Date('2027-03-01T00:00:00Z');
const T0930 = new Date('1970-01-01T09:30:00Z');
const T1100 = new Date('1970-01-01T11:00:00Z');

/** Faculty B's quiz asking for room r1 (60 seats) at 09:30–11:00 for 25 students. */
const quizB = (over: Record<string, unknown> = {}) => ({
  id: 'qB',
  title: 'OS',
  status: 'SUBMITTED',
  createdByFacultyId: 'facB',
  studentCount: 25,
  preferredDate: DATE,
  preferredTime: T0930,
  durationMinutes: 90,
  requestedRoomIds: ['r1'],
  backupRoomId: null,
  ...over,
});

/** Faculty A's DBMS quiz already in r1. */
const occupantA = (stage: RoomOccupant['stage'] = 'APPROVED', facultyId = 'facA'): RoomOccupant => ({
  key: 'quiz:qA',
  stage,
  seats: 30,
  quizzes: [{ quizId: 'qA', title: 'DBMS', facultyId, facultyName: 'Dr A', seats: 30 }],
});

const shareRow = (over: Record<string, unknown> = {}) => ({
  id: 'share-1',
  roomId: 'r1',
  requesterQuizId: 'qB',
  requesterFacultyId: 'facB',
  ownerQuizId: 'qA',
  ownerFacultyId: 'facA',
  status: 'PENDING',
  seatsRequested: 25,
  shareDate: DATE,
  startTime: T0930,
  endTime: T1100,
  declineReason: null,
  decidedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});

const withRelations = (row: ReturnType<typeof shareRow>) => ({
  ...row,
  room: { id: 'r1', building: 'B', roomNumber: '107', capacity: 60 },
  requesterQuiz: { id: 'qB', title: 'OS' },
  ownerQuiz: { id: 'qA', title: 'DBMS' },
  requesterFaculty: { name: 'Dr B', userId: 'uB' },
  ownerFaculty: { name: 'Dr A', userId: 'uA' },
});

function build() {
  const tx: any = {
    $queryRaw: jest.fn(),
    quiz: { findUnique: jest.fn().mockResolvedValue(quizB()), findUniqueOrThrow: jest.fn().mockResolvedValue(quizB()), update: jest.fn() },
    room: { findMany: jest.fn().mockResolvedValue([{ id: 'r1', capacity: 60 }, { id: 'r2', capacity: 40 }]) },
    roomShareRequest: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn().mockImplementation(({ where }: any) => Promise.resolve(withRelations(shareRow({ id: where.id })))),
      create: jest.fn().mockImplementation(({ data }: any) => Promise.resolve(shareRow({ id: 'new-share', ...data }))),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      count: jest.fn(),
    },
    faculty: { findFirst: jest.fn() },
  };
  tx.$transaction = jest.fn((cb: any) => cb(tx));
  const roomHolds = { occupantsByRoom: jest.fn().mockResolvedValue(new Map()) };
  const outbox = { queue: jest.fn() };
  const audit = { record: jest.fn() };
  const service = new RoomSharesService(tx, roomHolds as any, outbox as any, audit as any);
  return { tx, roomHolds, outbox, audit, service };
}

const faculty = (id: string) => ({ id, email: `${id}@x`, roles: ['FACULTY'], mustChangePassword: false });

describe('RoomSharesService.syncForQuiz — asking the first faculty', () => {
  it('asks the faculty of the exam already in the room (PENDING + notification), under a room lock', async () => {
    const { tx, roomHolds, outbox, service } = build();
    roomHolds.occupantsByRoom.mockResolvedValue(new Map([['r1', [occupantA()]]]));

    const waiting = await service.syncForQuiz(tx, 'qB');

    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(tx.roomShareRequest.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ roomId: 'r1', requesterQuizId: 'qB', requesterFacultyId: 'facB', ownerQuizId: 'qA', ownerFacultyId: 'facA', seatsRequested: 25, shareDate: DATE, startTime: T0930, endTime: T1100 }),
    });
    expect(roomHolds.occupantsByRoom).toHaveBeenCalledWith(tx, ['r1'], expect.anything(), ['qB'], { includeRequested: true });
    expect(outbox.queue).toHaveBeenCalledWith(tx, expect.objectContaining({ recipientId: 'uA', eventType: 'ROOM_SHARE_REQUESTED' }));
    expect(waiting).toBeDefined();
  });

  it('asks nobody when the other exam is the same faculty\'s own', async () => {
    const { tx, roomHolds, service } = build();
    roomHolds.occupantsByRoom.mockResolvedValue(new Map([['r1', [occupantA('APPROVED', 'facB')]]]));

    await service.syncForQuiz(tx, 'qB');

    expect(tx.roomShareRequest.create).not.toHaveBeenCalled();
  });

  it('asks nobody when the other exam is the one that asked us (it came second)', async () => {
    const { tx, roomHolds, service } = build();
    roomHolds.occupantsByRoom.mockResolvedValue(new Map([['r1', [occupantA('REQUESTED')]]]));
    tx.roomShareRequest.findMany.mockImplementation(({ where }: any) =>
      Promise.resolve(where.ownerQuizId === 'qB' ? [{ roomId: 'r1', requesterQuizId: 'qA' }] : []),
    );

    await service.syncForQuiz(tx, 'qB');

    expect(tx.roomShareRequest.create).not.toHaveBeenCalled();
  });

  it('keeps an agreement given for the same time and at least as many seats (fewer students never asks again)', async () => {
    const { tx, roomHolds, outbox, service } = build();
    tx.quiz.findUnique.mockResolvedValue(quizB({ studentCount: 20 }));
    roomHolds.occupantsByRoom.mockResolvedValue(new Map([['r1', [occupantA()]]]));
    tx.roomShareRequest.findMany.mockImplementation(({ where }: any) =>
      Promise.resolve(where.requesterQuizId === 'qB' && where.status?.in ? [shareRow({ status: 'ACCEPTED', seatsRequested: 25 })] : []),
    );

    await service.syncForQuiz(tx, 'qB');

    expect(tx.roomShareRequest.create).not.toHaveBeenCalled();
    expect(tx.roomShareRequest.updateMany).not.toHaveBeenCalled();
    expect(outbox.queue).not.toHaveBeenCalled();
  });

  it('asks again when the time changed but still overlaps (the old agreement is cancelled without a "closed" note)', async () => {
    const { tx, roomHolds, outbox, service } = build();
    tx.quiz.findUnique.mockResolvedValue(quizB({ preferredTime: new Date('1970-01-01T10:00:00Z') }));
    roomHolds.occupantsByRoom.mockResolvedValue(new Map([['r1', [occupantA()]]]));
    tx.roomShareRequest.findMany.mockImplementation(({ where }: any) =>
      Promise.resolve(where.requesterQuizId === 'qB' && where.status?.in ? [shareRow({ id: 'old', status: 'ACCEPTED' })] : []),
    );

    await service.syncForQuiz(tx, 'qB');

    expect(tx.roomShareRequest.create).toHaveBeenCalled();
    expect(tx.roomShareRequest.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['old'] } }, data: expect.objectContaining({ status: 'CANCELLED' }) });
    expect(outbox.queue.mock.calls.map((c: any[]) => c[1].eventType)).toEqual(['ROOM_SHARE_REQUESTED']);
  });

  it('asks again when more seats are needed than were agreed', async () => {
    const { tx, roomHolds, service } = build();
    tx.quiz.findUnique.mockResolvedValue(quizB({ studentCount: 40 }));
    roomHolds.occupantsByRoom.mockResolvedValue(new Map([['r1', [occupantA()]]]));
    tx.roomShareRequest.findMany.mockImplementation(({ where }: any) =>
      Promise.resolve(where.requesterQuizId === 'qB' && where.status?.in ? [shareRow({ id: 'old', status: 'ACCEPTED', seatsRequested: 25 })] : []),
    );

    await service.syncForQuiz(tx, 'qB');

    expect(tx.roomShareRequest.create).toHaveBeenCalledWith({ data: expect.objectContaining({ seatsRequested: 40 }) });
  });

  it('closes an agreement that no longer overlaps and tells the first faculty, for information', async () => {
    const { tx, roomHolds, outbox, service } = build();
    roomHolds.occupantsByRoom.mockResolvedValue(new Map()); // nobody else in the room at the new time
    tx.roomShareRequest.findMany.mockImplementation(({ where }: any) =>
      Promise.resolve(where.requesterQuizId === 'qB' && where.status?.in ? [shareRow({ id: 'old', status: 'ACCEPTED' })] : []),
    );

    await service.syncForQuiz(tx, 'qB');

    expect(tx.roomShareRequest.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['old'] } }, data: expect.objectContaining({ status: 'CANCELLED' }) });
    expect(outbox.queue).toHaveBeenCalledWith(tx, expect.objectContaining({ recipientId: 'uA', eventType: 'ROOM_SHARE_CLOSED' }));
  });

  it('withdraws waiting requests silently when the quiz is no longer submitted', async () => {
    const { tx, outbox, service } = build();
    tx.quiz.findUnique.mockResolvedValue(quizB({ status: 'DRAFT' }));
    tx.roomShareRequest.findMany.mockResolvedValue([shareRow({ id: 'p1' })]);

    expect(await service.syncForQuiz(tx, 'qB')).toEqual([]);

    expect(tx.roomShareRequest.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['p1'] } }, data: expect.objectContaining({ status: 'CANCELLED' }) });
    expect(outbox.queue).not.toHaveBeenCalled();
  });
});

describe('RoomSharesService — answering', () => {
  it('accept: only the first quiz\'s faculty, only while waiting; tells the asking faculty', async () => {
    const { tx, outbox, service } = build();
    tx.roomShareRequest.findUnique.mockResolvedValue(withRelations(shareRow()));

    await expect(service.accept('share-1', faculty('uB') as any)).rejects.toBeInstanceOf(NotFoundException);

    const view = await service.accept('share-1', faculty('uA') as any);

    expect(tx.roomShareRequest.updateMany).toHaveBeenCalledWith({ where: { id: 'share-1', status: 'PENDING' }, data: expect.objectContaining({ status: 'ACCEPTED' }) });
    expect(outbox.queue).toHaveBeenCalledWith(tx, expect.objectContaining({ recipientId: 'uB', eventType: 'ROOM_SHARE_ACCEPTED' }));
    expect(view.direction).toBe('INCOMING');
  });

  it('accept: 409 when it was already answered', async () => {
    const { tx, service } = build();
    tx.roomShareRequest.findUnique.mockResolvedValue(withRelations(shareRow({ status: 'ACCEPTED' })));
    await expect(service.accept('share-1', faculty('uA') as any)).rejects.toBeInstanceOf(ConflictException);
  });

  it('decline: needs a reason; sends the asking quiz back to DRAFT with the reason and withdraws its other waiting requests', async () => {
    const { tx, outbox, service } = build();
    tx.roomShareRequest.findUnique.mockResolvedValue(withRelations(shareRow()));

    await expect(service.decline('share-1', '  ', faculty('uA') as any)).rejects.toBeInstanceOf(UnprocessableEntityException);

    tx.roomShareRequest.findMany.mockResolvedValue([shareRow({ id: 'other-pending', roomId: 'r2' })]);
    await service.decline('share-1', 'My students need the whole room.', faculty('uA') as any);

    expect(tx.quiz.update).toHaveBeenCalledWith({
      where: { id: 'qB' },
      data: expect.objectContaining({
        status: 'DRAFT',
        roomAdjustmentNote: expect.stringContaining('Dr A declined to share B-107: My students need the whole room.'),
      }),
    });
    expect(tx.roomShareRequest.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['other-pending'] } }, data: expect.objectContaining({ status: 'CANCELLED' }) });
    expect(outbox.queue).toHaveBeenCalledWith(tx, expect.objectContaining({ recipientId: 'uB', eventType: 'ROOM_SHARE_DECLINED' }));
  });
});
