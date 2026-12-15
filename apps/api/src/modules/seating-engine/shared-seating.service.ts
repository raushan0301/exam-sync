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
import { generateSeating, SeatAssignment, SeatInput, validateSeating, ValidateSeatingResult } from '@exam-sync/domain-logic';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditHookService } from '../../common/audit/audit-hook.service';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { roomLabel } from '../../common/room-label';
import { NotificationsOutboxService } from '../../common/notifications-outbox/notifications-outbox.service';
import { ExamSessionOwnershipService, ExamSessionsService } from '../exam-session';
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
type PartnerRoom = Prisma.ExamSessionRoomGetPayload<{ include: typeof PARTNER_INCLUDE }>;

/**
 * Two exams sharing one room, seated as if they were one class: papers (or batches) alternate across BOTH exams.
 *
 * Everything else stays separate: each exam session keeps its own seating plan, finalizes it itself and takes its own
 * attendance. Sharing was already agreed and approved when the room was allocated to both, so either faculty may
 * arrange both classes as long as the plans are not finalized; the other faculty is told. A finalized plan never
 * moves — the other class is fitted around it.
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
    const mineIds = new Set(mine.students.map((s) => s.studentId));
    if (theirs.students.some((s) => mineIds.has(s.studentId))) {
      throw new ConflictException('A student is listed in both exams, so the two classes cannot be seated together.');
    }

    // A finalized class counts as it was seated, whatever its student list says now: those seats are used either way.
    const theirById = new Map(theirs.students.map((s) => [s.studentId, s]));
    const finalizedSeats: SeatAssignment[] = around
      ? await this.prisma.seatingAssignment.findMany({
          where: { seatingPlanId: partnerPlan!.id },
          select: { seatId: true, studentId: true, quizId: true },
        })
      : [];
    const fixed = finalizedSeats.filter((a) => theirById.has(a.studentId));
    const leftoverSeats = new Set(finalizedSeats.filter((a) => !theirById.has(a.studentId)).map((a) => a.seatId));
    const seatedTheirs = around ? fixed.map((a) => theirById.get(a.studentId)!) : theirs.students;

    // Seats used by a third exam (one that overlaps only one of the two) are not available; the pair's own seats are.
    const thirdParty = await this.takenByThirdParty(this.prisma, pair, roomId);
    const roomSeats = await this.prisma.roomSeat.findMany({ where: { roomId } });
    const seats: SeatInput[] = roomSeats.map((s) => ({
      id: s.id,
      rowIndex: s.rowIndex,
      colIndex: s.colIndex,
      isActive: s.isActive && !thirdParty.has(s.id) && !leftoverSeats.has(s.id),
      isAccessible: s.isAccessible,
    }));
    const usable = seats.filter((s) => s.isActive).length;
    const everyone = [...mine.students, ...seatedTheirs];
    if (everyone.length > usable) {
      throw new ConflictException(
        `This room has ${usable} usable seats, but the two classes have ${everyone.length} students. Request another room for one of them.`,
      );
    }

    const generated = generateSeating({
      seats,
      students: around ? mine.students : everyone,
      strategy: dto.strategy,
      seed: `${[...pair].sort().join(':')}:${roomId}`,
      ...(around ? { occupied: fixed.map((a) => ({ seatId: a.seatId, student: theirById.get(a.studentId)! })) } : {}),
    });

    const togetherId = randomUUID();
    const label = roomLabel(own.room);
    const sides = [
      { sessionId: examSessionId, students: mine.students },
      ...(around ? [] : [{ sessionId: partner.examSessionId, students: theirs.students }]),
    ];

    const saved = await this.prisma
      .$transaction(
        async (tx) => {
          // Same lock as a one-class generate: whoever waits here sees what the other one did and is told to retry.
          await tx.$queryRaw(Prisma.sql`SELECT id FROM rooms WHERE id = ${roomId}::uuid FOR UPDATE`);
          const now = await this.currentPlans(tx, roomId, pair);
          const changed = pair.some((id) => now.get(id)?.id !== before.get(id)?.id || now.get(id)?.status !== before.get(id)?.status);
          const takenNow = await this.takenByThirdParty(tx, pair, roomId);
          if (changed || generated.assignments.some((a) => takenNow.has(a.seatId))) {
            throw new ConflictException('The seating of this room was just changed by someone else. Check it and try again.');
          }

          for (const side of sides) {
            const old = now.get(side.sessionId);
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
              data: { examSessionId: side.sessionId, roomId, strategy: dto.strategy, status: SeatingPlanStatus.DRAFT },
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
            const notices = [
              {
                type: SHARED_NOTICE_TYPE,
                message: around ? 'Seated around the other exam in this room.' : 'Seated together with the other exam in this room.',
                seatIdA: '',
                seatIdB: '',
                ...(around ? { around: true } : { together_id: togetherId }),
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
                newValue: { status: plan.status, roomId, strategy: dto.strategy, sharedWithSessionId: pair.find((id) => id !== c.sessionId) },
              },
              tx,
            );
          }

          if (!around) await this.notifyPartner(tx, partner, examSessionId, plans[1], label, actor, !!partnerPlan);
          return plans;
        },
        { maxWait: 10_000, timeout: 30_000 },
      )
      .catch((err) => {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw new ConflictException('The seating of this room was just changed by someone else. Check it and try again.');
        }
        throw err;
      });

    for (const side of sides) await this.examSessionsService.maybeAdvanceToReadyForFinalization(side.sessionId);
    return this.seatingEngine.toSummary(saved[0]);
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
    label: string,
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
          room_label: label,
          arranged_by: arranger?.name ?? null,
          your_quiz_titles: partner.examSession.quizzes.map((q) => q.quiz.title).join(', '),
          other_quiz_titles: ownQuizzes.map((q) => q.quiz.title).join(', '),
          replaced,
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

