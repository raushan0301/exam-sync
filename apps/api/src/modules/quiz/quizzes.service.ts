import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  NotificationEventType,
  NotificationRecipientType,
  Prisma,
  Quiz,
  QuizApprovalAction,
  QuizApprovalHistory,
  QuizStatus,
  RoomShareStatus,
} from '@exam-sync/db';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditHookService } from '../../common/audit/audit-hook.service';
import { NotificationsOutboxService } from '../../common/notifications-outbox/notifications-outbox.service';
import { AcademicCalendarService } from '../../common/academic-calendar/academic-calendar.service';
import { RoomHoldsService } from '../../common/room-holds/room-holds.service';
import { RoomSharesService, RoomShareView } from '../../common/room-holds/room-shares.service';
import { AuthenticatedUser, ROLE } from '../../common/auth/auth.types';
import { roomLabel } from '../../common/room-label';
import {
  cursorFindManyArgs,
  PaginatedResult,
  resolveLimit,
  toPaginatedResult,
} from '../../common/pagination/paginate';
import { SubjectsService, BatchesService } from '../academic-structure';
import { FacultyService } from '../faculty';
import { FacultyAssignmentsService } from '../faculty-assignment';
import { EnrollmentsService } from '../enrollment';
import { QuizOwnershipService } from './quiz-ownership.service';
import { QuizAccessRepository } from './quiz-access.repository';
import { QuizApprovalHistoryService } from './quiz-approval-history.service';
import { CreateQuizDto } from './dto/create-quiz.dto';
import { UpdateQuizDto } from './dto/update-quiz.dto';
import { RejectQuizDto } from './dto/reject-quiz.dto';

export interface ListQuizzesParams {
  cursor?: string;
  limit?: number;
  status?: QuizStatus;
  subjectId?: string;
  facultyId?: string;
  /** ADMIN lists: only quizzes whose subject belongs to this department. */
  departmentId?: string;
  /** Title, subject code/name or faculty name. */
  search?: string;
}

/**
 * `GET /quizzes` response shape — `examSession` denormalizes whether this
 * quiz is CURRENTLY actively attached to an exam session (`null` if not),
 * so callers (the "New Exam Session" picker, "My Quizzes") can show an
 * approved-but-already-scheduled quiz as scheduled/in-progress/completed
 * instead of letting a faculty start a second session for the same quiz.
 * Detaching a quiz (isActiveAttachment: false) clears this back to null,
 * matching FR-021/the attach-establishes-ownership design already in
 * exam-sessions.service.ts.
 */
export interface QuizWithSchedule extends Quiz {
  examSession: { id: string; status: string; name: string; sessionDate: Date } | null;
  /** REJECTED rows only: the admin's reason from the latest rejection. */
  rejectionReason: string | null;
  /** For list cards: the quiz's subject and its batches as "year section/subsection" labels. */
  subject: { code: string; name: string; departmentId: string; departmentCode: string };
  batchLabels: string[];
  /** The faculty who created the quiz. */
  facultyName: string;
  /** Rooms this quiz asked to share where the other faculty hasn't answered yet (admin can't approve until they do). */
  waitingForShare: { ownerName: string; room: string }[];
}

export interface QuizAllocatedRoom {
  id: string;
  building: string;
  floor: number;
  roomNumber: string;
  capacity: number;
  allocatedCapacity: number;
}

/**
 * `GET /quizzes/{id}` response shape — same `examSession` attachment
 * `list()` already enriches with, PLUS (once one exists) its FINAL
 * allocated rooms (`exam_session_rooms`, via `RoomAllocationService`) —
 * distinct from this quiz's own `requestedRoomIds` (a preliminary,
 * faculty-picked recommendation): once an exam session is built from
 * this quiz and an admin actually approves room allocation there, THESE
 * are the real, booked rooms.
 */
export interface QuizDetail extends Quiz {
  examSession: { id: string; status: string; name: string; sessionDate: Date; startTime: Date; endTime: Date; rooms: QuizAllocatedRoom[] } | null;
  /** Seats currently held for this quiz (approved, rooms not allocated yet) — main rooms and, when locked, the backup. */
  roomHolds: QuizRoomHold[];
  /** Requests to share a room with another faculty's quiz — this quiz asking (OUTGOING) or being asked (INCOMING). */
  roomShares: RoomShareView[];
}

export interface QuizRoomHold {
  roomId: string;
  kind: 'MAIN' | 'BACKUP';
  seatsHeld: number;
  holdDate: Date;
  startTime: Date;
  endTime: Date;
}

/**
 * Owns `quizzes` + `quiz_batches`. Phase 6 built the DRAFT/SUBMITTED
 * lifecycle; Phase 7 adds APPROVED/REJECTED, resubmission
 * (REJECTED -> SUBMITTED again), and the `quiz_approval_history` ledger.
 * BR-015's "editing an APPROVED quiz reverts it to DRAFT" rule remains
 * explicitly OUT of scope — APPROVED quizzes are not editable at all yet
 * (see `update`'s status check) since nothing downstream (Phase 8+
 * exam sessions) exists yet to make that revert-and-reapprove flow
 * meaningful; inventing it now would be scope creep beyond what Phase 7
 * asks for.
 */

