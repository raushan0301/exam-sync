import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  ExamSessionStatus,
  NotificationEventType,
  NotificationRecipientType,
  Prisma,
  SeatingPlan,
  SeatingPlanStatus,
} from '@exam-sync/db';
import {
  alternationExcess,
  balanceSharedRooms,
  generateSeating,
  seatColours,
  SeatAssignment,
  SeatInput,
  SharedRoomCounts,
  StudentToSeatInput,
  validateSeating,
  ValidateSeatingResult,
} from '@exam-sync/domain-logic';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditHookService } from '../../common/audit/audit-hook.service';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { RoomHoldsService } from '../../common/room-holds/room-holds.service';
import { roomLabel } from '../../common/room-label';
import { NotificationsOutboxService } from '../../common/notifications-outbox/notifications-outbox.service';
import { ExamSessionOwnershipService, ExamSessionsService } from '../exam-session';
import { orderByClassAndRoll } from '../room-allocation';
import { ArrangeTogetherDto } from './dto/arrange-together.dto';
import { FALLBACK_NOTICE_TYPE, SeatingEngineService, SeatingGenerationSummary, SHARED_NOTICE_TYPE } from './seating-engine.service';

/** Another exam in the same room at an overlapping time, as the seating screen shows it. */
export interface SharedRoomPartner {
  examSessionId: string;
  sessionName: string;
  quizTitles: string[];
  facultyNames: string[];
  startTime: string;
  endTime: string;
  students: number;
  planStatus: SeatingPlanStatus | null;
  /** TOGETHER: both classes are arranged. AROUND: its seating is finalized, so only this class is arranged, around it. */
  mode: 'TOGETHER' | 'AROUND';
  /** Why both classes can't be arranged right now; null when they can. */
  blockedReason: string | null;
}

const LIVE = [SeatingPlanStatus.DRAFT, SeatingPlanStatus.VALIDATED, SeatingPlanStatus.FINALIZED];
const ARRANGEABLE: ExamSessionStatus[] = [ExamSessionStatus.SEATING_GENERATION, ExamSessionStatus.READY_FOR_FINALIZATION];

const PARTNER_INCLUDE = {
  examSession: {
    include: {
      quizzes: {
        where: { isActiveAttachment: true },
        orderBy: { attachedAt: 'asc' },
        include: { quiz: { select: { title: true, createdByFaculty: { select: { name: true, userId: true } } } } },
      },
      roomRequests: { where: { status: 'PENDING' }, select: { id: true } },
    },
  },
} satisfies Prisma.ExamSessionRoomInclude;
/** Students of one exam who change rooms: out of `from`, into `to` (ids of `exam_session_rooms` rows). */
interface RoomMove {
  sessionId: string;
  quizId: string;
  studentId: string;
  from: string;
  to: string;
}

/** One shared room to seat in this request, with the students who will sit there. */
interface RoomTarget {
  roomId: string;
  label: string;
  mine: StudentToSeatInput[];
  theirs: StudentToSeatInput[];
  /** Per exam session: how many of its students came into / left this room to let the classes alternate. */
  moved: Map<string, { in: number; out: number }>;
}

type PartnerRoom = Prisma.ExamSessionRoomGetPayload<{ include: typeof PARTNER_INCLUDE }>;

/**
 * Two exams sharing one room, seated as if they were one class: papers (or batches) alternate across BOTH exams.
 *
 * Everything else stays separate: each exam session keeps its own seating plan, finalizes it itself and takes its own
 * attendance. Sharing was already agreed and approved when the room was allocated to both, so either faculty may
 * arrange both classes as long as the plans are not finalized; the other faculty is told. A finalized plan never
 * moves — the other class is fitted around it.
 *
 * When one class is too big for the room to alternate, students of both classes are first evened out between the rooms
 * the two exams share (only rooms neither has finalized), and every room that changed is seated again in the same save.
 */
