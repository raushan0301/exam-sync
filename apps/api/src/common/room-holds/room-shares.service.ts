import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import {
  ExamSessionStatus,
  NotificationEventType,
  NotificationRecipientType,
  Prisma,
  QuizStatus,
  QuizStudentAssignmentStatus,
  RoomShareRequest,
  RoomShareStatus,
} from '@exam-sync/db';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsOutboxService } from '../notifications-outbox/notifications-outbox.service';
import { AuditHookService } from '../audit/audit-hook.service';
import { AuthenticatedUser } from '../auth/auth.types';
import { apportion, HoldWindow, quizWindow, RoomHoldsService, RoomOccupant } from './room-holds.service';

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
 * the asking quiz by `syncForQuiz` (called when it is submitted, before approval, and when an admin swaps its rooms), and
 * with an exam session's own room request by `syncForSession` (when it is sent, and before an admin approves it):
 * new overlaps create PENDING requests, overlaps that went away are cancelled, and an agreement given for a different
 * time or fewer seats is replaced by a fresh request.
 */

/** "A-101" when the room number already names it (no "Block A-A-101"), else "B-107". */
function shareRoomLabel(room: { building: string; roomNumber: string }): string {
  return /[a-z]/i.test(room.roomNumber) ? room.roomNumber : `${room.building}-${room.roomNumber}`;
}

/** Who asks, for which rooms, and who is there: what a quiz and an exam session have in common when asking to share. */
interface ShareAsk {
  requester: { quizId: string; facultyId: string };
  ownQuizIds: string[];
  ownFacultyIds: Set<string>;
  occupants: Map<string, RoomOccupant[]>;
  seatsFor: Map<string, number>;
  roomIds: string[];
  window: HoldWindow;
}

