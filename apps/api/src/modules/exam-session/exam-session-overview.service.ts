import { Injectable } from '@nestjs/common';
import { Prisma, SeatingPlanStatus } from '@exam-sync/db';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthenticatedUser, ROLE } from '../../common/auth/auth.types';
import { FacultyService } from '../faculty';
import { ExamSessionsAccessRepository } from './exam-sessions-access.repository';

const ACTIVITY_LIMIT = 12;

const STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  ASSIGNING_STUDENTS: 'Assigning Students',
  ROOM_ALLOCATION: 'Room Allocation',
  SEATING_GENERATION: 'Seating Generation',
  READY_FOR_FINALIZATION: 'Ready for Finalization',
  FINALIZED: 'Finalized',
  NOTIFIED: 'Notified',
  IN_PROGRESS: 'In Progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

export interface SessionActivityEntry {
  id: string;
  actorName: string;
  summary: string;
  /** Rough colour hint for the timeline dot. */
  tone: 'primary' | 'success' | 'danger' | 'neutral';
  at: Date;
}

export interface ExamSessionOverview {
  roster: { total: number; detained: number };
  /** Latest non-superseded plan status per allocated room (null = no plan yet). */
  roomSeating: {
    roomId: string;
    status: SeatingPlanStatus | null;
    softConstraintScore: number | null;
  }[];
  invigilatedRoomIds: string[];
  /** ADMIN: every incident of the session. FACULTY: only the ones they reported (same rule as GET /incidents). */
  incidents: { total: number; open: number };
  activity: SessionActivityEntry[];
}

type JsonRecord = Record<string, unknown>;
const asRecord = (v: Prisma.JsonValue | null): JsonRecord | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as JsonRecord) : null);

/**
 * `GET /exam-sessions/{id}/overview` — the counts and recent activity the session "command centre" needs, in one
 * request instead of a paginated roster walk + per-room seating calls. Same scoping as `GET /exam-sessions/{id}`.
 * The activity feed is a projection of audit rows (who, what, when) — never their raw old/new values — and leaves out
 * incident and attendance rows, which carry student-level details faculty may not see.
 */
