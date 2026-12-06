import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { NotificationEventType, NotificationRecipientType, Prisma, QuizStatus, RoomShareRequest, RoomShareStatus } from '@exam-sync/db';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsOutboxService } from '../notifications-outbox/notifications-outbox.service';
import { AuditHookService } from '../audit/audit-hook.service';
import { AuthenticatedUser } from '../auth/auth.types';
import { apportion, quizWindow, RoomHoldsService, RoomOccupant } from './room-holds.service';

type Client = PrismaService | Prisma.TransactionClient;

/** A share request as the screens show it. */
export interface RoomShareView {
  id: string;
  status: RoomShareStatus;
  /** INCOMING: someone asks to join a room your quiz uses. OUTGOING: your quiz asked to join someone else's room. */
  direction: 'INCOMING' | 'OUTGOING';
  room: { id: string; building: string; roomNumber: string; capacity: number };
  requesterQuiz: { id: string; title: string; subject?: { code: string; name: string } };
  requesterName: string;
  ownerQuiz: { id: string; title: string; subject?: { code: string; name: string } };
  ownerName: string;
  seatsRequested: number;
  shareDate: string;
  startTime: string;
  endTime: string;
  declineReason: string | null;
  decidedAt: Date | null;
  createdAt: Date;
}

const VIEW_INCLUDE = {
  room: { select: { id: true, building: true, roomNumber: true, capacity: true } },
  requesterQuiz: { select: { id: true, title: true, subject: { select: { code: true, name: true } } } },
  ownerQuiz: { select: { id: true, title: true, subject: { select: { code: true, name: true } } } },
  requesterFaculty: { select: { name: true, userId: true } },
  ownerFaculty: { select: { name: true, userId: true } },
} satisfies Prisma.RoomShareRequestInclude;

type ShareWithRelations = Prisma.RoomShareRequestGetPayload<{ include: typeof VIEW_INCLUDE }>;

/**
 * Agreement between two faculty to share one room at overlapping times. The quiz that was in the room first "owns" it;
 * a second quiz asking for that room needs its faculty's agreement before it can be approved. Rows are kept in step with
 * the asking quiz by `syncForQuiz` (called when it is submitted, before approval, and when an admin swaps its rooms):
 * new overlaps create PENDING requests, overlaps that went away are cancelled, and an agreement given for a different
 * time or fewer seats is replaced by a fresh request.
 */

