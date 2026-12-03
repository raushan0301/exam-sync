import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  DetainReason,
  ExamSession,
  ExamSessionStatus,
  NotificationEventType,
  NotificationRecipientType,
  Prisma,
  QuizStudentAssignmentStatus,
  SeatingPlanStatus,
} from '@exam-sync/db';
import { PrismaService } from '../../common/prisma/prisma.service';
import { DETAIN_REASON_LABELS } from '../../common/detain-reasons';
import { AuditHookService } from '../../common/audit/audit-hook.service';
import { NotificationsOutboxService } from '../../common/notifications-outbox/notifications-outbox.service';
import { AuthenticatedUser, ROLE } from '../../common/auth/auth.types';
import { ExamSessionsService, ExamSessionOwnershipService } from '../exam-session';
import { AllowStudentsDto, DetainStudentsDto, RosterEntryRefDto } from './dto/detain-students.dto';

/** Session steps in which detaining / allowing back is still possible (seating not finalized, exam not started). */
const CHANGEABLE_STATUSES: ExamSessionStatus[] = [
  ExamSessionStatus.DRAFT,
  ExamSessionStatus.ASSIGNING_STUDENTS,
  ExamSessionStatus.ROOM_ALLOCATION,
  ExamSessionStatus.SEATING_GENERATION,
];


export interface DetainResult {
  /** Rows whose detain state actually changed (already-detained / already-allowed rows are skipped). */
  changed: number;
  /** True when seating that was already generated (not finalized) was cleared and must be generated again. */
  seatingReset: boolean;
}

/**
 * Detaining a student = "not permitted to sit the exam", with a reason. The roster row stays ASSIGNED (the student
 * stays on the roster and stays busy for clash checks) with `detainedAt` set; room sizing, seating and attendance
 * leave detained students out.
 *
 * Allowed only before any room's seating is finalized. Seating splits each quiz's students across rooms by position
 * in a sorted list, so changing who sits shifts every room of the session: seating already generated (but not
 * finalized) is cleared and must be generated again.
 */
