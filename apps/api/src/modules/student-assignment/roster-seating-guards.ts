import { ConflictException } from '@nestjs/common';
import { ExamSessionStatus, Prisma, QuizStudentAssignmentStatus, SeatingPlanStatus } from '@exam-sync/db';
import type { RoomHoldsService } from '../../common/room-holds/room-holds.service';

/**
 * Shared by detain/allow and roster add: who sits can only change before seating is finalized, a student added after
 * rooms were allocated needs room space for their quiz, and generated-but-unfinalized seating is cleared afterwards.
 */

/** Session steps in which who sits can still change (seating not finalized, exam not started). */
export const ROSTER_CHANGEABLE_STATUSES: ExamSessionStatus[] = [
  ExamSessionStatus.DRAFT,
  ExamSessionStatus.ASSIGNING_STUDENTS,
  ExamSessionStatus.ROOM_ALLOCATION,
  ExamSessionStatus.SEATING_GENERATION,
];

export async function assertNoFinalizedSeating(tx: Prisma.TransactionClient, examSessionId: string, whatIsBlocked: string): Promise<void> {
  const finalized = await tx.seatingPlan.count({ where: { examSessionId, status: SeatingPlanStatus.FINALIZED } });
  if (finalized > 0) {
    throw new ConflictException(
      `Seating is already finalized for at least one room of this session, so ${whatIsBlocked}.`,
    );
  }
}

/** Generated-but-not-finalized seating no longer matches who sits; it is cleared so it is generated again. */
export async function clearGeneratedSeating(tx: Prisma.TransactionClient, examSessionId: string): Promise<boolean> {
  const { count } = await tx.seatingPlan.updateMany({
    where: { examSessionId, status: { notIn: [SeatingPlanStatus.SUPERSEDED, SeatingPlanStatus.FINALIZED] } },
    data: { status: SeatingPlanStatus.SUPERSEDED, version: { increment: 1 } },
  });
  return count > 0;
}

/** What the space check needs from RoomHoldsService (the seats a room has, and what other exams hold in it). */
export type RoomSeatCounter = Pick<RoomHoldsService, 'usableSeatCounts' | 'heldSeatsByRoom' | 'sessionQuizIds'>;

/**
 * Rooms are sized for the students who sit. A student added (or allowed back) after rooms were allocated needs a place
 * for their quiz: first any unused share of the session's rooms, then a physically free seat in one of those rooms (active
 * seats minus what this session already takes minus what other overlapping exams hold), which is then reserved for the
 * session. Only when no room has a free seat is the change refused ("Ask for more rooms first").
 */
