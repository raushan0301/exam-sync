import { ConflictException, HttpException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import {
  ExamInvigilator,
  AcademicStatus,
  ExamSessionStatus,
  NotificationChannel,
  NotificationEventType,
  NotificationRecipientType,
  Prisma,
} from '@exam-sync/db';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditHookService } from '../../common/audit/audit-hook.service';
import { buildIdempotencyKey, NotificationsOutboxService } from '../../common/notifications-outbox/notifications-outbox.service';
import { AuthenticatedUser, ROLE } from '../../common/auth/auth.types';
import { roomLabel } from '../../common/room-label';
import { cursorFindManyArgs, PaginatedResult, resolveLimit, toPaginatedResult } from '../../common/pagination/paginate';
import { ExamSessionsService, ExamSessionOwnershipService } from '../exam-session';
import { FacultyService } from '../faculty';
import { ConflictEngineService } from '../conflict-engine';
import { CreateInvigilatorDto } from './dto/create-invigilator.dto';

/** Exams that are over: their invigilators are the record of who watched, never removed. */
const REMOVAL_CLOSED_STATUSES: ExamSessionStatus[] = [ExamSessionStatus.COMPLETED, ExamSessionStatus.CANCELLED];
/** Exams past "ready" (seating finalized / students notified / running): every room must keep at least one invigilator. */
const KEEP_ONE_INVIGILATOR_STATUSES: ExamSessionStatus[] = [ExamSessionStatus.FINALIZED, ExamSessionStatus.NOTIFIED, ExamSessionStatus.IN_PROGRESS];

export interface ListDutiesParams {
  cursor?: string;
  limit?: number;
}

/**
 * `ExamInvigilator` plus the human-readable bits the frontend needs to
 * display a duty without a separate lookup — an invigilator assigned to
 * someone ELSE's session cannot call `GET /exam-sessions/{id}` themselves
 * (`ExamSessionsAccessRepository` only grants the creating faculty, not
 * co-instructors or invigilators), so this denormalizes the session
 * name/schedule and room label directly onto each row instead.
 */
export interface InvigilatorDuty extends ExamInvigilator {
  examSession: { name: string; sessionDate: Date; startTime: Date; endTime: Date; status: ExamSessionStatus };
  room: { building: string; roomNumber: string; floor: number };
  /** The quizzes this session's students sit in this room, with how many students each — one card can list both exams of a shared room. */
  quizzes: { quizId: string; title: string; students: number; subjectCode: string | null; subjectName: string | null }[];
  /** The other invigilators of the same room in the same session. */
  coInvigilators: { name: string; role: string }[];
  /** Attendance marked in this room for this session (in progress or completed sessions only; null otherwise). */
  attendance: { present: number; absent: number; marked: number } | null;
}

/** A session's invigilator row, plus the other exams (sharing the room at an overlapping time) this same duty covers. */
export interface SessionInvigilator extends ExamInvigilator {
  sharedWith: string[];
  /** The invigilator's name, so the session page needn't load every faculty member to label them. */
  facultyName: string;
  /** Their department ("CSE"), for the Invigilators table. */
  facultyDepartment: { code: string; name: string } | null;
  /** The in-app "you are invigilating" notification: SEEN once read, NOTIFIED while unread, NONE when this row sent none (a shared room's mirrored duty). */
  notification: 'SEEN' | 'NOTIFIED' | 'NONE';
}

/** `GET /exam-sessions/{id}/invigilators/candidates` row: an active faculty member and whether they are free at this time. */
export interface InvigilatorCandidate {
  id: string;
  name: string;
  employeeCode: string;
  department: { code: string; name: string } | null;
  /** The room they already invigilate in THIS session, if any. */
  assignedRoomId: string | null;
  /** Invigilation duties in OTHER exams at an overlapping time. Watching the same room for a shared exam is not a clash. */
  busy: { examSessionName: string; roomId: string; roomLabel: string }[];
}