/** Students split over the main rooms by weight; a backup room must be able to stand in for the biggest share. */
function seatsPerRoom(students: number, mainRoomIds: string[], backupRoomId: string | null, weights: Map<string, number>): Map<string, number> {
  const shares = apportion(
    students,
    mainRoomIds.map((id) => weights.get(id) ?? 0),
  );
  const seats = new Map(mainRoomIds.map((id, i) => [id, shares[i]]));
  if (backupRoomId && !seats.has(backupRoomId)) seats.set(backupRoomId, Math.max(0, ...shares));
  return seats;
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
    if (quiz.status !== QuizStatus.SUBMITTED) {
      // Already approved: if its exam session is the one asking for rooms now, that request is what counts.
      const attached = await tx.examSessionQuiz.findFirst({
        where: { quizId, isActiveAttachment: true, examSession: { status: ExamSessionStatus.ROOM_ALLOCATION } },
        select: { examSessionId: true },
      });
      if (attached) return this.syncForSession(tx, attached.examSessionId);
    }
    const window = quizWindow(quiz);
    const roomIds = [...new Set([...quiz.requestedRoomIds, ...(quiz.backupRoomId ? [quiz.backupRoomId] : [])])];
    if (quiz.status !== QuizStatus.SUBMITTED || !window || roomIds.length === 0 || !quiz.studentCount) {
      await this.cancelPendingFor(tx, [quizId]);
      return [];
    }

    await this.lockRooms(tx, roomIds);

    // Seats this quiz needs in each room: its students split over the main rooms by size.
    const sizes = new Map(
      (await tx.room.findMany({ where: { id: { in: roomIds } }, select: { id: true, capacity: true } })).map((r) => [r.id, r.capacity]),
    );
    return this.reconcile(tx, {
      requester: { quizId, facultyId: quiz.createdByFacultyId },
      ownQuizIds: [quizId],
      ownFacultyIds: new Set([quiz.createdByFacultyId]),
      occupants: await this.roomHolds.occupantsByRoom(tx, roomIds, window, [quizId], { includeRequested: true }),
      seatsFor: seatsPerRoom(quiz.studentCount, quiz.requestedRoomIds, quiz.backupRoomId, sizes),
      roomIds,
      window,
    });
  }

  /**
   * The same for an exam session waiting for an admin to approve its rooms (ROOM_ALLOCATION): the requests are made in
   * the name of one of its quizzes — the session owner's own when there is one. In any other status its waiting requests
   * are withdrawn. Returns the requests still waiting for an answer.
   */
  async syncForSession(tx: Prisma.TransactionClient, examSessionId: string): Promise<RoomShareRequest[]> {
    const session = await tx.examSession.findUnique({
      where: { id: examSessionId },
      select: {
        status: true,
        sessionDate: true,
        startTime: true,
        endTime: true,
        requestedRoomIds: true,
        backupRoomId: true,
        createdByAdminId: true,
        quizzes: {
          where: { isActiveAttachment: true },
          orderBy: [{ attachedAt: 'asc' }, { quizId: 'asc' }],
          select: { quizId: true, quiz: { select: { createdByFacultyId: true, createdByFaculty: { select: { userId: true } } } } },
        },
      },
    });
    if (!session || session.quizzes.length === 0) return [];
    const quizIds = session.quizzes.map((q) => q.quizId);
    const roomIds = [...new Set([...session.requestedRoomIds, ...(session.backupRoomId ? [session.backupRoomId] : [])])];
    if (session.status !== ExamSessionStatus.ROOM_ALLOCATION || roomIds.length === 0) {
      await this.cancelPendingFor(tx, quizIds);
      return [];
    }

    await this.lockRooms(tx, roomIds);

    const window = { date: session.sessionDate, start: session.startTime, end: session.endTime };
    const occupants = await this.roomHolds.occupantsByRoom(tx, roomIds, window, quizIds, { includeRequested: true, excludeSessionId: examSessionId });
    const students = await tx.quizStudentAssignment.count({
      where: { examSessionId, status: QuizStudentAssignmentStatus.ASSIGNED, detainedAt: null },
    });
    // Split by the seats still free, so a nearly full room is not asked for more seats than it has left.
    const usable = await this.roomHolds.usableSeatCounts(tx, roomIds);
    const free = new Map(
      roomIds.map((id) => [id, Math.max(0, (usable.get(id) ?? 0) - (occupants.get(id) ?? []).reduce((sum, o) => sum + o.seats, 0))]),
    );
    const seatsFor = seatsPerRoom(students, session.requestedRoomIds, session.backupRoomId, free);
    for (const [id, seats] of seatsFor) seatsFor.set(id, Math.min(seats, free.get(id) ?? 0));

    const asking = session.quizzes.find((q) => q.quiz.createdByFaculty.userId === session.createdByAdminId) ?? session.quizzes[0];
    return this.reconcile(tx, {
      requester: { quizId: asking.quizId, facultyId: asking.quiz.createdByFacultyId },
      ownQuizIds: quizIds,
      ownFacultyIds: new Set(session.quizzes.map((q) => q.quiz.createdByFacultyId)),
      occupants,
      seatsFor,
      roomIds,
      window,
    });
  }

  private async lockRooms(tx: Prisma.TransactionClient, roomIds: string[]): Promise<void> {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM rooms WHERE id = ANY(${roomIds}::uuid[]) FOR UPDATE`);
  }

  private async reconcile(tx: Prisma.TransactionClient, ask: ShareAsk): Promise<RoomShareRequest[]> {
    const { requester, ownQuizIds, window, seatsFor } = ask;
    const mine = await tx.roomShareRequest.findMany({
      where: { requesterQuizId: { in: ownQuizIds }, status: { in: [RoomShareStatus.PENDING, RoomShareStatus.ACCEPTED] } },
    });
    const incoming = await tx.roomShareRequest.findMany({
      where: { ownerQuizId: { in: ownQuizIds }, roomId: { in: ask.roomIds }, status: { in: [RoomShareStatus.PENDING, RoomShareStatus.ACCEPTED] } },
      select: { roomId: true, requesterQuizId: true },
    });

    const keep = new Set<string>();
    const created: RoomShareRequest[] = [];
    const sameWindow = (r: RoomShareRequest) =>
      r.shareDate.getTime() === window.date.getTime() &&
      r.startTime.getTime() === window.start.getTime() &&
      r.endTime.getTime() === window.end.getTime();

    for (const [roomId, list] of ask.occupants) {
      const seats = seatsFor.get(roomId) ?? 0;
      for (const occupant of list) {
        const owner = this.ownerOf(occupant, ask.ownFacultyIds);
        if (!owner) continue; // same faculty — nobody to ask
        // They asked us (they came second) — nothing for us to ask.
        if (incoming.some((r) => r.roomId === roomId && occupant.quizzes.some((q) => q.quizId === r.requesterQuizId))) continue;

        const existing = mine.filter((r) => r.roomId === roomId && occupant.quizzes.some((q) => q.quizId === r.ownerQuizId));
        // Several quizzes of one session may each have been given seats here already: together they cover the session.
        const agreed = existing.filter((r) => r.status === RoomShareStatus.ACCEPTED && sameWindow(r));
        if (agreed.length > 0 && agreed.reduce((sum, r) => sum + r.seatsRequested, 0) >= seats) {
          for (const r of agreed) keep.add(r.id);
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
            requesterQuizId: requester.quizId,
            requesterFacultyId: requester.facultyId,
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

    return tx.roomShareRequest.findMany({ where: { requesterQuizId: { in: ownQuizIds }, status: RoomShareStatus.PENDING } });
  }

  /** The first quiz's faculty member to ask, or null when the occupant is the same faculty's own exam. */
  private ownerOf(occupant: RoomOccupant, ownFacultyIds: Set<string>): { quizId: string; facultyId: string } | null {
    if (occupant.quizzes.every((q) => ownFacultyIds.has(q.facultyId))) return null;
    const other = occupant.quizzes.find((q) => !ownFacultyIds.has(q.facultyId)) ?? occupant.quizzes[0];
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

  /** These requests with their names and rooms, e.g. to say who an approval is waiting for. */
  async describe(ids: string[]): Promise<RoomShareView[]> {
    const rows = await this.prisma.roomShareRequest.findMany({ where: { id: { in: ids } }, include: VIEW_INCLUDE, orderBy: { createdAt: 'asc' } });
    return rows.map((r) => this.toView(r, 'OUTGOING'));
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
      } else {
        await this.sendSessionBack(tx, quiz.id, row, trimmed, actor);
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

  /** Declined while the quiz's exam session was the one asking: the session goes back to choosing rooms, with the reason. */
  private async sendSessionBack(tx: Prisma.TransactionClient, quizId: string, row: ShareWithRelations, reason: string, actor: AuthenticatedUser): Promise<void> {
    const attached = await tx.examSessionQuiz.findFirst({
      where: { quizId, isActiveAttachment: true, examSession: { status: ExamSessionStatus.ROOM_ALLOCATION } },
      select: { examSessionId: true },
    });
    if (!attached) return;
    // Guarded on status: if an admin decided the request at the same moment, that decision stands.
    const note = `${row.ownerFaculty.name} declined to share ${shareRoomLabel(row.room)}: ${reason} Choose another room and send the request again.`;
    const { count } = await tx.examSession.updateMany({
      where: { id: attached.examSessionId, status: ExamSessionStatus.ROOM_ALLOCATION },
      data: {
        status: ExamSessionStatus.ASSIGNING_STUDENTS,
        requestedRoomIds: [],
        backupRoomId: null,
        roomRejectionReason: note,
        version: { increment: 1 },
      },
    });
    if (count === 0) return;
    await this.syncForSession(tx, attached.examSessionId); // withdraws its other waiting requests
    await this.auditHook.record(
      {
        actor,
        action: 'UPDATE',
        entityType: 'ExamSession',
        entityId: attached.examSessionId,
        oldValue: { status: ExamSessionStatus.ROOM_ALLOCATION },
        newValue: { status: ExamSessionStatus.ASSIGNING_STUDENTS, roomRejectionReason: note },
        reason: `Room share declined: ${reason}`,
      },
      tx,
    );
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