@Injectable()
export class SharedSeatingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seatingEngine: SeatingEngineService,
    private readonly examSessionsService: ExamSessionsService,
    private readonly ownership: ExamSessionOwnershipService,
    private readonly auditHook: AuditHookService,
    private readonly notificationsOutbox: NotificationsOutboxService,
    private readonly roomHolds: RoomHoldsService,
  ) {}

  /** `GET /exam-sessions/{id}/seating/shared?room_id=` */
  async partners(examSessionId: string, roomId: string, actor: AuthenticatedUser): Promise<{ partners: SharedRoomPartner[] }> {
    await this.examSessionsService.findByIdScoped(examSessionId, actor);
    const rows = await this.partnerRooms(examSessionId, roomId);
    if (rows.length === 0) return { partners: [] };
    const plans = await this.currentPlans(this.prisma, roomId, rows.map((r) => r.examSessionId));
    return {
      partners: rows.map((row) => {
        const plan = plans.get(row.examSessionId);
        const finalized = plan?.status === SeatingPlanStatus.FINALIZED;
        return {
          examSessionId: row.examSessionId,
          sessionName: row.examSession.name,
          quizTitles: row.examSession.quizzes.map((q) => q.quiz.title),
          facultyNames: [...new Set(row.examSession.quizzes.map((q) => q.quiz.createdByFaculty.name))],
          startTime: row.startTime.toISOString().slice(11, 16),
          endTime: row.endTime.toISOString().slice(11, 16),
          students: row.allocatedCapacity,
          planStatus: plan?.status ?? null,
          mode: finalized ? 'AROUND' : 'TOGETHER',
          blockedReason: finalized ? null : this.partnerBlocked(row),
        };
      }),
    };
  }

  /** `POST /exam-sessions/{id}/seating/together` */
  async arrangeTogether(examSessionId: string, dto: ArrangeTogetherDto, actor: AuthenticatedUser): Promise<SeatingGenerationSummary> {
    const session = await this.examSessionsService.findById(examSessionId);
    if (!(await this.ownership.isOwnerOrCoInstructor(examSessionId, actor))) throw new NotFoundException(); // IDOR-safe
    if (dto.partner_session_id === examSessionId) throw new BadRequestException('Choose the other exam in this room.');
    if (!ARRANGEABLE.includes(session.status)) {
      throw new ConflictException(`Exam session is in status "${session.status}", so its seating can't be changed now.`);
    }
    await this.seatingEngine.assertSeatingNotPaused(examSessionId);

    const roomId = dto.room_id;
    const own = await this.prisma.examSessionRoom.findUnique({ where: { roomId_examSessionId: { roomId, examSessionId } }, include: { room: true } });
    if (!own) throw new NotFoundException('This room is not allocated to this exam session.');
    const partner = (await this.partnerRooms(examSessionId, roomId)).find((p) => p.examSessionId === dto.partner_session_id);
    if (!partner) throw new ConflictException('That exam no longer shares this room at this time. Reload the page.');

    const pair = [examSessionId, partner.examSessionId];
    const before = await this.currentPlans(this.prisma, roomId, pair);
    if (before.get(examSessionId)?.status === SeatingPlanStatus.FINALIZED) {
      throw new ConflictException("This room's seating is already finalized and can't be changed.");
    }
    const partnerPlan = before.get(partner.examSessionId);
    const around = partnerPlan?.status === SeatingPlanStatus.FINALIZED;
    const blocked = around ? null : this.partnerBlocked(partner);
    if (blocked) throw new ConflictException(blocked);

    const [mine, theirs] = await Promise.all([
      this.seatingEngine.resolveCohort(examSessionId, own.id, roomId),
      this.seatingEngine.resolveCohort(partner.examSessionId, partner.id, roomId),
    ]);

    const asked: RoomTarget = { roomId, label: roomLabel(own.room), mine: mine.students, theirs: theirs.students, moved: new Map() };
    const balanced = around || dto.strategy !== 'ALTERNATE_SUBJECT' ? null : await this.balance(asked, pair);
    const targets = balanced?.targets ?? [asked];
    const moves = balanced?.moves ?? [];

    const mineIds = new Set(targets.flatMap((t) => t.mine.map((s) => s.studentId)));
    if (targets.some((t) => t.theirs.some((s) => mineIds.has(s.studentId)))) {
      throw new ConflictException('A student is listed in both exams, so the two classes cannot be seated together.');
    }

    const roomIds = targets.map((t) => t.roomId);
    const plansBefore = new Map<string, Map<string, SeatingPlan>>([[roomId, before]]);
    for (const id of roomIds) if (!plansBefore.has(id)) plansBefore.set(id, await this.currentPlans(this.prisma, id, pair));
    const rooms: Awaited<ReturnType<SharedSeatingService['seatRoom']>>[] = [];
    for (const target of targets) rooms.push(await this.seatRoom(target, pair, dto.strategy, around ? partnerPlan! : null));

    const changedMeanwhile = () => new ConflictException('The seating of this room was just changed by someone else. Check it and try again.');
    const saved = await this.prisma
      .$transaction(
        async (tx) => {
          // Same lock as a one-class generate: whoever waits here sees what the other one did and is told to retry.
          // Always in the same order, so two teachers arranging the same rooms can't block each other for good.
          await tx.$queryRaw(Prisma.sql`SELECT id FROM rooms WHERE id = ANY(${roomIds}::uuid[]) ORDER BY id FOR UPDATE`);
          for (const room of rooms) {
            const then = plansBefore.get(room.target.roomId)!;
            const now = await this.currentPlans(tx, room.target.roomId, pair);
            const changed = pair.some((id) => now.get(id)?.id !== then.get(id)?.id || now.get(id)?.status !== then.get(id)?.status);
            const takenNow = await this.takenByThirdParty(tx, pair, room.target.roomId);
            if (changed || room.generated.assignments.some((a) => takenNow.has(a.seatId))) throw changedMeanwhile();
          }
          if (moves.length > 0) await this.moveStudents(tx, moves, actor);

          const ownPlans: SeatingPlan[] = [];
          for (const room of rooms) {
            const plans = await this.saveRoom(tx, room, { pair, around, strategy: dto.strategy, actor, old: plansBefore.get(room.target.roomId)! });
            ownPlans.push(plans[0]);
            if (!around) {
              const replaced = plansBefore.get(room.target.roomId)!.has(partner.examSessionId);
              await this.notifyPartner(tx, partner, examSessionId, plans[1], room.target, actor, replaced);
            }
          }
          return ownPlans;
        },
        { maxWait: 10_000, timeout: 30_000 },
      )
      .catch((err) => {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw changedMeanwhile();
        throw err;
      });

    for (const sessionId of around ? [examSessionId] : pair) await this.examSessionsService.maybeAdvanceToReadyForFinalization(sessionId);
    return {
      ...this.seatingEngine.toSummary(saved[0]),
      ...(targets.length > 1 ? { also_arranged_room_ids: roomIds.slice(1) } : {}),
    };
  }

  /**
   * When one class is too big for `asked` to alternate: who should change rooms, and every room that has to be seated
   * again because of it (`asked` first). Null when nothing can or needs to be improved. Only rooms both exams use, which
   * neither has finalized, that no third exam uses, and whose students are recorded room by room.
   */
  private async balance(asked: RoomTarget, pair: string[]): Promise<{ targets: RoomTarget[]; moves: RoomMove[] } | null> {
    const [ownId, otherId] = pair;
    const onePaper = (students: StudentToSeatInput[]) => new Set(students.map((s) => s.quizId)).size === 1;
    if (!onePaper(asked.mine) || !onePaper(asked.theirs)) return null; // several papers in a class already mix
    if (asked.mine[0].subjectId === asked.theirs[0].subjectId) return null; // the same subject: nothing to alternate
    const askedSeats = await this.prisma.roomSeat.findMany({ where: { roomId: asked.roomId } });
    if (alternationExcess({ own: asked.mine.length, other: asked.theirs.length, colours: seatColours(askedSeats) }) === 0) return null;

    const rows = await this.prisma.examSessionRoom.findMany({
      where: { examSessionId: { in: pair } },
      include: { room: true, examSession: { select: { sessionDate: true, startTime: true, endTime: true } }, _count: { select: { students: true } } },
    });
    const rowOf = (sessionId: string, roomId: string) => rows.find((r) => r.examSessionId === sessionId && r.roomId === roomId);
    const sharedIds = [...new Set(rows.map((r) => r.roomId))].filter((id) =>
      pair.every((sessionId) => (rowOf(sessionId, id)?._count.students ?? 0) > 0),
    );
    if (!sharedIds.includes(asked.roomId) || sharedIds.length < 2) return null;

    const quizIds = (await Promise.all(pair.map((id) => this.roomHolds.sessionQuizIds(this.prisma, id)))).flat();
    const [usable, seatRows, ...heldByThird] = await Promise.all([
      this.roomHolds.usableSeatCounts(this.prisma, sharedIds),
      this.prisma.roomSeat.findMany({ where: { roomId: { in: sharedIds } } }),
      ...pair.map((sessionId) => {
        const { sessionDate, startTime, endTime } = rowOf(sessionId, asked.roomId)!.examSession;
        return this.roomHolds.heldSeatsByRoom(this.prisma, sharedIds, { date: sessionDate, start: startTime, end: endTime }, quizIds);
      }),
    ]);

    const sitting = new Map<string, { mine: StudentToSeatInput[]; theirs: StudentToSeatInput[] }>();
    const counts: SharedRoomCounts[] = [];
    for (const roomId of sharedIds) {
      if (heldByThird.some((held) => (held.get(roomId) ?? 0) > 0)) continue;
      const plans = await this.currentPlans(this.prisma, roomId, pair);
      if ([...plans.values()].some((p) => p.status === SeatingPlanStatus.FINALIZED)) continue;
      const [mine, theirs] = await Promise.all(pair.map(async (id) => (await this.seatingEngine.resolveCohort(id, rowOf(id, roomId)!.id, roomId)).students));
      if (!onePaper(mine) || !onePaper(theirs) || mine[0].quizId !== asked.mine[0].quizId || theirs[0].quizId !== asked.theirs[0].quizId) continue;
      sitting.set(roomId, { mine, theirs });
      counts.push({
        roomId,
        own: mine.length,
        other: theirs.length,
        // What both exams were given counts as used, also places kept for detained students.
        free: Math.max(0, (usable.get(roomId) ?? 0) - rowOf(ownId, roomId)!.allocatedCapacity - rowOf(otherId, roomId)!.allocatedCapacity),
        colours: seatColours(seatRows.filter((s) => s.roomId === roomId)),
      });
    }

    const after = balanceSharedRooms(counts, asked.roomId);
    const label = (roomId: string) => roomLabel(rowOf(ownId, roomId)!.room);
    const changed = after.filter((c, i) => c.own !== counts[i].own || c.other !== counts[i].other);
    if (!changed.some((c) => c.roomId === asked.roomId)) return null;
    // The asked room first, then the others by name.
    changed.sort((a, b) => Number(b.roomId === asked.roomId) - Number(a.roomId === asked.roomId) || label(a.roomId).localeCompare(label(b.roomId), undefined, { numeric: true }));

    // Each class is dealt out again over the changed rooms the way allocation does it: class by class in roll-number
    // order, rooms by building and number — so neighbouring roll numbers stay together.
    const targets = new Map<string, RoomTarget>(
      changed.map((c) => [c.roomId, { roomId: c.roomId, label: label(c.roomId), mine: [], theirs: [], moved: new Map(pair.map((id) => [id, { in: 0, out: 0 }])) }]),
    );
    const name = (roomId: string) => {
      const { room } = rowOf(ownId, roomId)!;
      return `${room.building}\u0000${room.roomNumber}`;
    };
    const inOrder = [...changed].sort((a, b) => name(a.roomId).localeCompare(name(b.roomId), undefined, { numeric: true }) || a.roomId.localeCompare(b.roomId));
    const moves: RoomMove[] = [];
    for (const [side, count, sessionId] of [['mine', 'own', ownId], ['theirs', 'other', otherId]] as const) {
      const wasIn = new Map(inOrder.flatMap((c) => sitting.get(c.roomId)![side].map((s) => [s.studentId, c.roomId] as const)));
      const queue = orderByClassAndRoll(inOrder.flatMap((c) => sitting.get(c.roomId)![side]));
      for (const c of inOrder) {
        const target = targets.get(c.roomId)!;
        target[side] = queue.splice(0, c[count]);
        for (const student of target[side]) {
          const from = wasIn.get(student.studentId)!;
          if (from === c.roomId) continue;
          target.moved.get(sessionId)!.in += 1;
          targets.get(from)!.moved.get(sessionId)!.out += 1;
          moves.push({ sessionId, quizId: student.quizId, studentId: student.studentId, from: rowOf(sessionId, from)!.id, to: rowOf(sessionId, c.roomId)!.id });
        }
      }
    }
    return { targets: [...targets.values()], moves };
  }

  /** Changes the recorded room of each student, with the rooms' per-quiz counts and seat totals. */
  private async moveStudents(tx: Prisma.TransactionClient, moves: RoomMove[], actor: AuthenticatedUser): Promise<void> {
    const gone = await tx.examSessionRoomStudent.deleteMany({
      where: { OR: moves.map((m) => ({ examSessionRoomId: m.from, quizId: m.quizId, studentId: m.studentId })) },
    });
    if (gone.count !== moves.length) throw new ConflictException('The student list was just changed by someone else. Check it and try again.');
    await tx.examSessionRoomStudent.createMany({ data: moves.map((m) => ({ examSessionRoomId: m.to, quizId: m.quizId, studentId: m.studentId })) });

    for (const rowId of [...new Set(moves.flatMap((m) => [m.from, m.to]))].sort()) {
      const [came, left] = [moves.filter((m) => m.to === rowId), moves.filter((m) => m.from === rowId)];
      const change = came.length - left.length;
      const row = await tx.examSessionRoom.update({ where: { id: rowId }, data: { allocatedCapacity: { increment: change } } });
      const { quizId } = came[0] ?? left[0]; // one paper per exam here (see balance)
      await tx.examSessionRoomQuiz.update({
        where: { examSessionRoomId_quizId: { examSessionRoomId: rowId, quizId } },
        data: { studentCount: { increment: change } },
      });
      await this.auditHook.record(
        {
          actor,
          action: 'UPDATE',
          entityType: 'ExamSessionRoom',
          entityId: rowId,
          oldValue: { allocatedCapacity: row.allocatedCapacity - change },
          newValue: {
            allocatedCapacity: row.allocatedCapacity,
            reason: 'SHARED_ROOM_BALANCE',
            studentsIn: came.map((m) => m.studentId),
            studentsOut: left.map((m) => m.studentId),
          },
        },
        tx,
      );
    }
  }

  /** Works out the seats of one shared room (nothing is saved). `finalized`: the other exam's plan, when it can't move. */
  private async seatRoom(target: RoomTarget, pair: string[], strategy: ArrangeTogetherDto['strategy'], finalized: SeatingPlan | null) {
    // A finalized class counts as it was seated, whatever its student list says now: those seats are used either way.
    const theirById = new Map(target.theirs.map((s) => [s.studentId, s]));
    const finalizedSeats: SeatAssignment[] = finalized
      ? await this.prisma.seatingAssignment.findMany({
          where: { seatingPlanId: finalized.id },
          select: { seatId: true, studentId: true, quizId: true },
        })
      : [];
    const fixed = finalizedSeats.filter((a) => theirById.has(a.studentId));
    const leftoverSeats = new Set(finalizedSeats.filter((a) => !theirById.has(a.studentId)).map((a) => a.seatId));
    const seatedTheirs = finalized ? fixed.map((a) => theirById.get(a.studentId)!) : target.theirs;

    // Seats used by a third exam (one that overlaps only one of the two) are not available; the pair's own seats are.
    const thirdParty = await this.takenByThirdParty(this.prisma, pair, target.roomId);
    const roomSeats = await this.prisma.roomSeat.findMany({ where: { roomId: target.roomId } });
    const seats: SeatInput[] = roomSeats.map((s) => ({
      id: s.id,
      rowIndex: s.rowIndex,
      colIndex: s.colIndex,
      isActive: s.isActive && !thirdParty.has(s.id) && !leftoverSeats.has(s.id),
      isAccessible: s.isAccessible,
    }));
    const usable = seats.filter((s) => s.isActive).length;
    const everyone = [...target.mine, ...seatedTheirs];
    if (everyone.length > usable) {
      throw new ConflictException(
        `This room has ${usable} usable seats, but the two classes have ${everyone.length} students. Request another room for one of them.`,
      );
    }

    const generated = generateSeating({
      seats,
      students: finalized ? target.mine : everyone,
      strategy,
      seed: `${[...pair].sort().join(':')}:${target.roomId}`,
      ...(finalized ? { occupied: fixed.map((a) => ({ seatId: a.seatId, student: theirById.get(a.studentId)! })) } : {}),
    });
    return { target, seats, everyone, fixed, generated };
  }

  /** Replaces the old plans of one room and stores the new ones; returns them in the order of `pair` (own exam first). */
  private async saveRoom(
    tx: Prisma.TransactionClient,
    { target, seats, everyone, fixed, generated }: Awaited<ReturnType<SharedSeatingService['seatRoom']>>,
    { pair, around, strategy, actor, old: oldPlans }: { pair: string[]; around: boolean; strategy: ArrangeTogetherDto['strategy']; actor: AuthenticatedUser; old: Map<string, SeatingPlan> },
  ): Promise<SeatingPlan[]> {
    const { roomId } = target;
    const togetherId = randomUUID();
    const sides = [
      { sessionId: pair[0], students: target.mine },
      ...(around ? [] : [{ sessionId: pair[1], students: target.theirs }]),
    ];
    for (const side of sides) {
      const old = oldPlans.get(side.sessionId);
      if (!old) continue;
      // Guarded: a finalize running at this moment must win, never be undone.
      const { count } = await tx.seatingPlan.updateMany({
        where: { id: old.id, status: { not: SeatingPlanStatus.FINALIZED } },
        data: { status: SeatingPlanStatus.SUPERSEDED, version: { increment: 1 } },
      });
      if (count === 0) throw new ConflictException('This seating was just finalized. Reload the page and try again.');
      await this.auditHook.record(
        {
          actor,
          action: 'UPDATE',
          entityType: 'SeatingPlan',
          entityId: old.id,
          oldValue: { status: old.status },
          newValue: { status: SeatingPlanStatus.SUPERSEDED },
        },
        tx,
      );
    }

    const created: { id: string; sessionId: string; studentIds: Set<string> }[] = [];
    for (const side of sides) {
      const plan = await tx.seatingPlan.create({
        data: { examSessionId: side.sessionId, roomId, strategy, status: SeatingPlanStatus.DRAFT },
      });
      const studentIds = new Set(side.students.map((s) => s.studentId));
      await tx.seatingAssignment.createMany({
        data: generated.assignments.filter((a) => studentIds.has(a.studentId)).map((a) => ({ seatingPlanId: plan.id, ...a })),
      });
      created.push({ id: plan.id, sessionId: side.sessionId, studentIds });
    }

    // ADR-004: validate what was really stored — both classes at once, so a clash between them would be found.
    const stored = await tx.seatingAssignment.findMany({
      where: { seatingPlanId: { in: created.map((c) => c.id) } },
      select: { seatId: true, studentId: true, quizId: true },
    });
    const all = [...stored, ...fixed];
    const validation = validateSeating({ seats, assignments: all, students: everyone });
    if (validation.hardViolations.length > 0) {
      // Nothing is saved: both classes keep the seating they had.
      throw new ConflictException({
        message: 'The two classes could not be seated together in this room. Nothing was changed.',
        details: validation.hardViolations,
      });
    }

    const plans: SeatingPlan[] = [];
    for (const c of created) {
      const ownSeats = new Set(stored.filter((a) => c.studentIds.has(a.studentId)).map((a) => a.seatId));
      const part = partOf(validation, ownSeats, all, seats);
      const moved = target.moved.get(c.sessionId);
      const notices = [
        {
          type: SHARED_NOTICE_TYPE,
          message: around ? 'Seated around the other exam in this room.' : 'Seated together with the other exam in this room.',
          seatIdA: '',
          seatIdB: '',
          ...(around ? { around: true } : { together_id: togetherId }),
          ...(moved && moved.in + moved.out > 0 ? { moved_in: moved.in, moved_out: moved.out } : {}),
        },
        ...(generated.fallbackReason
          ? [
              {
                type: FALLBACK_NOTICE_TYPE,
                message: 'Both classes sit the same subject and batch, so seats were spread by roll number instead.',
                seatIdA: '',
                seatIdB: '',
                fallback_reason: generated.fallbackReason,
              },
            ]
          : []),
      ];
      const plan = await tx.seatingPlan.update({
        where: { id: c.id },
        data: {
          status: SeatingPlanStatus.VALIDATED,
          softConstraintScore: part.score,
          violationReport: [...part.softViolations, ...part.diagonalNotes, ...notices] as unknown as Prisma.InputJsonValue,
        },
      });
      plans.push(plan);
      await this.auditHook.record(
        {
          actor,
          action: 'CREATE',
          entityType: 'SeatingPlan',
          entityId: plan.id,
          newValue: { status: plan.status, roomId, strategy, sharedWithSessionId: pair.find((id) => id !== c.sessionId) },
        },
        tx,
      );
    }
    return plans;
  }

  private async partnerRooms(examSessionId: string, roomId: string): Promise<PartnerRoom[]> {
    const own = await this.prisma.examSessionRoom.findUnique({ where: { roomId_examSessionId: { roomId, examSessionId } } });
    if (!own) return [];
    return this.prisma.examSessionRoom.findMany({
      where: {
        roomId,
        examSessionId: { not: examSessionId },
        sessionDate: own.sessionDate,
        startTime: { lt: own.endTime },
        endTime: { gt: own.startTime },
        examSession: { status: { not: ExamSessionStatus.CANCELLED } },
      },
      orderBy: { startTime: 'asc' },
      include: PARTNER_INCLUDE,
    });
  }

  /** The other exam's seating may only be (re)made while that exam itself is at the seating step. */
  private partnerBlocked(partner: PartnerRoom): string | null {
    if (partner.examSession.roomRequests.length > 0) {
      return `"${partner.examSession.name}" is waiting for more rooms, so its seating can't be changed until the admin decides.`;
    }
    if (!ARRANGEABLE.includes(partner.examSession.status)) {
      return `"${partner.examSession.name}" is no longer at the seating step, so its seating can't be changed.`;
    }
    return null;
  }

  /** Each session's newest plan for the room that still counts (a FAILED one included, so it gets replaced). */
  private async currentPlans(client: PrismaService | Prisma.TransactionClient, roomId: string, sessionIds: string[]): Promise<Map<string, SeatingPlan>> {
    const rows = await client.seatingPlan.findMany({
      where: { roomId, examSessionId: { in: sessionIds }, status: { not: SeatingPlanStatus.SUPERSEDED } },
      orderBy: { generatedAt: 'asc' },
    });
    const map = new Map<string, SeatingPlan>();
    for (const row of rows) {
      const held = map.get(row.examSessionId);
      if (held && LIVE.includes(held.status as never) && !LIVE.includes(row.status as never)) continue;
      map.set(row.examSessionId, row);
    }
    return map;
  }

  private async takenByThirdParty(client: PrismaService | Prisma.TransactionClient, pair: string[], roomId: string): Promise<Set<string>> {
    const taken = new Set<string>();
    for (const id of pair) {
      for (const t of await this.seatingEngine.seatsTakenByOthers(client, id, roomId)) if (!pair.includes(t.examSessionId)) taken.add(t.seatId);
    }
    return taken;
  }

  private async notifyPartner(
    tx: Prisma.TransactionClient,
    partner: PartnerRoom,
    ownSessionId: string,
    plan: SeatingPlan,
    target: RoomTarget,
    actor: AuthenticatedUser,
    replaced: boolean,
  ): Promise<void> {
    const [arranger, ownQuizzes] = await Promise.all([
      tx.faculty.findFirst({ where: { userId: actor.id }, select: { name: true } }),
      tx.examSessionQuiz.findMany({ where: { examSessionId: ownSessionId, isActiveAttachment: true }, select: { quiz: { select: { title: true } } } }),
    ]);
    const recipients = new Set(partner.examSession.quizzes.map((q) => q.quiz.createdByFaculty.userId));
    recipients.delete(actor.id);
    for (const recipientId of recipients) {
      await this.notificationsOutbox.queue(tx, {
        recipientType: NotificationRecipientType.FACULTY,
        recipientId,
        eventType: NotificationEventType.SEATING_ARRANGED_TOGETHER,
        entityId: plan.id,
        entityVersion: plan.id,
        payload: {
          exam_session_id: partner.examSessionId,
          session_name: partner.examSession.name,
          room_label: target.label,
          arranged_by: arranger?.name ?? null,
          your_quiz_titles: partner.examSession.quizzes.map((q) => q.quiz.title).join(', '),
          other_quiz_titles: ownQuizzes.map((q) => q.quiz.title).join(', '),
          replaced,
          moved_in: target.moved.get(partner.examSessionId)?.in ?? 0,
          moved_out: target.moved.get(partner.examSessionId)?.out ?? 0,
        },
      });
    }
  }
}