export async function reserveRoomSpace(
  tx: Prisma.TransactionClient,
  roomHolds: RoomSeatCounter,
  examSessionId: string,
  toChange: { quizId: string; studentId: string }[],
  verb: string,
): Promise<void> {
  const rooms = await tx.examSessionRoom.findMany({
    where: { examSessionId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      roomId: true,
      allocatedCapacity: true,
      quizBreakdown: { select: { quizId: true, studentCount: true } },
      students: { select: { quizId: true, studentId: true } },
    },
  });
  if (rooms.length === 0 || toChange.length === 0) return; // no rooms yet: allocation will size for them

  // Physically free seats per room, worked out only if some student cannot use an existing share.
  let physicalFree: Map<string, number> | null = null;
  const freeSeats = async (): Promise<Map<string, number>> => {
    if (physicalFree) return physicalFree;
    const session = await tx.examSession.findUniqueOrThrow({
      where: { id: examSessionId },
      select: { sessionDate: true, startTime: true, endTime: true, emptyColumnsPlanned: true },
    });
    const roomIds = rooms.map((r) => r.roomId);
    const window = { date: session.sessionDate, start: session.startTime, end: session.endTime };
    const ownQuizIds = await roomHolds.sessionQuizIds(tx, examSessionId);
    const [usable, heldByOthers] = await Promise.all([
      roomHolds.usableSeatCounts(tx, roomIds, session.emptyColumnsPlanned === true),
      roomHolds.heldSeatsByRoom(tx, roomIds, window, ownQuizIds, examSessionId),
    ]);
    physicalFree = new Map(
      rooms.map((r) => [r.id, Math.max(0, (usable.get(r.roomId) ?? 0) - (heldByOthers.get(r.roomId) ?? 0) - r.allocatedCapacity)]),
    );
    return physicalFree;
  };
  const roomsForQuiz = (quizId: string) => [
    ...rooms.filter((r) => r.quizBreakdown.some((b) => b.quizId === quizId)),
    ...rooms.filter((r) => !r.quizBreakdown.some((b) => b.quizId === quizId)),
  ];
  const noSpace = (quizId: string, needed: number) =>
    new ConflictException(
      `The rooms of this session have no free seat for ${needed} more student(s) of this quiz, so they cannot be ${verb}. Ask for more rooms first.`,
    );
  /** The room's share for `quizId` grows by one. */
  const addShare = async (room: (typeof rooms)[number], quizId: string) => {
    await tx.examSessionRoomQuiz.upsert({
      where: { examSessionRoomId_quizId: { examSessionRoomId: room.id, quizId } },
      create: { examSessionRoomId: room.id, quizId, studentCount: 1 },
      update: { studentCount: { increment: 1 } },
    });
    const entry = room.quizBreakdown.find((b) => b.quizId === quizId);
    if (entry) entry.studentCount += 1;
    else room.quizBreakdown.push({ quizId, studentCount: 1 });
  };
  /** Takes one physically free seat in `room` for `quizId`: the room's allocation and its share for the quiz grow by one. */
  const grow = async (room: (typeof rooms)[number], quizId: string) => {
    const free = await freeSeats();
    free.set(room.id, (free.get(room.id) ?? 0) - 1);
    room.allocatedCapacity += 1;
    await tx.examSessionRoom.update({ where: { id: room.id }, data: { allocatedCapacity: { increment: 1 } } });
    await addShare(room, quizId);
  };

  const listedMode = rooms.some((r) => r.students.length > 0);
  if (!listedMode) {
    // Students are split by count: each quiz needs as many places as students who sit.
    const addedByQuiz = new Map<string, number>();
    for (const r of toChange) addedByQuiz.set(r.quizId, (addedByQuiz.get(r.quizId) ?? 0) + 1);
    const sittingRows = await tx.quizStudentAssignment.groupBy({
      by: ['quizId'],
      where: { examSessionId, quizId: { in: [...addedByQuiz.keys()] }, status: QuizStudentAssignmentStatus.ASSIGNED, detainedAt: null },
      _count: { _all: true },
    });
    const sittingByQuiz = new Map(sittingRows.map((r) => [r.quizId, r._count._all]));
    for (const [quizId, added] of addedByQuiz) {
      const placed = rooms.reduce((sum, r) => sum + (r.quizBreakdown.find((b) => b.quizId === quizId)?.studentCount ?? 0), 0);
      let short = (sittingByQuiz.get(quizId) ?? 0) + added - placed;
      if (short <= 0) continue;
      const free = await freeSeats();
      const totalFree = rooms.reduce((sum, r) => sum + (free.get(r.id) ?? 0), 0);
      if (totalFree < short) throw noSpace(quizId, short);
      for (const room of roomsForQuiz(quizId)) {
        while (short > 0 && (free.get(room.id) ?? 0) > 0) {
          await grow(room, quizId);
          short -= 1;
        }
      }
    }
    return;
  }

  // Rooms whose exact students were recorded (after a "more rooms" request) seat only the students on their lists; a new
  // student goes into a room with a spare listed place, else takes a physically free seat.
  const listedKeys = new Set(rooms.flatMap((r) => r.students.map((m) => `${m.quizId}:${m.studentId}`)));
  const unlisted = toChange.filter((r) => !listedKeys.has(`${r.quizId}:${r.studentId}`));
  if (unlisted.length === 0) return;
  const free = await freeSeats();
  const totalSpare = rooms.reduce((sum, r) => sum + Math.max(0, r.allocatedCapacity - r.students.length) + (free.get(r.id) ?? 0), 0);
  if (totalSpare < unlisted.length) throw noSpace(unlisted[0].quizId, unlisted.length);
  for (const change of unlisted) {
    const ordered = roomsForQuiz(change.quizId);
    const withSpare = ordered.find((r) => r.allocatedCapacity - r.students.length > 0);
    const room = withSpare ?? ordered.find((r) => (free.get(r.id) ?? 0) > 0)!;
    if (withSpare) await addShare(room, change.quizId); // a place someone left
    else await grow(room, change.quizId);
    await tx.examSessionRoomStudent.create({ data: { examSessionRoomId: room.id, quizId: change.quizId, studentId: change.studentId } });
    room.students.push({ quizId: change.quizId, studentId: change.studentId });
  }
}

/**
 * A student taken off the roster no longer holds a listed place in a room: their row goes and their quiz's share of that
 * room shrinks, so the place is spare for whoever is added next (the room's allocation itself is kept).
 */
export async function releaseListedPlace(tx: Prisma.TransactionClient, examSessionId: string, quizId: string, studentId: string): Promise<void> {
  const rows = await tx.examSessionRoomStudent.findMany({ where: { quizId, studentId, examSessionRoom: { examSessionId } } });
  for (const row of rows) {
    await tx.examSessionRoomStudent.delete({
      where: { examSessionRoomId_quizId_studentId: { examSessionRoomId: row.examSessionRoomId, quizId, studentId } },
    });
    await tx.examSessionRoomQuiz.updateMany({
      where: { examSessionRoomId: row.examSessionRoomId, quizId, studentCount: { gt: 0 } },
      data: { studentCount: { decrement: 1 } },
    });
  }
}
