import { seatNameFromLabel } from '../../common/seat-name';
import { Injectable } from '@nestjs/common';
import { AuditAction, AuditLog } from '@exam-sync/db';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  cursorFindManyArgs,
  PaginatedResult,
  resolveLimit,
  toPaginatedResult,
} from '../../common/pagination/paginate';

/** An AuditLog row with the acting user's email joined in — display-only,
 * doesn't change what's stored (the raw actorId remains the source of
 * truth); resolves the "who is this UUID" readability gap in the admin UI. */
export type AuditLogWithActor = AuditLog & {
  actorEmail: string;
  /** The actor's role names (ADMIN / FACULTY / STUDENT) — display only. */
  actorRoles: string[];
  /** A readable name for the changed record ("OS Quiz 2", "A-101", "CS301") when its type is one we can resolve. */
  entityLabel: string | null;
};

export interface ListAuditLogsParams {
  cursor?: string;
  limit?: number;
  entityType?: string;
  entityId?: string;
  actorId?: string;
  dateFrom?: string;
  dateTo?: string;
  action?: AuditAction;
  /** Part of the actor's email (case-insensitive). */
  actorEmail?: string;
  requestId?: string;
}

/**
 * `GET /audit-logs` (API_CONTRACT.md "Audit" — ADMIN only, filters
 * `entity_type, entity_id, actor_id, date_range`, paginated, read-only).
 * BR-047 (Admin-only access) is enforced at the controller via
 * `@Roles(ROLE.ADMIN)`, not here — this service has no authorization
 * logic of its own (there is no per-row scoping question for audit logs
 * the way there is for e.g. a student's own attendance; an Admin who can
 * reach this endpoint at all can see every row, so `ScopedRepository`'s
 * resource-level IDOR pattern does not apply here).
 *
 * Cursor-paginated per API_CONTRACT.md's mandatory-pagination rule for
 * any table that can exceed ~10K rows — `audit_logs` is explicitly named
 * as one such table.
 */
@Injectable()
export class AuditLogsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(params: ListAuditLogsParams): Promise<PaginatedResult<AuditLogWithActor>> {
    const limit = resolveLimit(params.limit);

    const where: Record<string, unknown> = {};
    if (params.entityType) where.entityType = params.entityType;
    if (params.entityId) where.entityId = params.entityId;
    if (params.actorId) where.actorId = params.actorId;
    if (params.action) where.action = params.action;
    if (params.requestId) where.requestId = params.requestId;
    if (params.actorEmail) where.actor = { email: { contains: params.actorEmail, mode: 'insensitive' } };
    if (params.dateFrom || params.dateTo) {
      where.createdAt = {
        ...(params.dateFrom ? { gte: new Date(params.dateFrom) } : {}),
        ...(params.dateTo ? { lte: new Date(params.dateTo) } : {}),
      };
    }

