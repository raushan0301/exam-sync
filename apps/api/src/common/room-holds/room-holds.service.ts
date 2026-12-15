import { ConflictException, Injectable } from '@nestjs/common';
import {
  ExamSessionStatus,
  NotificationEventType,
  NotificationRecipientType,
  Prisma,
  QuizStatus,
  QuizStudentAssignmentStatus,
  RoomHold,
  RoomHoldKind,
  RoomHoldStatus,
  RoomShareStatus,
  RoomStatus,
} from '@exam-sync/db';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsOutboxService } from '../notifications-outbox/notifications-outbox.service';

type Client = PrismaService | Prisma.TransactionClient;

/** The exam window a hold (or a session) covers: one date, from start to end time-of-day. */
export interface HoldWindow {
  date: Date;
  start: Date;
  end: Date;
}

export interface QuizForHold {
  id: string;
  title: string;
  studentCount: number | null;
  preferredDate: Date | null;
  preferredTime: Date | null;
  durationMinutes: number | null;
  requestedRoomIds: string[];
  backupRoomId: string | null;
  backupRoomLocked: boolean;
}

/** Another quiz's seats held in a room for an overlapping time — the room is shared, not full. */
export interface SharedHold {
  quizId: string;
  quizTitle: string;
  seats: number;
  /** The other quiz's faculty member. */
  ownerName?: string;
  /** What that exam is and when it runs ("HH:MM"), so the person asking sees whom they would sit with. */
  subjectCode?: string;
  startTime?: string;
  endTime?: string;
  /** How far the other quiz has got: only requested (waiting for approval), approved (seats held), or allocated to a session. */
  stage?: OccupantStage;
  /** True when that quiz's faculty still has to agree before this quiz can share the room. */
  needsAgreement?: boolean;
  /** The latest share request between the two quizzes for this room, if any. */
  agreement?: RoomShareStatus | null;
  /** That exam's faculty asked US to share and waits for our answer. */
  waitingForYou?: boolean;
}

/** Where a share request between two quizzes stands, and who asked. */
interface ShareState {
  status: RoomShareStatus;
  theyAsked: boolean;
}

export type OccupantStage = 'REQUESTED' | 'APPROVED' | 'ALLOCATED';

/** Another exam using a room at an overlapping time: one quiz (requested/approved) or one exam session (allocated). */
export interface RoomOccupant {
  key: string;
  stage: OccupantStage;
  examSessionId?: string;
  seats: number;
  /** When this exam runs (it only has to overlap). */
  start?: Date;
  end?: Date;
  quizzes: { quizId: string; title: string; subjectCode?: string; facultyId: string; facultyName: string; seats: number }[];
}

/** At most this many different exams may use one room at the same time. */
export const MAX_EXAMS_PER_ROOM = 2;

export interface RoomIssue {
  roomId: string;
  message: string;
  /** NEEDS_AGREEMENT: usable once the other exam's faculty agrees to share; TWO_EXAMS: the room is at its limit. */
  code?: 'NEEDS_AGREEMENT' | 'TWO_EXAMS';
}

const DEFAULT_DURATION_MINUTES = 120;
const END_OF_DAY_MS = Date.UTC(1970, 0, 1, 23, 59, 59);

/** The quiz's own slot: preferred date + time, lasting its duration (capped at the end of that day). */
export function quizWindow(quiz: Pick<QuizForHold, 'preferredDate' | 'preferredTime' | 'durationMinutes'>): HoldWindow | null {
  if (!quiz.preferredDate || !quiz.preferredTime) return null;
  const end = new Date(Math.min(quiz.preferredTime.getTime() + (quiz.durationMinutes ?? DEFAULT_DURATION_MINUTES) * 60_000, END_OF_DAY_MS));
  return { date: quiz.preferredDate, start: quiz.preferredTime, end };
}

export function sameWindow(a: HoldWindow, b: HoldWindow): boolean {
  return a.date.getTime() === b.date.getTime() && a.start.getTime() === b.start.getTime() && a.end.getTime() === b.end.getTime();
}

/**
 * Seat-based room holds for APPROVED quizzes (see the `RoomHold` model). A hold keeps seats of a room free for a
 * quiz from approval until the rooms are allocated to its exam session, so another quiz cannot be approved into the
 * same seats in that window. Holds count SEATS, not whole rooms: several quizzes meant for one combined exam may
 * hold the same room as long as their seats fit. A hold ends when the rooms are allocated (CONSUMED), when it is
 * released (session created for another time, session cancelled), or by itself once its exam window has passed.
 */
