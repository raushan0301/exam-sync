import { Injectable } from '@nestjs/common';
import { AttendanceStatus, IncidentSeverity, IncidentStatus, IncidentType, InvigilatorRole, Prisma, SeatingPlanStatus } from '@exam-sync/db';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthenticatedUser, ROLE } from '../../common/auth/auth.types';
import { FacultyService } from '../faculty';
import { ExamSessionsAccessRepository } from './exam-sessions-access.repository';

const FEED_LIMIT = 20;
const OPEN_STATUSES: IncidentStatus[] = ['OPEN', 'UNDER_REVIEW', 'ESCALATED'];
const SEVERITY_RANK: Record<IncidentSeverity, number> = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 };
const NO_FACULTY = '00000000-0000-0000-0000-000000000000';

export interface AttendanceCounts {
  /** Students with a seat in the room's finalized plan. */
  seated: number;
  present: number;
  absent: number;
  late: number;
  /** Excused, medical and other. */
  other: number;
  /** Seated students with no attendance record yet. */
  unmarked: number;
}

export interface LiveRoom extends AttendanceCounts {
  roomId: string;
  roomNumber: string;
  building: string;
  floor: number;
  invigilators: { name: string; role: InvigilatorRole }[];
  /** FACULTY: whether they invigilate this room (only then can they open it to mark attendance). ADMIN: always false. */
  mine: boolean;
  incidents: { total: number; open: number; highestOpenSeverity: IncidentSeverity | null };
}

export interface LiveIncident {
  id: string;
  type: IncidentType;
  severity: IncidentSeverity;
  status: IncidentStatus;
  studentLabel: string | null;
  roomNumber: string | null;
  seatLabel: string | null;
  reportedBy: string;
  createdAt: Date;
}

export interface ExamSessionLive {
  totals: AttendanceCounts;
  /** Every status change of the session, oldest first (from the audit log): who moved it to which status, and when. */
  lifecycle: { status: string; at: Date; actorName: string }[];
  /** Every incident visible to the caller (same scoping as `incidents`), not only the newest 20. */
  incidentTotals: { total: number; open: number; bySeverity: Record<IncidentSeverity, number> };
  rooms: LiveRoom[];
  /** Newest first. ADMIN: every incident of the session; FACULTY: only the ones they reported (same rule as GET /incidents). */
  incidents: LiveIncident[];
}

const emptyCounts = (): AttendanceCounts => ({ seated: 0, present: 0, absent: 0, late: 0, other: 0, unmarked: 0 });

/**
 * `GET /exam-sessions/{id}/live` — what the exam-day monitor needs in one request: per room, how many seated students
 * are present / absent / late / unmarked, who invigilates it, and its incident count; plus the newest incidents.
 * Same scoping as `GET /exam-sessions/{id}`. Attendance is returned as counts only — never student names — so a
 * session owner sees every room's progress without getting the per-student list of rooms they don't invigilate.
 */