    const rows = await this.prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: { actor: { select: { email: true, roles: { select: { role: { select: { name: true } } } } } } },
      ...cursorFindManyArgs(params.cursor, limit),
    });

    const labels = await this.entityLabels(rows);
    const flattened = rows.map(({ actor, ...row }) => ({
      ...row,
      actorEmail: actor.email,
      actorRoles: (actor.roles ?? []).map((r) => r.role.name),
      entityLabel: labels.get(`${row.entityType}:${row.entityId}`) ?? null,
    }));

    return toPaginatedResult(flattened, limit);
  }

  /** One query per entity type on the page (never per row) to turn ids into names an admin recognises. */
  private async entityLabels(rows: { entityType: string; entityId: string }[]): Promise<Map<string, string>> {
    const idsOf = (type: string) => [...new Set(rows.filter((r) => r.entityType === type).map((r) => r.entityId))];
    const out = new Map<string, string>();
    const put = (type: string, items: { id: string; label: string }[]) => items.forEach((i) => out.set(`${type}:${i.id}`, i.label));
    const p = this.prisma;
    const jobs: Promise<void>[] = [];
    const add = (type: string, load: (ids: string[]) => Promise<{ id: string; label: string }[]>) => {
      const ids = idsOf(type);
      if (ids.length) jobs.push(load(ids).then((items) => put(type, items)));
    };
    add('Quiz', async (ids) => (await p.quiz.findMany({ where: { id: { in: ids } }, select: { id: true, title: true } })).map((x) => ({ id: x.id, label: x.title })));
    add('Room', async (ids) => (await p.room.findMany({ where: { id: { in: ids } }, select: { id: true, roomNumber: true } })).map((x) => ({ id: x.id, label: x.roomNumber })));
    add('ExamSession', async (ids) => (await p.examSession.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((x) => ({ id: x.id, label: x.name })));
    add('Student', async (ids) =>
      (await p.student.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, rollNumber: true } })).map((x) => ({ id: x.id, label: `${x.rollNumber} · ${x.name}` })),
    );
    add('Faculty', async (ids) => (await p.faculty.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((x) => ({ id: x.id, label: x.name })));
    add('CalendarEntry', async (ids) => (await p.calendarEntry.findMany({ where: { id: { in: ids } }, select: { id: true, title: true } })).map((x) => ({ id: x.id, label: x.title })));
    add('Department', async (ids) => (await p.department.findMany({ where: { id: { in: ids } }, select: { id: true, code: true } })).map((x) => ({ id: x.id, label: x.code })));
    add('Program', async (ids) => (await p.program.findMany({ where: { id: { in: ids } }, select: { id: true, code: true } })).map((x) => ({ id: x.id, label: x.code })));
    add('Subject', async (ids) => (await p.subject.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, name: true } })).map((x) => ({ id: x.id, label: `${x.code} · ${x.name}` })));
    add('Batch', async (ids) =>
      (await p.batch.findMany({ where: { id: { in: ids } }, select: { id: true, year: true, subsection: true } })).map((x) => ({ id: x.id, label: `${x.year} · ${x.subsection}` })),
    );
    add('StudentSubjectEnrollment', async (ids) =>
      (
        await p.studentSubjectEnrollment.findMany({
          where: { id: { in: ids } },
          select: { id: true, academicYear: true, semester: true, subject: { select: { code: true } }, student: { select: { rollNumber: true } } },
        })
      ).map((x) => ({ id: x.id, label: `${x.student.rollNumber} · ${x.subject.code} · ${x.academicYear} Sem ${x.semester}` })),
    );
    const ids = (ids: string[]) => ({ where: { id: { in: ids } } });
    add('QuizStudentAssignment', async (x) =>
      (await p.quizStudentAssignment.findMany({ ...ids(x), select: { id: true, student: { select: { rollNumber: true } }, quiz: { select: { title: true } } } })).map((r) => ({
        id: r.id,
        label: `${r.student.rollNumber} · ${r.quiz.title}`,
      })),
    );
    add('Attendance', async (x) =>
      (
        await p.attendance.findMany({
          ...ids(x),
          select: { id: true, quizStudentAssignment: { select: { student: { select: { rollNumber: true } }, quiz: { select: { title: true } } } } },
        })
      ).map((r) => ({ id: r.id, label: `${r.quizStudentAssignment.student.rollNumber} · ${r.quizStudentAssignment.quiz.title}` })),
    );
    add('FacultySubjectBatchAssignment', async (x) =>
      (
        await p.facultySubjectBatchAssignment.findMany({
          ...ids(x),
          select: { id: true, academicYear: true, semester: true, faculty: { select: { name: true } }, subject: { select: { code: true } }, batch: { select: { subsection: true } } },
        })
      ).map((r) => ({ id: r.id, label: `${r.faculty.name} · ${r.subject.code} · ${r.batch.subsection} · ${r.academicYear} Sem ${r.semester}` })),
    );
    add('SeatingPlan', async (x) =>
      (await p.seatingPlan.findMany({ ...ids(x), select: { id: true, room: { select: { roomNumber: true } }, examSession: { select: { name: true } } } })).map((r) => ({
        id: r.id,
        label: `${r.examSession.name} · Room ${r.room.roomNumber}`,
      })),
    );
    add('ExamInvigilator', async (x) =>
      (
        await p.examInvigilator.findMany({ ...ids(x), select: { id: true, faculty: { select: { name: true } }, room: { select: { roomNumber: true } }, examSession: { select: { name: true } } } })
      ).map((r) => ({ id: r.id, label: `${r.faculty.name} · ${r.examSession.name} · Room ${r.room.roomNumber}` })),
    );
    add('Incident', async (x) =>
      (await p.incident.findMany({ ...ids(x), select: { id: true, incidentType: true, examSession: { select: { name: true } } } })).map((r) => ({
        id: r.id,
        label: `${r.incidentType.replace(/_/g, ' ').toLowerCase()} · ${r.examSession.name}`,
      })),
    );
    add('ExamSessionSuspensionRequest', async (x) =>
      (await p.examSessionSuspensionRequest.findMany({ ...ids(x), select: { id: true, examSession: { select: { name: true } }, requestedByFaculty: { select: { name: true } } } })).map(
        (r) => ({ id: r.id, label: `${r.examSession.name} · ${r.requestedByFaculty.name}` }),
      ),
    );
    add('ExamSessionRoomRequest', async (x) =>
      (await p.examSessionRoomRequest.findMany({ ...ids(x), select: { id: true, examSession: { select: { name: true } }, requestedByFaculty: { select: { name: true } } } })).map(
        (r) => ({ id: r.id, label: `${r.examSession.name} · ${r.requestedByFaculty.name}` }),
      ),
    );
    add('RoomShareRequest', async (x) =>
      (await p.roomShareRequest.findMany({ ...ids(x), select: { id: true, room: { select: { roomNumber: true } }, requesterQuiz: { select: { title: true } } } })).map((r) => ({
        id: r.id,
        label: `Room ${r.room.roomNumber} · ${r.requesterQuiz.title}`,
      })),
    );
    add('RoomSeat', async (x) =>
      (await p.roomSeat.findMany({ ...ids(x), select: { id: true, seatLabel: true, room: { select: { roomNumber: true } } } })).map((r) => ({
        id: r.id,
        label: `Room ${r.room.roomNumber} · ${seatNameFromLabel(r.seatLabel)}`,
      })),
    );
    add('RoomAvailability', async (x) =>
      (await p.roomAvailability.findMany({ ...ids(x), select: { id: true, reason: true, room: { select: { roomNumber: true } } } })).map((r) => ({
        id: r.id,
        label: `Room ${r.room.roomNumber} · ${r.reason}`,
      })),
    );
    await Promise.all(jobs);
    return out;
  }
}
