import { BadRequestException, Injectable } from '@nestjs/common';
import { ExamSessionStatus, Prisma } from '@exam-sync/db';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthenticatedUser, ROLE } from '../../common/auth/auth.types';
import { cursorFindManyArgs, resolveLimit, toPaginatedResult } from '../../common/pagination/paginate';
import { wallClockDate } from '../../common/exam-clock';
import { ExamSessionsService } from './exam-sessions.service';
import { ACTIVE_SESSION, needsActionWhere, WAITING_ON_ADMIN } from './exam-session-needs-action';

export const BOARD_TABS = ['upcoming', 'today', 'needs_action', 'completed', 'cancelled'] as const;
export type BoardTab = (typeof BOARD_TABS)[number];
export const BOARD_RANGES = ['week', 'month'] as const;
export type BoardRange = (typeof BOARD_RANGES)[number];

export interface BoardQuery {
  tab?: string;
  q?: string;
  status?: string;
  subjectId?: string;
  range?: string;
  cursor?: string;
  limit?: number;
}

export interface BoardRow {
  id: string;
  name: string;
  sessionDate: Date;
  startTime: Date;
  endTime: Date;
  status: ExamSessionStatus;
  subjects: { id: string; code: string; name: string }[];
  quizCount: number;
  roomCount: number;
  /** Numbers of the allocated rooms ("B-208", "LT-101"), in natural order — for dashboard cards. */
  roomNumbers: string[];
  studentCount: number;
  /** Allocated rooms with a VALIDATED or FINALIZED (non-superseded) seating plan. */
  seatedRooms: number;
  /** Allocated rooms with at least one invigilator. */
  invigilatedRooms: number;
  /** First room allocation asked for and waiting on admin (`requestedRoomIds` set while ROOM_ALLOCATION). */
  roomsRequested: boolean;
  pendingRoomRequest: boolean;
  pendingSuspension: boolean;
  /** Faculty name of whoever created the session (null when the creator has no faculty profile). */
  ownerName: string | null;
}

export interface BoardSummary {
  today: number;
  todayInProgress: number;
  /** Start time ("HH:MM", 24h wall clock) of the next session today that has not started yet. */
  todayNextStart: string | null;
  needsAction: number;
  waitingOnAdmin: number;
  /** Not completed or cancelled. */
  active: number;
  completedThisMonth: number;
}

export interface BoardResult {
  summary: BoardSummary;
  subjects: { id: string; code: string; name: string }[];
  items: BoardRow[];
  next_cursor: string | null;
}

const ACTIVE = ACTIVE_SESSION;

const dayStart = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const hhmm = (t: Date) => `${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`;

/**
 * `GET /exam-sessions/board` — the Exam Sessions list page in one request: the four summary counts, the tab's page of
 * sessions with what each row needs (subjects, rooms, students, seating/invigilator progress, pending requests) and
 * the subject filter options. Same scoping as `GET /exam-sessions`.
 *
 * "Needs action" means the next move is the viewer's: for FACULTY an active session that is not waiting on an admin
 * (and, once seating is settled, only from exam day on); for ADMIN a session with a room request or suspension
 * waiting on them.
 */
