import { ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import {
  Incident,
  IncidentAction,
  IncidentHistory,
  IncidentSeverity,
  IncidentStatus,
  NotificationEventType,
  NotificationRecipientType,
  Prisma,
} from '@exam-sync/db';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditHookService } from '../../common/audit/audit-hook.service';
import { NotificationsOutboxService } from '../../common/notifications-outbox/notifications-outbox.service';
import { AuthenticatedUser, ROLE } from '../../common/auth/auth.types';
import { cursorFindManyArgs, PaginatedResult, resolveLimit, toPaginatedResult } from '../../common/pagination/paginate';
import { ExamSessionsService } from '../exam-session';
import { FacultyService } from '../faculty';
import { StudentsService } from '../students';
import { RoomsService } from '../rooms';
import { QuizzesService } from '../quiz';
import { BulkCreateIncidentsDto } from './dto/bulk-create-incidents.dto';
import { CreateIncidentDto } from './dto/create-incident.dto';
import { UpdateIncidentStatusDto } from './dto/update-incident-status.dto';

export interface ListIncidentsParams {
  cursor?: string;
  limit?: number;
  status?: IncidentStatus;
  severity?: IncidentSeverity;
  examSessionId?: string;
  /** Roll number, student name, room number or session name. */
  search?: string;
}

/** `Incident` plus resolved display labels for its FK ids — see `list()`'s own comment for why. */
export interface IncidentWithLabels extends Incident {
  examSessionName: string;
  roomLabel: string | null;
  studentLabel: string | null;
  quizTitle: string | null;
  /** Room number alone ("A-101"), for compact tables. */
  roomNumber: string | null;
  seatLabel: string | null;
  reportedByName: string | null;
}

/** Valid `(action, fromStatuses)` pairs — the exact graph from ARCHITECTURE.md §AD-2 #6: `OPEN -> UNDER_REVIEW -> {RESOLVED, DISMISSED, ESCALATED}`; `ESCALATED -> UNDER_REVIEW` (re-review). RESOLVED/DISMISSED are terminal — no action moves out of them ("no reopen path exists by design", EC-031). */
const VALID_FROM_STATUSES: Record<IncidentAction, IncidentStatus[]> = {
  [IncidentAction.CREATE]: [], // not a client-invokable action — see UpdateIncidentStatusDto's own comment
  [IncidentAction.INVESTIGATE]: [IncidentStatus.OPEN, IncidentStatus.ESCALATED],
  [IncidentAction.ESCALATE]: [IncidentStatus.UNDER_REVIEW],
  [IncidentAction.RESOLVE]: [IncidentStatus.UNDER_REVIEW],
  [IncidentAction.DISMISS]: [IncidentStatus.UNDER_REVIEW],
};

const ACTION_TARGET_STATUS: Record<IncidentAction, IncidentStatus | null> = {
  [IncidentAction.CREATE]: IncidentStatus.OPEN,
  [IncidentAction.INVESTIGATE]: IncidentStatus.UNDER_REVIEW,
  [IncidentAction.ESCALATE]: IncidentStatus.ESCALATED,
  [IncidentAction.RESOLVE]: IncidentStatus.RESOLVED,
  [IncidentAction.DISMISS]: IncidentStatus.DISMISSED,
};

const INCIDENT_TYPE_LABELS: Record<string, string> = {
  CHEATING_SUSPICION: 'Suspected cheating',
  UNAUTHORIZED_MATERIAL: 'Unauthorized material',
  MISCONDUCT: 'Misconduct',
  MISSING: 'Student missing',
  LATE: 'Late arrival',
  MEDICAL: 'Medical issue',
  SEATING: 'Seating issue',
  TECHNICAL: 'Technical issue',
  ROOM: 'Room issue',
  IDENTITY: 'Identity verification',
  PAPER: 'Question paper issue',
  OTHER: 'Other',
};

const ACTION_TITLE: Record<IncidentAction, string> = {
  [IncidentAction.CREATE]: 'New incident reported',
  [IncidentAction.INVESTIGATE]: 'Incident under review',
  [IncidentAction.ESCALATE]: 'Incident escalated',
  [IncidentAction.RESOLVE]: 'Incident resolved',
  [IncidentAction.DISMISS]: 'Incident dismissed',
};