/**
 * Owns `exam_invigilators` (ARCHITECTURE.md §W, IMPLEMENTATION_PLAN.md
 * Phase 16: "exam_invigilators, overlap prevention").
 *
 * BR-030: a faculty member may invigilate any room regardless of subject
 * taught — no subject/batch authorization check exists here, unlike quiz
 * creation (BR-010). The only constraint is BR-020/BR-031 (no faculty
 * double-booked across overlapping session time windows), enforced by
 * `ConflictEngineService.checkInvigilatorAssignment`.
 *
 * No session-status precondition is documented for this action (unlike
 * room allocation's `ASSIGNING_STUDENTS` gate or seating's own status
 * chain) — ARCHITECTURE.md's Exam Session state machine table (§AD-2) has
 * no "assign invigilator" row at all, so invigilator assignment is
 * modeled here as an action orthogonal to the session's own state
 * machine, not one of its transitions. The one guard actually applied —
 * rejecting a CANCELLED session — is a disclosed, narrow addition: nothing
 * documents it explicitly, but assigning a real person's time to a
 * session that can never run is a plain waste with no legitimate use
 * case, and EC-024/§AC's "cascades logically" language for cancelled
 * sessions treats their child records (including invigilators) as
 * already-historical, not as a target for new writes.
 */
