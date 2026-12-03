import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ExamSessionStatus, QuizStatus, QuizStudentAssignmentStatus, RoomStatus } from '@exam-sync/db';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { ExamSessionsService, ExamSessionOwnershipService } from '../exam-session';
import { ConflictEngineService } from '../conflict-engine';
import { RoomsService } from '../rooms';
import { MAX_EXAMS_PER_ROOM, RoomHoldsService, SharedHold } from '../../common/room-holds/room-holds.service';
import { fewestRoomsPlan, PoolRoom, RoomPlan, spreadEvenly, togetherPlan } from './room-suggestion-planner';
import { QuizzesService, QuizOwnershipService } from '../quiz';

/** Never a real exam_session id — passed as the `examSessionId` a conflict check excludes, so a quiz-stage check (no real session yet) excludes nothing and compares against every booking. */
const NIL_EXAM_SESSION_ID = '00000000-0000-0000-0000-000000000000';

/** SEQUENTIAL was retired (the building/floor rule now applies to every strategy); old saved requests may still carry it. */
export type RoomSuggestionStrategy = 'FEWEST_ROOMS' | 'BALANCED_SPREAD';

export interface SuggestedRoom {
  roomId: string;
  building: string;
  floor: number;
  roomNumber: string;
  capacity: number;
  allocated: number;
  /** Other exams using this room at that time (approved, allocated or waiting for approval); `capacity` already leaves their seats out. */
  sharedWith?: SharedHold[];
}

export interface RoomSuggestionResult {
  strategy: RoomSuggestionStrategy;
  label: string;
  description: string;
  roomCount: number;
  totalCapacity: number;
  utilizationPercent: number;
  rooms: SuggestedRoom[];
  /** "Building B · floors 0–1" — where these rooms are. */
  location: string;
  spansBuildings: boolean;
  /**
   * Present ONLY when fewer rooms are possible by giving up "stay in one building, floor by floor":
   * the person is asked which they prefer. Absent means staying together costs nothing extra.
   */
  alternative?: RoomSuggestionAlternative;
}

export interface RoomSuggestionAlternative {
  label: string;
  description: string;
  roomCount: number;
  totalCapacity: number;
  utilizationPercent: number;
  rooms: SuggestedRoom[];
  location: string;
  spansBuildings: boolean;
}

export interface AvailableRoomOption {
  roomId: string;
  building: string;
  floor: number;
  roomNumber: string;
  capacity: number;
  sharedWith?: SharedHold[];
}

/**
 * Why a room saved in the request is (or is not) still usable for this time:
 * OK — free as before; SHARED — still usable but other exams now use some seats;
 * FULL — other exams use every seat; BLOCKED — an availability block (reason given);
 * INACTIVE — the room was taken out of use; NOT_SHARABLE — another exam uses it and
 * sharing is not possible (two exams already, or no agreement at this stage).
 */
export type SavedRoomState = 'OK' | 'SHARED' | 'FULL' | 'BLOCKED' | 'INACTIVE' | 'NOT_SHARABLE';

export interface SavedRoomStatus {
  roomId: string;
  building: string;
  floor: number;
  roomNumber: string;
  state: SavedRoomState;
  /** Usable seats with nobody else in the room (every second column only, when empty columns are planned). */
  fullSeats: number;
  /** Seats still free for this request (0 unless OK/SHARED). */
  freeSeats: number;
  /** Other exams using seats in this room at an overlapping time. */
  heldBy: { quizTitle: string; seats: number }[];
  /** BLOCKED: the block's reason; NOT_SHARABLE: why. */
  reason?: string;
}

export interface RoomSuggestionResponse {
  totalStudents: number;
  /** True when room sizes count only the usable seats (every second column left empty). */
  emptyColumns: boolean;
  /** True when even every available room together can't seat totalStudents — no strategy below can fully satisfy the request. */
  shortfall: boolean;
  availableRoomCount: number;
  strategies: RoomSuggestionResult[];
  /** EVERY available room for this date/time (not just the ones a strategy happened to pick) — building/room-number order, for a manual "pick any room" dropdown. */
  allRooms: AvailableRoomOption[];
  /** Status of each room saved in the current request, in saved order (empty when nothing is saved). */
  savedRooms: SavedRoomStatus[];
}