/** Past-tense wording for the status-change notification message — `${action.toLowerCase()}d` breaks for DISMISS ("dismissd"), so spelled out explicitly instead. */
const ACTION_PAST_TENSE: Record<IncidentAction, string> = {
  [IncidentAction.CREATE]: 'reported',
  [IncidentAction.INVESTIGATE]: 'moved to Under Review',
  [IncidentAction.ESCALATE]: 'escalated',
  [IncidentAction.RESOLVE]: 'resolved',
  [IncidentAction.DISMISS]: 'dismissed',
};

/**
 * Owns `incidents` + `incident_history` (ARCHITECTURE.md §Z/§AA/§AD-2 #6,
 * IMPLEMENTATION_PLAN.md Phase 18: "incident CRUD, workflow, severity,
 * escalation").
 *
 * BR-037 authorization (create): the acting faculty must hold an
 * `exam_invigilators` row for the incident's `exam_session_id` — and, if
 * the incident names a specific room (directly via `room_id`, or
 * implicitly via `seat_id`), for THAT room specifically. Mirrors
 * `AttendanceService`'s own invigilator-of-record check (Phase 17,
 * `requireInvigilatorOfRecord`), applied here to the more general
 * "assigned to the relevant session/room" wording BR-037 uses.
 *
 * BR-041/ADR-007 (DEC-009): nothing in this class ever returns incident
 * data to a STUDENT actor — `list`/`getHistory` are ADMIN/FACULTY-only by
 * construction (role-gated at the controller AND scoped here), and no
 * student-facing read path exists anywhere in this phase. `disclose()`
 * only flips `disclosed_at`/`disclosed_by_admin_id` for a future phase to
 * consult — it never notifies the student and is never called by any
 * other code path in this class (ships inert, per that ADR).
 */
// Joined purely for human-readable labels — the detail panel used to render raw examSessionId/roomId/studentId/quizId
// UUIDs directly, which told an admin/faculty nothing actionable.
const LABEL_JOINS = {
  examSession: { select: { name: true } },
  room: { select: { building: true, roomNumber: true } },
  student: { select: { name: true, rollNumber: true } },
  quiz: { select: { title: true } },
  seat: { select: { seatLabel: true } },
  reportedByFaculty: { select: { name: true } },
} satisfies Prisma.IncidentInclude;

function withLabels(row: Prisma.IncidentGetPayload<{ include: typeof LABEL_JOINS }>): IncidentWithLabels {
  const { examSession, room, student, quiz, seat, reportedByFaculty, ...incident } = row;
  return {
    ...incident,
    examSessionName: examSession.name,
    roomLabel: room ? `${room.building} · Room ${room.roomNumber}` : null,
    studentLabel: student ? `${student.name} (${student.rollNumber})` : null,
    quizTitle: quiz?.title ?? null,
    roomNumber: room?.roomNumber ?? null,
    seatLabel: seat?.seatLabel ?? null,
    reportedByName: reportedByFaculty?.name ?? null,
  };
}

