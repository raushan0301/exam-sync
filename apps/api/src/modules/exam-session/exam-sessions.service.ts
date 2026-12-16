import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  ExamSession,
  ExamSessionStatus,
  NotificationEventType,
  NotificationRecipientType,
  Prisma,
  QuizStatus,
  QuizStudentAssignmentStatus,
  SeatingPlanStatus,
  SuspensionRequestStatus,
} from '@exam-sync/db';
import { MIN_EXAM_MINUTES } from '../../common/exam-clock';
import { PrismaService } from '../../common/prisma/prisma.service';
import { runSerializable } from '../../common/prisma/serializable-transaction';
import { AuditHookService } from '../../common/audit/audit-hook.service';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { NotificationsOutboxService } from '../../common/notifications-outbox/notifications-outbox.service';
import { RoomHoldsService, sameWindow } from '../../common/room-holds/room-holds.service';
import { AcademicCalendarService } from '../../common/academic-calendar/academic-calendar.service';
import { RoomSharesService } from '../../common/room-holds/room-shares.service';
import {
  PaginatedResult,
  PaginationParams,
  cursorFindManyArgs,
  resolveLimit,
  toPaginatedResult,
} from '../../common/pagination/paginate';
import { ROLE } from '../../common/auth/auth.types';
import { roomLabel } from '../../common/room-label';
import { ConflictEngineService, ConflictCheckResult, ConflictDetail } from '../conflict-engine';
import { QuizzesService, QuizOwnershipService } from '../quiz';
import { FacultyService } from '../faculty';
import { ExamSessionsAccessRepository } from './exam-sessions-access.repository';
import { ExamSessionOwnershipService } from './exam-session-ownership.service';
import { CreateExamSessionDto } from './dto/create-exam-session.dto';
import { RescheduleExamSessionDto } from './dto/reschedule-exam-session.dto';
import { UpdateSessionQuizzesDto } from './dto/update-session-quizzes.dto';
import { PreviewSessionConflictsDto } from './dto/preview-session-conflicts.dto';

/**
 * Cancelling releases quizzes, rooms, invigilators and seating plans, notifies
 * students and (on a suspension approval) runs the caller's own writes — about
 * 15 sequential queries. Against the remote database that measured 2.4-3.2 s,
 * uncomfortably close to Prisma's 5 s default interactive-transaction limit:
 * one slow moment would roll back a perfectly valid approval with a 500.
 */
const CANCEL_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 30_000 };

export const NON_CANCELLABLE_STATUSES: ExamSessionStatus[] = [
  ExamSessionStatus.IN_PROGRESS,
  ExamSessionStatus.COMPLETED,
  ExamSessionStatus.CANCELLED,
];

/**
 * Owns `exam_sessions` + `exam_session_quizzes`. create, quiz
 * attach/detach, reschedule, cancel — attach/detach and reschedule now run
 * against the REAL Conflict Engine (Phase 10; see conflict-engine.service.ts's
 * header comment for what it checks and what it still doesn't). A session
 * never leaves DRAFT except by cancellation here; the
 * DRAFT -> ASSIGNING_STUDENTS transition (Phase 9's `assign-students`) and
 * everything past it (ARCHITECTURE.md §AD-2 #2) live in the
 * student-assignment module, not here.
 */