@Injectable()
export class RoomHoldsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsOutbox: NotificationsOutboxService,
  ) {}

  /** Seats a room can actually offer: its active seats. */
  async usableSeatCounts(client: Client, roomIds: string[]): Promise<Map<string, number>> {
    const counts = new Map<string, number>(roomIds.map((id) => [id, 0]));
    if (roomIds.length === 0) return counts;
    const grouped = await client.roomSeat.groupBy({
      by: ['roomId'],
      where: { roomId: { in: roomIds }, isActive: true },
      _count: { id: true },
    });
    for (const g of grouped) counts.set(g.roomId, g._count.id);
    return counts;
  }

  /** ACTIVE holds whose exam window has not passed yet (a hold lapses by itself once its window is over). */
  private stillRunning(now = new Date()): Prisma.RoomHoldWhereInput {
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const timeNow = new Date(Date.UTC(1970, 0, 1, now.getUTCHours(), now.getUTCMinutes(), now.getUTCSeconds()));
    return { status: RoomHoldStatus.ACTIVE, OR: [{ holdDate: { gt: today } }, { holdDate: today, endTime: { gt: timeNow } }] };
  }

  /**
   * Seats other exams use in each room for an overlapping window: approved quizzes' held seats plus seats already
   * allocated to other exam sessions. `excludeQuizIds` are the caller's own quizzes (their holds, and any session they are
   * attached to, are not "others").
   */
  async heldSeatsByRoom(
    client: Client,
    roomIds: string[],
    window: HoldWindow,
    excludeQuizIds: string[] = [],
    excludeSessionId?: string,
  ): Promise<Map<string, number>> {
    const held = new Map<string, number>(roomIds.map((id) => [id, 0]));
    const occupants = await this.occupantsByRoom(client, roomIds, window, excludeQuizIds, { excludeSessionId });
    for (const [roomId, list] of occupants) held.set(roomId, list.reduce((sum, o) => sum + o.seats, 0));
    return held;
  }

  /**
   * Every other exam using each room at an overlapping time. Approved quizzes come from their seat holds, allocated ones
   * from `exam_session_rooms` (sessions not cancelled), and — when `includeRequested` — quizzes still waiting for approval
   * that asked for the room (their seats are an estimate: the student count split over the requested rooms by size).
   */
  async occupantsByRoom(
    client: Client,
    roomIds: string[],
    window: HoldWindow,
    ownQuizIds: string[] = [],
    options: { excludeSessionId?: string; includeRequested?: boolean } = {},
  ): Promise<Map<string, RoomOccupant[]>> {
    const result = new Map<string, RoomOccupant[]>();
    if (roomIds.length === 0) return result;
    const own = new Set(ownQuizIds);
    const push = (roomId: string, occupant: RoomOccupant) => {
      const list = result.get(roomId) ?? [];
      list.push(occupant);
      result.set(roomId, list);
    };
    const facultyNames = new Map<string, string>();
    const nameOf = async (facultyIds: string[]) => {
      const missing = facultyIds.filter((id) => !facultyNames.has(id));
      if (missing.length > 0) {
        const rows = await client.faculty.findMany({ where: { id: { in: missing } }, select: { id: true, name: true } });
        for (const row of rows) facultyNames.set(row.id, row.name);
      }
    };

    // Approved quizzes: their ACTIVE seat holds.
    const holds = await client.roomHold.findMany({
      where: {
        AND: [
          this.stillRunning(),
          { roomId: { in: roomIds }, holdDate: window.date, startTime: { lt: window.end }, endTime: { gt: window.start }, quizId: { notIn: [...own] } },
        ],
      },
      select: {
        roomId: true,
        quizId: true,
        seatsHeld: true,
        startTime: true,
        endTime: true,
        quiz: { select: { title: true, createdByFacultyId: true, subject: { select: { code: true } } } },
      },
      orderBy: { createdAt: 'asc' },
    });
    await nameOf(holds.map((h) => h.quiz.createdByFacultyId));
    const holdOccupants = new Map<string, RoomOccupant>();
    for (const hold of holds) {
      const key = `${hold.roomId}|quiz:${hold.quizId}`;
      const existing = holdOccupants.get(key);
      if (existing) {
        existing.seats += hold.seatsHeld;
        existing.quizzes[0].seats += hold.seatsHeld;
        continue;
      }
      const occupant: RoomOccupant = {
        key: `quiz:${hold.quizId}`,
        stage: 'APPROVED',
        seats: hold.seatsHeld,
        start: hold.startTime,
        end: hold.endTime,
        quizzes: [{ quizId: hold.quizId, title: hold.quiz.title, subjectCode: hold.quiz.subject?.code, facultyId: hold.quiz.createdByFacultyId, facultyName: facultyNames.get(hold.quiz.createdByFacultyId) ?? '', seats: hold.seatsHeld }],
      };
      holdOccupants.set(key, occupant);
      push(hold.roomId, occupant);
    }

    // Allocated exam sessions.
    const allocations = await client.examSessionRoom.findMany({
      where: {
        roomId: { in: roomIds },
        sessionDate: window.date,
        startTime: { lt: window.end },
        endTime: { gt: window.start },
        examSession: { status: { not: ExamSessionStatus.CANCELLED } },
        ...(options.excludeSessionId ? { examSessionId: { not: options.excludeSessionId } } : {}),
      },
      select: {
        roomId: true,
        examSessionId: true,
        allocatedCapacity: true,
        startTime: true,
        endTime: true,
        quizBreakdown: {
          select: { quizId: true, studentCount: true, quiz: { select: { title: true, createdByFacultyId: true, subject: { select: { code: true } } } } },
        },
        examSession: { select: { quizzes: { where: { isActiveAttachment: true }, select: { quizId: true } } } },
      },
      orderBy: { createdAt: 'asc' },
    });
    await nameOf(allocations.flatMap((a) => a.quizBreakdown.map((q) => q.quiz.createdByFacultyId)));
    for (const allocation of allocations) {
      const sessionQuizIds = [...allocation.examSession.quizzes.map((q) => q.quizId), ...allocation.quizBreakdown.map((q) => q.quizId)];
      if (sessionQuizIds.some((id) => own.has(id))) continue; // the caller's own session
      push(allocation.roomId, {
        key: `session:${allocation.examSessionId}`,
        stage: 'ALLOCATED',
        examSessionId: allocation.examSessionId,
        seats: allocation.allocatedCapacity,
        start: allocation.startTime,
        end: allocation.endTime,
        quizzes: allocation.quizBreakdown.map((q) => ({
          quizId: q.quizId,
          title: q.quiz.title,
          subjectCode: q.quiz.subject?.code,
          facultyId: q.quiz.createdByFacultyId,
          facultyName: facultyNames.get(q.quiz.createdByFacultyId) ?? '',
          seats: q.studentCount,
        })),
      });
    }

    if (options.includeRequested) {
      const requested = await client.quiz.findMany({
        where: { status: QuizStatus.SUBMITTED, preferredDate: window.date, requestedRoomIds: { hasSome: roomIds }, id: { notIn: [...own] } },
        select: { id: true, title: true, createdByFacultyId: true, studentCount: true, preferredDate: true, preferredTime: true, durationMinutes: true, requestedRoomIds: true, subject: { select: { code: true } } },
        orderBy: { updatedAt: 'asc' },
      });
      const overlapping = requested.filter((q) => {
        const w = quizWindow(q);
        return !!w && w.start.getTime() < window.end.getTime() && w.end.getTime() > window.start.getTime();
      });
      if (overlapping.length > 0) {
        await nameOf(overlapping.map((q) => q.createdByFacultyId));
        const sizes = new Map(
          (await client.room.findMany({ where: { id: { in: [...new Set(overlapping.flatMap((q) => q.requestedRoomIds))] } }, select: { id: true, capacity: true } })).map((r) => [r.id, r.capacity]),
        );
        for (const quiz of overlapping) {
          const shares = apportion(quiz.studentCount ?? 0, quiz.requestedRoomIds.map((id) => sizes.get(id) ?? 0));
          const slot = quizWindow(quiz);
          quiz.requestedRoomIds.forEach((roomId, i) => {
            if (!roomIds.includes(roomId)) return;
            if ((result.get(roomId) ?? []).some((o) => o.quizzes.some((q) => q.quizId === quiz.id))) return;
            push(roomId, {
              key: `quiz:${quiz.id}`,
              stage: 'REQUESTED',
              seats: shares[i],
              start: slot?.start,
              end: slot?.end,
              quizzes: [{ quizId: quiz.id, title: quiz.title, subjectCode: quiz.subject?.code, facultyId: quiz.createdByFacultyId, facultyName: facultyNames.get(quiz.createdByFacultyId) ?? '', seats: shares[i] }],
            });
          });
        }
      }
      await this.addRequestingSessions(client, roomIds, window, own, options.excludeSessionId, result, push, nameOf, facultyNames);
    }
    return result;
  }

  /**
   * Exam sessions waiting for an admin to approve the rooms they asked for: like submitted quizzes, their seats are an
   * estimate (assigned students split over the requested rooms by size).
   */
  private async addRequestingSessions(
    client: Client,
    roomIds: string[],
    window: HoldWindow,
    own: Set<string>,
    excludeSessionId: string | undefined,
    result: Map<string, RoomOccupant[]>,
    push: (roomId: string, occupant: RoomOccupant) => void,
    nameOf: (facultyIds: string[]) => Promise<void>,
    facultyNames: Map<string, string>,
  ): Promise<void> {
    const sessions = await client.examSession.findMany({
      where: {
        status: ExamSessionStatus.ROOM_ALLOCATION,
        sessionDate: window.date,
        startTime: { lt: window.end },
        endTime: { gt: window.start },
        requestedRoomIds: { hasSome: roomIds },
        ...(excludeSessionId ? { id: { not: excludeSessionId } } : {}),
      },
      select: {
        id: true,
        startTime: true,
        endTime: true,
        requestedRoomIds: true,
        quizzes: {
          where: { isActiveAttachment: true },
          select: { quizId: true, quiz: { select: { title: true, createdByFacultyId: true, subject: { select: { code: true } } } } },
        },
      },
      orderBy: { updatedAt: 'asc' },
    });
    const others = sessions.filter((s) => s.quizzes.length > 0 && !s.quizzes.some((q) => own.has(q.quizId)));
    if (others.length === 0) return;
    await nameOf(others.flatMap((s) => s.quizzes.map((q) => q.quiz.createdByFacultyId)));
    const [rooms, counts] = await Promise.all([
      client.room.findMany({ where: { id: { in: [...new Set(others.flatMap((s) => s.requestedRoomIds))] } }, select: { id: true, capacity: true } }),
      client.quizStudentAssignment.groupBy({
        by: ['examSessionId', 'quizId'],
        where: { examSessionId: { in: others.map((s) => s.id) }, status: QuizStudentAssignmentStatus.ASSIGNED, detainedAt: null },
        _count: { _all: true },
      }),
    ]);
    const sizes = new Map(rooms.map((r) => [r.id, r.capacity]));
    for (const session of others) {
      const perQuiz = session.quizzes.map((q) => counts.find((c) => c.examSessionId === session.id && c.quizId === q.quizId)?._count._all ?? 0);
      const shares = apportion(
        perQuiz.reduce((sum, n) => sum + n, 0),
        session.requestedRoomIds.map((id) => sizes.get(id) ?? 0),
      );
      session.requestedRoomIds.forEach((roomId, i) => {
        if (!roomIds.includes(roomId)) return;
        // Seats still held for one of its quizzes already stand for this session here.
        if ((result.get(roomId) ?? []).some((o) => o.quizzes.some((q) => session.quizzes.some((x) => x.quizId === q.quizId)))) return;
        const split = apportion(shares[i], perQuiz);
        push(roomId, {
          key: `session:${session.id}`,
          stage: 'REQUESTED',
          examSessionId: session.id,
          seats: shares[i],
          start: session.startTime,
          end: session.endTime,
          quizzes: session.quizzes.map((q, j) => ({
            quizId: q.quizId,
            title: q.quiz.title,
            subjectCode: q.quiz.subject?.code,
            facultyId: q.quiz.createdByFacultyId,
            facultyName: facultyNames.get(q.quiz.createdByFacultyId) ?? '',
            seats: split[j],
          })),
        });
      });
    }
  }

  /**
   * Who else uses each room at an overlapping time (one entry per quiz), so the screens can say the room is shared —
   * and, from the point of view of `ownQuizIds`, whether that quiz's faculty still has to agree.
   */
  async sharedHoldsByRoom(
    client: Client,
    roomIds: string[],
    window: HoldWindow,
    excludeQuizIds: string[] = [],
    options: { includeRequested?: boolean; excludeSessionId?: string } = { includeRequested: true },
  ): Promise<Map<string, SharedHold[]>> {
    const shared = new Map<string, SharedHold[]>();
    const occupants = await this.occupantsByRoom(client, roomIds, window, excludeQuizIds, options);
    if (occupants.size === 0) return shared;
    const ownFaculty = await this.facultyIdsOf(client, excludeQuizIds);
    const agreements = await this.latestShares(client, [...occupants.keys()], excludeQuizIds, window);
    for (const [roomId, list] of occupants) {
      const accepted = list.some((o) => this.agreed(o, roomId, ownFaculty, agreements));
      shared.set(
        roomId,
        list.flatMap((o) =>
          o.quizzes.map((q) => {
            const share = agreements.get(`${roomId}|${q.quizId}`);
            // They asked us and wait for our answer: there is nothing for us to ask.
            const theyWait = !!share?.theyAsked && share.status === RoomShareStatus.PENDING;
            return {
              quizId: q.quizId,
              quizTitle: q.title,
              seats: q.seats,
              ownerName: q.facultyName,
              subjectCode: q.subjectCode,
              startTime: o.start?.toISOString().slice(11, 16),
              endTime: o.end?.toISOString().slice(11, 16),
              stage: o.stage,
              needsAgreement: excludeQuizIds.length > 0 && !ownFaculty.has(q.facultyId) && !accepted && !theyWait,
              agreement: share?.status ?? null,
              ...(theyWait ? { waitingForYou: true } : {}),
            };
          }),
        ),
      );
    }
    return shared;
  }

  /** Faculty who created the given quizzes. */
  async facultyIdsOf(client: Client, quizIds: string[]): Promise<Set<string>> {
    if (quizIds.length === 0) return new Set();
    const rows = await client.quiz.findMany({ where: { id: { in: quizIds } }, select: { createdByFacultyId: true } });
    return new Set(rows.map((r) => r.createdByFacultyId));
  }

  /**
   * Latest share request status between `ownQuizIds` and any other quiz, per `roomId|otherQuizId` (either direction).
   * An agreement we asked for only counts for the time it was given for: an exam moved outside it has to ask again.
   */
  private async latestShares(client: Client, roomIds: string[], ownQuizIds: string[], window: HoldWindow): Promise<Map<string, ShareState>> {
    const map = new Map<string, ShareState>();
    if (ownQuizIds.length === 0 || roomIds.length === 0) return map;
    const rows = await client.roomShareRequest.findMany({
      where: { roomId: { in: roomIds }, OR: [{ requesterQuizId: { in: ownQuizIds } }, { ownerQuizId: { in: ownQuizIds } }] },
      select: { roomId: true, requesterQuizId: true, ownerQuizId: true, status: true, shareDate: true, startTime: true, endTime: true },
      orderBy: { createdAt: 'asc' },
    });
    const own = new Set(ownQuizIds);
    for (const row of rows) {
      const asked = own.has(row.requesterQuizId);
      const key = `${row.roomId}|${asked ? row.ownerQuizId : row.requesterQuizId}`;
      const covered =
        row.shareDate.getTime() === window.date.getTime() &&
        row.startTime.getTime() <= window.start.getTime() &&
        row.endTime.getTime() >= window.end.getTime();
      if (asked && row.status === RoomShareStatus.ACCEPTED && !covered) {
        map.delete(key);
        continue;
      }
      // An ACCEPTED agreement stays the answer unless a later request replaced it.
      map.set(key, { status: row.status, theyAsked: !asked });
    }
    return map;
  }

  /** True when sharing with `occupant` needs no (more) agreement: same faculty, or an accepted share either way. */
  private agreed(occupant: RoomOccupant, roomId: string, ownFaculty: Set<string>, agreements: Map<string, ShareState>): boolean {
    return occupant.quizzes.every((q) => ownFaculty.has(q.facultyId)) || occupant.quizzes.some((q) => agreements.get(`${roomId}|${q.quizId}`)?.status === RoomShareStatus.ACCEPTED);
  }

  /**
   * Rooms that `ownQuizIds` may not join at this time: another exam (approved or allocated) is there without its
   * faculty's agreement, or two other exams already share it. Requested-only quizzes never block.
   */
  async shareIssues(client: Client, roomIds: string[], window: HoldWindow, ownQuizIds: string[], excludeSessionId?: string): Promise<RoomIssue[]> {
    if (roomIds.length === 0) return [];
    const occupants = await this.occupantsByRoom(client, roomIds, window, ownQuizIds, { excludeSessionId });
    if (occupants.size === 0) return [];
    const ownFaculty = await this.facultyIdsOf(client, ownQuizIds);
    const agreements = await this.latestShares(client, [...occupants.keys()], ownQuizIds, window);
    const rooms = await client.room.findMany({ where: { id: { in: [...occupants.keys()] } }, select: { id: true, building: true, roomNumber: true } });
    const label = (id: string) => {
      const r = rooms.find((room) => room.id === id);
      return r ? `${r.building} · Room ${r.roomNumber}` : id;
    };
    const issues: RoomIssue[] = [];
    for (const [roomId, list] of occupants) {
      if (list.length >= MAX_EXAMS_PER_ROOM) {
        issues.push({ roomId, code: 'TWO_EXAMS', message: `Room "${label(roomId)}" is already shared by ${list.length} exams at this time.` });
        continue;
      }
      for (const occupant of list) {
        if (this.agreed(occupant, roomId, ownFaculty, agreements)) continue;
        const first = occupant.quizzes[0];
        const waiting = occupant.quizzes.some((q) => agreements.get(`${roomId}|${q.quizId}`)?.status === RoomShareStatus.PENDING);
        issues.push({
          roomId,
          code: 'NEEDS_AGREEMENT',
          message: `Room "${label(roomId)}" is used by "${first?.title ?? 'another exam'}"${first?.facultyName ? ` (${first.facultyName})` : ''} at this time — ${waiting ? `waiting for ${first?.facultyName || 'its faculty'} to agree to share it` : `${first?.facultyName || 'its faculty'} has to agree to share it`}.`,
        });
      }
    }
    return issues;
  }

  /** Quiz ids actively attached to a session. */
  async sessionQuizIds(client: Client, examSessionId: string): Promise<string[]> {
    const rows = await client.examSessionQuiz.findMany({ where: { examSessionId, isActiveAttachment: true }, select: { quizId: true } });
    return rows.map((r) => r.quizId);
  }

  /** Running holds on one day for the timeline: per room and time window, the seats held and by which quizzes. */
  async runningHoldsOnDay(
    client: Client,
    roomIds: string[],
    day: Date,
  ): Promise<{ roomId: string; start: Date; end: Date; seats: number; quizTitles: string[] }[]> {
    if (roomIds.length === 0) return [];
    const rows = await client.roomHold.findMany({
      where: { AND: [this.stillRunning(), { roomId: { in: roomIds }, holdDate: day }] },
      select: { roomId: true, startTime: true, endTime: true, seatsHeld: true, quiz: { select: { title: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const merged = new Map<string, { roomId: string; start: Date; end: Date; seats: number; quizTitles: string[] }>();
    for (const row of rows) {
      const key = `${row.roomId}|${row.startTime.getTime()}|${row.endTime.getTime()}`;
      const entry = merged.get(key) ?? { roomId: row.roomId, start: row.startTime, end: row.endTime, seats: 0, quizTitles: [] };
      entry.seats += row.seatsHeld;
      if (!entry.quizTitles.includes(row.quiz.title)) entry.quizTitles.push(row.quiz.title);
      merged.set(key, entry);
    }
    return [...merged.values()];
  }

  /**
   * Problems that make a room unusable in the window for `ownQuizIds` (or the quizzes of `excludeSessionId`): not active,
   * blocked, or used by another exam without its faculty's agreement (or already shared by two exams).
   */
  async roomIssues(client: Client, roomIds: string[], window: HoldWindow, excludeSessionId?: string, ownQuizIds: string[] = []): Promise<RoomIssue[]> {
    if (roomIds.length === 0) return [];
    const issues: RoomIssue[] = [];
    const rooms = await client.room.findMany({
      where: { id: { in: roomIds } },
      include: { availabilityBlocks: { where: { date: window.date, startTime: { lt: window.end }, endTime: { gt: window.start } } } },
    });
    const label = (r: { building: string; roomNumber: string }) => `${r.building} · Room ${r.roomNumber}`;
    const unusable = new Set<string>();
    for (const room of rooms) {
      if (room.status !== RoomStatus.ACTIVE) {
        issues.push({ roomId: room.id, message: `Room "${label(room)}" is not active (status "${room.status}").` });
        unusable.add(room.id);
      } else if (room.availabilityBlocks.length > 0) {
        issues.push({ roomId: room.id, message: `Room "${label(room)}" is blocked for part of this time.` });
        unusable.add(room.id);
      }
    }
    const own = [...new Set([...ownQuizIds, ...(excludeSessionId ? await this.sessionQuizIds(client, excludeSessionId) : [])])];
    issues.push(...(await this.shareIssues(client, roomIds.filter((id) => !unusable.has(id)), window, own, excludeSessionId)));
    return issues;
  }

  /**
   * Holds the seats for a quiz being approved. Inside the approval transaction, under a row lock on the rooms, so two
   * approvals racing for the same seats cannot both succeed. Throws 409 (rolling the approval back) when a room is
   * unusable or the seats are not free — the admin then swaps a room and approves again.
   */
  async placeForApprovedQuiz(tx: Prisma.TransactionClient, quiz: QuizForHold): Promise<RoomHold[]> {
    const window = quizWindow(quiz);
    if (quiz.requestedRoomIds.length === 0 || !quiz.studentCount || !window) return [];

    await this.releaseForQuizzes(tx, [quiz.id], 'REPLACED', { notify: false }); // approving again replaces earlier holds

    const mainIds = quiz.requestedRoomIds;
    const backupId = quiz.backupRoomLocked && quiz.backupRoomId && !mainIds.includes(quiz.backupRoomId) ? quiz.backupRoomId : null;
    const allIds = backupId ? [...mainIds, backupId] : mainIds;

    await tx.$queryRaw(Prisma.sql`SELECT id FROM rooms WHERE id = ANY(${allIds}::uuid[]) FOR UPDATE`);

    const issues = await this.roomIssues(tx, allIds, window, undefined, [quiz.id]);
    if (issues.length > 0) {
      throw new ConflictException({
        message: 'Some of the requested rooms cannot be held for this quiz — swap them before approving.',
        details: issues.map((i) => ({ type: 'ROOM_UNAVAILABLE', roomId: i.roomId, message: i.message })),
      });
    }

    const usable = await this.usableSeatCounts(tx, allIds);
    const heldByOthers = await this.heldSeatsByRoom(tx, allIds, window, [quiz.id]);
    const free = new Map(allIds.map((id) => [id, Math.max(0, (usable.get(id) ?? 0) - (heldByOthers.get(id) ?? 0))]));

    const totalFree = mainIds.reduce((sum, id) => sum + (free.get(id) ?? 0), 0);
    if (totalFree < quiz.studentCount) {
      throw new ConflictException({
        message: heldByOthersTotal(mainIds, heldByOthers) > 0
          ? `Only ${totalFree} free seats in the requested rooms for ${quiz.studentCount} students — other quizzes already hold the rest. Swap or add a room before approving.`
          : `The requested rooms have only ${totalFree} usable seats for ${quiz.studentCount} students. Swap or add a room before approving.`,
        details: mainIds.map((id) => ({ type: 'ROOM_UNAVAILABLE', roomId: id, message: `${free.get(id) ?? 0} free of ${usable.get(id) ?? 0} usable seats.` })),
      });
    }

    const shares = apportion(quiz.studentCount, mainIds.map((id) => free.get(id) ?? 0));
    const created: RoomHold[] = [];
    for (const [i, roomId] of mainIds.entries()) {
      if (shares[i] > 0) created.push(await this.createHold(tx, roomId, quiz.id, RoomHoldKind.MAIN, shares[i], window));
    }
    if (backupId) {
      // The backup must be able to stand in for the biggest main room.
      const needed = Math.max(...shares);
      const backupFree = free.get(backupId) ?? 0;
      if (backupFree < needed) {
        throw new ConflictException({
          message: `The backup room has only ${backupFree} free seats but must be able to replace a main room (${needed} seats). Choose another backup room or don't lock it.`,
          details: [{ type: 'ROOM_UNAVAILABLE', roomId: backupId, message: `${backupFree} free seats.` }],
        });
      }
      created.push(await this.createHold(tx, backupId, quiz.id, RoomHoldKind.BACKUP, needed, window));
    }
    return created;
  }

  private createHold(tx: Prisma.TransactionClient, roomId: string, quizId: string, kind: RoomHoldKind, seatsHeld: number, window: HoldWindow) {
    return tx.roomHold.create({
      data: { roomId, quizId, kind, seatsHeld, holdDate: window.date, startTime: window.start, endTime: window.end },
    });
  }

  /** ACTIVE holds of a quiz (not yet allocated, released or lapsed). */
  activeHoldsForQuiz(client: Client, quizId: string): Promise<RoomHold[]> {
    return client.roomHold.findMany({ where: { AND: [this.stillRunning(), { quizId }] }, orderBy: { createdAt: 'asc' } });
  }

  /** Marks ACTIVE holds RELEASED and, when asked, tells each quiz's faculty member why. Returns the quiz ids that had holds. */
  async releaseForQuizzes(
    tx: Prisma.TransactionClient,
    quizIds: string[],
    reason: string,
    options: { notify: boolean },
  ): Promise<string[]> {
    if (quizIds.length === 0) return [];
    const active = await tx.roomHold.findMany({ where: { quizId: { in: quizIds }, status: RoomHoldStatus.ACTIVE } });
    if (active.length === 0) return [];
    await tx.roomHold.updateMany({
      where: { id: { in: active.map((h) => h.id) } },
      data: { status: RoomHoldStatus.RELEASED, releaseReason: reason, releasedAt: new Date() },
    });
    const releasedQuizIds = [...new Set(active.map((h) => h.quizId))];
    if (options.notify) {
      const quizzes = await tx.quiz.findMany({
        where: { id: { in: releasedQuizIds } },
        select: { id: true, title: true, createdByFacultyId: true },
      });
      const faculty = await tx.faculty.findMany({
        where: { id: { in: quizzes.map((q) => q.createdByFacultyId) } },
        select: { id: true, userId: true },
      });
      const userByFaculty = new Map(faculty.map((f) => [f.id, f.userId]));
      for (const quiz of quizzes) {
        const recipientId = userByFaculty.get(quiz.createdByFacultyId);
        const sample = active.find((h) => h.quizId === quiz.id)!;
        if (!recipientId) continue;
        await this.notificationsOutbox.queue(tx, {
          recipientType: NotificationRecipientType.FACULTY,
          recipientId,
          eventType: NotificationEventType.ROOM_HOLD_RELEASED,
          entityId: quiz.id,
          entityVersion: `${reason}:${sample.id}`,
          payload: {
            quiz_id: quiz.id,
            quiz_title: quiz.title,
            hold_date: sample.holdDate.toISOString().slice(0, 10),
            start_time: sample.startTime.toISOString().slice(11, 16),
            reason,
          },
        });
      }
    }
    return releasedQuizIds;
  }

  /**
   * Locks seats for a pending "more rooms" request: for each requested room that is usable in the window, all of its currently
   * free seats are held (under a row lock) against one of the session's quizzes, tagged with the request. Rooms that are not
   * usable are simply not locked — the admin sees them flagged. Returns the ids of the rooms that were locked.
   */
  async lockForRequest(
    tx: Prisma.TransactionClient,
    params: { requestId: string; quizId: string; sessionQuizIds: string[]; roomIds: string[]; window: HoldWindow; sessionId: string },
  ): Promise<string[]> {
    if (params.roomIds.length === 0) return [];
    await tx.$queryRaw(Prisma.sql`SELECT id FROM rooms WHERE id = ANY(${params.roomIds}::uuid[]) FOR UPDATE`);
    const issues = await this.roomIssues(tx, params.roomIds, params.window, params.sessionId, params.sessionQuizIds);
    const bad = new Set(issues.map((i) => i.roomId));
    const lockable = params.roomIds.filter((id) => !bad.has(id));
    const usable = await this.usableSeatCounts(tx, lockable);
    const held = await this.heldSeatsByRoom(tx, lockable, params.window, params.sessionQuizIds, params.sessionId);
    const locked: string[] = [];
    for (const roomId of lockable) {
      const free = (usable.get(roomId) ?? 0) - (held.get(roomId) ?? 0);
      if (free <= 0) continue;
      await tx.roomHold.create({
        data: {
          roomId,
          quizId: params.quizId,
          requestId: params.requestId,
          kind: RoomHoldKind.MAIN,
          seatsHeld: free,
          holdDate: params.window.date,
          startTime: params.window.start,
          endTime: params.window.end,
        },
      });
      locked.push(roomId);
    }
    return locked;
  }

  /** A request ended without the rooms being added (declined, cancelled, or the admin swapped them): its locks are freed. */
  async releaseForRequest(tx: Prisma.TransactionClient, requestId: string, reason: string, onlyRoomIds?: string[]): Promise<void> {
    await tx.roomHold.updateMany({
      where: { requestId, status: RoomHoldStatus.ACTIVE, ...(onlyRoomIds ? { roomId: { in: onlyRoomIds } } : {}) },
      data: { status: RoomHoldStatus.RELEASED, releaseReason: reason, releasedAt: new Date() },
    });
  }

  /** The request was approved: the rooms are real allocations now, so its locks are used up. */
  async consumeForRequest(tx: Prisma.TransactionClient, requestId: string): Promise<void> {
    await tx.roomHold.updateMany({
      where: { requestId, status: RoomHoldStatus.ACTIVE },
      data: { status: RoomHoldStatus.CONSUMED, releasedAt: new Date() },
    });
  }

  /** The rooms were allocated to a session: the real booking takes over, so the holds are used up. */
  async consumeForQuizzes(tx: Prisma.TransactionClient, quizIds: string[]): Promise<void> {
    if (quizIds.length === 0) return;
    await tx.roomHold.updateMany({
      where: { quizId: { in: quizIds }, status: RoomHoldStatus.ACTIVE },
      data: { status: RoomHoldStatus.CONSUMED, releasedAt: new Date() },
    });
  }
}

/** Splits `amount` into integer parts proportional to `weights` (largest remainder; ties to the earlier entry); a part never exceeds its weight while amount <= sum(weights). */
export function apportion(amount: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum === 0) return weights.map(() => 0);
  const exact = weights.map((w) => (amount * w) / sum);
  const parts = exact.map((x) => Math.floor(x));
  let left = amount - parts.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => ({ i, remainder: x - Math.floor(x) })).sort((a, b) => b.remainder - a.remainder || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    if (parts[i] < weights[i]) {
      parts[i] += 1;
      left -= 1;
    }
  }
  return parts;
}

/** Seats other quizzes hold across the given rooms — tells "room too small" apart from "room taken". */
function heldByOthersTotal(roomIds: string[], held: Map<string, number>): number {
  return roomIds.reduce((sum, id) => sum + (held.get(id) ?? 0), 0);
}
