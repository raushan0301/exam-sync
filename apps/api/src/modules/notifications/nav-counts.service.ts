import { Injectable } from '@nestjs/common';
import {
  ExamSessionStatus,
  IncidentStatus,
  NotificationChannel,
  QuizStatus,
  RoomRequestStatus,
  SuspensionRequestStatus,
} from '@exam-sync/db';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthenticatedUser, ROLE } from '../../common/auth/auth.types';
import { wallClockDate } from '../../common/exam-clock';
import {
  ACTIVE_SESSION,
  FIRST_ROOM_REQUEST_PENDING,
  facultySessionIds,
  needsActionWhere,
} from '../exam-session/exam-session-needs-action';

/** Today at 00:00 UTC on the exam clock — the same "today" the Exam Sessions board uses. */
const examToday = () => new Date(`${wallClockDate(new Date())}T00:00:00.000Z`);

/** Sidebar keys whose badge means "new since you last opened the page". */
export const SEEN_KEYS = ['assignments', 'invigilation-duties', 'incidents'] as const;
export type SeenKey = (typeof SEEN_KEYS)[number];

export type NavCounts = Record<string, number>;

/**
 * `GET /me/nav-counts` — the little red numbers in the sidebar. One call,
 * shaped by the caller's role, so the shell polls a single cheap endpoint.
 *
 * Two kinds of count:
 *  - "waiting on you" (approval queue, open incidents, unread notifications,
 *    rejected quizzes): a live count of rows in that state; it drops as the
 *    work is done.
 *  - "new since you looked" (assignments, invigilation duties, incident
 *    outcomes): rows created after the user last opened that page
 *    (`user_nav_seen`). The first time a user is seen the baseline is "now",
 *    so existing history is not reported as new.
 */
@Injectable()
export class NavCountsService {
  constructor(private readonly prisma: PrismaService) {}

  async countsFor(actor: AuthenticatedUser): Promise<NavCounts> {
    const counts: NavCounts = {};
    const isFaculty = actor.roles.includes(ROLE.FACULTY) || actor.roles.includes(ROLE.INVIGILATOR);
    const needsFaculty = isFaculty && !actor.roles.includes(ROLE.ADMIN);
    // This runs on every page; the reads that don't depend on each other go together (each awaited one is a round trip).
    const [unread, faculty, seen] = await Promise.all([
      this.prisma.notification.count({
        where: { recipientId: actor.id, channel: NotificationChannel.IN_APP, readAt: null },
      }),
      needsFaculty ? this.prisma.faculty.findUnique({ where: { userId: actor.id }, select: { id: true } }) : Promise.resolve(null),
      needsFaculty ? this.seenAt(actor.id) : Promise.resolve(null),
    ]);
    counts.notifications = unread;

    if (actor.roles.includes(ROLE.ADMIN)) {
      const [approvals, suspensions, extraRoomRequests, firstRoomRequests, sessionsWaiting, incidents] = await Promise.all([
        this.prisma.quiz.count({ where: { status: QuizStatus.SUBMITTED } }),
        this.prisma.examSessionSuspensionRequest.count({ where: { status: SuspensionRequestStatus.PENDING } }),
        this.prisma.examSessionRoomRequest.count({ where: { status: RoomRequestStatus.PENDING } }),
        // A session's first room request (approved from the session page) is listed on Room requests too.
        this.prisma.examSession.count({ where: { AND: [ACTIVE_SESSION, FIRST_ROOM_REQUEST_PENDING] } }),
        this.prisma.examSession.count({ where: needsActionWhere(true, examToday()) }),
        this.prisma.incident.count({ where: { status: IncidentStatus.OPEN } }),
      ]);
      counts['quizzes.approval'] = approvals;
      counts['suspension-requests'] = suspensions;
      counts['room-requests'] = extraRoomRequests + firstRoomRequests;
      counts['exam-sessions'] = sessionsWaiting;
      counts.incidents = incidents;
    }

    if (needsFaculty) {
      if (faculty && seen) {
        const [rejected, assignments, duties, incidents, roomShares, sessionsNeedingAction] = await Promise.all([
          // Rejected and not moved to History: a suspended or archived quiz can still be resubmitted, but nothing is waiting.
          this.prisma.quiz.count({ where: { createdByFacultyId: faculty.id, status: QuizStatus.REJECTED, archivedAt: null } }),
          this.prisma.facultySubjectBatchAssignment.count({
            where: { facultyId: faculty.id, endedAt: null, createdAt: { gt: seen.assignments } },
          }),
          this.prisma.examInvigilator.count({
            where: {
              facultyId: faculty.id,
              assignedAt: { gt: seen['invigilation-duties'] },
              examSession: { status: { notIn: [ExamSessionStatus.CANCELLED, ExamSessionStatus.COMPLETED] } },
            },
          }),
          this.prisma.incident.count({
            where: { reportedByFacultyId: faculty.id, resolvedAt: { gt: seen.incidents } },
          }),
          // Another faculty asks to share a room your quiz uses — waiting for your answer.
          this.prisma.roomShareRequest.count({ where: { ownerFacultyId: faculty.id, status: 'PENDING' } }),
          // Your sessions whose next step is yours — the Exam Sessions board's "Needs action" tab.
          facultySessionIds(this.prisma, actor.id, faculty.id).then((ids) =>
            ids.length === 0
              ? 0
              : this.prisma.examSession.count({ where: { AND: [{ id: { in: ids } }, needsActionWhere(false, examToday())] } }),
          ),
        ]);
        counts['my-quizzes'] = rejected;
        counts.assignments = assignments;
        counts['invigilation-duties'] = duties;
        counts.incidents = incidents;
        counts['room-shares'] = roomShares;
        counts['exam-sessions'] = sessionsNeedingAction;
      }
    }
    return counts;
  }

  async markSeen(actor: AuthenticatedUser, key: SeenKey): Promise<void> {
    const now = new Date();
    await this.prisma.userNavSeen.upsert({
      where: { userId_key: { userId: actor.id, key } },
      create: { userId: actor.id, key, seenAt: now },
      update: { seenAt: now },
    });
  }

  /** Last-seen time per key; a key never seen is baselined to "now" (and stored) so old rows are not "new". */
  private async seenAt(userId: string): Promise<Record<SeenKey, Date>> {
    const rows = await this.prisma.userNavSeen.findMany({ where: { userId } });
    const byKey = new Map(rows.map((r) => [r.key, r.seenAt]));
    const now = new Date();
    const missing = SEEN_KEYS.filter((k) => !byKey.has(k));
    if (missing.length > 0) {
      await this.prisma.userNavSeen.createMany({
        data: missing.map((key) => ({ userId, key, seenAt: now })),
        skipDuplicates: true,
      });
    }
    return Object.fromEntries(SEEN_KEYS.map((k) => [k, byKey.get(k) ?? now])) as Record<SeenKey, Date>;
  }
}