/** "A-101" when the room number already names it (no "Block A-A-101"), else "B-107". */
function shareRoomLabel(room: { building: string; roomNumber: string }): string {
  return /[a-z]/i.test(room.roomNumber) ? room.roomNumber : `${room.building}-${room.roomNumber}`;
}
@Injectable()
export class RoomSharesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly roomHolds: RoomHoldsService,
    private readonly notificationsOutbox: NotificationsOutboxService,
    private readonly auditHook: AuditHookService,
  ) {}

  /**
   * Brings the quiz's share requests in line with who else uses its requested rooms right now. Only runs for a SUBMITTED
   * quiz; for any other status its waiting requests are cancelled. Returns the requests still waiting for an answer.
   */
  async syncForQuiz(tx: Prisma.TransactionClient, quizId: string): Promise<RoomShareRequest[]> {
    const quiz = await tx.quiz.findUnique({ where: { id: quizId } });
    if (!quiz) return [];
    const window = quizWindow(quiz);
    const roomIds = [...new Set([...quiz.requestedRoomIds, ...(quiz.backupRoomId ? [quiz.backupRoomId] : [])])];

    const mine = await tx.roomShareRequest.findMany({
      where: { requesterQuizId: quizId, status: { in: [RoomShareStatus.PENDING, RoomShareStatus.ACCEPTED] } },
    });
    if (quiz.status !== QuizStatus.SUBMITTED || !window || roomIds.length === 0 || !quiz.studentCount) {
      await this.cancelRows(
        tx,
        mine.filter((r) => r.status === RoomShareStatus.PENDING),
        { notifyOwner: false },
      );
      return [];
    }

    await tx.$queryRaw(Prisma.sql`SELECT id FROM rooms WHERE id = ANY(${roomIds}::uuid[]) FOR UPDATE`);

    // Seats this quiz needs in each room: its students split over the main rooms by size; a backup room must be able to
    // stand in for the biggest share.
    const sizes = new Map(
      (await tx.room.findMany({ where: { id: { in: roomIds } }, select: { id: true, capacity: true } })).map((r) => [r.id, r.capacity]),
    );
    const shares = apportion(
      quiz.studentCount,
      quiz.requestedRoomIds.map((id) => sizes.get(id) ?? 0),
    );
    const seatsFor = new Map(quiz.requestedRoomIds.map((id, i) => [id, shares[i]]));
    if (quiz.backupRoomId && !seatsFor.has(quiz.backupRoomId)) seatsFor.set(quiz.backupRoomId, Math.max(0, ...shares));

    const occupants = await this.roomHolds.occupantsByRoom(tx, roomIds, window, [quizId], { includeRequested: true });
    const incoming = await tx.roomShareRequest.findMany({
      where: { ownerQuizId: quizId, roomId: { in: roomIds }, status: { in: [RoomShareStatus.PENDING, RoomShareStatus.ACCEPTED] } },
      select: { roomId: true, requesterQuizId: true },
    });

    const keep = new Set<string>();
    const created: RoomShareRequest[] = [];
    const sameWindow = (r: RoomShareRequest) =>
      r.shareDate.getTime() === window.date.getTime() &&
      r.startTime.getTime() === window.start.getTime() &&
      r.endTime.getTime() === window.end.getTime();

    for (const [roomId, list] of occupants) {
      const seats = seatsFor.get(roomId) ?? 0;
      for (const occupant of list) {
        const owner = this.ownerOf(occupant, quiz.createdByFacultyId);
        if (!owner) continue; // same faculty — nobody to ask
        // They asked us (they came second) — nothing for us to ask.
        if (incoming.some((r) => r.roomId === roomId && occupant.quizzes.some((q) => q.quizId === r.requesterQuizId))) continue;

        const existing = mine.filter((r) => r.roomId === roomId && occupant.quizzes.some((q) => q.quizId === r.ownerQuizId));
        const stillValid = existing.find((r) => r.status === RoomShareStatus.ACCEPTED && sameWindow(r) && r.seatsRequested >= seats);
        if (stillValid) {
          keep.add(stillValid.id);
          continue;
        }
        const waiting = existing.find((r) => r.status === RoomShareStatus.PENDING);
        if (waiting) {
          keep.add(waiting.id);
          if (!sameWindow(waiting) || waiting.seatsRequested !== seats) {
            await tx.roomShareRequest.update({
              where: { id: waiting.id },
              data: { seatsRequested: seats, shareDate: window.date, startTime: window.start, endTime: window.end },
            });
          }
          continue;
        }
        const row = await tx.roomShareRequest.create({
          data: {
            roomId,
            requesterQuizId: quizId,
            requesterFacultyId: quiz.createdByFacultyId,
            ownerQuizId: owner.quizId,
            ownerFacultyId: owner.facultyId,
            seatsRequested: seats,
            shareDate: window.date,
            startTime: window.start,
            endTime: window.end,
          },
        });
        keep.add(row.id);
        created.push(row);
      }
    }

    // Requests that no longer match an overlap: waiting ones are simply withdrawn; an agreement that ended is closed
    // (its owner is told, unless a fresh request for the same room and quiz replaces it right away).
    const stale = mine.filter((r) => !keep.has(r.id));
    const replaced = (r: RoomShareRequest) => created.some((c) => c.roomId === r.roomId && c.ownerQuizId === r.ownerQuizId);
    await this.cancelRows(
      tx,
      stale.filter((r) => r.status === RoomShareStatus.PENDING || replaced(r)),
      { notifyOwner: false },
    );
    await this.cancelRows(
      tx,
      stale.filter((r) => r.status === RoomShareStatus.ACCEPTED && !replaced(r)),
      { notifyOwner: true },
    );

    for (const row of created) await this.notify(tx, row.id, NotificationEventType.ROOM_SHARE_REQUESTED);

    return tx.roomShareRequest.findMany({ where: { requesterQuizId: quizId, status: RoomShareStatus.PENDING } });
  }

  /** The first quiz's faculty member to ask, or null when the occupant is the same faculty's own exam. */
  private ownerOf(occupant: RoomOccupant, requesterFacultyId: string): { quizId: string; facultyId: string } | null {
    if (occupant.quizzes.every((q) => q.facultyId === requesterFacultyId)) return null;
    const other = occupant.quizzes.find((q) => q.facultyId !== requesterFacultyId) ?? occupant.quizzes[0];
    return other ? { quizId: other.quizId, facultyId: other.facultyId } : null;
  }

  /** Waiting requests of these quizzes are withdrawn (the quiz was rejected, or went back to choosing rooms). */
  async cancelPendingFor(tx: Prisma.TransactionClient, quizIds: string[]): Promise<void> {
    if (quizIds.length === 0) return;
    const rows = await tx.roomShareRequest.findMany({ where: { requesterQuizId: { in: quizIds }, status: RoomShareStatus.PENDING } });
    await this.cancelRows(tx, rows, { notifyOwner: false });
  }

  /** Quizzes waiting on these (now gone or changed) quizzes are re-checked, so nobody keeps waiting for an exam that left. */
  async resyncRequestersOf(tx: Prisma.TransactionClient, ownerQuizIds: string[]): Promise<void> {
    if (ownerQuizIds.length === 0) return;
    const rows = await tx.roomShareRequest.findMany({
      where: { ownerQuizId: { in: ownerQuizIds }, status: RoomShareStatus.PENDING },
      select: { requesterQuizId: true },
    });
    for (const quizId of new Set(rows.map((r) => r.requesterQuizId))) await this.syncForQuiz(tx, quizId);
  }

  private async cancelRows(tx: Prisma.TransactionClient, rows: RoomShareRequest[], options: { notifyOwner: boolean }): Promise<void> {
    if (rows.length === 0) return;
    await tx.roomShareRequest.updateMany({
      where: { id: { in: rows.map((r) => r.id) } },
      data: { status: RoomShareStatus.CANCELLED, decidedAt: new Date() },
    });
    if (options.notifyOwner) for (const row of rows) await this.notify(tx, row.id, NotificationEventType.ROOM_SHARE_CLOSED);
  }

  /** `GET /room-shares` — the faculty member's incoming and outgoing requests, waiting ones first. */
  async listMine(actor: AuthenticatedUser): Promise<RoomShareView[]> {
    const faculty = await this.prisma.faculty.findFirst({ where: { userId: actor.id }, select: { id: true } });
    if (!faculty) return [];
    const rows = await this.prisma.roomShareRequest.findMany({
      where: { OR: [{ ownerFacultyId: faculty.id }, { requesterFacultyId: faculty.id }] },
      include: VIEW_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const order = (s: RoomShareStatus) => (s === RoomShareStatus.PENDING ? 0 : 1);
    return rows
      .map((r) => this.toView(r, r.ownerFacultyId === faculty.id ? 'INCOMING' : 'OUTGOING'))
      .sort((a, b) => order(a.status) - order(b.status));
  }

  /** Share requests a quiz is part of (asking or being asked), for its detail page and the admin's approval view. */
  async listForQuiz(client: Client, quizId: string): Promise<RoomShareView[]> {
    const rows = await client.roomShareRequest.findMany({
      where: {
        OR: [{ requesterQuizId: quizId }, { ownerQuizId: quizId }],
        status: { in: [RoomShareStatus.PENDING, RoomShareStatus.ACCEPTED, RoomShareStatus.DECLINED] },
      },
      include: VIEW_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    // Only the latest request per (room, other quiz) matters.
    const seen = new Set<string>();
    const latest = rows.filter((r) => {
      const key = `${r.roomId}|${r.requesterQuizId}|${r.ownerQuizId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return latest.map((r) => this.toView(r, r.ownerQuizId === quizId ? 'INCOMING' : 'OUTGOING'));
  }

  /** Waiting requests a faculty member has to answer (sidebar badge). */
  countWaitingFor(facultyId: string): Promise<number> {
    return this.prisma.roomShareRequest.count({ where: { ownerFacultyId: facultyId, status: RoomShareStatus.PENDING } });
  }

  /** `POST /room-shares/:id/accept` — the first quiz's faculty agrees; the asking quiz can now be approved as usual. */
  async accept(id: string, actor: AuthenticatedUser): Promise<RoomShareView> {
    const row = await this.loadForOwner(id, actor);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.roomShareRequest.updateMany({
        where: { id, status: RoomShareStatus.PENDING },
        data: { status: RoomShareStatus.ACCEPTED, decidedAt: new Date() },
      });
      if (count === 0) throw new ConflictException('This request has already been answered or withdrawn.');
      await this.auditHook.record(
        {
          actor,
          action: 'UPDATE',
          entityType: 'RoomShareRequest',
          entityId: id,
          oldValue: { status: row.status },
          newValue: { status: RoomShareStatus.ACCEPTED },
        },
        tx,
      );
      await this.notify(tx, id, NotificationEventType.ROOM_SHARE_ACCEPTED);
    });
    return this.view(id, 'INCOMING');
  }

  /**
   * `POST /room-shares/:id/decline` — the first quiz's faculty says no, with a reason. The asking quiz goes back to
   * DRAFT so its faculty can choose another room (the reason is shown on it), and its other waiting requests are withdrawn.
   */
  async decline(id: string, reason: string, actor: AuthenticatedUser): Promise<RoomShareView> {
    const trimmed = reason?.trim();
    if (!trimmed) throw new UnprocessableEntityException('Say why you are declining, so the other faculty member can choose another room.');
    const row = await this.loadForOwner(id, actor);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.roomShareRequest.updateMany({
        where: { id, status: RoomShareStatus.PENDING },
        data: { status: RoomShareStatus.DECLINED, declineReason: trimmed, decidedAt: new Date() },
      });
      if (count === 0) throw new ConflictException('This request has already been answered or withdrawn.');

      const quiz = await tx.quiz.findUniqueOrThrow({ where: { id: row.requesterQuizId } });
      if (quiz.status === QuizStatus.SUBMITTED) {
        const roomLabel = shareRoomLabel(row.room);
        await tx.quiz.update({
          where: { id: quiz.id },
          data: {
            status: QuizStatus.DRAFT,
            version: { increment: 1 },
            roomAdjustmentNote: `${row.ownerFaculty.name} declined to share ${roomLabel}: ${trimmed} Choose another room and submit again.`,
          },
        });
        await this.cancelPendingFor(tx, [quiz.id]);
        await this.auditHook.record(
          {
            actor,
            action: 'UPDATE',
            entityType: 'Quiz',
            entityId: quiz.id,
            oldValue: { status: quiz.status },
            newValue: { status: QuizStatus.DRAFT },
            reason: `Room share declined: ${trimmed}`,
          },
          tx,
        );
      }
      await this.auditHook.record(
        {
          actor,
          action: 'UPDATE',
          entityType: 'RoomShareRequest',
          entityId: id,
          oldValue: { status: row.status },
          newValue: { status: RoomShareStatus.DECLINED },
          reason: trimmed,
        },
        tx,
      );
      await this.notify(tx, id, NotificationEventType.ROOM_SHARE_DECLINED);
    });
    return this.view(id, 'INCOMING');
  }

  private async loadForOwner(id: string, actor: AuthenticatedUser): Promise<ShareWithRelations> {
    const row = await this.prisma.roomShareRequest.findUnique({ where: { id }, include: VIEW_INCLUDE });
    if (!row || row.ownerFaculty.userId !== actor.id) throw new NotFoundException();
    if (row.status !== RoomShareStatus.PENDING) throw new ConflictException('This request has already been answered or withdrawn.');
    return row;
  }

  private async view(id: string, direction: 'INCOMING' | 'OUTGOING'): Promise<RoomShareView> {
    return this.toView(await this.prisma.roomShareRequest.findUniqueOrThrow({ where: { id }, include: VIEW_INCLUDE }), direction);
  }

  private toView(r: ShareWithRelations, direction: 'INCOMING' | 'OUTGOING'): RoomShareView {
    return {
      id: r.id,
      status: r.status,
      direction,
      room: r.room,
      requesterQuiz: r.requesterQuiz,
      requesterName: r.requesterFaculty.name,
      ownerQuiz: r.ownerQuiz,
      ownerName: r.ownerFaculty.name,
      seatsRequested: r.seatsRequested,
      shareDate: r.shareDate.toISOString().slice(0, 10),
      startTime: r.startTime.toISOString().slice(11, 16),
      endTime: r.endTime.toISOString().slice(11, 16),
      declineReason: r.declineReason,
      decidedAt: r.decidedAt,
      createdAt: r.createdAt,
    };
  }

  /** Requested/closed go to the first quiz's faculty; accepted/declined to the asking quiz's faculty. */
  private async notify(tx: Prisma.TransactionClient, id: string, eventType: NotificationEventType): Promise<void> {
    const r = await tx.roomShareRequest.findUniqueOrThrow({ where: { id }, include: VIEW_INCLUDE });
    const toOwner = eventType === NotificationEventType.ROOM_SHARE_REQUESTED || eventType === NotificationEventType.ROOM_SHARE_CLOSED;
    await this.notificationsOutbox.queue(tx, {
      recipientType: NotificationRecipientType.FACULTY,
      recipientId: toOwner ? r.ownerFaculty.userId : r.requesterFaculty.userId,
      eventType,
      entityId: r.id,
      entityVersion: `${eventType}:${r.updatedAt.toISOString()}`,
      payload: {
        room_share_id: r.id,
        room_label: shareRoomLabel(r.room),
        requester_quiz_id: r.requesterQuiz.id,
        requester_quiz_title: r.requesterQuiz.title,
        requester_name: r.requesterFaculty.name,
        owner_quiz_id: r.ownerQuiz.id,
        owner_quiz_title: r.ownerQuiz.title,
        owner_name: r.ownerFaculty.name,
        seats: r.seatsRequested,
        share_date: r.shareDate.toISOString().slice(0, 10),
        start_time: r.startTime.toISOString().slice(11, 16),
        end_time: r.endTime.toISOString().slice(11, 16),
        reason: r.declineReason,
      },
    });
  }
}