@Injectable()
export class ExamSessionBoardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly examSessionsService: ExamSessionsService,
  ) {}

  async getBoard(actor: AuthenticatedUser, query: BoardQuery): Promise<BoardResult> {
    const tab = (query.tab ?? 'upcoming') as BoardTab;
    if (!BOARD_TABS.includes(tab)) throw new BadRequestException(`tab must be one of: ${BOARD_TABS.join(', ')}`);
    if (query.range && !BOARD_RANGES.includes(query.range as BoardRange)) {
      throw new BadRequestException(`range must be one of: ${BOARD_RANGES.join(', ')}`);
    }
    if (query.status && !(Object.values(ExamSessionStatus) as string[]).includes(query.status)) {
      throw new BadRequestException('Unknown status.');
    }
    const limit = resolveLimit(query.limit);
    const isAdmin = actor.roles.includes(ROLE.ADMIN);

    const scopedIds = await this.examSessionsService.scopedSessionIds(actor);
    const scope: Prisma.ExamSessionWhereInput = scopedIds ? { id: { in: scopedIds } } : {};

    const todayIso = wallClockDate(new Date());
    const today = dayStart(todayIso);
    const monthStart = dayStart(`${todayIso.slice(0, 7)}-01`);
    const nextMonthStart = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 1));

    const needsAction = needsActionWhere(isAdmin, today);

    const tabWhere: Record<BoardTab, Prisma.ExamSessionWhereInput> = {
      upcoming: ACTIVE,
      today: { sessionDate: today, status: { not: 'CANCELLED' } },
      needs_action: needsAction,
      completed: { status: 'COMPLETED' },
      cancelled: { status: 'CANCELLED' },
    };

    const filters: Prisma.ExamSessionWhereInput[] = [scope, tabWhere[tab]];
    const q = query.q?.trim();
    if (q) {
      const contains = { contains: q, mode: 'insensitive' as const };
      filters.push({
        OR: [
          { name: contains },
          {
            quizzes: {
              some: {
                isActiveAttachment: true,
                quiz: { OR: [{ title: contains }, { subject: { name: contains } }, { subject: { code: contains } }] },
              },
            },
          },
        ],
      });
    }
    if (query.status) filters.push({ status: query.status as ExamSessionStatus });
    if (query.subjectId) filters.push({ quizzes: { some: { isActiveAttachment: true, quiz: { subjectId: query.subjectId } } } });
    if (query.range === 'week') filters.push({ sessionDate: { gte: today, lt: addDays(today, 7) } });
    if (query.range === 'month') filters.push({ sessionDate: { gte: monthStart, lt: nextMonthStart } });

    const descending = tab === 'completed' || tab === 'cancelled';
    const order: Prisma.SortOrder = descending ? 'desc' : 'asc';

    const [rows, summary, subjects] = await Promise.all([
      this.prisma.examSession.findMany({
        ...cursorFindManyArgs(query.cursor, limit),
        where: { AND: filters },
        orderBy: [{ sessionDate: order }, { startTime: order }, { id: 'asc' }],
        select: { id: true, name: true, sessionDate: true, startTime: true, endTime: true, status: true, requestedRoomIds: true, createdByAdmin: { select: { faculty: { select: { name: true } } } } },
      }),
      this.summary(scope, needsAction, today, monthStart, nextMonthStart),
      this.subjectOptions(scopedIds),
    ]);

    const page = toPaginatedResult(rows, limit);
    const items = await this.enrich(page.items);
    return { summary, subjects, items, next_cursor: page.next_cursor };
  }

  private async summary(
    scope: Prisma.ExamSessionWhereInput,
    needsAction: Prisma.ExamSessionWhereInput,
    today: Date,
    monthStart: Date,
    nextMonthStart: Date,
  ): Promise<BoardSummary> {
    const todayWhere: Prisma.ExamSessionWhereInput = { AND: [scope, { sessionDate: today, status: { not: 'CANCELLED' } }] };
    const [todayCount, todayInProgress, nextToday, needs, waiting, active, completed] = await Promise.all([
      this.prisma.examSession.count({ where: todayWhere }),
      this.prisma.examSession.count({ where: { AND: [todayWhere, { status: 'IN_PROGRESS' }] } }),
      this.prisma.examSession.findFirst({
        where: { AND: [todayWhere, { status: { notIn: ['IN_PROGRESS', 'COMPLETED'] } }] },
        orderBy: { startTime: 'asc' },
        select: { startTime: true },
      }),
      this.prisma.examSession.count({ where: { AND: [scope, needsAction] } }),
      this.prisma.examSession.count({ where: { AND: [scope, ACTIVE, WAITING_ON_ADMIN] } }),
      this.prisma.examSession.count({ where: { AND: [scope, ACTIVE] } }),
      this.prisma.examSession.count({ where: { AND: [scope, { status: 'COMPLETED', sessionDate: { gte: monthStart, lt: nextMonthStart } }] } }),
    ]);
    return {
      today: todayCount,
      todayInProgress,
      todayNextStart: nextToday ? hhmm(nextToday.startTime) : null,
      needsAction: needs,
      waitingOnAdmin: waiting,
      active,
      completedThisMonth: completed,
    };
  }

  private async subjectOptions(scopedIds: string[] | null) {
    const attachments = await this.prisma.examSessionQuiz.findMany({
      where: { isActiveAttachment: true, ...(scopedIds ? { examSessionId: { in: scopedIds } } : {}) },
      select: { quiz: { select: { subject: { select: { id: true, code: true, name: true } } } } },
      distinct: ['quizId'],
    });
    const byId = new Map(attachments.map((a) => [a.quiz.subject.id, a.quiz.subject]));
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  private async enrich(
    rows: {
      id: string;
      name: string;
      sessionDate: Date;
      startTime: Date;
      endTime: Date;
      status: ExamSessionStatus;
      requestedRoomIds: string[];
      createdByAdmin: { faculty: { name: string } | null };
    }[],
  ): Promise<BoardRow[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [quizzes, rooms, students, plans, invigilators, roomRequests, suspensions] = await Promise.all([
      this.prisma.examSessionQuiz.findMany({
        where: { examSessionId: { in: ids }, isActiveAttachment: true },
        select: { examSessionId: true, quiz: { select: { subject: { select: { id: true, code: true, name: true } } } } },
      }),
      this.prisma.examSessionRoom.findMany({
        where: { examSessionId: { in: ids } },
        select: { examSessionId: true, roomId: true, room: { select: { roomNumber: true } } },
      }),
      this.prisma.quizStudentAssignment.groupBy({
        by: ['examSessionId'],
        where: { examSessionId: { in: ids }, status: { not: 'CANCELLED' }, detainedAt: null },
        _count: { _all: true },
      }),
      this.prisma.seatingPlan.findMany({
        where: { examSessionId: { in: ids }, status: { in: ['VALIDATED', 'FINALIZED'] } },
        select: { examSessionId: true, roomId: true },
      }),
      this.prisma.examInvigilator.findMany({ where: { examSessionId: { in: ids } }, select: { examSessionId: true, roomId: true } }),
      this.prisma.examSessionRoomRequest.findMany({ where: { examSessionId: { in: ids }, status: 'PENDING' }, select: { examSessionId: true } }),
      this.prisma.examSessionSuspensionRequest.findMany({ where: { examSessionId: { in: ids }, status: 'PENDING' }, select: { examSessionId: true } }),
    ]);

    const roomsBySession = new Map<string, Set<string>>();
    const roomNumbersBySession = new Map<string, Set<string>>();
    for (const r of rooms) {
      if (!roomsBySession.has(r.examSessionId)) roomsBySession.set(r.examSessionId, new Set());
      roomsBySession.get(r.examSessionId)!.add(r.roomId);
      if (!roomNumbersBySession.has(r.examSessionId)) roomNumbersBySession.set(r.examSessionId, new Set());
      roomNumbersBySession.get(r.examSessionId)!.add(r.room.roomNumber);
    }
    const coveredCount = (pairs: { examSessionId: string; roomId: string }[], sessionId: string) => {
      const allocated = roomsBySession.get(sessionId) ?? new Set<string>();
      return new Set(pairs.filter((p) => p.examSessionId === sessionId && allocated.has(p.roomId)).map((p) => p.roomId)).size;
    };
    const studentCount = new Map(students.map((s) => [s.examSessionId, s._count._all]));
    const pendingRooms = new Set(roomRequests.map((r) => r.examSessionId));
    const pendingSuspensions = new Set(suspensions.map((s) => s.examSessionId));

    return rows.map((r) => {
      const own = quizzes.filter((q) => q.examSessionId === r.id);
      const subjects = [...new Map(own.map((q) => [q.quiz.subject.id, q.quiz.subject])).values()];
      return {
        id: r.id,
        name: r.name,
        sessionDate: r.sessionDate,
        startTime: r.startTime,
        endTime: r.endTime,
        status: r.status,
        subjects,
        quizCount: own.length,
        roomCount: roomsBySession.get(r.id)?.size ?? 0,
        roomNumbers: [...(roomNumbersBySession.get(r.id) ?? [])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
        studentCount: studentCount.get(r.id) ?? 0,
        seatedRooms: coveredCount(plans, r.id),
        invigilatedRooms: coveredCount(invigilators, r.id),
        roomsRequested: r.status === 'ROOM_ALLOCATION' && r.requestedRoomIds.length > 0,
        pendingRoomRequest: pendingRooms.has(r.id),
        pendingSuspension: pendingSuspensions.has(r.id),
        ownerName: r.createdByAdmin.faculty?.name ?? null,
      };
    });
  }
}