@Injectable()
export class InvigilationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditHook: AuditHookService,
    private readonly examSessionsService: ExamSessionsService,
    private readonly facultyService: FacultyService,
    private readonly conflictEngine: ConflictEngineService,
    private readonly examSessionOwnershipService: ExamSessionOwnershipService,
    private readonly notificationsOutbox: NotificationsOutboxService,
  ) {}

  /**
   * `POST /exam-sessions/{id}/invigilators` (ADMIN). The target `room_id`
   * must actually be allocated to this session (`exam_session_rooms`) —
   * undocumented as an explicit BR, but the only sensible reading of
   * "invigilator for a room within a session" (FR-035): a room the
   * session never uses cannot meaningfully have an invigilator for it.
   *
   * Concurrency (BR-020/BR-031, EC-014 "checked at insert time, not just
   * initially"): the target FACULTY row is locked (`SELECT ... FOR
   * UPDATE`) before the conflict check runs, inside the same transaction
   * as the insert — mirrors `RoomAllocationService.allocate`'s "lock
   * first, check second, write third" structure (ADR-003 mechanism (a)),
   * with the faculty row standing in for the room row as the thing being
   * serialized on. Locking the faculty row itself (rather than their
   * EXISTING `exam_invigilators` rows, as ARCHITECTURE.md §W's prose
   * literally suggests) is a deliberate refinement: a faculty member's
   * FIRST-ever invigilation assignment has no existing row to lock, so
   * two concurrent first-assignments for the same faculty would both pass
   * an empty-row-set lock and race straight through — locking the parent
   * `faculty` row closes that gap regardless of how many prior
   * assignments exist.
   */
  async assign(examSessionId: string, dto: CreateInvigilatorDto, actor: AuthenticatedUser): Promise<ExamInvigilator> {
    const session = await this.examSessionsService.findById(examSessionId);
    if (!(await this.examSessionOwnershipService.isOwnerOrCoInstructor(examSessionId, actor))) {
      throw new NotFoundException(); // IDOR-safe — mirrors quizzes.service.ts's own PATCH convention.
    }
    if (session.status === ExamSessionStatus.CANCELLED) {
      throw new ConflictException('This exam session is CANCELLED and cannot receive new invigilator assignments.');
    }

    const assignedFaculty = await this.facultyService.findById(dto.faculty_id);
    await this.requireAllocatedRoom(examSessionId, dto.room_id);

    const created = await this.prisma
      .$transaction((tx) => this.assignInTx(tx, examSessionId, session, dto, assignedFaculty.userId, actor))
      .catch((err) => this.mapUniqueViolation(err));

    await this.advanceAfterAssign(examSessionId, session, [dto.room_id]);
    return created;
  }

  /**
   * `POST /exam-sessions/{id}/invigilators/bulk` (FACULTY, ownership-gated) — assigns invigilators to several rooms at
   * once, ALL OR NOTHING: every assignment is checked and written in one transaction, so a failure (overlap, duplicate,
   * a room not in the session) leaves nothing half-assigned and the whole request can simply be sent again.
   */
  async assignMany(examSessionId: string, assignments: CreateInvigilatorDto[], actor: AuthenticatedUser): Promise<ExamInvigilator[]> {
    const session = await this.examSessionsService.findById(examSessionId);
    if (!(await this.examSessionOwnershipService.isOwnerOrCoInstructor(examSessionId, actor))) {
      throw new NotFoundException();
    }
    if (session.status === ExamSessionStatus.CANCELLED) {
      throw new ConflictException('This exam session is CANCELLED and cannot receive new invigilator assignments.');
    }
    const pairs = new Set(assignments.map((a) => `${a.room_id}|${a.faculty_id}`));
    if (pairs.size !== assignments.length) {
      throw new UnprocessableEntityException('The same faculty is listed twice for the same room.');
    }

    // Check everything that can be checked up front, naming the room that is wrong.
    const userIdByFaculty = new Map<string, string>();
    for (const a of assignments) {
      const label = await this.roomLabel(this.prisma, a.room_id);
      try {
        if (!userIdByFaculty.has(a.faculty_id)) userIdByFaculty.set(a.faculty_id, (await this.facultyService.findById(a.faculty_id)).userId);
        await this.requireAllocatedRoom(examSessionId, a.room_id);
      } catch (err) {
        throw this.forRoom(err, label);
      }
    }

    // Faculty rows are locked in id order so two bulk requests can't deadlock each other.
    const ordered = [...assignments].sort((x, y) => x.faculty_id.localeCompare(y.faculty_id) || x.room_id.localeCompare(y.room_id));
    const created = await this.prisma.$transaction(
      async (tx) => {
        const rows: ExamInvigilator[] = [];
        for (const a of ordered) {
          try {
            rows.push(await this.assignInTx(tx, examSessionId, session, a, userIdByFaculty.get(a.faculty_id)!, actor));
          } catch (err) {
            throw this.forRoom(this.uniqueViolationAsConflict(err), await this.roomLabel(tx, a.room_id));
          }
        }
        return rows;
      },
      { maxWait: 10_000, timeout: 30_000 },
    );

    await this.advanceAfterAssign(
      examSessionId,
      session,
      assignments.map((a) => a.room_id),
    );
    return created;
  }

  private async requireAllocatedRoom(examSessionId: string, roomId: string): Promise<void> {
    const allocatedRoom = await this.prisma.examSessionRoom.findUnique({
      where: { roomId_examSessionId: { roomId, examSessionId } },
    });
    if (!allocatedRoom) {
      throw new NotFoundException('This room is not allocated to this exam session.');
    }
  }

  /** One assignment inside a caller's transaction: lock, duplicate + overlap checks, write, mirror to a shared room's partner session, audit, notify. */
  private async assignInTx(
    tx: Prisma.TransactionClient,
    examSessionId: string,
    session: { name: string; sessionDate: Date; startTime: Date; endTime: Date },
    dto: CreateInvigilatorDto,
    facultyUserId: string,
    actor: AuthenticatedUser,
  ): Promise<ExamInvigilator> {
    const lockedFaculty = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM faculty WHERE id = ${dto.faculty_id}::uuid FOR UPDATE`);
    if (lockedFaculty.length === 0) {
      throw new NotFoundException();
    }

    const existing = await tx.examInvigilator.findUnique({
      where: {
        examSessionId_roomId_facultyId: {
          examSessionId,
          roomId: dto.room_id,
          facultyId: dto.faculty_id,
        },
      },
    });
    if (existing) {
      throw new ConflictException('This faculty is already assigned as an invigilator for this room and session.');
    }

    const conflictResult = await this.conflictEngine.checkInvigilatorAssignment(
      {
        facultyId: dto.faculty_id,
        examSessionId,
        roomId: dto.room_id,
        sessionDate: session.sessionDate,
        startTime: session.startTime,
        endTime: session.endTime,
      },
      tx,
    );
    if (conflictResult.hard.length > 0) {
      throw new ConflictException({
        message: 'This faculty is already invigilating an overlapping session (BR-031).',
        details: conflictResult.hard,
      });
    }

    const invigilator = await tx.examInvigilator.create({
      data: {
        examSessionId,
        roomId: dto.room_id,
        facultyId: dto.faculty_id,
        role: dto.role,
      },
    });

    // A room shared with another exam at an overlapping time has ONE invigilator: assigning here assigns them there
    // too (whichever faculty assigns first sets it).
    const partners = await this.sharedRoomPartners(tx, examSessionId, dto.room_id, session);
    if (partners.length > 0) {
      await tx.examInvigilator.createMany({
        data: partners.map((partnerSessionId) => ({
          examSessionId: partnerSessionId,
          roomId: dto.room_id,
          facultyId: dto.faculty_id,
          role: dto.role,
        })),
        skipDuplicates: true,
      });
    }

    await this.auditHook.record(
      {
        actor,
        action: 'CREATE',
        entityType: 'ExamInvigilator',
        entityId: invigilator.id,
        newValue: invigilator,
      },
      tx,
    );

    // Tell the faculty member (BR-042: same transaction as the assignment, via the outbox).
    await this.notificationsOutbox.queue(tx, {
      recipientType: NotificationRecipientType.FACULTY,
      recipientId: facultyUserId,
      eventType: NotificationEventType.INVIGILATOR_ASSIGNED,
      entityId: invigilator.id,
      entityVersion: 'ASSIGNED',
      payload: {
        exam_session_id: examSessionId,
        session_name: session.name,
        session_date: session.sessionDate.toISOString().slice(0, 10),
        start_time: session.startTime.toISOString().slice(11, 16),
        end_time: session.endTime.toISOString().slice(11, 16),
        room_label: await this.roomLabel(tx, dto.room_id),
        role: dto.role,
      },
    });

    return invigilator;
  }

  /**
   * Outside the transaction, same pattern SeatingEngineService uses after validating/finalizing a plan — an assignment
   * may be the LAST piece that makes this session (or a shared room's partner session) ready to finalize; a no-op
   * read-only check otherwise.
   */
  private async advanceAfterAssign(
    examSessionId: string,
    session: { sessionDate: Date; startTime: Date; endTime: Date },
    roomIds: string[],
  ): Promise<void> {
    const partnerIds = new Set<string>();
    for (const roomId of new Set(roomIds)) {
      for (const id of await this.sharedRoomPartners(this.prisma, examSessionId, roomId, session)) partnerIds.add(id);
    }
    for (const partnerSessionId of partnerIds) {
      await this.examSessionsService.maybeAdvanceToReadyForFinalization(partnerSessionId);
    }
    await this.examSessionsService.maybeAdvanceToReadyForFinalization(examSessionId);
  }

  /** Puts the room's name in front of an error's message, keeping its HTTP status and any details. */
  private forRoom(err: unknown, label: string): unknown {
    if (!(err instanceof HttpException)) return err;
    const response = err.getResponse();
    const body = typeof response === 'string' ? { message: response } : (response as Record<string, unknown>);
    const message = Array.isArray(body.message) ? body.message.join(' ') : String(body.message ?? err.message);
    return new HttpException({ ...body, message: `Room ${label || '?'}: ${message} Nothing was assigned.` }, err.getStatus());
  }

  private uniqueViolationAsConflict(err: unknown): unknown {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return new ConflictException('This faculty is already assigned as an invigilator for this room and session.');
    }
    return err;
  }

  /**
   * `DELETE /exam-sessions/{id}/invigilators/{invigilatorId}` (FACULTY,
   * ownership-gated) — undocumented addition alongside `listForSession`:
   * there was previously no way to change an assignment at all once made
   * (wrong faculty, wrong room, wrong role) short of leaving it wrong.
   * Hard-deletes the row (no soft-delete column on `ExamInvigilator`,
   * unlike e.g. `QuizStudentAssignment`'s CANCELLED status) — the generic
   * audit hook still records the removal. To actually change who's
   * invigilating, the caller removes the wrong assignment then calls
   * `assign` again with the corrected room/faculty/role.
   */
  async remove(examSessionId: string, invigilatorId: string, actor: AuthenticatedUser): Promise<void> {
    const session = await this.examSessionsService.findById(examSessionId);
    if (!(await this.examSessionOwnershipService.isOwnerOrCoInstructor(examSessionId, actor))) {
      throw new NotFoundException(); // IDOR-safe — mirrors quizzes.service.ts's own PATCH convention.
    }

    const invigilator = await this.prisma.examInvigilator.findUnique({
      where: { id: invigilatorId },
      include: { faculty: { select: { userId: true } } },
    });
    if (!invigilator || invigilator.examSessionId !== examSessionId) {
      throw new NotFoundException();
    }
    if (REMOVAL_CLOSED_STATUSES.includes(session.status)) {
      throw new ConflictException('This exam session is completed or cancelled, so its invigilators are kept as the record and cannot be removed.');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.examInvigilator.delete({ where: { id: invigilatorId } });
      // The shared room's other exam loses the same invigilator (it is one duty) — except a partner exam that is
      // already over, whose record stays as it was.
      const partnerIds = await this.sharedRoomPartners(tx, examSessionId, invigilator.roomId, session);
      const partnerRows = partnerIds.length
        ? await tx.examInvigilator.findMany({
            where: {
              examSessionId: { in: partnerIds },
              roomId: invigilator.roomId,
              facultyId: invigilator.facultyId,
              examSession: { status: { notIn: REMOVAL_CLOSED_STATUSES } },
            },
          })
        : [];
      if (partnerRows.length > 0) {
        await tx.examInvigilator.deleteMany({ where: { id: { in: partnerRows.map((r) => r.id) } } });
        await this.auditHook.recordMany(
          partnerRows.map((row) => ({
            actor,
            action: 'UPDATE' as const,
            entityType: 'ExamInvigilator',
            entityId: row.id,
            oldValue: row,
            newValue: null,
            reason: 'Removed from the shared room',
          })),
          tx,
        );
      }

      // Every room needs at least one invigilator. A session that was only ready to start goes back a step; one that
      // is already finalized / notified / running can't lose the room's last invigilator (attendance and incidents
      // need one) — assign a replacement first. Throwing here rolls the whole removal back.
      const roomLabel = await this.roomLabel(tx, invigilator.roomId);
      for (const id of [examSessionId, ...partnerRows.map((r) => r.examSessionId)]) {
        const left = await tx.examInvigilator.count({ where: { examSessionId: id, roomId: invigilator.roomId } });
        if (left > 0) continue;
        const affected = await tx.examSession.findUnique({ where: { id }, select: { name: true, status: true } });
        if (affected && KEEP_ONE_INVIGILATOR_STATUSES.includes(affected.status)) {
          throw new ConflictException(
            `This is the only invigilator for Room ${roomLabel} in "${affected.name}", which is already ${affected.status === ExamSessionStatus.IN_PROGRESS ? 'in progress' : 'finalized'}. Assign another invigilator to this room first, then remove this one.`,
          );
        }
        await tx.examSession.updateMany({
          where: { id, status: ExamSessionStatus.READY_FOR_FINALIZATION },
          data: { status: ExamSessionStatus.SEATING_GENERATION, version: { increment: 1 } },
        });
      }

      // AuditAction has no DELETE member (this codebase's audit log is
      // otherwise append-only over soft-deletes/status changes) — UPDATE
      // with a null newValue is the closest honest mapping for this one
      // genuinely hard-deleted row.
      await this.auditHook.record(
        {
          actor,
          action: 'UPDATE',
          entityType: 'ExamInvigilator',
          entityId: invigilatorId,
          oldValue: invigilator,
          newValue: null,
        },
        tx,
      );
      await this.notificationsOutbox.queue(tx, {
        recipientType: NotificationRecipientType.FACULTY,
        recipientId: invigilator.faculty.userId,
        eventType: NotificationEventType.INVIGILATOR_REMOVED,
        entityId: invigilator.id,
        entityVersion: 'REMOVED',
        payload: {
          exam_session_id: examSessionId,
          session_name: session.name,
          room_label: roomLabel,
          cause: 'REMOVED',
        },
      });
    });
  }

  /** Other (not cancelled) sessions using this room at an overlapping time — the exams sharing it. */
  private async sharedRoomPartners(
    client: PrismaService | Prisma.TransactionClient,
    examSessionId: string,
    roomId: string,
    session: { sessionDate: Date; startTime: Date; endTime: Date },
  ): Promise<string[]> {
    const rows = await client.examSessionRoom.findMany({
      where: {
        roomId,
        examSessionId: { not: examSessionId },
        sessionDate: session.sessionDate,
        startTime: { lt: session.endTime },
        endTime: { gt: session.startTime },
        examSession: { status: { not: ExamSessionStatus.CANCELLED } },
      },
      select: { examSessionId: true },
    });
    return rows.map((r) => r.examSessionId);
  }

  /** The room name every notification uses ("B-107"), see common/room-label.ts. */
  private async roomLabel(tx: PrismaService | Prisma.TransactionClient, roomId: string): Promise<string> {
    const room = await tx.room.findUnique({ where: { id: roomId }, select: { building: true, roomNumber: true } });
    return room ? roomLabel(room) : '';
  }

  /**
   * `GET /exam-sessions/{id}/invigilators` — ADMIN (unscoped) or the
   * owning/co-instructing FACULTY (scoped, via
   * `ExamSessionsService.findByIdScoped` — same rule every other
   * session-scoped GET in this feature uses). Added alongside the
   * faculty-lifecycle-ownership change's own UI work: `InvigilatorPanel`
   * previously had no way to recover its "current assignments" list
   * across a page reload (its own doc comment disclosed this — the
   * assignments were always saved server-side, just never re-listable).
   */
  async listForSession(examSessionId: string, actor: AuthenticatedUser, params: ListDutiesParams): Promise<PaginatedResult<SessionInvigilator>> {
    const session = await this.examSessionsService.findByIdScoped(examSessionId, actor);

    const limit = resolveLimit(params.limit);
    const rows = await this.prisma.examInvigilator.findMany({
      where: { examSessionId },
      orderBy: { assignedAt: 'desc' },
      include: { faculty: { select: { name: true, userId: true, department: { select: { code: true, name: true } } } } },
      ...cursorFindManyArgs(params.cursor, limit),
    });

    // The in-app notification each assignment queued (same idempotency key the outbox wrote).
    const keyFor = (r: (typeof rows)[number]) =>
      buildIdempotencyKey({
        eventType: NotificationEventType.INVIGILATOR_ASSIGNED,
        channel: NotificationChannel.IN_APP,
        recipientType: NotificationRecipientType.FACULTY,
        recipientId: r.faculty.userId,
        entityId: r.id,
        entityVersion: 'ASSIGNED',
      });
    const notices =
      rows.length === 0
        ? []
        : await this.prisma.notification.findMany({
            where: { idempotencyKey: { in: rows.map(keyFor) } },
            select: { idempotencyKey: true, readAt: true },
          });
    const noticeByKey = new Map(notices.map((n) => [n.idempotencyKey, n]));

    // The same duty in another exam that shares the room at an overlapping time (assigned from either exam).
    const shared =
      rows.length === 0
        ? []
        : await this.prisma.examInvigilator.findMany({
            where: {
              examSessionId: { not: examSessionId },
              OR: rows.map((r) => ({ roomId: r.roomId, facultyId: r.facultyId })),
              examSession: {
                status: { not: ExamSessionStatus.CANCELLED },
                sessionDate: session.sessionDate,
                startTime: { lt: session.endTime },
                endTime: { gt: session.startTime },
              },
            },
            select: { roomId: true, facultyId: true, examSession: { select: { name: true } } },
          });
    const withShared: SessionInvigilator[] = rows.map((row) => {
      const { faculty, ...r } = row;
      const notice = noticeByKey.get(keyFor(row));
      return {
        ...r,
        facultyName: faculty.name,
        facultyDepartment: faculty.department ?? null,
        notification: notice ? (notice.readAt ? 'SEEN' : 'NOTIFIED') : 'NONE',
        sharedWith: shared.filter((x) => x.roomId === r.roomId && x.facultyId === r.facultyId).map((x) => x.examSession.name),
      };
    });
    return toPaginatedResult(withShared, limit);
  }

  /**
   * `GET /exam-sessions/{id}/invigilators/candidates` (ADMIN, or the session's FACULTY — 404 otherwise): every active
   * faculty member with their department and whether they already invigilate another exam at an overlapping time —
   * the same rule `assign` enforces (BR-031), so the picker can disable busy people with the reason up front.
   */
  async listCandidates(examSessionId: string, actor: AuthenticatedUser): Promise<{ items: InvigilatorCandidate[] }> {
    const session = await this.examSessionsService.findByIdScoped(examSessionId, actor);
    const [faculty, here, elsewhere] = await Promise.all([
      this.prisma.faculty.findMany({
        where: { status: AcademicStatus.ACTIVE },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, employeeCode: true, department: { select: { code: true, name: true } } },
      }),
      this.prisma.examInvigilator.findMany({ where: { examSessionId }, select: { facultyId: true, roomId: true } }),
      this.prisma.examInvigilator.findMany({
        where: {
          examSessionId: { not: examSessionId },
          examSession: {
            status: { notIn: [ExamSessionStatus.CANCELLED, ExamSessionStatus.COMPLETED] },
            sessionDate: session.sessionDate,
            startTime: { lt: session.endTime },
            endTime: { gt: session.startTime },
          },
        },
        select: {
          facultyId: true,
          roomId: true,
          room: { select: { building: true, roomNumber: true } },
          examSession: { select: { name: true } },
        },
      }),
    ]);
    const hereBy = new Map(here.map((h) => [h.facultyId, h.roomId]));
    const busyBy = new Map<string, InvigilatorCandidate['busy']>();
    for (const e of elsewhere) {
      const list = busyBy.get(e.facultyId) ?? [];
      list.push({ examSessionName: e.examSession.name, roomId: e.roomId, roomLabel: e.room.roomNumber });
      busyBy.set(e.facultyId, list);
    }
    return {
      items: faculty.map((f) => ({
        id: f.id,
        name: f.name,
        employeeCode: f.employeeCode,
        department: f.department ?? null,
        assignedRoomId: hereBy.get(f.id) ?? null,
        busy: busyBy.get(f.id) ?? [],
      })),
    };
  }

  /**
   * `GET /faculty/{id}/invigilation-duties` — self (the faculty's own
   * duties) or ADMIN. 404, not 403, for anyone else — same IDOR-safe
   * posture as every other resource-level check in this codebase
   * (`QuizzesService.getApprovalHistory`'s own doc comment describes the
   * identical pattern).
   */
  async listDuties(facultyId: string, actor: AuthenticatedUser, params: ListDutiesParams): Promise<PaginatedResult<InvigilatorDuty>> {
    const isAdmin = actor.roles.includes(ROLE.ADMIN);
    if (!isAdmin) {
      const actingFaculty = await this.facultyService.findByUserId(actor.id);
      if (!actingFaculty || actingFaculty.id !== facultyId) {
        throw new NotFoundException();
      }
    } else {
      // Still validate the faculty exists for an ADMIN caller, so a
      // nonexistent id 404s rather than silently returning an empty page.
      await this.facultyService.findById(facultyId);
    }

    const limit = resolveLimit(params.limit);
    const rows = await this.prisma.examInvigilator.findMany({
      where: { facultyId },
      orderBy: { assignedAt: 'desc' },
      include: {
        examSession: { select: { name: true, sessionDate: true, startTime: true, endTime: true, status: true } },
        room: { select: { building: true, roomNumber: true, floor: true } },
      },
      ...cursorFindManyArgs(params.cursor, limit),
    });
    const pairs = rows.map((r) => ({ examSessionId: r.examSessionId, roomId: r.roomId }));
    const samePair = (a: { examSessionId: string; roomId: string }, b: { examSessionId: string; roomId: string }) =>
      a.examSessionId === b.examSessionId && a.roomId === b.roomId;
    const breakdown = await this.prisma.examSessionRoomQuiz.findMany({
      where: { OR: pairs.map((p) => ({ examSessionRoom: p })) },
      select: {
        studentCount: true,
        quiz: { select: { id: true, title: true, subject: { select: { code: true, name: true } } } },
        examSessionRoom: { select: { examSessionId: true, roomId: true } },
      },
    });
    const others = rows.length
      ? await this.prisma.examInvigilator.findMany({
          where: { OR: pairs, facultyId: { not: facultyId } },
          select: { examSessionId: true, roomId: true, role: true, faculty: { select: { name: true } } },
        })
      : [];
    // Attendance only exists once an exam has started; count it per (session, room) for those duties.
    const started = rows.filter((r) => r.examSession?.status === 'IN_PROGRESS' || r.examSession?.status === 'COMPLETED');
    const marks = started.length
      ? await this.prisma.attendance.findMany({
          where: {
            quizStudentAssignment: { examSessionId: { in: [...new Set(started.map((r) => r.examSessionId))] } },
            seat: { roomId: { in: [...new Set(started.map((r) => r.roomId))] } },
          },
          select: { status: true, seat: { select: { roomId: true } }, quizStudentAssignment: { select: { examSessionId: true } } },
        })
      : [];
    const duties: InvigilatorDuty[] = rows.map((r) => {
      const mine = (marks ?? []).filter((m) => samePair({ examSessionId: m.quizStudentAssignment.examSessionId, roomId: m.seat.roomId }, r));
      const isStarted = started.includes(r);
      return {
        ...r,
        quizzes: breakdown
          .filter((b) => samePair(b.examSessionRoom, r))
          .map((b) => ({
            quizId: b.quiz.id,
            title: b.quiz.title,
            students: b.studentCount,
            subjectCode: b.quiz.subject?.code ?? null,
            subjectName: b.quiz.subject?.name ?? null,
          })),
        coInvigilators: (others ?? []).filter((o) => samePair(o, r)).map((o) => ({ name: o.faculty?.name ?? 'Faculty', role: o.role })),
        attendance: isStarted
          ? { present: mine.filter((m) => m.status === 'PRESENT').length, absent: mine.filter((m) => m.status === 'ABSENT').length, marked: mine.length }
          : null,
      };
    });
    return toPaginatedResult(duties, limit);
  }

  /** Maps a concurrent unique-constraint race on `(exam_session_id, room_id, faculty_id)` to a clean 409 — the app-level `existing` check above is the primary UX path; this is the ADR-003-style backstop for the tiny window between that read and the insert. */
  private mapUniqueViolation(err: unknown): never {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ConflictException('This faculty is already assigned as an invigilator for this room and session.');
    }
    throw err;
  }
}