@Injectable()
export class ExamSessionLiveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessRepository: ExamSessionsAccessRepository,
    private readonly facultyService: FacultyService,
  ) {}

  async getLive(id: string, actor: AuthenticatedUser): Promise<ExamSessionLive> {
    await this.accessRepository.findScoped(id, actor);
    const isAdmin = actor.roles.includes(ROLE.ADMIN);
    const facultyId = isAdmin ? undefined : (await this.facultyService.findByUserId(actor.id))?.id;
    const incidentWhere: Prisma.IncidentWhereInput = isAdmin
      ? { examSessionId: id }
      : { examSessionId: id, reportedByFacultyId: facultyId ?? NO_FACULTY };

    const [rooms, plans, invigilators, attendance, incidentRows, feed, statusRows] = await Promise.all([
      this.prisma.examSessionRoom.findMany({
        where: { examSessionId: id },
        select: { roomId: true, room: { select: { roomNumber: true, building: true, floor: true } } },
      }),
      this.prisma.seatingPlan.findMany({
        where: { examSessionId: id, status: SeatingPlanStatus.FINALIZED },
        select: { roomId: true, _count: { select: { assignments: true } } },
      }),
      this.prisma.examInvigilator.findMany({
        where: { examSessionId: id },
        select: { roomId: true, role: true, facultyId: true, faculty: { select: { name: true } } },
        orderBy: { assignedAt: 'asc' },
      }),
      this.prisma.attendance.findMany({
        where: { quizStudentAssignment: { examSessionId: id } },
        select: { status: true, seat: { select: { roomId: true } } },
      }),
      this.prisma.incident.findMany({
        where: incidentWhere,
        select: { roomId: true, status: true, severity: true },
      }),
      this.prisma.incident.findMany({
        where: incidentWhere,
        orderBy: { createdAt: 'desc' },
        take: FEED_LIMIT,
        select: {
          id: true,
          incidentType: true,
          severity: true,
          status: true,
          createdAt: true,
          student: { select: { rollNumber: true } },
          room: { select: { roomNumber: true } },
          seat: { select: { seatLabel: true } },
          reportedByFaculty: { select: { name: true } },
        },
      }),
      this.prisma.auditLog.findMany({
        // A session has a few dozen audit rows at most; the ones without a status are skipped below.
        where: { entityType: 'ExamSession', entityId: id },
        orderBy: { createdAt: 'asc' },
        take: 200,
        select: {
          createdAt: true,
          newValue: true,
          actor: { select: { faculty: { select: { name: true } }, roles: { select: { role: { select: { name: true } } } } } },
        },
      }),
    ]);

    const countsByRoom = new Map<string, AttendanceCounts>(rooms.map((r) => [r.roomId, emptyCounts()]));
    for (const plan of plans) {
      const c = countsByRoom.get(plan.roomId);
      if (c) c.seated += plan._count.assignments;
    }
    for (const row of attendance) {
      const c = countsByRoom.get(row.seat.roomId);
      if (!c) continue;
      if (row.status === AttendanceStatus.PRESENT) c.present++;
      else if (row.status === AttendanceStatus.ABSENT) c.absent++;
      else if (row.status === AttendanceStatus.LATE) c.late++;
      else c.other++;
    }

    const totals = emptyCounts();
    const liveRooms: LiveRoom[] = rooms.map(({ roomId, room }) => {
      const c = countsByRoom.get(roomId)!;
      c.unmarked = Math.max(0, c.seated - c.present - c.absent - c.late - c.other);
      for (const key of Object.keys(totals) as (keyof AttendanceCounts)[]) totals[key] += c[key];
      const duty = invigilators.filter((i) => i.roomId === roomId);
      const roomIncidents = incidentRows.filter((i) => i.roomId === roomId);
      const open = roomIncidents.filter((i) => OPEN_STATUSES.includes(i.status));
      const highest = open.reduce<IncidentSeverity | null>(
        (h, i) => (h === null || SEVERITY_RANK[i.severity] > SEVERITY_RANK[h] ? i.severity : h),
        null,
      );
      return {
        roomId,
        roomNumber: room.roomNumber,
        building: room.building,
        floor: room.floor,
        ...c,
        // Lead first, then in the order they were assigned.
        invigilators: [...duty]
          .sort((a, b) => Number(b.role === 'LEAD_INVIGILATOR') - Number(a.role === 'LEAD_INVIGILATOR'))
          .map((i) => ({ name: i.faculty.name, role: i.role })),
        mine: !!facultyId && duty.some((i) => i.facultyId === facultyId),
        incidents: { total: roomIncidents.length, open: open.length, highestOpenSeverity: highest },
      };
    });

    const bySeverity: Record<IncidentSeverity, number> = { LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0 };
    for (const i of incidentRows) bySeverity[i.severity]++;

    // Only the rows where the status actually changed (reschedules and quiz edits also carry a status).
    const lifecycle: ExamSessionLive['lifecycle'] = [];
    for (const row of statusRows) {
      const value = row.newValue && typeof row.newValue === 'object' && !Array.isArray(row.newValue) ? row.newValue.status : undefined;
      if (typeof value !== 'string' || lifecycle[lifecycle.length - 1]?.status === value) continue;
      const isAdminActor = row.actor.roles.some((r) => r.role.name === ROLE.ADMIN);
      lifecycle.push({ status: value, at: row.createdAt, actorName: row.actor.faculty?.name ?? (isAdminActor ? 'Admin' : 'System') });
    }

    return {
      totals,
      lifecycle,
      incidentTotals: {
        total: incidentRows.length,
        open: incidentRows.filter((i) => OPEN_STATUSES.includes(i.status)).length,
        bySeverity,
      },
      rooms: liveRooms,
      incidents: feed.map((i) => ({
        id: i.id,
        type: i.incidentType,
        severity: i.severity,
        status: i.status,
        studentLabel: i.student?.rollNumber ?? null,
        roomNumber: i.room?.roomNumber ?? null,
        seatLabel: i.seat?.seatLabel ?? null,
        reportedBy: i.reportedByFaculty.name,
        createdAt: i.createdAt,
      })),
    };
  }
}