@Injectable()
export class ExamSessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditHook: AuditHookService,
    private readonly conflictEngine: ConflictEngineService,
    private readonly quizzesService: QuizzesService,
    private readonly accessRepository: ExamSessionsAccessRepository,
    private readonly notificationsOutbox: NotificationsOutboxService,
    private readonly examSessionOwnershipService: ExamSessionOwnershipService,
    private readonly quizOwnershipService: QuizOwnershipService,
    private readonly facultyService: FacultyService,
    private readonly roomHolds: RoomHoldsService,
    private readonly roomShares: RoomSharesService,
    private readonly academicCalendar: AcademicCalendarService,
  ) {}

  /**
   * Every currently-ASSIGNED student on this session, resolved to their
   * `users.id` (the id notifications are addressed to — see
   * `NotificationsOutboxService`'s `recipientId` doc comment) — the
   * recipient set for reschedule/cancel notifications (FR-041). Queried
   * against `tx` so it reflects the same transaction snapshot as the
   * change being notified about.
   */
  private async resolveAssignedStudentUserIds(
    examSessionId: string,
    tx: Prisma.TransactionClient,
  ): Promise<string[]> {
    const assignments = await tx.quizStudentAssignment.findMany({
      where: { examSessionId, status: QuizStudentAssignmentStatus.ASSIGNED },
      select: { studentId: true },
      distinct: ['studentId'],
    });
    if (assignments.length === 0) {
      return [];
    }
    const students = await tx.student.findMany({
      where: { id: { in: assignments.map((a) => a.studentId) } },
      select: { userId: true },
    });
    return students.map((s) => s.userId);
  }

  /**
   * `POST /exam-sessions` — FACULTY only. Deliberately does NOT require a
   * `quiz_id` up front (option (a) from the faculty-lifecycle-ownership
   * change spec): `CreateExamSessionDto` is left untouched, so a session
   * is created bare, momentarily un-owned, and ownership is enforced at
   * the FIRST `PATCH :id/quizzes` attach instead (see
   * `attachAndDetachQuizzes`'s own comment). This was the smaller change
   * to the existing contract — requiring `quiz_id` at creation would have
   * meant reshaping `CreateExamSessionDto` and this endpoint's request
   * body, a documented API_CONTRACT.md shape, for a gap that a same-
   * transaction-adjacent follow-up call already closes in practice (no
   * other write is possible on an unowned session before that first
   * attach — every other mutating endpoint requires stakeholder
   * ownership, which a zero-quiz session cannot satisfy for anyone but
   * the original creator's own next attach call).
   */
  async create(dto: CreateExamSessionDto, actor: AuthenticatedUser): Promise<ExamSession> {
    this.assertMinimumLength(dto.start_time, dto.end_time);
    await this.academicCalendar.assertNotHoliday(this.toDate(dto.session_date));
    return this.prisma.$transaction(async (tx) => {
      const session = await tx.examSession.create({
        data: {
          name: dto.name,
          sessionDate: this.toDate(dto.session_date),
          startTime: this.toTime(dto.start_time),
          endTime: this.toTime(dto.end_time),
          createdByAdminId: actor.id,
        },
      });

      await this.auditHook.record(
        {
          actor,
          action: 'CREATE',
          entityType: 'ExamSession',
          entityId: session.id,
          newValue: session,
        },
        tx,
      );

      return session;
    });
  }

  async findById(id: string): Promise<ExamSession> {
    const session = await this.prisma.examSession.findUnique({ where: { id } });
    if (!session) {
      throw new NotFoundException();
    }
    return session;
  }

  /** `GET /exam-sessions/{id}` — scoped (ADMIN or a faculty who owns an attached quiz). */
  async findByIdScoped(id: string, actor: AuthenticatedUser): Promise<ExamSession> {
    return this.accessRepository.findScoped(id, actor);
  }

  /**
   * `GET /exam-sessions` — new list endpoint backing both the faculty "My
   * Exam Sessions" list and the admin read-only "all scheduled sessions"
   * dashboard (neither existed before the faculty-lifecycle-ownership
   * change). ADMIN: every session, unscoped, newest first. FACULTY: only
   * sessions where they own/co-instruct at least one currently
   * ACTIVELY-attached quiz — resolved via a simple `IN` over
   * `ExamSessionOwnershipService`'s underlying rule, applied per-quiz
   * rather than per-session (a session appears once regardless of how
   * many of its attachments the faculty owns).
   */
  async list(
    actor: AuthenticatedUser,
    params: PaginationParams,
  ): Promise<PaginatedResult<ExamSession>> {
    const limit = resolveLimit(params.limit);
    const isAdmin = actor.roles.includes(ROLE.ADMIN);

    if (isAdmin) {
      const rows = await this.prisma.examSession.findMany({
        ...cursorFindManyArgs(params.cursor, limit),
        orderBy: { createdAt: 'desc' },
      });
      return toPaginatedResult(rows, limit);
    }

    const ownedSessionIds = await this.scopedSessionIds(actor);
    if (!ownedSessionIds || ownedSessionIds.length === 0) {
      return toPaginatedResult([], limit);
    }

    const rows = await this.prisma.examSession.findMany({
      ...cursorFindManyArgs(params.cursor, limit),
      where: { id: { in: ownedSessionIds } },
      orderBy: { createdAt: 'desc' },
    });
    return toPaginatedResult(rows, limit);
  }

  /**
   * Ids of the sessions a FACULTY actor may see (own/co-instruct an actively-attached quiz, or created it) — the same
   * rule as `list` and the access repository. Returns `null` for ADMIN, meaning "every session, unscoped".
   */
  async scopedSessionIds(actor: AuthenticatedUser): Promise<string[] | null> {
    if (actor.roles.includes(ROLE.ADMIN)) return null;
    const actingFaculty = await this.facultyService.findByUserId(actor.id);
    if (!actingFaculty) {
      return [];
    }

    // Sessions with an active quiz this faculty owns or co-instructs — the SAME rule as
    // QuizOwnershipService.isOwnerOrCoInstructor (creator, or an active CO_INSTRUCTOR assignment for the quiz's subject
    // and one of its batches), but as ONE query instead of one check per attachment in the whole system (that loop made
    // ~150 sequential queries per call, growing with every exam anyone schedules). A faculty co-instructs only a few
    // subject+batch pairs, so they go straight into the filter. Plus sessions this faculty created (even with no quiz
    // attached yet) — mirrors ExamSessionsAccessRepository's `createdByAdminId` check.
    const coInstructs = await this.prisma.facultySubjectBatchAssignment.findMany({
      where: { facultyId: actingFaculty.id, role: 'CO_INSTRUCTOR', endedAt: null },
      select: { subjectId: true, batchId: true },
    });
    const quizRule: Prisma.QuizWhereInput[] = [
      { createdByFacultyId: actingFaculty.id },
      ...coInstructs.map((a) => ({ subjectId: a.subjectId, batches: { some: { batchId: a.batchId } } })),
    ];
    const [attached, ownSessions] = await Promise.all([
      this.prisma.examSessionQuiz.findMany({
        where: { isActiveAttachment: true, quiz: { OR: quizRule } },
        select: { examSessionId: true },
        distinct: ['examSessionId'],
      }),
      this.prisma.examSession.findMany({ where: { createdByAdminId: actor.id }, select: { id: true } }),
    ]);

    const ownedSessionIds = new Set<string>([...attached.map((a) => a.examSessionId), ...ownSessions.map((s) => s.id)]);
    return [...ownedSessionIds];
  }

  /**
   * "full detail incl. quizzes, rooms, status" (API_CONTRACT.md) —
   * `rooms` now included (Phase 12 created `exam_session_rooms`; Phase
   * 8's own comment here explicitly deferred this exact field until the
   * data existed, so this is closing a disclosed gap, not scope creep).
   * Queried directly via `this.prisma` rather than importing
   * RoomAllocationModule, the same pattern already used for `quizzes`
   * above (no new cross-module dependency for one read-only join).
   */
  async getDetail(id: string, actor: AuthenticatedUser) {
    const session = await this.findByIdScoped(id, actor);
    const [attachments, roomAllocations] = await Promise.all([
      this.prisma.examSessionQuiz.findMany({
        where: { examSessionId: id, isActiveAttachment: true },
        include: { quiz: { include: { batches: { select: { batchId: true } } } } },
        // A fixed order: seat maps give each paper its colour by this position (same order as SeatingPlan.quizOrder).
        orderBy: [{ attachedAt: 'asc' }, { quizId: 'asc' }],
      }),
      this.prisma.examSessionRoom.findMany({
        where: { examSessionId: id },
        include: { room: true },
      }),
    ]);

    // Whether every allocated room already has a VALIDATED/FINALIZED
    // seating plan — the SAME condition
    // `maybeAdvanceToReadyForFinalization` checks before also requiring
    // an invigilator per room. The real `status` enum can't express
    // "seating is done, just waiting on invigilators" (SEATING_GENERATION
    // covers both), so this is surfaced separately for the faculty-facing
    // progress stepper to show "Seating Generation" as complete and
    // "Assign Invigilator" as the actual next step, instead of looking
    // stuck once seating finishes but before an invigilator is assigned.
    let seatingReady = false;
    if (roomAllocations.length > 0) {
      const plans = await this.prisma.seatingPlan.findMany({
        where: {
          examSessionId: id,
          roomId: { in: roomAllocations.map((a) => a.roomId) },
          status: { in: [SeatingPlanStatus.VALIDATED, SeatingPlanStatus.FINALIZED] },
        },
        select: { roomId: true },
      });
      const roomsWithGoodPlan = new Set(plans.map((p) => p.roomId));
      seatingReady = roomAllocations.every((a) => roomsWithGoodPlan.has(a.roomId));
    }

    return {
      ...session,
      // Each quiz's sections, so the roster's "add student" picker can offer just those.
      quizzes: attachments.map(({ quiz: { batches, ...quiz } }) => ({ ...quiz, batchIds: batches.map((b) => b.batchId) })),
      rooms: roomAllocations.map((a) => ({ ...a.room, allocatedCapacity: a.allocatedCapacity })),
      seatingReady,
    };
  }

  /**
   * `PATCH /exam-sessions/{id}/quizzes` — BR-016 (ADMIN only, enforced at
   * the controller), BR-011/BR-017 (only APPROVED quizzes attachable),
   * BR-053 (at most one active session per quiz, DB-backstopped by the
   * partial unique index — see this table's schema comment). Only
   * permitted while the session is DRAFT.
   *
   * Collects ALL hard-conflict violations across the whole `add` batch
   * before failing — API_CONTRACT.md's documented error shape is a single
   * `409 {details: [...]}` (plural), not fail-fast on the first bad quiz.
   *
   * BR-011/BR-017 (unapproved quiz) and BR-053 (already attached
   * elsewhere) are cheap, single-row-backed checks (the latter is also
   * DB-constraint-backstopped, ADR-006) and are resolved BEFORE opening
   * any transaction. The real Conflict Engine's BR-019 student-overlap
   * check (Phase 10) is different in kind — a genuine cross-entity
   * check-then-act race (ADR-003) — so it, and the actual attach/detach
   * writes, run together inside ONE `SERIALIZABLE` transaction
   * (`runSerializable`): if two admins concurrently attach
   * overlapping-eligible-roster quizzes to two different sessions,
   * Postgres's serializable snapshot isolation guarantees at most one
   * commits; the loser retries (transparent, `P2034`) and re-observes the
   * winner's now-committed assignment, correctly failing with a clean 409
   * instead of both silently succeeding.
   */
  async attachAndDetachQuizzes(
    id: string,
    dto: UpdateSessionQuizzesDto,
    actor: AuthenticatedUser,
  ): Promise<ExamSession> {
    const session = await this.findById(id);
    if (session.status !== ExamSessionStatus.DRAFT) {
      throw new ConflictException(
        `Exam session is in status "${session.status}" and its quizzes can only be changed while DRAFT.`,
      );
    }

    const currentlyAttached = await this.prisma.examSessionQuiz.findMany({
      where: { examSessionId: id, isActiveAttachment: true },
      select: { quizId: true },
    });
    const currentlyAttachedIds = new Set(currentlyAttached.map((r) => r.quizId));

    // Faculty-lifecycle-ownership gate (ExamSessionOwnershipService's own
    // header comment): a session with at least one currently-ACTIVE
    // attachment already has a "stake-holding" faculty, and the acting
    // faculty must be one of them to touch it further — this is what
    // stops a faculty from piling their own quiz onto someone else's
    // combined multi-subject session. A session with ZERO active
    // attachments (brand new, or every quiz has since been detached) has
    // no stake-holder yet, so ANY faculty may make the first attachment —
    // "you can only add to a session you already have a stake in, or
    // you're creating the first attachment on a brand-new session."
    // "Exists but isn't yours" on a write is a 404 here, matching
    // quizzes.service.ts's own PATCH convention (IDOR-safe).
    if (currentlyAttachedIds.size > 0) {
      const isStakeholder = await this.examSessionOwnershipService.isOwnerOrCoInstructor(id, actor);
      if (!isStakeholder) {
        throw new NotFoundException();
      }
    }

    const hardConflicts: ConflictDetail[] = [];
    const quizzesToActuallyAdd: string[] = [];
    // Reused below in the upsert's P2002 race-backstop catch — that block
    // has no `quiz` object of its own, and it's not worth a fresh query on
    // a rare race path just to name the quiz in the message.
    const quizTitlesById = new Map<string, string>();

    for (const quizId of dto.add) {
      if (currentlyAttachedIds.has(quizId)) {
        continue; // Already attached to THIS session — idempotent no-op, not an error.
      }

      const quiz = await this.quizzesService.findById(quizId); // throws NotFoundException itself if missing
      quizTitlesById.set(quizId, quiz.title);

      // Every quiz being newly attached must itself be owned/co-instructed
      // by the acting faculty — a faculty cannot attach someone ELSE's
      // quiz to a session, combined or not.
      if (!(await this.quizOwnershipService.isOwnerOrCoInstructor(quiz, actor))) {
        throw new ForbiddenException(
          `You do not own or co-instruct quiz "${quiz.title}" and cannot attach it to this exam session.`,
        );
      }

      if (quiz.status !== QuizStatus.APPROVED) {
        hardConflicts.push({
          type: 'UNAPPROVED_QUIZ',
          quizId,
          message: `Quiz "${quiz.title}" is in status "${quiz.status}", not APPROVED, and cannot be attached (BR-011/BR-017).`,
        });
        continue;
      }

      const tooLong = this.quizTooLong(quiz, session.startTime, session.endTime);
      if (tooLong) {
        hardConflicts.push(tooLong);
        continue;
      }

      const activeElsewhere = await this.prisma.examSessionQuiz.findFirst({
        where: { quizId, isActiveAttachment: true, examSessionId: { not: id } },
      });
      if (activeElsewhere) {
        hardConflicts.push({
          type: 'QUIZ_ALREADY_ATTACHED_ELSEWHERE',
          quizId,
          message: `Quiz "${quiz.title}" is already actively attached to a different exam session (BR-053).`,
        });
        continue;
      }

      quizzesToActuallyAdd.push(quizId);
    }

    if (hardConflicts.length > 0) {
      throw new ConflictException({
        message: 'One or more quizzes could not be attached due to hard conflicts.',
        details: hardConflicts,
      });
    }

    const updated = await runSerializable(this.prisma, async (tx) => {
      if (quizzesToActuallyAdd.length > 0) {
        const conflictResult: ConflictCheckResult = await this.conflictEngine.checkSessionAssembly(
          {
            examSessionId: id,
            quizIds: [...currentlyAttachedIds, ...quizzesToActuallyAdd],
            sessionDate: session.sessionDate,
            startTime: session.startTime,
            endTime: session.endTime,
          },
          tx,
        );
        if (conflictResult.hard.length > 0) {
          throw new ConflictException({
            message: 'One or more quizzes could not be attached due to hard conflicts.',
            details: conflictResult.hard,
          });
        }
      }

      for (const quizId of dto.remove) {
        if (currentlyAttachedIds.has(quizId)) {
          await tx.examSessionQuiz.update({
            where: { examSessionId_quizId: { examSessionId: id, quizId } },
            data: { isActiveAttachment: false, detachedAt: new Date() },
          });
        }
      }

      for (const quizId of quizzesToActuallyAdd) {
        // upsert, not a plain create: a quiz previously attached-then-
        // detached from THIS SAME session already has a row at this
        // composite PK (examSessionId, quizId) with isActiveAttachment
        // now false — re-attaching it is an update, not a fresh insert.
        try {
          await tx.examSessionQuiz.upsert({
            where: { examSessionId_quizId: { examSessionId: id, quizId } },
            create: { examSessionId: id, quizId, isActiveAttachment: true },
            update: { isActiveAttachment: true, detachedAt: null, attachedAt: new Date() },
          });
        } catch (err) {
          // ADR-003 Implementation Notes: map raw constraint-violation
          // errors to a clean 409, never let them leak to the caller.
          // Backstops BR-053 under a race the app-level pre-check above
          // (necessarily run outside this transaction) can't itself see.
          if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
            throw new ConflictException({
              message: 'One or more quizzes could not be attached due to hard conflicts.',
              details: [
                {
                  type: 'QUIZ_ALREADY_ATTACHED_ELSEWHERE',
                  quizId,
                  message: `Quiz "${quizTitlesById.get(quizId) ?? quizId}" was concurrently attached to a different exam session (BR-053).`,
                },
              ],
            });
          }
          throw err;
        }
      }

      // A quiz approved for one slot but attached to a session at another no longer matches the rooms held for it:
      // release those holds (the faculty is told) — availability is checked again when rooms are requested for the session.
      const sessionSlot = { date: session.sessionDate, start: session.startTime, end: session.endTime };
      const mismatched: string[] = [];
      for (const quizId of quizzesToActuallyAdd) {
        const [hold] = await this.roomHolds.activeHoldsForQuiz(tx, quizId);
        if (hold && !sameWindow({ date: hold.holdDate, start: hold.startTime, end: hold.endTime }, sessionSlot)) mismatched.push(quizId);
      }
      await this.roomHolds.releaseForQuizzes(tx, mismatched, 'TIME_CHANGED', { notify: true });

      const updatedSession = await tx.examSession.update({
        where: { id },
        data: { version: { increment: 1 } },
      });

      await this.auditHook.record(
        {
          actor,
          action: 'UPDATE',
          entityType: 'ExamSession',
          entityId: id,
          oldValue: { attached: [...currentlyAttachedIds] },
          newValue: { added: quizzesToActuallyAdd, removed: dto.remove },
        },
        tx,
      );

      return updatedSession;
    });

    return updated;
  }

  /**
   * `POST /exam-sessions/{id}/reschedule` (EC-021: "Conflict Engine
   * re-runs against the new time window before the reschedule commits").
   * Only permitted while DRAFT (same reasoning as quiz attach/detach —
   * nothing downstream exists yet to invalidate for a later-stage
   * session, so DRAFT-only is the safe default now).
   *
   * The attached-quiz read, the BR-019 re-check against the NEW time
   * window, and the write all happen inside ONE `SERIALIZABLE`
   * transaction (same reasoning as `attachAndDetachQuizzes`) — a
   * reschedule can newly conflict with a session some OTHER concurrent
   * transaction is simultaneously assembling, and only `SERIALIZABLE`
   * isolation (not a plain read-then-write) makes that race safe.
   */
  async reschedule(
    id: string,
    dto: RescheduleExamSessionDto,
    actor: AuthenticatedUser,
  ): Promise<ExamSession> {
    const session = await this.findById(id);
    if (!(await this.examSessionOwnershipService.isOwnerOrCoInstructor(id, actor))) {
      throw new NotFoundException(); // IDOR-safe — mirrors quizzes.service.ts's own PATCH convention.
    }
    if (session.status !== ExamSessionStatus.DRAFT) {
      throw new ConflictException(
        `Exam session is in status "${session.status}" and cannot be rescheduled.`,
      );
    }

    this.assertMinimumLength(dto.start_time, dto.end_time);
    const newSessionDate = this.toDate(dto.session_date);
    await this.academicCalendar.assertNotHoliday(newSessionDate);
    const newStartTime = this.toTime(dto.start_time);
    const newEndTime = this.toTime(dto.end_time);

    const updated = await runSerializable(this.prisma, async (tx) => {
      const attachedQuizIds = (
        await tx.examSessionQuiz.findMany({
          where: { examSessionId: id, isActiveAttachment: true },
          select: { quizId: true },
        })
      ).map((r) => r.quizId);

      const result = await this.conflictEngine.checkSessionAssembly(
        {
          examSessionId: id,
          quizIds: attachedQuizIds,
          sessionDate: newSessionDate,
          startTime: newStartTime,
          endTime: newEndTime,
        },
        tx,
      );
      if (attachedQuizIds.length > 0) {
        const attached = await tx.quiz.findMany({ where: { id: { in: attachedQuizIds } }, select: { id: true, title: true, durationMinutes: true } });
        for (const q of attached) {
          const tooLong = this.quizTooLong(q, newStartTime, newEndTime);
          if (tooLong) result.hard.push(tooLong);
        }
      }
      if (result.hard.length > 0) {
        throw new ConflictException({
          message: 'Rescheduling would introduce hard conflicts.',
          details: result.hard,
        });
      }

      const rescheduled = await tx.examSession.update({
        where: { id },
        data: {
          sessionDate: newSessionDate,
          startTime: newStartTime,
          endTime: newEndTime,
          version: { increment: 1 },
        },
      });

      // The session moved: anyone waiting for its faculty to agree to share a room at the old time is re-checked.
      await this.roomShares.resyncRequestersOf(tx, attachedQuizIds);

      const recipientUserIds = await this.resolveAssignedStudentUserIds(id, tx);
      for (const recipientId of recipientUserIds) {
        await this.notificationsOutbox.queue(tx, {
          recipientType: NotificationRecipientType.STUDENT,
          recipientId,
          eventType: NotificationEventType.EXAM_SESSION_RESCHEDULED,
          entityId: rescheduled.id,
          entityVersion: rescheduled.version,
          payload: {
            session_id: rescheduled.id,
            session_name: rescheduled.name,
            session_date: dto.session_date,
            start_time: dto.start_time,
            end_time: dto.end_time,
          },
        });
      }

      // Invigilators need the new time too — one message per faculty member, listing every room they cover.
      const duties = await tx.examInvigilator.findMany({
        where: { examSessionId: id },
        include: { faculty: { select: { userId: true } }, room: { select: { building: true, roomNumber: true } } },
      });
      const roomsByInvigilator = new Map<string, string[]>();
      for (const duty of duties) {
        const rooms = roomsByInvigilator.get(duty.faculty.userId) ?? [];
        rooms.push(roomLabel(duty.room));
        roomsByInvigilator.set(duty.faculty.userId, rooms);
      }
      for (const [recipientId, rooms] of roomsByInvigilator) {
        await this.notificationsOutbox.queue(tx, {
          recipientType: NotificationRecipientType.FACULTY,
          recipientId,
          eventType: NotificationEventType.EXAM_SESSION_RESCHEDULED,
          entityId: rescheduled.id,
          entityVersion: rescheduled.version,
          payload: {
            session_id: rescheduled.id,
            session_name: rescheduled.name,
            session_date: dto.session_date,
            start_time: dto.start_time,
            end_time: dto.end_time,
            as_invigilator: true,
            room_label: rooms.join(', '),
          },
        });
      }

      await this.auditHook.record(
        {
          actor,
          action: 'UPDATE',
          entityType: 'ExamSession',
          entityId: id,
          oldValue: session,
          newValue: rescheduled,
        },
        tx,
      );

      return rescheduled;
    });

    return updated;
  }

  /**
   * `POST /exam-sessions/{id}/cancel` — `reason` required
   * (ARCHITECTURE.md §AD-2: "CANCELLED reason mandatory and audited").
   * Releases every actively-attached quiz (ADR-006: cancellation is what
   * frees a quiz to be attached to a different session later) in the SAME
   * transaction as the status change — application-transaction
   * discipline, per this phase's schema comment on `isActiveAttachment`.
   * "cascades notifications" (API_CONTRACT.md) is now implemented here
   * (Phase 15) — every currently-ASSIGNED student is notified in the SAME
   * transaction as the status change (BR-042), fanned out via the
   * `critical` priority lane (ARCHITECTURE.md §AN: "session cancellations"
   * — see `common/queue/queue.constants.ts`).
   */
  async cancelSession(
    id: string,
    reason: string,
    actor: AuthenticatedUser,
    /**
     * Runs INSIDE the cancellation's transaction, so the caller's own writes
     * (e.g. marking a suspension request APPROVED) commit or roll back together
     * with the status change. Throw to abort the whole cancellation.
     */
    withinTransaction?: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<ExamSession> {
    // No ownership check here on purpose: cancellation is no longer a direct
    // faculty action. Faculty ask for a suspension (`ExamSessionSuspensionService.request`,
    // ownership-checked there) and an ADMIN's approval is what calls this.
    const session = await this.findById(id);
    if (NON_CANCELLABLE_STATUSES.includes(session.status)) {
      throw new ConflictException(
        `Exam session is in status "${session.status}" and cannot be cancelled.`,
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      // Cancelling frees everything the session held — including seats still held for its quizzes (not yet allocated).
      const attachedQuizIds = (
        await tx.examSessionQuiz.findMany({ where: { examSessionId: id, isActiveAttachment: true }, select: { quizId: true } })
      ).map((a) => a.quizId);
      await this.roomHolds.releaseForQuizzes(tx, attachedQuizIds, 'SESSION_CANCELLED', { notify: false });

      // A "more rooms" request still waiting is withdrawn with the session, and the rooms it had locked are freed.
      const waiting = await tx.examSessionRoomRequest.findMany({ where: { examSessionId: id, status: 'PENDING' }, select: { id: true } });
      for (const request of waiting) await this.roomHolds.releaseForRequest(tx, request.id, 'SESSION_CANCELLED');
      if (waiting.length > 0) {
        await tx.examSessionRoomRequest.updateMany({ where: { id: { in: waiting.map((r) => r.id) } }, data: { status: 'CANCELLED' } });
      }

      await tx.examSessionQuiz.updateMany({
        where: { examSessionId: id, isActiveAttachment: true },
        data: { isActiveAttachment: false, detachedAt: new Date() },
      });

      // Release any rooms already allocated to this session (Phase 12) —
      // `exam_session_rooms` carries an unconditional Postgres EXCLUDE
      // constraint (BR-018) that has no way to see this session's status,
      // so a leftover row here would permanently block that room/time
      // window from ever being allocated again, even to a brand-new
      // session for the SAME re-approved quiz. Deleting on cancel is what
      // actually "frees the room" — the equivalent of `isActiveAttachment:
      // false` above, for rooms instead of quizzes. Children first (no
      // cascade configured on this FK).
      const releasedRooms = await tx.examSessionRoom.findMany({ where: { examSessionId: id }, select: { id: true } });
      if (releasedRooms.length > 0) {
        await tx.examSessionRoomQuiz.deleteMany({ where: { examSessionRoomId: { in: releasedRooms.map((r) => r.id) } } });
        await tx.examSessionRoom.deleteMany({ where: { examSessionId: id } });
      }

      // Same "release everything so it doesn't linger as a stale, still-
      // looks-active record" treatment as rooms above, for the other two
      // things a session can accumulate before it's cancelled:
      // - Invigilators: no DB constraint blocks re-assigning the same
      //   faculty elsewhere (unlike rooms' EXCLUDE constraint), but a
      //   leftover row here still shows up as "actively invigilating" on
      //   that faculty's own duties list for a session that will never
      //   run — hard-deleted, matching `InvigilationService.remove`'s own
      //   established convention (`ExamInvigilator` has no soft-delete
      //   column, unlike `QuizStudentAssignment`'s CANCELLED status).
      // - Seating plans: marked SUPERSEDED rather than deleted — plans
      //   are audit-relevant history (soft_constraint_score, violation
      //   reports) the same way a regenerated plan is superseded rather
      //   than removed, not silently discarded.
      // Tell each invigilator their duty is gone with the session — read BEFORE the rows are deleted.
      const dutiesEnding = await tx.examInvigilator.findMany({
        where: { examSessionId: id },
        include: { faculty: { select: { userId: true } }, room: { select: { building: true, roomNumber: true } } },
      });
      // An invigilator watching a room this session shared with another exam keeps that other duty — say which exam remains.
      const stillWatching = new Map<string, string[]>();
      for (const duty of dutiesEnding) {
        const others = await tx.examInvigilator.findMany({
          where: {
            facultyId: duty.facultyId,
            roomId: duty.roomId,
            examSessionId: { not: id },
            examSession: {
              status: { not: ExamSessionStatus.CANCELLED },
              sessionDate: session.sessionDate,
              startTime: { lt: session.endTime },
              endTime: { gt: session.startTime },
            },
          },
          select: { examSession: { select: { name: true } } },
        });
        if (others.length > 0) stillWatching.set(duty.id, others.map((o) => o.examSession.name));
      }
      await tx.examInvigilator.deleteMany({ where: { examSessionId: id } });
      await tx.seatingPlan.updateMany({
        where: { examSessionId: id, status: { notIn: [SeatingPlanStatus.SUPERSEDED] } },
        data: { status: SeatingPlanStatus.SUPERSEDED, version: { increment: 1 } },
      });

      // Guarded: if the session was started (or cancelled) meanwhile, roll the whole cancellation back.
      const { count: cancelledCount } = await tx.examSession.updateMany({
        where: { id, status: { notIn: NON_CANCELLABLE_STATUSES } },
        data: { status: ExamSessionStatus.CANCELLED, version: { increment: 1 } },
      });
      if (cancelledCount === 0) {
        throw new ConflictException('This exam session was just started or cancelled, so it can no longer be cancelled — refresh to see its status.');
      }
      const cancelled = await tx.examSession.findUniqueOrThrow({ where: { id } });

      // This session no longer needs the rooms it asked to share, and anyone waiting for its faculty to agree no longer needs to.
      await this.roomShares.cancelPendingFor(tx, attachedQuizIds);
      await this.roomShares.resyncRequestersOf(tx, attachedQuizIds);

      const recipientUserIds = await this.resolveAssignedStudentUserIds(id, tx);
      for (const recipientId of recipientUserIds) {
        await this.notificationsOutbox.queue(tx, {
          recipientType: NotificationRecipientType.STUDENT,
          recipientId,
          eventType: NotificationEventType.EXAM_SESSION_CANCELLED,
          entityId: cancelled.id,
          entityVersion: cancelled.version,
          payload: { session_id: cancelled.id, session_name: cancelled.name, reason },
        });
      }

      for (const duty of dutiesEnding) {
        await this.notificationsOutbox.queue(tx, {
          recipientType: NotificationRecipientType.FACULTY,
          recipientId: duty.faculty.userId,
          eventType: NotificationEventType.INVIGILATOR_REMOVED,
          entityId: duty.id,
          entityVersion: 'SESSION_CANCELLED',
          payload: {
            exam_session_id: cancelled.id,
            session_name: cancelled.name,
            room_label: roomLabel(duty.room),
            cause: 'SESSION_CANCELLED',
            reason,
            ...(stillWatching.has(duty.id) ? { remaining_sessions: stillWatching.get(duty.id) } : {}),
          },
        });
      }

      await this.auditHook.record(
        {
          actor,
          action: 'DEACTIVATE',
          entityType: 'ExamSession',
          entityId: id,
          oldValue: session,
          newValue: cancelled,
          reason,
        },
        tx,
      );

      if (withinTransaction) await withinTransaction(tx);
      // Any other suspension request still waiting is moot once the session is cancelled (the approved one, if this
      // came from a suspension approval, was already marked by the callback above).
      await this.closePendingSuspensions(tx, id, 'Closed automatically — the exam session was cancelled.', actor);

      return cancelled;
    }, CANCEL_TRANSACTION_OPTIONS);

    return updated;
  }

  /**
   * Closes every suspension request still PENDING for a session that can no longer be suspended (it started or was
   * cancelled), so it doesn't sit in the admin queue where approving it can only fail. Marked REJECTED with an
   * explanatory note and no reviewing admin; the filing faculty is notified and the change is audited. Runs in the
   * caller's transaction.
   */
  async closePendingSuspensions(tx: Prisma.TransactionClient, examSessionId: string, note: string, actor: AuthenticatedUser): Promise<number> {
    const pending = await tx.examSessionSuspensionRequest.findMany({
      where: { examSessionId, status: SuspensionRequestStatus.PENDING },
      include: { examSession: { select: { name: true } }, requestedByFaculty: { select: { userId: true } } },
    });
    if (pending.length === 0) return 0;
    const { count } = await tx.examSessionSuspensionRequest.updateMany({
      where: { id: { in: pending.map((r) => r.id) }, status: SuspensionRequestStatus.PENDING },
      data: { status: SuspensionRequestStatus.REJECTED, reviewNote: note, reviewedAt: new Date() },
    });
    for (const request of pending) {
      await this.notificationsOutbox.queue(tx, {
        recipientType: NotificationRecipientType.FACULTY,
        recipientId: request.requestedByFaculty.userId,
        eventType: NotificationEventType.SUSPENSION_REJECTED,
        entityId: request.id,
        entityVersion: SuspensionRequestStatus.REJECTED,
        payload: { request_id: request.id, session_id: examSessionId, session_name: request.examSession.name, note, auto_closed: true },
      });
      await this.auditHook.record(
        {
          actor,
          action: 'UPDATE',
          entityType: 'ExamSessionSuspensionRequest',
          entityId: request.id,
          oldValue: { status: SuspensionRequestStatus.PENDING },
          newValue: { status: SuspensionRequestStatus.REJECTED },
          reason: note,
        },
        tx,
      );
    }
    return count;
  }

  /** `GET /exam-sessions/{id}/conflicts` — dry-run, no commit. Scoped identically to `GET /exam-sessions/{id}` (ADMIN unscoped, FACULTY owner/co-instructor only) — previously ADMIN-only with no scoping check at all. */
  /**
   * `POST /exam-sessions/conflict-preview` — a dry run of what attaching these quizzes to a NEW session in this slot
   * would hit, for the "New exam session" wizard's review step (before anything is created). Runs the same checks as
   * `attachAndDetachQuizzes`: the faculty must own/co-instruct every quiz (403 otherwise — the result names students),
   * each must be APPROVED, fit the window and not be attached elsewhere, and then the session-assembly check (shared
   * students between the quizzes, students busy in an overlapping session). Writes nothing.
   */
  async previewConflicts(dto: PreviewSessionConflictsDto, actor: AuthenticatedUser): Promise<ConflictCheckResult> {
    this.assertMinimumLength(dto.start_time, dto.end_time);
    const sessionDate = this.toDate(dto.session_date);
    const startTime = this.toTime(dto.start_time);
    const endTime = this.toTime(dto.end_time);
    await this.academicCalendar.assertNotHoliday(sessionDate);
    const hard: ConflictDetail[] = [];
    const assemblable: string[] = [];

    for (const quizId of dto.quiz_ids) {
      const quiz = await this.quizzesService.findById(quizId);
      if (!(await this.quizOwnershipService.isOwnerOrCoInstructor(quiz, actor))) {
        throw new ForbiddenException(`You do not own or co-instruct quiz "${quiz.title}".`);
      }
      if (quiz.status !== QuizStatus.APPROVED) {
        hard.push({
          type: 'UNAPPROVED_QUIZ',
          quizId,
          message: `Quiz "${quiz.title}" is in status "${quiz.status}", not APPROVED, and cannot be attached (BR-011/BR-017).`,
        });
        continue;
      }
      const tooLong = this.quizTooLong(quiz, startTime, endTime);
      if (tooLong) {
        hard.push(tooLong);
        continue;
      }
      const activeElsewhere = await this.prisma.examSessionQuiz.findFirst({ where: { quizId, isActiveAttachment: true } });
      if (activeElsewhere) {
        hard.push({
          type: 'QUIZ_ALREADY_ATTACHED_ELSEWHERE',
          quizId,
          message: `Quiz "${quiz.title}" is already actively attached to a different exam session (BR-053).`,
        });
        continue;
      }
      assemblable.push(quizId);
    }

    if (assemblable.length > 0) {
      const assembly = await this.conflictEngine.checkSessionAssembly({
        // No session exists yet: a nil id never matches, so every overlapping session counts.
        examSessionId: '00000000-0000-0000-0000-000000000000',
        quizIds: assemblable,
        sessionDate,
        startTime,
        endTime,
      });
      hard.push(...assembly.hard);
      return { hard, warnings: assembly.warnings };
    }
    return { hard, warnings: [] };
  }

  async getConflicts(id: string, actor: AuthenticatedUser): Promise<ConflictCheckResult> {
    const session = await this.findByIdScoped(id, actor);
    const attachedQuizIds = (
      await this.prisma.examSessionQuiz.findMany({
        where: { examSessionId: id, isActiveAttachment: true },
        select: { quizId: true },
      })
    ).map((r) => r.quizId);

    return this.conflictEngine.checkSessionAssembly({
      examSessionId: id,
      quizIds: attachedQuizIds,
      sessionDate: session.sessionDate,
      startTime: session.startTime,
      endTime: session.endTime,
    });
  }

  /**
   * SEATING_GENERATION -> READY_FOR_FINALIZATION (ARCHITECTURE.md §AD-2
   * #2) requires ALL of the session's allocated rooms to have a
   * VALIDATED/FINALIZED seating plan AND at least one invigilator
   * assigned — a session isn't "ready to finalize" if nobody has been
   * assigned to actually invigilate one of its rooms. Called from both
   * `SeatingEngineService` (after a plan is validated/finalized) and
   * `InvigilationService` (after an invigilator is assigned) since either
   * one can be the LAST piece that makes the session ready, depending on
   * which order the admin/faculty does them in.
   */
  async maybeAdvanceToReadyForFinalization(examSessionId: string): Promise<void> {
    const rooms = await this.prisma.examSessionRoom.findMany({ where: { examSessionId }, select: { roomId: true } });
    if (rooms.length === 0) {
      return;
    }

    const validatedOrFinalizedPlans = await this.prisma.seatingPlan.findMany({
      where: {
        examSessionId,
        roomId: { in: rooms.map((r) => r.roomId) },
        status: { in: [SeatingPlanStatus.VALIDATED, SeatingPlanStatus.FINALIZED] },
      },
      select: { roomId: true },
    });
    const roomsWithGoodPlan = new Set(validatedOrFinalizedPlans.map((p) => p.roomId));
    const allRoomsReady = rooms.every((r) => roomsWithGoodPlan.has(r.roomId));
    if (!allRoomsReady) {
      return;
    }

    const invigilatorAssignments = await this.prisma.examInvigilator.findMany({
      where: { examSessionId, roomId: { in: rooms.map((r) => r.roomId) } },
      select: { roomId: true },
    });
    const roomsWithInvigilator = new Set(invigilatorAssignments.map((a) => a.roomId));
    const allRoomsInvigilated = rooms.every((r) => roomsWithInvigilator.has(r.roomId));
    if (!allRoomsInvigilated) {
      return;
    }

    await this.prisma.examSession.updateMany({
      where: { id: examSessionId, status: ExamSessionStatus.SEATING_GENERATION },
      data: { status: ExamSessionStatus.READY_FOR_FINALIZATION, version: { increment: 1 } },
    });
  }

  private toDate(dateStr: string): Date {
    return new Date(`${dateStr}T00:00:00Z`);
  }

  /** An exam runs at least MIN_EXAM_MINUTES (and ends after it starts, on the same day). */
  private assertMinimumLength(startTime: string, endTime: string): void {
    const minutes = (this.toTime(endTime).getTime() - this.toTime(startTime).getTime()) / 60_000;
    if (!(minutes >= MIN_EXAM_MINUTES)) {
      throw new BadRequestException(`End time must be at least ${MIN_EXAM_MINUTES} minutes after the start time.`);
    }
  }

  /** A quiz whose duration does not fit inside the session's time window (the students could not finish it). */
  private quizTooLong(
    quiz: { id: string; title: string; durationMinutes: number | null },
    start: Date,
    end: Date,
  ): ConflictDetail | null {
    const sessionMinutes = Math.round((end.getTime() - start.getTime()) / 60_000);
    if (!quiz.durationMinutes || quiz.durationMinutes <= sessionMinutes) return null;
    return {
      type: 'QUIZ_TOO_LONG',
      quizId: quiz.id,
      message: `Quiz "${quiz.title}" lasts ${quiz.durationMinutes} minutes but this session is only ${sessionMinutes} minutes long — make the session longer or shorten the quiz.`,
    };
  }

  private toTime(timeStr: string): Date {
    return new Date(`1970-01-01T${timeStr}Z`);
  }
}
