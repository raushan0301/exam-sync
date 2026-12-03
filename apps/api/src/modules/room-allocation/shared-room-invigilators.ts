import { ExamSession, ExamSessionStatus, Prisma } from '@exam-sync/db';

/**
 * A room shared with another exam at an overlapping time has one set of invigilators: when a session gets such a room,
 * whoever already watches it for the other exam watches this exam too (more can be added later from either exam).
 */
export async function copySharedRoomInvigilators(
  tx: Prisma.TransactionClient,
  examSessionId: string,
  roomIds: string[],
  session: Pick<ExamSession, 'sessionDate' | 'startTime' | 'endTime'>,
): Promise<void> {
  if (roomIds.length === 0) return;
  const partners = await tx.examInvigilator.findMany({
    where: {
      roomId: { in: roomIds },
      examSessionId: { not: examSessionId },
      examSession: {
        status: { not: ExamSessionStatus.CANCELLED },
        sessionDate: session.sessionDate,
        startTime: { lt: session.endTime },
        endTime: { gt: session.startTime },
      },
    },
    select: { roomId: true, facultyId: true, role: true },
  });
  if (partners.length === 0) return;
  await tx.examInvigilator.createMany({
    data: partners.map((p) => ({ examSessionId, roomId: p.roomId, facultyId: p.facultyId, role: p.role })),
    skipDuplicates: true,
  });
}