/** One exam's share of a validation done over both: the findings that touch its own seats, and its own score. */
export function partOf(
  validation: ValidateSeatingResult,
  ownSeats: Set<string>,
  all: SeatAssignment[],
  seats: SeatInput[],
): Pick<ValidateSeatingResult, 'softViolations' | 'diagonalNotes'> & { score: number } {
  const touches = (v: { seatIdA: string; seatIdB: string }) => ownSeats.has(v.seatIdA) || ownSeats.has(v.seatIdB);
  const softViolations = validation.softViolations.filter(touches);
  const used = new Set(all.map((a) => a.seatId));
  const at = new Map(seats.filter((s) => used.has(s.id)).map((s) => [`${s.rowIndex}:${s.colIndex}`, s.id]));
  let pairs = 0;
  for (const s of seats) {
    if (!used.has(s.id)) continue;
    for (const other of [at.get(`${s.rowIndex}:${s.colIndex + 1}`), at.get(`${s.rowIndex + 1}:${s.colIndex}`)]) {
      if (other && (ownSeats.has(s.id) || ownSeats.has(other))) pairs += 1;
    }
  }
  const bad = new Set(softViolations.map((v) => `${v.seatIdA}:${v.seatIdB}`)).size;
  return { softViolations, diagonalNotes: validation.diagonalNotes.filter(touches), score: pairs === 0 ? 1 : 1 - bad / pairs };
}

