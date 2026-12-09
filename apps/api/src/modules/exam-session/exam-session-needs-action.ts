import { Prisma } from '@exam-sync/db';
import { PrismaService } from '../../common/prisma/prisma.service';

/** Not completed or cancelled. */
export const ACTIVE_SESSION: Prisma.ExamSessionWhereInput = { status: { notIn: ['COMPLETED', 'CANCELLED'] } };

/** A first room request (session in ROOM_ALLOCATION) waiting on an admin. */
export const FIRST_ROOM_REQUEST_PENDING: Prisma.ExamSessionWhereInput = { status: 'ROOM_ALLOCATION', requestedRoomIds: { isEmpty: false } };

export const WAITING_ON_ADMIN: Prisma.ExamSessionWhereInput = {
  OR: [
    FIRST_ROOM_REQUEST_PENDING,
    { roomRequests: { some: { status: 'PENDING' } } },
    { suspensionRequests: { some: { status: 'PENDING' } } },
  ],
};

/**
 * "Needs action" — the next move is the viewer's. ADMIN: a request waiting on them. FACULTY: an active session that is
 * not waiting on an admin (and, once seating is settled, only from exam day on). Shared by the Exam Sessions board and
 * the sidebar badge so the two always agree.
 */
export function needsActionWhere(isAdmin: boolean, today: Date): Prisma.ExamSessionWhereInput {
  return isAdmin
    ? { AND: [ACTIVE_SESSION, WAITING_ON_ADMIN] }
    : {
        AND: [
          ACTIVE_SESSION,
          { NOT: WAITING_ON_ADMIN },
          { NOT: { status: { in: ['READY_FOR_FINALIZATION', 'FINALIZED', 'NOTIFIED'] }, sessionDate: { gt: today } } },
        ],
      };
}

/**
 * The sessions a faculty member may see, in ONE query — the same rule as `ExamSessionsService.scopedSessionIds`
 * (created by them, or holding an active quiz they own or co-instruct), for callers that run on every page.
 */
export async function facultySessionIds(prisma: PrismaService, userId: string, facultyId: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT es.id FROM exam_sessions es WHERE es.created_by_admin_id = ${userId}::uuid
    UNION
    SELECT esq.exam_session_id FROM exam_session_quizzes esq
    JOIN quizzes q ON q.id = esq.quiz_id
    WHERE esq.is_active_attachment
      AND (
        q.created_by_faculty_id = ${facultyId}::uuid
        OR EXISTS (
          SELECT 1 FROM quiz_batches qb
          JOIN faculty_subject_batch_assignment a
            ON a.batch_id = qb.batch_id AND a.subject_id = q.subject_id
          WHERE qb.quiz_id = q.id AND a.faculty_id = ${facultyId}::uuid AND a.role = 'CO_INSTRUCTOR' AND a.ended_at IS NULL
        )
      )`);
  return rows.map((r) => r.id);
}