@Injectable()
export class StudentDetainService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditHook: AuditHookService,
    private readonly notificationsOutbox: NotificationsOutboxService,
    private readonly examSessionsService: ExamSessionsService,
    private readonly examSessionOwnershipService: ExamSessionOwnershipService,
  ) {}

  async detain(examSessionId: string, dto: DetainStudentsDto, actor: AuthenticatedUser): Promise<DetainResult> {
    const note = dto.note?.trim() || null;
    if (dto.reason === DetainReason.OTHER && !note) {
      throw new BadRequestException('Please describe the reason when choosing "Other".');
    }
    const session = await this.loadChangeableSession(examSessionId, actor);
    const rows = await this.loadRows(examSessionId, dto.entries);
    const toChange = rows.filter((r) => r.detainedAt === null);
    if (toChange.length === 0) return { changed: 0, seatingReset: false };

    return this.prisma.$transaction(async (tx) => {
      await this.assertNoFinalizedSeating(tx, examSessionId);
      const detainedAt = new Date();
      await tx.quizStudentAssignment.updateMany({
        where: { id: { in: toChange.map((r) => r.id) }, detainedAt: null },
        data: { detainedAt, detainReason: dto.reason, detainNote: note, detainedByUserId: actor.id },
      });
      const seatingReset = await this.clearGeneratedSeating(tx, examSessionId);

      // One audit row per student, written in a single INSERT (one round trip, however many students).
      await this.auditHook.recordMany(
        toChange.map((row) => ({
          actor,
          action: 'UPDATE' as const,
          entityType: 'QuizStudentAssignment',
          entityId: row.id,
          oldValue: { detained: false },
          newValue: { detained: true, detainReason: dto.reason, detainNote: note },
          reason: `Detained: ${DETAIN_REASON_LABELS[dto.reason]}${note ? ` — ${note}` : ''}`,
        })),
        tx,
      );
      await this.notificationsOutbox.queueMany(
        tx,
        toChange.map((row) => ({
          recipientType: NotificationRecipientType.STUDENT,
          recipientId: row.student.userId,
          eventType: NotificationEventType.STUDENT_DETAINED,
          entityId: row.id,
          entityVersion: detainedAt.toISOString(),
          payload: {
            exam_session_id: examSessionId,
            session_name: session.name,
            session_date: session.sessionDate.toISOString().slice(0, 10),
            quiz_title: row.quiz.title,
            reason: dto.reason,
            reason_label: DETAIN_REASON_LABELS[dto.reason],
            note,
          },
        })),
      );
      return { changed: toChange.length, seatingReset };
    }, { maxWait: 10_000, timeout: 60_000 });
  }

  async allow(examSessionId: string, dto: AllowStudentsDto, actor: AuthenticatedUser): Promise<DetainResult> {
    const session = await this.loadChangeableSession(examSessionId, actor);
    const rows = await this.loadRows(examSessionId, dto.entries);
    const toChange = rows.filter((r) => r.detainedAt !== null);
    if (toChange.length === 0) return { changed: 0, seatingReset: false };

    return this.prisma.$transaction(async (tx) => {
      await this.assertNoFinalizedSeating(tx, examSessionId);
      await this.assertRoomsHaveSpace(tx, examSessionId, toChange);
      const liftedAt = new Date();
      await tx.quizStudentAssignment.updateMany({
        where: { id: { in: toChange.map((r) => r.id) } },
        data: { detainedAt: null, detainReason: null, detainNote: null, detainedByUserId: null },
      });
      const seatingReset = await this.clearGeneratedSeating(tx, examSessionId);

      await this.auditHook.recordMany(
        toChange.map((row) => ({
          actor,
          action: 'UPDATE' as const,
          entityType: 'QuizStudentAssignment',
          entityId: row.id,
          oldValue: { detained: true, detainReason: row.detainReason, detainNote: row.detainNote },
          newValue: { detained: false },
          reason: 'Allowed to sit the exam',
        })),
        tx,
      );
      await this.notificationsOutbox.queueMany(
        tx,
        toChange.map((row) => ({
          recipientType: NotificationRecipientType.STUDENT,
          recipientId: row.student.userId,
          eventType: NotificationEventType.STUDENT_DETAIN_LIFTED,
          entityId: row.id,
          entityVersion: liftedAt.toISOString(),
          payload: {
            exam_session_id: examSessionId,
            session_name: session.name,
            session_date: session.sessionDate.toISOString().slice(0, 10),
            quiz_title: row.quiz.title,
          },
        })),
      );
      return { changed: toChange.length, seatingReset };
    }, { maxWait: 10_000, timeout: 60_000 });
  }

  /** The session's own faculty (owner / co-instructor) or an admin, and only before seating is finalized. */
  private async loadChangeableSession(examSessionId: string, actor: AuthenticatedUser): Promise<ExamSession> {
    const session = await this.examSessionsService.findById(examSessionId);
    const isAdmin = actor.roles.includes(ROLE.ADMIN);
    if (!isAdmin && !(await this.examSessionOwnershipService.isOwnerOrCoInstructor(examSessionId, actor))) {
      throw new NotFoundException();
    }
    if (!CHANGEABLE_STATUSES.includes(session.status)) {
      throw new ConflictException(
        'Students can only be detained or allowed back before seating is finalized. This session is already past that step.',
      );
    }
    return session;
  }

  private async loadRows(examSessionId: string, entries: RosterEntryRefDto[]) {
    const unique = [...new Map(entries.map((e) => [`${e.quiz_id}:${e.student_id}`, e])).values()];
    const rows = await this.prisma.quizStudentAssignment.findMany({
      where: {
        examSessionId,
        status: QuizStudentAssignmentStatus.ASSIGNED,
        OR: unique.map((e) => ({ quizId: e.quiz_id, studentId: e.student_id })),
      },
      include: { student: { select: { userId: true } }, quiz: { select: { title: true } } },
    });
    if (rows.length !== unique.length) {
      throw new NotFoundException('One or more of these students are not on this session\'s roster.');
    }
    return rows;
  }

  private async assertNoFinalizedSeating(tx: Prisma.TransactionClient, examSessionId: string): Promise<void> {
    const finalized = await tx.seatingPlan.count({ where: { examSessionId, status: SeatingPlanStatus.FINALIZED } });
    if (finalized > 0) {
      throw new ConflictException(
        'Seating is already finalized for at least one room of this session, so students can no longer be detained or allowed back.',
      );
    }
  }

  /** Generated-but-not-finalized seating no longer matches who sits; it is cleared so it is generated again. */
  private async clearGeneratedSeating(tx: Prisma.TransactionClient, examSessionId: string): Promise<boolean> {
    const { count } = await tx.seatingPlan.updateMany({
      where: { examSessionId, status: { notIn: [SeatingPlanStatus.SUPERSEDED, SeatingPlanStatus.FINALIZED] } },
      data: { status: SeatingPlanStatus.SUPERSEDED, version: { increment: 1 } },
    });
    return count > 0;
  }

  /**
   * Rooms are sized for the students who sit. A student detained before rooms were allocated has no room space; letting
   * them back afterwards needs the session's rooms to hold one more student of that quiz.
   */
  private async assertRoomsHaveSpace(
    tx: Prisma.TransactionClient,
    examSessionId: string,
    toChange: { quizId: string; studentId: string }[],
  ): Promise<void> {
    const roomBreakdown = await tx.examSessionRoomQuiz.findMany({
      where: { examSessionRoom: { examSessionId } },
      select: { quizId: true, studentCount: true },
    });
    if (roomBreakdown.length === 0) return; // no rooms yet: allocation will size for them
    const placedByQuiz = new Map<string, number>();
    for (const r of roomBreakdown) placedByQuiz.set(r.quizId, (placedByQuiz.get(r.quizId) ?? 0) + r.studentCount);

    const addedByQuiz = new Map<string, number>();
    for (const r of toChange) addedByQuiz.set(r.quizId, (addedByQuiz.get(r.quizId) ?? 0) + 1);
    const sittingRows = await tx.quizStudentAssignment.groupBy({
      by: ['quizId'],
      where: { examSessionId, quizId: { in: [...addedByQuiz.keys()] }, status: QuizStudentAssignmentStatus.ASSIGNED, detainedAt: null },
      _count: { _all: true },
    });
    const sittingByQuiz = new Map(sittingRows.map((r) => [r.quizId, r._count._all]));
    for (const [quizId, added] of addedByQuiz) {
      const sitting = sittingByQuiz.get(quizId) ?? 0;
      const placed = placedByQuiz.get(quizId) ?? 0;
      if (sitting + added > placed) {
        throw new ConflictException(
          `The rooms of this session hold ${placed} student(s) of this quiz and ${sitting} already sit, so ${added} more cannot be allowed back. Ask for more rooms first.`,
        );
      }
    }

    // Rooms whose exact students were recorded (after a "more rooms" request) only seat students on their lists.
    const listed = await tx.examSessionRoomStudent.findMany({
      where: { examSessionRoom: { examSessionId } },
      select: { quizId: true, studentId: true },
    });
    if (listed.length === 0) return;
    const listedKeys = new Set(listed.map((m) => `${m.quizId}:${m.studentId}`));
    if (toChange.some((r) => !listedKeys.has(`${r.quizId}:${r.studentId}`))) {
      throw new ConflictException('This student has no place in the session\'s rooms. Ask for more rooms first.');
    }
  }
}