/**
 * Room-level PREVIEW used before a faculty submits a room request
 * (`RoomAllocationService.request`) — distinct from that service's own
 * seat-level Best-Fit Decreasing PACKER, which still owns the real,
 * final, per-quiz-group allocation once admin approves. This service
 * only answers "how many rooms, and which ones" at a coarse room level,
 * computed from REAL active-seat capacity and REAL live availability
 * (ACTIVE status + no `room_availability` block + no overlapping
 * `exam_session_rooms` booking, via `ConflictEngineService.checkRoomAllocation`
 * — the same check `allocate` itself uses), so the three strategies below
 * are never suggesting a room that is actually unavailable.
 */
@Injectable()
export class RoomSuggestionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly examSessionsService: ExamSessionsService,
    private readonly examSessionOwnershipService: ExamSessionOwnershipService,
    private readonly conflictEngine: ConflictEngineService,
    private readonly roomsService: RoomsService,
    private readonly quizzesService: QuizzesService,
    private readonly quizOwnershipService: QuizOwnershipService,
    private readonly roomHolds: RoomHoldsService,
  ) {}

  async suggest(examSessionId: string, actor: AuthenticatedUser, emptyColumns = false): Promise<RoomSuggestionResponse> {
    const session = await this.examSessionsService.findById(examSessionId);
    if (!(await this.examSessionOwnershipService.isOwnerOrCoInstructor(examSessionId, actor))) {
      throw new NotFoundException();
    }
    if (
      session.status !== ExamSessionStatus.ASSIGNING_STUDENTS &&
      session.status !== ExamSessionStatus.ROOM_ALLOCATION
    ) {
      throw new ConflictException(
        `Room suggestions are only meaningful while a session has ASSIGNED students and no finalized allocation (current status "${session.status}").`,
      );
    }

    const totalStudents = await this.prisma.quizStudentAssignment.count({
      where: { examSessionId, status: QuizStudentAssignmentStatus.ASSIGNED, detainedAt: null }, // detained students do not sit
    });
    if (totalStudents === 0) {
      throw new ConflictException('This session has no ASSIGNED students to size room suggestions for.');
    }

    const attachedQuizIds = (
      await this.prisma.examSessionQuiz.findMany({ where: { examSessionId, isActiveAttachment: true }, select: { quizId: true } })
    ).map((a) => a.quizId);
    return this.buildResponse(totalStudents, session.sessionDate, session.startTime, session.endTime, examSessionId, emptyColumns, attachedQuizIds, false, session.requestedRoomIds ?? []);
  }

  /**
   * Quiz-stage suggestion (this feature's own extension): faculty sees
   * this right after entering `student_count` + `preferred_date`/
   * `preferred_time` on the quiz, before any exam session exists. Sized
   * against the quiz's declared headcount (an estimate, not real
   * enrollment) and the quiz's preferred slot — the same three
   * strategies, so the visual/explanation stays consistent with the
   * exam-session-stage suggestion faculty will see again later once real
   * students are ASSIGNED.
   */
  async suggestForQuiz(quizId: string, actor: AuthenticatedUser, emptyColumns = false): Promise<RoomSuggestionResponse> {
    const quiz = await this.quizzesService.findById(quizId);
    if (!(await this.quizOwnershipService.isOwnerOrCoInstructor(quiz, actor))) {
      throw new NotFoundException();
    }
    if (quiz.status !== QuizStatus.DRAFT && quiz.status !== QuizStatus.REJECTED) {
      throw new ConflictException(
        `Room suggestions are only meaningful before a quiz is submitted for approval (current status "${quiz.status}").`,
      );
    }
    if (!quiz.studentCount) {
      throw new ConflictException('Set student_count on the quiz before requesting room suggestions.');
    }
    if (!quiz.preferredDate || !quiz.preferredTime) {
      throw new ConflictException('Set preferred_date and preferred_time on the quiz before requesting room suggestions.');
    }

    return this.buildResponse(quiz.studentCount, quiz.preferredDate, quiz.preferredTime, addMinutes(quiz.preferredTime, quiz.durationMinutes ?? 120), NIL_EXAM_SESSION_ID, emptyColumns, [quiz.id], true, quiz.requestedRoomIds ?? []);
  }

  /**
   * Rooms free for a window, each with the seats still free in it: active, not blocked, not booked by another session,
   * counting only usable seats (kept columns when empty columns are planned) minus seats other quizzes hold. Shared by the
   * suggestions and by the "more rooms" request, so both see the same availability.
   */
  async availablePool(
    sessionDate: Date,
    startTime: Date,
    endTime: Date,
    excludeExamSessionId: string,
    emptyColumns: boolean,
    ownQuizIds: string[],
    /** Quiz stage: rooms other faculty use are offered (their agreement is asked on submit). */
    allowAsking = false,
  ): Promise<PoolRoom[]> {
    const candidates = await this.roomsService.findAvailable({
      date: sessionDate.toISOString().slice(0, 10),
      start_time: startTime.toISOString().slice(11, 16),
      end_time: endTime.toISOString().slice(11, 16),
    });

    const window = { date: sessionDate, start: startTime, end: endTime };
    const ids = candidates.map((r) => r.id);
    // Other exams in these rooms at an overlapping time (approved, allocated, or still waiting for approval). A room may
    // be shared by at most two exams. Before the quiz is submitted (`allowAsking`) a room another faculty uses is still
    // offered — submitting asks that faculty to agree; at the session stage there is no asking, so it must be agreed already.
    const occupants = await this.roomHolds.occupantsByRoom(this.prisma, ids, window, ownQuizIds, {
      excludeSessionId: excludeExamSessionId,
      includeRequested: allowAsking,
    });
    const blocked = allowAsking
      ? new Set([...occupants].filter(([, list]) => list.length >= MAX_EXAMS_PER_ROOM).map(([id]) => id))
      : new Set((await this.roomHolds.shareIssues(this.prisma, ids, window, ownQuizIds, excludeExamSessionId)).map((i) => i.roomId));
    const available = candidates.filter((r) => !blocked.has(r.id));

    const seatCounts = await this.roomHolds.usableSeatCounts(this.prisma, available.map((r) => r.id), emptyColumns);
    // Seats other exams already use (for an overlapping time) are not free to suggest.
    const heldByOthers = new Map([...occupants].map(([id, list]) => [id, list.reduce((sum, o) => sum + o.seats, 0)]));
    return available
      .map((r) => ({
        roomId: r.id,
        building: r.building,
        floor: r.floor,
        roomNumber: r.roomNumber,
        capacity: Math.max(0, (seatCounts.get(r.id) ?? 0) - (heldByOthers.get(r.id) ?? 0)),
      }))
      .filter((r) => r.capacity > 0);
  }

  private async buildResponse(
    totalStudents: number,
    sessionDate: Date,
    startTime: Date,
    endTime: Date,
    excludeExamSessionId: string,
    emptyColumns: boolean,
    /** Quizzes whose held seats still count as free here: the quiz being planned, or the quizzes attached to this session. */
    ownQuizIds: string[],
    allowAsking = false,
    savedRoomIds: string[] = [],
  ): Promise<RoomSuggestionResponse> {
    const pool = await this.availablePool(sessionDate, startTime, endTime, excludeExamSessionId, emptyColumns, ownQuizIds, allowAsking);

    const totalAvailableCapacity = pool.reduce((sum, r) => sum + r.capacity, 0);
    const shortfall = totalAvailableCapacity < totalStudents;

    const allRooms: AvailableRoomOption[] = [...pool]
      .sort((a, b) => a.building.localeCompare(b.building) || a.floor - b.floor || a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true }))
      .map((r) => ({ roomId: r.roomId, building: r.building, floor: r.floor, roomNumber: r.roomNumber, capacity: r.capacity }));

    // Say which rooms are shared with another approved quiz at this time (their seats are already left out of `capacity`).
    const shared = await this.roomHolds.sharedHoldsByRoom(
      this.prisma,
      pool.map((r) => r.roomId),
      { date: sessionDate, start: startTime, end: endTime },
      ownQuizIds,
      { includeRequested: allowAsking, excludeSessionId: excludeExamSessionId },
    );
    const withShared = <T extends { roomId: string }>(room: T): T =>
      shared.has(room.roomId) ? { ...room, sharedWith: shared.get(room.roomId) } : room;
    const strategies = [this.fewestRooms(pool, totalStudents), this.balancedSpread(pool, totalStudents)].map((strategy) => ({
      ...strategy,
      rooms: strategy.rooms.map(withShared),
      alternative: strategy.alternative && { ...strategy.alternative, rooms: strategy.alternative.rooms.map(withShared) },
    }));

    return {
      totalStudents,
      emptyColumns,
      shortfall,
      availableRoomCount: pool.length,
      strategies,
      allRooms: allRooms.map(withShared),
      savedRooms: await this.savedRoomStatus(savedRoomIds, pool, { date: sessionDate, start: startTime, end: endTime }, emptyColumns, ownQuizIds, excludeExamSessionId, allowAsking),
    };
  }

  /**
   * Explains each room saved in the request: still free, partly used by other exams (and by whom), full, blocked or out
   * of use — so a room that vanished from the free list, or shrank, is named with its reason instead of disappearing.
   */
  private async savedRoomStatus(
    savedRoomIds: string[],
    pool: PoolRoom[],
    window: { date: Date; start: Date; end: Date },
    emptyColumns: boolean,
    ownQuizIds: string[],
    excludeExamSessionId: string,
    allowAsking: boolean,
  ): Promise<SavedRoomStatus[]> {
    const ids = [...new Set(savedRoomIds)];
    if (ids.length === 0) return [];
    const rooms = await this.prisma.room.findMany({
      where: { id: { in: ids } },
      select: { id: true, building: true, floor: true, roomNumber: true, status: true },
    });
    const blocks = await this.prisma.roomAvailability.findMany({
      where: { roomId: { in: ids }, date: window.date, startTime: { lt: window.end }, endTime: { gt: window.start } },
      select: { roomId: true, reason: true },
    });
    const occupants = await this.roomHolds.occupantsByRoom(this.prisma, ids, window, ownQuizIds, {
      excludeSessionId: excludeExamSessionId,
      includeRequested: allowAsking,
    });
    const usable = await this.roomHolds.usableSeatCounts(this.prisma, ids, emptyColumns);
    const inPool = new Map(pool.map((r) => [r.roomId, r.capacity]));

    return ids
      .map((id): SavedRoomStatus | null => {
        const room = rooms.find((r) => r.id === id);
        if (!room) return null;
        const fullSeats = usable.get(id) ?? 0;
        const heldBy = (occupants.get(id) ?? []).flatMap((o) => o.quizzes.map((q) => ({ quizTitle: q.title, seats: q.seats })));
        const heldSeats = heldBy.reduce((sum, h) => sum + h.seats, 0);
        const base = { roomId: id, building: room.building, floor: room.floor, roomNumber: room.roomNumber, fullSeats, heldBy };
        if (room.status !== RoomStatus.ACTIVE) return { ...base, state: 'INACTIVE', freeSeats: 0 };
        const block = blocks.find((b) => b.roomId === id);
        if (block) return { ...base, state: 'BLOCKED', freeSeats: 0, reason: block.reason };
        const free = inPool.get(id);
        if (free !== undefined) return { ...base, state: heldSeats > 0 ? 'SHARED' : 'OK', freeSeats: free };
        if (fullSeats - heldSeats <= 0) return { ...base, state: 'FULL', freeSeats: 0 };
        return {
          ...base,
          state: 'NOT_SHARABLE',
          freeSeats: 0,
          reason: allowAsking
            ? `Already used by ${MAX_EXAMS_PER_ROOM} exams at this time — a room can hold at most ${MAX_EXAMS_PER_ROOM}.`
            : 'Another exam uses it at this time and has not agreed to share.',
        };
      })
      .filter((r): r is SavedRoomStatus => r !== null);
  }

  /** Common summary numbers for a plan, shared by the main result and its alternative. */
  private figures(plan: RoomPlan) {
    const totalCapacity = plan.rooms.reduce((sum, r) => sum + r.capacity, 0);
    const totalAllocated = plan.rooms.reduce((sum, r) => sum + r.allocated, 0);
    return {
      roomCount: plan.rooms.length,
      totalCapacity,
      utilizationPercent: totalCapacity === 0 ? 0 : Math.round((totalAllocated / totalCapacity) * 100),
      rooms: plan.rooms.map((r) => ({
        roomId: r.roomId,
        building: r.building,
        floor: r.floor,
        roomNumber: r.roomNumber,
        capacity: r.capacity,
        allocated: r.allocated,
      })),
      location: plan.location,
      spansBuildings: plan.spansBuildings,
    };
  }

  /** The alternative is offered only when it needs FEWER rooms than staying together. */
  private alternativeFor(
    together: RoomPlan,
    fewest: RoomPlan,
    label: string,
    description: string,
  ): RoomSuggestionAlternative | undefined {
    if (fewest.rooms.length === 0 || fewest.rooms.length >= together.rooms.length) return undefined;
    return { label, description, ...this.figures(fewest) };
  }

  /** Fewest classes while staying together: one building if it fits, floors filled from the ground up. */
  private fewestRooms(pool: PoolRoom[], totalStudents: number): RoomSuggestionResult {
    const together = togetherPlan(pool, totalStudents);
    return {
      strategy: 'FEWEST_ROOMS',
      label: 'Fewest Classes',
      description:
        'Stays in one building if it fits and fills each floor, ground first, before using the next — filling each room before moving on. Packs students in tightly.',
      ...this.figures(together),
      alternative: this.alternativeFor(
        together,
        fewestRoomsPlan(pool, totalStudents),
        'Fewest rooms overall',
        'Uses the largest rooms wherever they are — fewer rooms, but they may be in different buildings or floors.',
      ),
    };
  }

  /** Same rooms as "Fewest Classes" but students spread evenly rather than filling each to the brim — more empty seats in every room. */
  private balancedSpread(pool: PoolRoom[], totalStudents: number): RoomSuggestionResult {
    const together = spreadEvenly(togetherPlan(pool, totalStudents), totalStudents);
    const fewest = spreadEvenly(fewestRoomsPlan(pool, totalStudents), totalStudents);
    return {
      strategy: 'BALANCED_SPREAD',
      label: 'Balanced Spread',
      description:
        'Uses the same rooms as "Fewest Classes" (one building, floor by floor) but spreads students evenly across them instead of filling each to the brim — more empty seats between students, so less chance to copy from a neighbour.',
      ...this.figures(together),
      alternative: this.alternativeFor(
        together,
        fewest,
        'Fewest rooms overall',
        'Spreads students evenly over the fewest possible rooms, wherever they are — fewer rooms, but they may be in different buildings or floors.',
      ),
    };
  }
}

/** Adds minutes to a time-of-day Date (1970-01-01 base, same convention `toTime` uses elsewhere) — used to derive an end time from a quiz's preferred_time + duration_minutes when no exam session (with its own explicit end_time) exists yet. */
function addMinutes(time: Date, minutes: number): Date {
  return new Date(time.getTime() + minutes * 60_000);
}