@Injectable()
export class ExamSessionOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessRepository: ExamSessionsAccessRepository,
    private readonly facultyService: FacultyService,
  ) {}

  async getOverview(id: string, actor: AuthenticatedUser): Promise<ExamSessionOverview> {
    await this.accessRepository.findScoped(id, actor);
    const isAdmin = actor.roles.includes(ROLE.ADMIN);
    const reporterId = isAdmin ? undefined : (await this.facultyService.findByUserId(actor.id))?.id;
    const incidentWhere: Prisma.IncidentWhereInput = isAdmin
      ? { examSessionId: id }
      : {
          examSessionId: id,
          reportedByFacultyId: reporterId ?? '00000000-0000-0000-0000-000000000000',
        };

    const [rosterTotal, detained, rooms, plans, invigilators, incidentTotal, incidentOpen, roomRequests, suspensions] = await Promise.all([
      this.prisma.quizStudentAssignment.count({
        where: { examSessionId: id, status: { not: 'CANCELLED' } },
      }),
      this.prisma.quizStudentAssignment.count({
        where: {
          examSessionId: id,
          status: { not: 'CANCELLED' },
          detainedAt: { not: null },
        },
      }),
      this.prisma.examSessionRoom.findMany({
        where: { examSessionId: id },
        select: {
          roomId: true,
          room: { select: { building: true, roomNumber: true } },
        },
      }),
      this.prisma.seatingPlan.findMany({
        where: { examSessionId: id },
        select: {
          id: true,
          roomId: true,
          status: true,
          softConstraintScore: true,
          generatedAt: true,
        },
        orderBy: { generatedAt: 'desc' },
      }),
      this.prisma.examInvigilator.findMany({
        where: { examSessionId: id },
        select: { roomId: true },
      }),
      this.prisma.incident.count({ where: incidentWhere }),
      this.prisma.incident.count({
        where: {
          ...incidentWhere,
          status: { in: ['OPEN', 'UNDER_REVIEW', 'ESCALATED'] },
        },
      }),
      this.prisma.examSessionRoomRequest.findMany({
        where: { examSessionId: id },
        select: { id: true },
      }),
      this.prisma.examSessionSuspensionRequest.findMany({
        where: { examSessionId: id },
        select: { id: true },
      }),
    ]);

    const roomLabel = new Map(
      rooms.map((r) => [r.roomId, /[a-z]/i.test(r.room.roomNumber) ? r.room.roomNumber : `${r.room.building} ${r.room.roomNumber}`]),
    );
    const planRoom = new Map(plans.map((p) => [p.id, p.roomId]));
    const roomSeating = rooms.map(({ roomId }) => {
      const plan = plans.find((p) => p.roomId === roomId && p.status !== SeatingPlanStatus.SUPERSEDED);
      return {
        roomId,
        status: plan?.status ?? null,
        softConstraintScore: plan?.softConstraintScore != null ? Number(plan.softConstraintScore) : null,
      };
    });

    const auditRows = await this.prisma.auditLog.findMany({
      where: {
        OR: [
          { entityType: 'ExamSession', entityId: id },
          {
            entityType: 'SeatingPlan',
            entityId: { in: plans.map((p) => p.id) },
          },
          {
            entityType: 'ExamSessionRoomRequest',
            entityId: { in: roomRequests.map((r) => r.id) },
          },
          {
            entityType: 'ExamSessionSuspensionRequest',
            entityId: { in: suspensions.map((s) => s.id) },
          },
          {
            entityType: 'ExamInvigilator',
            newValue: { path: ['examSessionId'], equals: id },
          },
          {
            entityType: 'ExamInvigilator',
            oldValue: { path: ['examSessionId'], equals: id },
          },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: ACTIVITY_LIMIT,
      select: {
        id: true,
        action: true,
        entityType: true,
        entityId: true,
        oldValue: true,
        newValue: true,
        createdAt: true,
        actor: {
          select: {
            faculty: { select: { name: true } },
            roles: { select: { role: { select: { name: true } } } },
          },
        },
      },
    });

    const activity = auditRows.map((row): SessionActivityEntry => {
      const isAdminActor = row.actor.roles.some((r) => r.role.name === ROLE.ADMIN);
      const actorName = row.actor.faculty?.name ?? (isAdminActor ? 'Admin' : 'System');
      const { summary, tone } = describe(row, roomLabel, planRoom);
      return { id: row.id, actorName, summary, tone, at: row.createdAt };
    });

    return {
      roster: { total: rosterTotal, detained },
      roomSeating,
      invigilatedRoomIds: [...new Set(invigilators.map((i) => i.roomId))],
      incidents: { total: incidentTotal, open: incidentOpen },
      activity,
    };
  }
}

function describe(
  row: {
    action: string;
    entityType: string;
    entityId: string;
    oldValue: Prisma.JsonValue | null;
    newValue: Prisma.JsonValue | null;
  },
  roomLabel: Map<string, string>,
  planRoom: Map<string, string>,
): { summary: string; tone: SessionActivityEntry['tone'] } {
  const oldV = asRecord(row.oldValue);
  const newV = asRecord(row.newValue);
  const room = (roomId: unknown) => (typeof roomId === 'string' ? roomLabel.get(roomId) : undefined);

  switch (row.entityType) {
    case 'ExamSession': {
      if (row.action === 'CREATE') return { summary: 'created the session', tone: 'neutral' };
      if (newV && Array.isArray(newV.added)) {
        const added = newV.added.length;
        const removed = Array.isArray(newV.removed) ? newV.removed.length : 0;
        const parts = [added && `attached ${added} quiz${added === 1 ? '' : 'zes'}`, removed && `detached ${removed}`].filter(Boolean);
        return {
          summary: parts.join(' and ') || 'updated the quizzes',
          tone: 'neutral',
        };
      }
      const from = oldV?.status;
      const to = newV?.status;
      if (to === 'CANCELLED') return { summary: 'cancelled the session', tone: 'danger' };
      if (
        oldV &&
        newV &&
        (oldV.sessionDate !== newV.sessionDate || oldV.startTime !== newV.startTime || oldV.endTime !== newV.endTime) &&
        from === to
      ) {
        return { summary: 'rescheduled the session', tone: 'neutral' };
      }
      if (typeof to === 'string' && to !== from) {
        return {
          summary: `moved the session to ${STATUS_LABELS[to] ?? to}`,
          tone: to === 'COMPLETED' ? 'success' : 'primary',
        };
      }
      return { summary: 'updated the session', tone: 'neutral' };
    }
    case 'SeatingPlan': {
      const where = room(newV?.roomId) ?? room(planRoom.get(row.entityId));
      const suffix = where ? ` for ${where}` : '';
      const status = newV?.status;
      if (status === 'FINALIZED') return { summary: `finalized seating${suffix}`, tone: 'success' };
      if (status === 'SUPERSEDED')
        return {
          summary: `replaced the seating plan${suffix}`,
          tone: 'neutral',
        };
      if (status === 'FAILED')
        return {
          summary: `tried to generate seating${suffix} — it failed validation`,
          tone: 'danger',
        };
      return { summary: `generated seating${suffix}`, tone: 'primary' };
    }
    case 'ExamInvigilator': {
      const where = room(newV?.roomId ?? oldV?.roomId);
      const suffix = where ? ` for ${where}` : '';
      if (row.action === 'CREATE') return { summary: `assigned an invigilator${suffix}`, tone: 'neutral' };
      if (!newV) return { summary: `removed an invigilator${suffix}`, tone: 'neutral' };
      return { summary: `updated an invigilator${suffix}`, tone: 'neutral' };
    }
    case 'ExamSessionRoomRequest': {
      if (row.action === 'CREATE') return { summary: 'requested more rooms', tone: 'primary' };
      if (newV?.status === 'APPROVED') return { summary: 'approved the room request', tone: 'success' };
      if (newV?.status === 'REJECTED') return { summary: 'sent back the room request', tone: 'danger' };
      return { summary: 'updated the room request', tone: 'neutral' };
    }
    case 'ExamSessionSuspensionRequest': {
      if (row.action === 'CREATE') return { summary: 'requested to suspend the session', tone: 'danger' };
      if (newV?.status === 'APPROVED') return { summary: 'approved the suspension', tone: 'danger' };
      if (newV?.status === 'REJECTED') return { summary: 'declined the suspension request', tone: 'neutral' };
      if (newV?.status === 'WITHDRAWN') return { summary: 'withdrew the suspension request', tone: 'neutral' };
      return { summary: 'updated the suspension request', tone: 'neutral' };
    }
    default:
      return { summary: 'updated the session', tone: 'neutral' };
  }
}
