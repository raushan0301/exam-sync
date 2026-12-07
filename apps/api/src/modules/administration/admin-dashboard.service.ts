import { BadRequestException, Injectable } from '@nestjs/common';
import { ExamSessionStatus, IncidentSeverity, IncidentStatus, QuizStatus, RoomRequestStatus, SuspensionRequestStatus } from '@exam-sync/db';
import { PrismaService } from '../../common/prisma/prisma.service';

export type AttentionKind = 'incident' | 'roomRequest' | 'suspension' | 'quiz';
export interface AttentionItem {
  kind: AttentionKind;
  id: string;
  at: Date;
  severity?: string;
  roomNumber?: string | null;
  examSessionName?: string;
  facultyName?: string;
  subjectCode?: string;
  title?: string;
}

const ATTENTION_LIMIT = 5;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `GET /dashboard/admin-summary` — everything the exam cell's dashboard (screen 31) shows, as counts plus the five
 * newest items needing attention, so the page no longer downloads whole work queues to count them in the browser.
 */
@Injectable()
export class AdminDashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(weekFrom: string, weekTo: string) {
    if (!ISO_DATE.test(weekFrom) || !ISO_DATE.test(weekTo) || weekFrom > weekTo) {
      throw new BadRequestException('week_from and week_to must be dates (YYYY-MM-DD), from on or before to.');
    }
    const urgent = { status: IncidentStatus.OPEN, severity: { in: [IncidentSeverity.CRITICAL, IncidentSeverity.HIGH] } };
    const [
      approvals,
      oldestQuiz,
      suspensions,
      newestSuspension,
      roomRequests,
      severityGroups,
      weekGroups,
      quizRows,
      incidentRows,
      roomRows,
      suspensionRows,
    ] = await Promise.all([
      this.prisma.quiz.count({ where: { status: QuizStatus.SUBMITTED } }),
      this.prisma.quiz.findFirst({ where: { status: QuizStatus.SUBMITTED }, orderBy: { updatedAt: 'asc' }, select: { updatedAt: true } }),
      this.prisma.examSessionSuspensionRequest.count({ where: { status: SuspensionRequestStatus.PENDING } }),
      this.prisma.examSessionSuspensionRequest.findFirst({
        where: { status: SuspensionRequestStatus.PENDING },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      }),
      this.prisma.examSessionRoomRequest.count({ where: { status: RoomRequestStatus.PENDING } }),
      this.prisma.incident.groupBy({ by: ['severity'], where: { status: IncidentStatus.OPEN }, _count: { _all: true } }),
      this.prisma.examSession.groupBy({
        by: ['sessionDate'],
        where: { sessionDate: { gte: new Date(`${weekFrom}T00:00:00Z`), lte: new Date(`${weekTo}T00:00:00Z`) }, status: { not: ExamSessionStatus.CANCELLED } },
        _count: { _all: true },
      }),
      this.prisma.quiz.findMany({
        where: { status: QuizStatus.SUBMITTED },
        orderBy: { updatedAt: 'desc' },
        take: ATTENTION_LIMIT,
        select: { id: true, title: true, updatedAt: true, subject: { select: { code: true } }, createdByFaculty: { select: { name: true } } },
      }),
      this.prisma.incident.findMany({
        where: urgent,
        orderBy: { createdAt: 'desc' },
        take: ATTENTION_LIMIT,
        select: { id: true, severity: true, createdAt: true, room: { select: { roomNumber: true } }, examSession: { select: { name: true } } },
      }),
      this.prisma.examSessionRoomRequest.findMany({
        where: { status: RoomRequestStatus.PENDING },
        orderBy: { createdAt: 'desc' },
        take: ATTENTION_LIMIT,
        select: { id: true, createdAt: true, examSession: { select: { name: true } }, requestedByFaculty: { select: { name: true } } },
      }),
      this.prisma.examSessionSuspensionRequest.findMany({
        where: { status: SuspensionRequestStatus.PENDING },
        orderBy: { createdAt: 'desc' },
        take: ATTENTION_LIMIT,
        select: { id: true, createdAt: true, examSession: { select: { name: true } }, requestedByFaculty: { select: { name: true } } },
      }),
    ]);

    const bySeverity: Record<string, number> = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
    for (const g of severityGroups) bySeverity[g.severity] = g._count._all;
    const week: Record<string, number> = {};
    for (const g of weekGroups) week[g.sessionDate.toISOString().slice(0, 10)] = g._count._all;

    const attention: AttentionItem[] = [
      ...incidentRows.map((i) => ({
        kind: 'incident' as const,
        id: i.id,
        at: i.createdAt,
        severity: i.severity,
        roomNumber: i.room?.roomNumber ?? null,
        examSessionName: i.examSession.name,
      })),
      ...roomRows.map((r) => ({ kind: 'roomRequest' as const, id: r.id, at: r.createdAt, examSessionName: r.examSession.name, facultyName: r.requestedByFaculty.name })),
      ...suspensionRows.map((r) => ({ kind: 'suspension' as const, id: r.id, at: r.createdAt, examSessionName: r.examSession.name, facultyName: r.requestedByFaculty.name })),
      ...quizRows.map((q) => ({ kind: 'quiz' as const, id: q.id, at: q.updatedAt, title: q.title, subjectCode: q.subject.code, facultyName: q.createdByFaculty.name })),
    ]
      .sort((a, b) => b.at.getTime() - a.at.getTime())
      .slice(0, ATTENTION_LIMIT);

    return {
      approvals: { waiting: approvals, oldestAt: oldestQuiz?.updatedAt ?? null },
      suspensions: { pending: suspensions, newestAt: newestSuspension?.createdAt ?? null },
      roomRequests: { pending: roomRequests },
      incidents: { open: Object.values(bySeverity).reduce((a, b) => a + b, 0), bySeverity },
      week,
      attention,
    };
  }
}