/** A quiz the faculty may still edit and (re)submit: never submitted, sent back by an admin, or released by a suspended session. */
export const RESUBMITTABLE_QUIZ_STATUSES: QuizStatus[] = [QuizStatus.DRAFT, QuizStatus.REJECTED, QuizStatus.SUSPENDED];

@Injectable()
export class QuizzesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditHook: AuditHookService,
    private readonly subjectsService: SubjectsService,
    private readonly batchesService: BatchesService,
    private readonly facultyService: FacultyService,
    private readonly facultyAssignmentsService: FacultyAssignmentsService,
    private readonly ownershipService: QuizOwnershipService,
    private readonly accessRepository: QuizAccessRepository,
    private readonly approvalHistoryService: QuizApprovalHistoryService,
    private readonly notificationsOutbox: NotificationsOutboxService,
    private readonly enrollmentsService: EnrollmentsService,
    private readonly roomHolds: RoomHoldsService,
    private readonly roomShares: RoomSharesService,
    private readonly academicCalendar: AcademicCalendarService,
  ) {}

  /**
   * `GET /quizzes/eligible-student-count` — real enrollment count for the
   * exact (subject, batches, academic_year, semester) combination the
   * quiz-creation form has picked so far, so `student_count` can be
   * auto-filled with a real number instead of a guess. Same derivation
   * `EnrollmentsService.findEligibleStudentIds` already uses for Phase 9's
   * bulk student assignment (BR-005) — this quiz doesn't exist yet, so
   * there's nothing to scope this to beyond the raw enrollment data.
   */
  async getEligibleStudentCount(
    subjectId: string,
    batchIds: string[],
    academicYear: string,
    semester: number,
  ): Promise<{ count: number }> {
    const ids = await this.enrollmentsService.findEligibleStudentIds(subjectId, batchIds, academicYear, semester);
    return { count: ids.length };
  }

  async create(dto: CreateQuizDto, actor: AuthenticatedUser): Promise<Quiz> {
    const actingFaculty = await this.requireActingFaculty(actor);

    await this.subjectsService.findById(dto.subject_id);
    for (const batchId of dto.batch_ids) {
      await this.batchesService.findById(batchId);
    }

    // BR-010, checked at creation for every targeted batch — one
    // unauthorized batch in the set blocks the whole creation (no partial
    // quiz spanning batches the faculty isn't assigned to for any of).
    await this.assertAssignedToAll(
      actingFaculty.id,
      dto.subject_id,
      dto.batch_ids,
      dto.academic_year,
      dto.semester,
    );
    await this.academicCalendar.assertNotHoliday(this.toDate(dto.preferred_date));

    const quiz = await this.prisma.$transaction(async (tx) => {
      const created = await tx.quiz.create({
        data: {
          title: dto.title,
          subjectId: dto.subject_id,
          createdByFacultyId: actingFaculty.id,
          academicYear: dto.academic_year,
          semester: dto.semester,
          durationMinutes: dto.duration_minutes,
          studentCount: dto.student_count,
          instructions: dto.instructions,
          quizType: dto.quiz_type,
          preferredDate: this.toDate(dto.preferred_date),
          preferredTime: this.toTime(dto.preferred_time),
        },
      });

      await tx.quizBatch.createMany({
        data: dto.batch_ids.map((batchId) => ({ quizId: created.id, batchId })),
      });

      await this.auditHook.record(
        {
          actor,
          action: 'CREATE',
          entityType: 'Quiz',
          entityId: created.id,
          newValue: created,
        },
        tx,
      );

      return created;
    });

    return quiz;
  }

  /** Unscoped lookup — used internally and by ADMIN-facing paths. */
  /** `client`: pass the caller's transaction when called inside one (a pool of one connection would otherwise wait forever on it). */
  async findById(id: string, client: PrismaService | Prisma.TransactionClient = this.prisma): Promise<Quiz> {
    const quiz = await client.quiz.findUnique({ where: { id } });
    if (!quiz) {
      throw new NotFoundException();
    }
    return quiz;
  }

  /** `GET /quizzes/{id}` — ADMIN or owner/co-instructor FACULTY (404-not-403, IDOR-safe). */
  async findByIdScoped(id: string, actor: AuthenticatedUser): Promise<QuizDetail> {
    const quiz = await this.accessRepository.findScoped(id, actor);

    const attachment = await this.prisma.examSessionQuiz.findFirst({
      where: { quizId: id, isActiveAttachment: true },
      select: {
        examSession: {
          select: {
            id: true,
            status: true,
            name: true,
            sessionDate: true,
            startTime: true,
            endTime: true,
            allocatedRooms: { select: { allocatedCapacity: true, room: true } },
          },
        },
      },
    });

    const examSession = attachment
      ? {
          id: attachment.examSession.id,
          status: attachment.examSession.status,
          name: attachment.examSession.name,
          sessionDate: attachment.examSession.sessionDate,
          startTime: attachment.examSession.startTime,
          endTime: attachment.examSession.endTime,
          rooms: attachment.examSession.allocatedRooms.map((r) => ({
            id: r.room.id,
            building: r.room.building,
            floor: r.room.floor,
            roomNumber: r.room.roomNumber,
            capacity: r.room.capacity,
            allocatedCapacity: r.allocatedCapacity,
          })),
        }
      : null;

    const holds = await this.roomHolds.activeHoldsForQuiz(this.prisma, id);
    const roomHolds: QuizRoomHold[] = holds.map((h) => ({
      roomId: h.roomId,
      kind: h.kind,
      seatsHeld: h.seatsHeld,
      holdDate: h.holdDate,
      startTime: h.startTime,
      endTime: h.endTime,
    }));

    // Share agreements only mean something while the quiz is in review or approved. A DRAFT keeps showing a decline
    // (that's why it went back to draft); after a rejection or suspension they belong to the old round — a resubmit
    // asks the other faculty again — so nothing is shown as still agreed.
    const allShares =
      quiz.status === QuizStatus.REJECTED || quiz.status === QuizStatus.SUSPENDED ? [] : await this.roomShares.listForQuiz(this.prisma, id);
    const roomShares = quiz.status === QuizStatus.DRAFT ? allShares.filter((s) => s.status === RoomShareStatus.DECLINED) : allShares;

    return { ...quiz, examSession, roomHolds, roomShares };
  }

  async getBatchIds(quizId: string, client: PrismaService | Prisma.TransactionClient = this.prisma): Promise<string[]> {
    const rows = await client.quizBatch.findMany({ where: { quizId }, select: { batchId: true } });
    return rows.map((r) => r.batchId);
  }

  /**
   * `GET /quizzes` — "scoped by role". ADMIN sees everything (subject to
   * the optional status/subject_id/faculty_id filters). FACULTY sees only
   * quizzes they own or co-instruct (BR-046) — any faculty_id filter they
   * pass is ignored rather than trusted, since honoring it would let a
   * faculty probe another faculty's quiz list by id.
   */
  async list(params: ListQuizzesParams, actor: AuthenticatedUser): Promise<PaginatedResult<QuizWithSchedule>> {
    const limit = resolveLimit(params.limit);
    const isAdmin = actor.roles.includes(ROLE.ADMIN);

    let scopeWhere: Prisma.QuizWhereInput = {};
    if (!isAdmin) {
      const actingFaculty = await this.requireActingFaculty(actor);
      const coInstructorAssignments = await this.prisma.facultySubjectBatchAssignment.findMany({
        where: { facultyId: actingFaculty.id, role: 'CO_INSTRUCTOR', endedAt: null },
        select: { subjectId: true, batchId: true },
      });

      scopeWhere = {
        OR: [
          { createdByFacultyId: actingFaculty.id },
          ...coInstructorAssignments.map(({ subjectId, batchId }: { subjectId: string; batchId: string }) => ({
            subjectId,
            batches: { some: { batchId } },
          })),
        ],
      };
    }

    const where: Prisma.QuizWhereInput = {
      AND: [
        scopeWhere,
        {
          status: params.status,
          subjectId: params.subjectId,
          ...(isAdmin && params.facultyId ? { createdByFacultyId: params.facultyId } : {}),
          ...(params.departmentId ? { subject: { departmentId: params.departmentId } } : {}),
        },
        params.search
          ? {
            OR: [
              { title: { contains: params.search, mode: 'insensitive' } },
              { subject: { code: { contains: params.search, mode: 'insensitive' } } },
              { subject: { name: { contains: params.search, mode: 'insensitive' } } },
              { createdByFaculty: { name: { contains: params.search, mode: 'insensitive' } } },
            ],
          }
          : {},
      ],
    };

    const rows = await this.prisma.quiz.findMany({
      ...cursorFindManyArgs(params.cursor, limit),
      where,
      orderBy: { createdAt: 'asc' },
      include: {
        subject: { select: { code: true, name: true, departmentId: true, department: { select: { code: true } } } },
        batches: { select: { batch: { select: { year: true, section: true, subsection: true } } } },
        createdByFaculty: { select: { name: true } },
      },
    });

    const attachments = rows.length
      ? await this.prisma.examSessionQuiz.findMany({
          where: { quizId: { in: rows.map((q) => q.id) }, isActiveAttachment: true },
          select: { quizId: true, examSession: { select: { id: true, status: true, name: true, sessionDate: true } } },
        })
      : [];
    const examSessionByQuizId = new Map(attachments.map((a) => [a.quizId, a.examSession]));

    const submittedIds = rows.filter((q) => q.status === QuizStatus.SUBMITTED).map((q) => q.id);
    const waiting = submittedIds.length
      ? await this.prisma.roomShareRequest.findMany({
          where: { requesterQuizId: { in: submittedIds }, status: RoomShareStatus.PENDING },
          select: {
            requesterQuizId: true,
            ownerFaculty: { select: { name: true } },
            room: { select: { building: true, roomNumber: true } },
          },
        })
      : [];
    const waitingByQuizId = new Map<string, { ownerName: string; room: string }[]>();
    for (const w of waiting ?? []) {
      const list = waitingByQuizId.get(w.requesterQuizId) ?? [];
      list.push({ ownerName: w.ownerFaculty.name, room: roomLabel(w.room) });
      waitingByQuizId.set(w.requesterQuizId, list);
    }

    const rejectedIds = rows.filter((q) => q.status === QuizStatus.REJECTED).map((q) => q.id);
    const rejections = rejectedIds.length
      ? await this.prisma.quizApprovalHistory.findMany({
          where: { quizId: { in: rejectedIds }, newStatus: QuizStatus.REJECTED },
          orderBy: { createdAt: 'desc' },
          select: { quizId: true, reason: true },
        })
      : [];
    const rejectionByQuizId = new Map<string, string | null>();
    for (const r of rejections ?? []) if (!rejectionByQuizId.has(r.quizId)) rejectionByQuizId.set(r.quizId, r.reason);

    const enriched: QuizWithSchedule[] = rows.map(({ batches, createdByFaculty, subject, ...q }) => ({
      ...q,
      subject: { code: subject.code, name: subject.name, departmentId: subject.departmentId, departmentCode: subject.department.code },
      facultyName: createdByFaculty.name,
      batchLabels: batches.map(({ batch }) => `${batch.year} ${batch.section}${batch.subsection && batch.subsection !== batch.section ? `/${batch.subsection}` : ''}`),
      examSession: examSessionByQuizId.get(q.id) ?? null,
      waitingForShare: waitingByQuizId.get(q.id) ?? [],
      rejectionReason: rejectionByQuizId.get(q.id) ?? null,
    }));

    return toPaginatedResult(enriched, limit);
  }

  /** `GET /quizzes/status-counts` (ADMIN) — how many quizzes are in each status, for the list tabs. */
  async statusCounts(): Promise<Record<QuizStatus, number> & { ALL: number }> {
    const groups = await this.prisma.quiz.groupBy({ by: ['status'], _count: { _all: true } });
    const counts = { DRAFT: 0, SUBMITTED: 0, APPROVED: 0, REJECTED: 0, SUSPENDED: 0, ALL: 0 } as Record<QuizStatus, number> & { ALL: number };
    for (const g of groups) {
      counts[g.status] = g._count._all;
      counts.ALL += g._count._all;
    }
    return counts;
  }

  /**
   * `PATCH /quizzes/{id}` — FACULTY owner/co-instructor only (contract
   * does not grant ADMIN this endpoint — enforced at the controller via
   * `@Roles(FACULTY)`, not repeated here). Requires the caller's
   * last-known `version` (BR-051); a mismatch is 409, never a silent
   * overwrite. Editable in DRAFT (Phase 6) and now REJECTED (Phase 7,
   * FR-021: "Faculty may edit a REJECTED quiz and resubmit") — still
   * locked for SUBMITTED and APPROVED, since no field-level lock list is
   * specified anywhere in the docs for those states and inventing one
   * would be exactly the kind of undocumented business rule this project
   * avoids.
   */
  async update(
    id: string,
    dto: UpdateQuizDto,
    ifMatchVersion: number,
    actor: AuthenticatedUser,
  ): Promise<Quiz> {
    const existing = await this.findById(id);

    if (!(await this.ownershipService.isOwnerOrCoInstructor(existing, actor))) {
      throw new NotFoundException(); // IDOR-safe — mirrors every other resource-level check in this codebase.
    }

    if (!RESUBMITTABLE_QUIZ_STATUSES.includes(existing.status)) {
      throw new ConflictException(
        `Quiz is in status "${existing.status}" and can only be edited while DRAFT, REJECTED or SUSPENDED.`,
      );
    }

    if (existing.version !== ifMatchVersion) {
      throw new ConflictException('Quiz has been modified since it was last read (version mismatch).');
    }

    const targetSubjectId = dto.subject_id ?? existing.subjectId;
    const targetBatchIds = dto.batch_ids ?? (await this.getBatchIds(id));

    if (dto.subject_id) {
      await this.subjectsService.findById(dto.subject_id);
    }
    if (dto.batch_ids) {
      for (const batchId of dto.batch_ids) {
        await this.batchesService.findById(batchId);
      }
    }
    if (dto.subject_id || dto.batch_ids) {
      // Re-authorize the (possibly new) subject/batch targeting against
      // whichever faculty is making this specific edit — see
      // quiz-ownership.service.ts's note on why this applies to the actor,
      // not necessarily the original creator.
      const actingFaculty = await this.requireActingFaculty(actor);
      await this.assertAssignedToAll(
        actingFaculty.id,
        targetSubjectId,
        targetBatchIds,
        existing.academicYear,
        existing.semester,
      );
    }
    // Only a newly chosen date: a draft whose date became a holiday later stays editable (submitting it is refused).
    const newDate = this.toDate(dto.preferred_date);
    if (newDate && newDate.getTime() !== existing.preferredDate?.getTime()) await this.academicCalendar.assertNotHoliday(newDate);

    const quiz = await this.prisma.$transaction(async (tx) => {
      const updated = await this.guardedUpdate(tx, id, { status: RESUBMITTABLE_QUIZ_STATUSES, version: ifMatchVersion }, {
          title: dto.title,
          subjectId: dto.subject_id,
          academicYear: dto.academic_year,
          semester: dto.semester,
          durationMinutes: dto.duration_minutes,
          studentCount: dto.student_count,
          instructions: dto.instructions,
          quizType: dto.quiz_type,
          preferredDate: this.toDate(dto.preferred_date),
          preferredTime: this.toTime(dto.preferred_time),
          version: { increment: 1 },
      }, 'Quiz has been modified since it was last read (version mismatch).');

      if (dto.batch_ids) {
        await tx.quizBatch.deleteMany({ where: { quizId: id } });
        await tx.quizBatch.createMany({
          data: dto.batch_ids.map((batchId) => ({ quizId: id, batchId })),
        });
      }

      await this.auditHook.record(
        {
          actor,
          action: 'UPDATE',
          entityType: 'Quiz',
          entityId: updated.id,
          oldValue: existing,
          newValue: updated,
        },
        tx,
      );

      return updated;
    });

    return quiz;
  }

  /**
   * `POST /quizzes/{id}/submit` — FACULTY **owner only** (not
   * co-instructor — the contract's Auth column for this specific endpoint
   * says "FACULTY (owner)", a narrower grant than PATCH/GET's
   * owner-or-co-instructor). Re-validates BR-010 ("re-validated at both
   * creation AND submission time, since assignment may have changed") and
   * enforces completeness (422) before transitioning to SUBMITTED.
   *
   * Phase 7 extends this to also accept a REJECTED quiz (FR-021
   * resubmission — DEC-003, formally still OPEN but implemented per its
   * own documented "(A) unlimited resubmissions" v1 recommendation, the
   * same way this codebase has treated other OPEN-but-recommended
   * decisions in prior phases; PRD.md FR-021 cross-references this as
   * "DEC-011", which is actually about QR attendance — a documentation
   * cross-reference slip, not a different decision). The resulting
   * `quiz_approval_history` action is `SUBMITTED` when coming from DRAFT
   * and `RESUBMITTED` when coming from REJECTED — same target status
   * (SUBMITTED) either way.
   */
  async submit(id: string, actor: AuthenticatedUser): Promise<Quiz> {
    const existing = await this.findById(id);
    const actingFaculty = await this.requireActingFaculty(actor);

    if (existing.createdByFacultyId !== actingFaculty.id) {
      // Deliberately 403, not 404, here: unlike GET/PATCH (which hide
      // existence from an unrelated faculty), a co-instructor legitimately
      // knows this quiz exists (they can view/edit it) — the contract's
      // own wording is "403 reauthorization fails", not a 404, for this
      // specific endpoint.
      throw new ForbiddenException('Only the quiz\'s creating faculty may submit it.');
    }

    if (!RESUBMITTABLE_QUIZ_STATUSES.includes(existing.status)) {
      throw new ConflictException(
        `Quiz is in status "${existing.status}" and cannot be submitted from this state.`,
      );
    }

    const batchIds = await this.getBatchIds(id);
    const stillAssigned = await this.assertAssignedToAll(
      actingFaculty.id,
      existing.subjectId,
      batchIds,
      existing.academicYear,
      existing.semester,
      /* throwOnFailure */ false,
    );
    if (!stillAssigned) {
      throw new ForbiddenException(
        'Faculty is no longer assigned to one or more of this quiz\'s subject/batch pairs.',
      );
    }

    const missingFields = this.findMissingRequiredFields(existing);
    if (missingFields.length > 0) {
      throw new UnprocessableEntityException(
        `Quiz is missing required fields before it can be submitted: ${missingFields.join(', ')}.`,
      );
    }
    await this.academicCalendar.assertNotHoliday(existing.preferredDate);

    const quiz = await this.prisma.$transaction(async (tx) => {
      const updated = await this.guardedUpdate(
        tx,
        id,
        { status: [existing.status], version: existing.version },
        { status: QuizStatus.SUBMITTED, archivedAt: null, version: { increment: 1 } },
        'This quiz was just submitted or changed — refresh and try again.',
      );

      await this.approvalHistoryService.record(
        {
          quizId: updated.id,
          action: existing.status === QuizStatus.DRAFT ? 'SUBMITTED' : 'RESUBMITTED',
          actorId: actor.id,
          previousStatus: existing.status,
          newStatus: QuizStatus.SUBMITTED,
        },
        tx,
      );

      // Admin previously had no notification-feed signal that a quiz
      // needs review — only a live "Pending Quiz Approvals" dashboard
      // counter, nothing in the inbox — same "notify every ADMIN" pattern
      // IncidentsService.notifyAdmins already established for BR-038.
      await this.notifyAdmins(tx, updated);

      // A requested room another faculty's exam already uses at this time needs that faculty's agreement first.
      await this.roomShares.syncForQuiz(tx, updated.id);

      await this.auditHook.record(
        {
          actor,
          action: 'UPDATE',
          entityType: 'Quiz',
          entityId: updated.id,
          oldValue: existing,
          newValue: updated,
        },
        tx,
      );

      return updated;
    });

    return quiz;
  }

  /**
   * `POST /quizzes/{id}/move-to-history` and `/restore-from-history` — the creating faculty files a REJECTED quiz under
   * History (it stops counting as work waiting on them) or brings it back. The quiz itself doesn't change: it stays
   * REJECTED, keeps its version, and can be resubmitted from either place. Repeating a move is a no-op.
   */
  async setArchived(id: string, archived: boolean, actor: AuthenticatedUser): Promise<Quiz> {
    const existing = await this.findById(id);
    if (!(await this.ownershipService.isOwnerOrCoInstructor(existing, actor))) {
      throw new NotFoundException(); // IDOR-safe, like `update`.
    }
    const actingFaculty = await this.requireActingFaculty(actor);
    if (existing.createdByFacultyId !== actingFaculty.id) {
      throw new ForbiddenException("Only the quiz's creating faculty may move it to or from History.");
    }
    if (existing.status !== QuizStatus.REJECTED) {
      throw new ConflictException(`Quiz is in status "${existing.status}" — only a rejected quiz can be moved to or from History.`);
    }
    if ((existing.archivedAt !== null) === archived) return existing;

    return this.prisma.$transaction(async (tx) => {
      const updated = await this.guardedUpdate(
        tx,
        id,
        { status: [QuizStatus.REJECTED], version: existing.version },
        { archivedAt: archived ? new Date() : null },
        'This quiz was just submitted or changed — refresh and try again.',
      );
      await this.auditHook.record({ actor, action: 'UPDATE', entityType: 'Quiz', entityId: id, oldValue: existing, newValue: updated }, tx);
      return updated;
    });
  }

  /** The admin's note about the room request, saved atomically with the decision; no note given leaves the existing one untouched. */
  /**
   * Status/version-guarded write: only changes the quiz if it is still in one of `expect.status` at `expect.version`
   * when the row is written (Postgres re-checks the WHERE after waiting on a concurrent writer). 409 otherwise.
   */
  private async guardedUpdate(
    tx: Prisma.TransactionClient,
    id: string,
    expect: { status: QuizStatus[]; version: number },
    data: Prisma.QuizUncheckedUpdateManyInput,
    conflictMessage: string,
  ): Promise<Quiz> {
    const { count } = await tx.quiz.updateMany({ where: { id, status: { in: expect.status }, version: expect.version }, data });
    if (count === 0) throw new ConflictException(conflictMessage);
    return tx.quiz.findUniqueOrThrow({ where: { id } });
  }

  private roomNoteData(note?: string): { roomAdjustmentNote?: string } {
    const trimmed = note?.trim();
    return trimmed ? { roomAdjustmentNote: trimmed } : {};
  }

  /**
   * `POST /quizzes/{id}/approve` — ADMIN only (role-level, via
   * `@Roles(ADMIN)` at the controller). Requires the caller's last-known
   * `version` via `If-Match`, same mechanism as PATCH — EC-047: "the
   * approve action must include the version the admin was viewing; if the
   * quiz changed since ... the approve request 409s rather than approving
   * unseen content." Quiz must be SUBMITTED.
   *
   * BR-014, defense in depth beyond the role gate: even an ADMIN who is
   * ALSO (via some other account state) the quiz's creating faculty is
   * blocked — "no self-approval path exists, not just discouraged."
   */
  async approve(id: string, ifMatchVersion: number, actor: AuthenticatedUser, roomNote?: string): Promise<Quiz> {
    const existing = await this.findById(id);
    await this.assertNotSelfReview(existing, actor);

    if (existing.status !== QuizStatus.SUBMITTED) {
      throw new ConflictException(`Quiz is in status "${existing.status}" and cannot be approved.`);
    }
    if (existing.version !== ifMatchVersion) {
      throw new ConflictException('Quiz has been modified since it was last read (version mismatch).');
    }

    // Rooms shared with another faculty's exam need that faculty's agreement. Re-checked now (someone may have taken
    // seats since this quiz was submitted); any request still waiting blocks the approval.
    const waiting = await this.prisma.$transaction((tx) => this.roomShares.syncForQuiz(tx, id), { maxWait: 10_000, timeout: 30_000 });
    if (waiting.length > 0) {
      const views = (await this.roomShares.listForQuiz(this.prisma, id)).filter((v) => v.direction === 'OUTGOING' && v.status === 'PENDING');
      throw new ConflictException({
        message: views
          .map((v) => `Waiting for ${v.ownerName} to agree to share ${roomLabel(v.room)}.`)
          .join(' '),
        details: views.map((v) => ({ type: 'ROOM_SHARE_PENDING', roomId: v.room.id, message: `Waiting for ${v.ownerName} ("${v.ownerQuiz.title}") to agree.` })),
      });
    }

    const owningFaculty = await this.facultyService.findById(existing.createdByFacultyId);

    const quiz = await this.prisma.$transaction(
      async (tx) => {
        // Guarded on status + version, so two approvals racing (double click, two admins) cannot both go through and
        // hold the room seats twice: the second one waits for the first, matches nothing, and gets a 409.
        const updated = await this.guardedUpdate(
          tx,
          id,
          { status: [QuizStatus.SUBMITTED], version: existing.version },
          { status: QuizStatus.APPROVED, version: { increment: 1 }, ...this.roomNoteData(roomNote) },
          'This quiz was just reviewed by someone else — refresh to see its status.',
        );

        // Approval keeps the requested rooms' seats free for this quiz's exam window until a session allocates them.
        // If another quiz already holds those seats this throws 409 and the whole approval rolls back — swap a room, then approve.
        await this.roomHolds.placeForApprovedQuiz(tx, updated);

        await this.approvalHistoryService.record(
          {
            quizId: updated.id,
            action: QuizApprovalAction.APPROVED,
            actorId: actor.id,
            previousStatus: existing.status,
            newStatus: QuizStatus.APPROVED,
          },
          tx,
        );

        await this.notificationsOutbox.queue(tx, {
          recipientType: NotificationRecipientType.FACULTY,
          recipientId: owningFaculty.userId,
          eventType: NotificationEventType.QUIZ_APPROVED,
          entityId: updated.id,
          entityVersion: updated.version,
          payload: { quiz_id: updated.id, quiz_title: updated.title },
        });

        await this.auditHook.record(
          {
            actor,
            action: 'UPDATE',
            entityType: 'Quiz',
            entityId: updated.id,
            oldValue: existing,
            newValue: updated,
          },
          tx,
        );

        return updated;
      },
      { maxWait: 10_000, timeout: 60_000 },
    );

    return quiz;
  }

  /**
   * `POST /quizzes/{id}/reject` — ADMIN only. `reason` is required
   * (422, not the ValidationPipe's usual 400 — API_CONTRACT.md literally
   * specifies 422 for this failure, so `reason` is optional at the DTO
   * shape level and checked here instead; BR-012 is additionally enforced
   * at the DB level via a CHECK constraint on `quiz_approval_history` —
   * see that table's schema comment — so this is defense in depth, not
   * the only layer). No `version`/`If-Match` requirement here:
   * API_CONTRACT.md's reject row lists only "422 missing reason", unlike
   * approve's row which explicitly lists the 409 version-mismatch
   * behavior — a deliberate, literal reading of the two rows' genuinely
   * different documented error sets, not an oversight.
   *
   * Same BR-014 self-review defense-in-depth as approve — the rule's
   * spirit ("faculty cannot approve their own quiz") plausibly extends to
   * "cannot make any approval-workflow decision on their own quiz",
   * applied symmetrically here.
   */
  async reject(id: string, dto: RejectQuizDto, actor: AuthenticatedUser): Promise<Quiz> {
    const existing = await this.findById(id);
    await this.assertNotSelfReview(existing, actor);

    if (existing.status !== QuizStatus.SUBMITTED) {
      throw new ConflictException(`Quiz is in status "${existing.status}" and cannot be rejected.`);
    }
    if (!dto.reason || dto.reason.trim().length === 0) {
      throw new UnprocessableEntityException('A rejection reason is required (BR-012).');
    }

    const owningFaculty = await this.facultyService.findById(existing.createdByFacultyId);

    const quiz = await this.prisma.$transaction(
      async (tx) => {
        const updated = await this.guardedUpdate(
          tx,
          id,
          { status: [QuizStatus.SUBMITTED], version: existing.version },
          { status: QuizStatus.REJECTED, version: { increment: 1 }, ...this.roomNoteData(dto.room_note) },
          'This quiz was just reviewed by someone else — refresh to see its status.',
        );

        // A rejected quiz no longer asks for (or blocks) a shared room.
        await this.roomShares.cancelPendingFor(tx, [updated.id]);
        await this.roomShares.resyncRequestersOf(tx, [updated.id]);

        await this.approvalHistoryService.record(
          {
            quizId: updated.id,
            action: QuizApprovalAction.REJECTED,
            actorId: actor.id,
            reason: dto.reason,
            previousStatus: existing.status,
            newStatus: QuizStatus.REJECTED,
          },
          tx,
        );

        await this.notificationsOutbox.queue(tx, {
          recipientType: NotificationRecipientType.FACULTY,
          recipientId: owningFaculty.userId,
          eventType: NotificationEventType.QUIZ_REJECTED,
          entityId: updated.id,
          entityVersion: updated.version,
          payload: { quiz_id: updated.id, quiz_title: updated.title, reason: dto.reason },
        });

        await this.auditHook.record(
          {
            actor,
            action: 'UPDATE',
            entityType: 'Quiz',
            entityId: updated.id,
            oldValue: existing,
            newValue: updated,
            reason: dto.reason,
          },
          tx,
        );

        return updated;
      },
      { maxWait: 10_000, timeout: 60_000 },
    );

    return quiz;
  }

  /**
   * `GET /quizzes/{id}/approval-history` — ADMIN, or the **owning**
   * FACULTY specifically (API_CONTRACT.md's literal wording is "owning
   * FACULTY", narrower than GET/PATCH's owner-or-co-instructor rule — a
   * co-instructor does not get visibility into the approval decision
   * trail here). 404, not 403, for anyone else — IDOR-safe, consistent
   * with every other resource-level check in this codebase.
   */
  async getApprovalHistory(id: string, actor: AuthenticatedUser): Promise<QuizApprovalHistory[]> {
    const quiz = await this.findById(id);
    const isAdmin = actor.roles.includes(ROLE.ADMIN);

    if (!isAdmin) {
      const actingFaculty = await this.facultyService.findByUserId(actor.id);
      if (!actingFaculty || quiz.createdByFacultyId !== actingFaculty.id) {
        throw new NotFoundException();
      }
    }

    return this.approvalHistoryService.listForQuiz(id);
  }

  /** BR-014's defense-in-depth check, shared by approve and reject. */
  private async assertNotSelfReview(quiz: Quiz, actor: AuthenticatedUser): Promise<void> {
    const actingFaculty = await this.facultyService.findByUserId(actor.id);
    if (actingFaculty && quiz.createdByFacultyId === actingFaculty.id) {
      throw new ForbiddenException('An approval decision cannot be made by the quiz\'s own creator.');
    }
  }

  /**
   * Prisma requires a full ISO-8601 value (a JS Date) for a `@db.Date`
   * column, not a bare "YYYY-MM-DD" string, even though that's all the
   * column itself stores — passing the raw class-validator-approved
   * `@IsDateString()` string through directly throws
   * `PrismaClientValidationError: premature end of input` at request time
   * (a real bug this phase's e2e suite caught, not just typechecked around).
   */
  private toDate(dateStr: string | undefined): Date | undefined {
    return dateStr ? new Date(`${dateStr}T00:00:00Z`) : undefined;
  }

  private toTime(timeStr: string | undefined): Date | undefined {
    return timeStr ? new Date(`1970-01-01T${timeStr}Z`) : undefined;
  }

  private findMissingRequiredFields(quiz: Quiz): string[] {
    const missing: string[] = [];
    if (quiz.durationMinutes === null) missing.push('duration_minutes');
    if (quiz.studentCount === null) missing.push('student_count');
    if (quiz.quizType === null) missing.push('quiz_type');
    if (quiz.preferredDate === null) missing.push('preferred_date');
    if (quiz.preferredTime === null) missing.push('preferred_time');
    return missing;
  }

  private async requireActingFaculty(actor: AuthenticatedUser) {
    const faculty = await this.facultyService.findByUserId(actor.id);
    if (!faculty) {
      throw new ForbiddenException('This action requires an active faculty account.');
    }
    return faculty;
  }

  /** Overload-style helper: throws 403 by default, or returns a boolean when `throwOnFailure` is false. */
  private async assertAssignedToAll(
    facultyId: string,
    subjectId: string,
    batchIds: string[],
    academicYear: string,
    semester: number,
    throwOnFailure = true,
  ): Promise<boolean> {
    for (const batchId of batchIds) {
      const assigned = await this.facultyAssignmentsService.hasActiveAssignment(
        facultyId,
        subjectId,
        batchId,
        academicYear,
        semester,
      );
      if (!assigned) {
        if (throwOnFailure) {
          // Human-readable, not raw UUIDs — this message is shown verbatim
          // to the faculty member (frontend's specificForbiddenMessage()
          // opts this specific 403 out of the app's generic "access
          // denied" text), so it needs to actually help them fix their own
          // input, not just repeat back ids they didn't type themselves.
          const [subject, batch] = await Promise.all([
            this.subjectsService.findById(subjectId),
            this.batchesService.findById(batchId),
          ]);
          throw new ForbiddenException(
            `You are not assigned to teach "${subject.code} — ${subject.name}" for batch ` +
              `"${batch.section}/${batch.subsection} (${batch.year})" in ${academicYear}, semester ${semester}.`,
          );
        }
        return false;
      }
    }
    return true;
  }

  /** Fans out an immediate notification to every ADMIN user — same pattern as `IncidentsService.notifyAdmins` (BR-038). */
  private async notifyAdmins(tx: Prisma.TransactionClient, quiz: Quiz): Promise<void> {
    const admins = await tx.user.findMany({
      where: { roles: { some: { role: { name: ROLE.ADMIN } } } },
      select: { id: true },
    });
    for (const admin of admins) {
      await this.notificationsOutbox.queue(tx, {
        recipientType: NotificationRecipientType.ADMIN,
        recipientId: admin.id,
        eventType: NotificationEventType.QUIZ_SUBMITTED,
        entityId: quiz.id,
        entityVersion: quiz.version,
        payload: { quiz_id: quiz.id, quiz_title: quiz.title },
      });
    }
  }
}