@Injectable()
export class IncidentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditHook: AuditHookService,
    private readonly notificationsOutbox: NotificationsOutboxService,
    private readonly examSessionsService: ExamSessionsService,
    private readonly facultyService: FacultyService,
    private readonly studentsService: StudentsService,
    private readonly roomsService: RoomsService,
    private readonly quizzesService: QuizzesService,
  ) {}

  /**
   * `POST /incidents` (FACULTY). EC-029: NOT gated by exam session status
   * (unlike attendance's BR-032) — a session need only EXIST, it may be
   * DRAFT, COMPLETED, or even CANCELLED (historical incidents can be
   * filed retroactively; nothing in BUSINESS_RULES.md or EDGE_CASES.md
   * blocks this the way BR-036 blocks attendance on a cancelled session).
   */
  async create(dto: CreateIncidentDto, actor: AuthenticatedUser): Promise<Incident> {
    await this.examSessionsService.findById(dto.exam_session_id); // 404 if the session doesn't exist; EC-029 — no status check beyond existence

    const actingFaculty = await this.facultyService.findByUserId(actor.id);
    if (!actingFaculty) {
      throw new ForbiddenException('Only an assigned Faculty/Invigilator may file an incident (BR-037).');
    }

    await this.validateForCreate(dto, actingFaculty.id);
    return this.prisma.$transaction((tx) => this.writeIncident(tx, dto, actingFaculty.id, actor));
  }

  /**
   * `POST /incidents/bulk` (FACULTY) — one report filed for several students at once (e.g. a group caught sharing
   * answers). ALL OR NOTHING: every student is checked first, then every incident is written in one transaction, so a
   * failure never leaves some students reported and others not (pressing Submit again can't create duplicates).
   */
  async createMany(dto: BulkCreateIncidentsDto, actor: AuthenticatedUser): Promise<Incident[]> {
    await this.examSessionsService.findById(dto.exam_session_id);
    const actingFaculty = await this.facultyService.findByUserId(actor.id);
    if (!actingFaculty) {
      throw new ForbiddenException('Only an assigned Faculty/Invigilator may file an incident (BR-037).');
    }
    const studentIds = dto.students.map((s) => s.student_id);
    if (new Set(studentIds).size !== studentIds.length) {
      throw new UnprocessableEntityException('The same student is listed twice.');
    }

    const items: CreateIncidentDto[] = dto.students.map((s) => ({
      exam_session_id: dto.exam_session_id,
      incident_type: dto.incident_type,
      severity: dto.severity,
      description: dto.description,
      evidence_metadata: dto.evidence_metadata,
      student_id: s.student_id,
      quiz_id: s.quiz_id,
      seat_id: s.seat_id,
      room_id: s.room_id,
    }));
    for (const item of items) {
      try {
        await this.validateForCreate(item, actingFaculty.id);
      } catch (err) {
        throw await this.forStudent(err, item.student_id!);
      }
    }

    return this.prisma.$transaction(
      async (tx) => {
        const created: Incident[] = [];
        for (const item of items) created.push(await this.writeIncident(tx, item, actingFaculty.id, actor));
        return created;
      },
      { maxWait: 10_000, timeout: 30_000 },
    );
  }

  /** The checks a new incident must pass before anything is written: linked rows exist, the seat is in the room, and the reporter invigilates that session/room (BR-037). */
  private async validateForCreate(dto: CreateIncidentDto, facultyId: string): Promise<void> {
    if (dto.quiz_id) {
      await this.quizzesService.findById(dto.quiz_id);
    }
    if (dto.student_id) {
      await this.studentsService.findById(dto.student_id);
    }
    if (dto.room_id) {
      await this.roomsService.findById(dto.room_id);
    }
    let seat: { id: string; roomId: string } | null = null;
    if (dto.seat_id) {
      seat = await this.prisma.roomSeat.findUnique({ where: { id: dto.seat_id }, select: { id: true, roomId: true } });
      if (!seat) {
        throw new NotFoundException('Seat not found.');
      }
      if (dto.room_id && seat.roomId !== dto.room_id) {
        throw new UnprocessableEntityException('seat_id does not belong to the given room_id.');
      }
    }

    const effectiveRoomId = dto.room_id ?? seat?.roomId;
    await this.requireInvigilatorOfRecord(dto.exam_session_id, effectiveRoomId, facultyId);
  }

  /** Writes one incident with its history row, admin notification (BR-038) and audit entry, inside the caller's transaction. */
  private async writeIncident(tx: Prisma.TransactionClient, dto: CreateIncidentDto, facultyId: string, actor: AuthenticatedUser): Promise<Incident> {
    const incident = await tx.incident.create({
      data: {
        examSessionId: dto.exam_session_id,
        quizId: dto.quiz_id ?? null,
        studentId: dto.student_id ?? null,
        roomId: dto.room_id ?? null,
        seatId: dto.seat_id ?? null,
        reportedByFacultyId: facultyId,
        incidentType: dto.incident_type,
        severity: dto.severity,
        description: dto.description,
        evidenceMetadata: (dto.evidence_metadata as Prisma.InputJsonValue) ?? Prisma.JsonNull,
      },
    });

    await tx.incidentHistory.create({
      data: {
        incidentId: incident.id,
        actorId: actor.id,
        action: IncidentAction.CREATE,
        oldStatus: null,
        newStatus: IncidentStatus.OPEN,
        notes: null,
      },
    });

    // BR-038: every newly-reported incident notifies admins immediately,
    // in the SAME transaction as the write (BR-042 outbox discipline) —
    // CRITICAL severity gets a distinct title (still queued into the same
    // critical lane INCIDENT_STATUS_UPDATED already routes to,
    // `common/queue/queue.constants.ts`), so admins are never left waiting
    // on the triage board to happen to refetch.
    await this.notifyAdmins(tx, incident, {
      title: dto.severity === IncidentSeverity.CRITICAL ? 'Critical incident reported' : ACTION_TITLE[IncidentAction.CREATE],
      action: IncidentAction.CREATE,
    });

    await this.auditHook.record(
      {
        actor,
        action: 'CREATE',
        entityType: 'Incident',
        entityId: incident.id,
        newValue: incident,
      },
      tx,
    );

    return incident;
  }

  /** Puts the student's roll number in front of an error's message, keeping its HTTP status. */
  private async forStudent(err: unknown, studentId: string): Promise<unknown> {
    if (!(err instanceof HttpException)) return err;
    const student = await this.prisma.student.findUnique({ where: { id: studentId }, select: { rollNumber: true } }).catch(() => null);
    const response = err.getResponse();
    const body = typeof response === 'string' ? { message: response } : (response as Record<string, unknown>);
    const message = Array.isArray(body.message) ? body.message.join(' ') : String(body.message ?? err.message);
    return new HttpException({ ...body, message: `Student ${student?.rollNumber ?? studentId}: ${message} Nothing was reported.` }, err.getStatus());
  }

  /**
   * `PATCH /incidents/{id}/status` (ADMIN). BR-039: every transition
   * writes an `incident_history` row; `incidents.status` is a cache, not
   * the source of truth. Invalid transitions (e.g. RESOLVED -> anything)
   * 409, never silently accepted or auto-corrected — "no reopen path
   * exists by design" (EC-031).
   */
  async updateStatus(id: string, dto: UpdateIncidentStatusDto, actor: AuthenticatedUser): Promise<Incident> {
    const existing = await this.findById(id);

    const validFrom = VALID_FROM_STATUSES[dto.action];
    if (!validFrom.includes(existing.status)) {
      throw new ConflictException(`Incident is in status "${existing.status}" — action "${dto.action}" is not a valid transition from there.`);
    }

    const requiresResolution = dto.action === IncidentAction.RESOLVE || dto.action === IncidentAction.DISMISS;
    if (requiresResolution && !dto.resolution) {
      throw new UnprocessableEntityException(`A "resolution" is required for the ${dto.action} action (BR-039/API_CONTRACT.md).`);
    }

    const newStatus = ACTION_TARGET_STATUS[dto.action] as IncidentStatus;

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.incident.update({
        where: { id },
        data: {
          status: newStatus,
          ...(requiresResolution ? { resolution: dto.resolution, resolvedByAdminId: actor.id, resolvedAt: new Date() } : {}),
        },
      });

      await tx.incidentHistory.create({
        data: {
          incidentId: id,
          actorId: actor.id,
          action: dto.action,
          oldStatus: existing.status,
          newStatus,
          notes: dto.notes ?? null,
        },
      });

      // Every status transition notifies admins — not just ESCALATE
      // (ARCHITECTURE.md §AA/§Z's escalation rule + EC-030 originally only
      // required that one), so other admins stay in sync when one of them
      // investigates/resolves/dismisses an incident too, not only when it
      // gets worse.
      await this.notifyAdmins(tx, row, { title: ACTION_TITLE[dto.action], action: dto.action });

      await this.auditHook.record(
        {
          actor,
          action: 'UPDATE',
          entityType: 'Incident',
          entityId: id,
          oldValue: { status: existing.status },
          newValue: { status: row.status },
          reason: dto.resolution ?? dto.notes,
        },
        tx,
      );

      return row;
    });

    return updated;
  }

  /**
   * `GET /incidents` — ADMIN (all), FACULTY (own reported only). STUDENT
   * has no access at all (no `@Roles` combination that includes STUDENT
   * is ever wired to this method's controller route — BR-041).
   */
  async list(actor: AuthenticatedUser, params: ListIncidentsParams): Promise<PaginatedResult<IncidentWithLabels>> {
    const isAdmin = actor.roles.includes(ROLE.ADMIN);
    let reportedByFacultyId: string | undefined;
    if (!isAdmin) {
      const actingFaculty = await this.facultyService.findByUserId(actor.id);
      // No faculty account -> no reported incidents; matches
      // `AttendanceService.listForSession`'s "empty page, not an error"
      // posture for a relationship-scoped list with nothing to show.
      reportedByFacultyId = actingFaculty?.id ?? '00000000-0000-0000-0000-000000000000';
    }

    const limit = resolveLimit(params.limit);
    const rows = await this.prisma.incident.findMany({
      where: {
        ...(reportedByFacultyId ? { reportedByFacultyId } : {}),
        ...(params.status ? { status: params.status } : {}),
        ...(params.severity ? { severity: params.severity } : {}),
        ...(params.examSessionId ? { examSessionId: params.examSessionId } : {}),
        ...(params.search
          ? {
            OR: [
              { student: { rollNumber: { contains: params.search, mode: 'insensitive' as const } } },
              { student: { name: { contains: params.search, mode: 'insensitive' as const } } },
              { room: { roomNumber: { contains: params.search, mode: 'insensitive' as const } } },
              { examSession: { name: { contains: params.search, mode: 'insensitive' as const } } },
            ],
          }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      include: LABEL_JOINS,
      ...cursorFindManyArgs(params.cursor, limit),
    });
    return toPaginatedResult(rows.map(withLabels), limit);
  }

  /** `GET /incidents/{id}` (ADMIN) — one incident with the same display labels as the list, for `?open=` deep links. */
  async getWithLabels(id: string): Promise<IncidentWithLabels> {
    const row = await this.prisma.incident.findUnique({ where: { id }, include: LABEL_JOINS });
    if (!row) throw new NotFoundException();
    return withLabels(row);
  }

  /** `GET /incidents/counts` (ADMIN) — totals for the triage chips: per status, open critical, and resolved in the last 7 days. */
  async counts(): Promise<{ byStatus: Record<IncidentStatus, number>; openCritical: number; resolvedThisWeek: number }> {
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [groups, openCritical, resolvedThisWeek] = await Promise.all([
      this.prisma.incident.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.incident.count({ where: { severity: 'CRITICAL', status: { in: ['OPEN', 'UNDER_REVIEW', 'ESCALATED'] } } }),
      this.prisma.incident.count({ where: { status: 'RESOLVED', resolvedAt: { gte: weekAgo } } }),
    ]);
    const byStatus = { OPEN: 0, UNDER_REVIEW: 0, ESCALATED: 0, RESOLVED: 0, DISMISSED: 0 } as Record<IncidentStatus, number>;
    for (const g of groups) byStatus[g.status] = g._count._all;
    return { byStatus, openCritical, resolvedThisWeek };
  }

  /**
   * `GET /incidents/{id}/history` — ADMIN, or the FACULTY who reported the incident (so "My Reported Incidents" can
   * show its status timeline). Any other faculty gets a 404, same as a missing incident, so ids are not confirmed.
   */
  async getHistory(id: string, actor?: AuthenticatedUser): Promise<IncidentHistory[]> {
    const incident = await this.findById(id);
    if (actor && !actor.roles.includes(ROLE.ADMIN)) {
      const actingFaculty = await this.facultyService.findByUserId(actor.id);
      if (!actingFaculty || actingFaculty.id !== incident.reportedByFacultyId) {
        throw new NotFoundException();
      }
    }
    return this.prisma.incidentHistory.findMany({
      where: { incidentId: id },
      orderBy: { createdAt: 'asc' },
    });
  }

  /**
   * `POST /incidents/{id}/disclose` (ADMIN only) — ADR-007's explicit,
   * per-incident, admin-triggered disclosure capability (DEC-009). Ships
   * INERT per that ADR: this is the only place `disclosed_at`/
   * `disclosed_by_admin_id` are ever set, nothing calls this
   * automatically, and it never queues a notification — DEC-009 (whether
   * this capability should ever actually be exercised, by whom, and
   * under what trigger) remains an OPEN policy question the codebase
   * must not silently decide. Idempotent: re-disclosing an
   * already-disclosed incident is a no-op success, not an error.
   */
  async disclose(id: string, actor: AuthenticatedUser): Promise<Incident> {
    const existing = await this.findById(id);
    if (existing.disclosedAt) {
      return existing;
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.incident.update({
        where: { id },
        data: { disclosedAt: new Date(), disclosedByAdminId: actor.id },
      });

      await this.auditHook.record(
        {
          actor,
          action: 'UPDATE',
          entityType: 'Incident',
          entityId: id,
          oldValue: { disclosedAt: null },
          newValue: { disclosedAt: row.disclosedAt },
        },
        tx,
      );

      return row;
    });

    return updated;
  }

  async findById(id: string): Promise<Incident> {
    const incident = await this.prisma.incident.findUnique({ where: { id } });
    if (!incident) {
      throw new NotFoundException();
    }
    return incident;
  }

  /**
   * BR-037: the acting faculty must be an invigilator for `examSessionId`
   * — and, if `roomId` is known (explicit or derived from `seat_id`),
   * specifically for that room. 403, not 404 — a real authorization
   * failure on an authenticated, correctly-roled FACULTY, same posture as
   * `AttendanceService.requireInvigilatorOfRecord`.
   */
  private async requireInvigilatorOfRecord(examSessionId: string, roomId: string | undefined, facultyId: string): Promise<void> {
    const invigilatorRow = await this.prisma.examInvigilator.findFirst({
      where: { examSessionId, facultyId, ...(roomId ? { roomId } : {}) },
      select: { facultyId: true },
    });
    if (!invigilatorRow) {
      throw new ForbiddenException('Only an assigned Faculty/Invigilator for this session/room may file an incident (BR-037).');
    }
  }

  /**
   * Fans out an immediate, critical-lane notification to every ADMIN user (BR-038).
   * The message is a complete sentence naming the incident type, severity (on
   * creation) and the exam — not a raw enum — so it reads clearly on its own.
   */
  private async notifyAdmins(tx: Prisma.TransactionClient, incident: Incident, event: { title: string; action: IncidentAction }): Promise<void> {
    const admins = await tx.user.findMany({
      where: { roles: { some: { role: { name: ROLE.ADMIN } } } },
      select: { id: true },
    });
    if (admins.length === 0) return;

    const session = await tx.examSession.findUnique({
      where: { id: incident.examSessionId },
      select: { name: true },
    });
    const typeLabel = INCIDENT_TYPE_LABELS[incident.incidentType] ?? incident.incidentType;
    const where = session?.name ? ` “${session.name}”` : ' an exam';
    const message =
      event.action === IncidentAction.CREATE
        ? `${typeLabel} (${incident.severity.toLowerCase()} severity) was reported during${where}.`
        : `${typeLabel} incident for${where} was ${ACTION_PAST_TENSE[event.action]}.`;

    for (const admin of admins) {
      await this.notificationsOutbox.queue(tx, {
        recipientType: NotificationRecipientType.ADMIN,
        recipientId: admin.id,
        eventType: NotificationEventType.INCIDENT_STATUS_UPDATED,
        entityId: incident.id,
        entityVersion: incident.status,
        payload: {
          incident_id: incident.id,
          exam_session_id: incident.examSessionId,
          incident_type: incident.incidentType,
          session_name: session?.name ?? null,
          severity: incident.severity,
          status: incident.status,
          title: event.title,
          message,
        },
      });
    }
  }
}
