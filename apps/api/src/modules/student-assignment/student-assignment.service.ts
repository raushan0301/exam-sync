import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  ExamSession,
  ExamSessionStatus,
  ImportJob,
  Prisma,
  QuizStudentAssignment,
  QuizStudentAssignmentStatus,
  SeatingPlanStatus,
} from '@exam-sync/db';
import { PrismaService } from '../../common/prisma/prisma.service';
import { runSerializable } from '../../common/prisma/serializable-transaction';
import { AuditHookService } from '../../common/audit/audit-hook.service';
import { ImportJobsService } from '../../common/import-jobs/import-jobs.service';
import { ImportRowResult } from '../../common/import-jobs/import-jobs.types';
import { PaginatedResult, PaginationParams, cursorFindManyArgs, resolveLimit, toPaginatedResult } from '../../common/pagination/paginate';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { ExamSessionsService, ExamSessionOwnershipService } from '../exam-session';
import { ConflictEngineService } from '../conflict-engine';
import { QuizzesService } from '../quiz';
import { StudentsService } from '../students';
import { EnrollmentsService } from '../enrollment';
import { AddRosterEntryDto } from './dto/add-roster-entry.dto';
import { AddRosterEntriesDto } from './dto/add-roster-entries.dto';
import { ROSTER_CHANGEABLE_STATUSES, assertNoFinalizedSeating, clearGeneratedSeating, releaseListedPlace, reserveRoomSpace } from './roster-seating-guards';
import { RoomHoldsService } from '../../common/room-holds/room-holds.service';
import { RemoveRosterEntryDto } from './dto/remove-roster-entry.dto';

/** Either the top-level PrismaService or an interactive-transaction client. */
type PrismaOrTx = PrismaService | Prisma.TransactionClient;

export type RosterView = 'all' | 'active' | 'detained' | 'removed';
export const ROSTER_VIEWS: RosterView[] = ['all', 'active', 'detained', 'removed'];

export type RosterRow = QuizStudentAssignment & {
  quizTitle: string;
  subjectCode: string;
  studentName: string;
  studentRollNumber: string;
  batchLabel: string;
  seat: { room: string; seatLabel: string; finalized: boolean } | null;
};
export type RosterPage = PaginatedResult<RosterRow> & { counts: { all: number; active: number; detained: number; removed: number } };

export interface RosterCandidates {
  batches: { id: string; label: string; total: number; onRoster: number }[];
  students: { id: string; name: string; rollNumber: string; batchId: string; batchLabel: string; onRoster: boolean; otherQuizTitle: string | null }[];
}

export interface RosterSkip {
  student_id: string;
  name: string | null;
  roll_number: string | null;
  reason: 'NOT_FOUND' | 'NOT_ELIGIBLE' | 'CLASH' | 'OTHER_QUIZ';
  message: string;
}
export interface AddRosterEntriesResult {
  added: number;
  already_on_roster: number;
  skipped: RosterSkip[];
}

/** "2024 A/A1" — year, section, and the subsection when it differs (same as the quiz list). */
function batchLabel(batch: { year: string; section: string; subsection: string }): string {
  return `${batch.year} ${batch.section}${batch.subsection && batch.subsection !== batch.section ? `/${batch.subsection}` : ''}`;
}

/** Room number alone when it already names the block ("A-101"), else "Building 101" (same rule as the overview). */
function roomLabel(room: { building: string; roomNumber: string }): string {
  return /[a-z]/i.test(room.roomNumber) ? room.roomNumber : `${room.building} ${room.roomNumber}`;
}

/** Chunk size for the assignment-generation loop (EC-034: "chunked into sub-transactions ... e.g., batches of 500" — the doc gives this as an example, not a mandated exact number; 200 keeps each transaction small while still batching). */
const ASSIGNMENT_CHUNK_SIZE = 200;

/**
 * Owns `quiz_student_assignments` (ARCHITECTURE.md §P, IMPLEMENTATION_PLAN.md
 * Phase 9). No real queue infrastructure exists yet (workers/* are Phase 0
 * skeletons; BullMQ/Redis land in Phase 15) — same disclosed precedent as
 * Phase 3's `ImportJobsService`: eligibility-derivation processing here is
 * synchronous-but-chunked, and the response shape (`{job_id, ...}` via
 * `ImportJobsService`) already matches what a real async queue would
 * produce, so callers won't need to change when Phase 15 lands.
 *
 * Phase 10 wires the REAL Conflict Engine's BR-019 check into BOTH
 * assignment-creation paths here (`assignStudents`, `addRosterEntry`) —
 * not just into exam-session attach/reschedule. BR-019's invariant is
 * ultimately about `quiz_student_assignment` rows (ARCHITECTURE.md §Q:
 * "student has ANOTHER quiz_student_assignment ... overlapping"); checking
 * only at attach-time would leave a real race open — two sessions with no
 * assignments yet can each pass an attach-time check, then each
 * `assign-students` independently, producing two genuinely-overlapping
 * assignments neither attach-time check ever saw. Each per-quiz batch (and
 * each manual add) therefore re-checks and writes atomically inside a
 * `SERIALIZABLE` transaction (`runSerializable`), same as
 * exam-sessions.service.ts. Anything past the ASSIGNING_STUDENTS state
 * (ROOM_ALLOCATION onward) remains Phase 11+, out of scope here.
 */
@Injectable()
export class StudentAssignmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditHook: AuditHookService,
    private readonly importJobsService: ImportJobsService,
    private readonly examSessionsService: ExamSessionsService,
    private readonly conflictEngine: ConflictEngineService,
    private readonly quizzesService: QuizzesService,
    private readonly studentsService: StudentsService,
    private readonly enrollmentsService: EnrollmentsService,
    private readonly examSessionOwnershipService: ExamSessionOwnershipService,
    private readonly roomHolds: RoomHoldsService,
  ) {}

  /**
   * `POST /exam-sessions/{id}/assign-students` — ADMIN only (enforced at
   * the controller). ARCHITECTURE.md §AD-2's DRAFT->ASSIGNING_STUDENTS
   * transition: only permitted while the session is DRAFT and has at
   * least one actively-attached quiz (both attach-time invariants from
   * Phase 8 guarantee every attached quiz is already APPROVED). For each
   * attached quiz, derives its eligible roster (BR-005, via
   * `EnrollmentsService.findEligibleStudentIds`) and upserts an ASSIGNED
   * `quiz_student_assignment` row per (quiz, student) pair — idempotent by
   * construction (`UNIQUE(quiz_id, student_id)`): re-running against an
   * already-assigned pair is a no-op, and a previously-CANCELLED pair
   * (e.g. from a roster removal before this ran) is reactivated. Once
   * generation completes, the session transitions DRAFT -> ASSIGNING_STUDENTS;
   * calling this again on the same session afterward correctly 409s (not
   * DRAFT), which is this endpoint's own idempotency guard at the session
   * level.
   */
  async assignStudents(
    examSessionId: string,
    actor: AuthenticatedUser,
  ): Promise<{ importJob: ImportJob; examSession: ExamSession }> {
    const session = await this.examSessionsService.findById(examSessionId);
    if (!(await this.examSessionOwnershipService.isOwnerOrCoInstructor(examSessionId, actor))) {
      throw new NotFoundException(); // IDOR-safe — mirrors quizzes.service.ts's own PATCH convention.
    }
    if (session.status !== ExamSessionStatus.DRAFT) {
      throw new ConflictException(
        `Exam session is in status "${session.status}" and students can only be assigned while DRAFT.`,
      );
    }

    const attachments = await this.prisma.examSessionQuiz.findMany({
      where: { examSessionId, isActiveAttachment: true },
      select: { quizId: true },
    });
    if (attachments.length === 0) {
      throw new ConflictException('At least one quiz must be attached before assigning students.');
    }

    const results: ImportRowResult[] = [];
    let successCount = 0;
    let failureCount = 0;
    let rowNumber = 0;

    // BR-019 inside this session: a student already sitting one of its quizzes can't also sit another one at the
    // same time (enrolments can change after the quizzes were attached). First quiz wins; the rest are reported.
    const existingInSession = await this.prisma.quizStudentAssignment.findMany({
      where: { examSessionId, status: QuizStudentAssignmentStatus.ASSIGNED },
      select: { studentId: true, quizId: true },
    });
    const sittingQuizByStudent = new Map<string, { quizId: string; title: string }>();
    for (const row of existingInSession ?? []) {
      sittingQuizByStudent.set(row.studentId, { quizId: row.quizId, title: '' });
    }

    for (const { quizId } of attachments) {
      const quiz = await this.quizzesService.findById(quizId);
      const batchIds = await this.quizzesService.getBatchIds(quizId);
      const allEligibleStudentIds = await this.enrollmentsService.findEligibleStudentIds(
        quiz.subjectId,
        batchIds,
        quiz.academicYear,
        quiz.semester,
      );
      const eligibleStudentIds: string[] = [];
      for (const studentId of allEligibleStudentIds) {
        const sitting = sittingQuizByStudent.get(studentId);
        if (sitting && sitting.quizId !== quizId) {
          const other = sitting.title || (await this.quizzesService.findById(sitting.quizId)).title;
          sitting.title = other;
          rowNumber += 1;
          failureCount++;
          results.push({
            row: rowNumber,
            status: 'FAILURE',
            error: `Student already sits "${other}" in this exam session and cannot also sit "${quiz.title}" at the same time (BR-019).`,
          });
          continue;
        }
        eligibleStudentIds.push(studentId);
        sittingQuizByStudent.set(studentId, { quizId, title: quiz.title });
      }

      // Check-then-write, atomically, per quiz: the real BR-019 check
      // (against this quiz's whole eligible roster) and every one of that
      // quiz's assignment upserts happen inside ONE SERIALIZABLE
      // transaction, so a concurrent assign-students/roster-add for a
      // DIFFERENT, overlapping-time session touching the same student
      // can't race past this one undetected (ADR-003).
      const quizResults = await runSerializable(
        this.prisma,
        async (tx) => {
          const conflictResult = await this.conflictEngine.checkSessionAssembly(
            {
              examSessionId,
              quizIds: [quizId],
              sessionDate: session.sessionDate,
              startTime: session.startTime,
              endTime: session.endTime,
            },
            tx,
          );
          // Conflict Engine messages already carry the student's name/roll
          // number and the conflicting session's name (see
          // ConflictEngineService.checkSessionAssembly) — reuse that
          // human-readable text per student instead of building a fresh
          // message from the raw id here.
          const conflictMessageByStudentId = new Map(
            conflictResult.hard.filter((d) => d.type === 'STUDENT_OVERLAP' && d.studentId).map((d) => [d.studentId!, d.message]),
          );

          const rows: ImportRowResult[] = [];
          const canBulkWrite =
            typeof tx.quizStudentAssignment.createMany === 'function' &&
            typeof tx.quizStudentAssignment.updateMany === 'function';

          if (canBulkWrite) {
            const assignableIds: string[] = [];
            for (const studentId of eligibleStudentIds) {
              const conflictMessage = conflictMessageByStudentId.get(studentId);
              if (conflictMessage) {
                rows.push({ row: 0, status: 'FAILURE', error: conflictMessage });
              } else {
                assignableIds.push(studentId);
              }
            }

            const now = new Date();
            for (const chunk of this.chunk(assignableIds, ASSIGNMENT_CHUNK_SIZE)) {
              const existing = await tx.quizStudentAssignment.findMany({
                where: { quizId, studentId: { in: chunk } },
                select: { studentId: true },
              });
              const existingSet = new Set(existing.map((r) => r.studentId));
              const toUpdate = chunk.filter((id) => existingSet.has(id));
              const toCreate = chunk.filter((id) => !existingSet.has(id));

              if (toUpdate.length > 0) {
                await tx.quizStudentAssignment.updateMany({
                  where: { quizId, studentId: { in: toUpdate } },
                  data: {
                    examSessionId,
                    status: QuizStudentAssignmentStatus.ASSIGNED,
                    assignedAt: now,
                    cancelledAt: null,
                  },
                });
              }
              if (toCreate.length > 0) {
                await tx.quizStudentAssignment.createMany({
                  data: toCreate.map((studentId) => ({
                    quizId,
                    examSessionId,
                    studentId,
                    status: QuizStudentAssignmentStatus.ASSIGNED,
                  })),
                  skipDuplicates: true,
                });
              }
              for (const studentId of chunk) {
                rows.push({ row: 0, status: 'SUCCESS', id: `${quizId}:${studentId}` });
              }
            }
          } else {
            for (const chunk of this.chunk(eligibleStudentIds, ASSIGNMENT_CHUNK_SIZE)) {
              for (const studentId of chunk) {
                const conflictMessage = conflictMessageByStudentId.get(studentId);
                if (conflictMessage) {
                  rows.push({
                    row: 0, // renumbered below, once merged across all quizzes
                    status: 'FAILURE',
                    error: conflictMessage,
                  });
                  continue;
                }
                try {
                  await this.upsertAssignment(quizId, examSessionId, studentId, tx);
                  rows.push({ row: 0, status: 'SUCCESS', id: `${quizId}:${studentId}` });
                } catch (err) {
                  rows.push({
                    row: 0,
                    status: 'FAILURE',
                    error: err instanceof Error ? err.message : 'Unknown error',
                  });
                }
              }
            }
          }
          return rows;
        },
        { maxWait: 10_000, timeout: 60_000 },
      );

      for (const row of quizResults) {
        rowNumber += 1;
        results.push({ ...row, row: rowNumber });
        if (row.status === 'SUCCESS') {
          successCount++;
        } else {
          failureCount++;
        }
      }
    }

    const updatedSession = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.examSession.update({
        where: { id: examSessionId },
        data: { status: ExamSessionStatus.ASSIGNING_STUDENTS, version: { increment: 1 } },
      });

      await this.auditHook.record(
        {
          actor,
          action: 'UPDATE',
          entityType: 'ExamSession',
          entityId: examSessionId,
          oldValue: { status: session.status },
          newValue: { status: updated.status, assignmentsCreated: successCount },
        },
        tx,
      );

      return updated;
    });

    const importJob = await this.importJobsService.create({
      resourceType: 'quiz_student_assignments',
      totalRows: rowNumber,
      successCount,
      failureCount,
      results,
      createdByUserId: actor.id,
    });

    return { importJob, examSession: updatedSession };
  }

  /**
   * `GET /exam-sessions/{id}/roster` — ADMIN or a FACULTY who owns at
   * least one actively-attached quiz (reuses `ExamSessionsService`'s own
   * scoped-GET rule, §exam-sessions-access.repository.ts — a faculty who
   * clears that gate sees the WHOLE roster, same session-level granularity
   * already established by `GET /exam-sessions/{id}` in Phase 8, not
   * filtered further to just their own quiz's assignees).
   */
  async getRoster(
    examSessionId: string,
    actor: AuthenticatedUser,
    params: PaginationParams & { status?: QuizStudentAssignmentStatus; detained?: boolean; view?: RosterView; q?: string },
  ): Promise<RosterPage> {
    await this.examSessionsService.findByIdScoped(examSessionId, actor);

    const limit = resolveLimit(params.limit);
    const q = params.q?.trim();
    const viewWhere: Prisma.QuizStudentAssignmentWhereInput =
      params.view === 'active'
        ? { status: QuizStudentAssignmentStatus.ASSIGNED, detainedAt: null }
        : params.view === 'detained'
          ? { status: QuizStudentAssignmentStatus.ASSIGNED, detainedAt: { not: null } }
          : params.view === 'removed'
            ? { status: QuizStudentAssignmentStatus.CANCELLED }
            : params.view === 'all'
              ? { status: { not: QuizStudentAssignmentStatus.CANCELLED } }
              : {};
    const where: Prisma.QuizStudentAssignmentWhereInput = {
      examSessionId,
      ...viewWhere,
      ...(params.status ? { status: params.status } : {}),
      ...(params.detained === undefined ? {} : { detainedAt: params.detained ? { not: null } : null }),
      ...(q
        ? {
            student: {
              OR: [{ name: { contains: q, mode: 'insensitive' } }, { rollNumber: { contains: q, mode: 'insensitive' } }],
            },
          }
        : {}),
    };

    const [rows, grouped] = await Promise.all([
      this.prisma.quizStudentAssignment.findMany({
        where,
        // Roll-number order (id breaks ties so the cursor stays stable).
        orderBy: [{ student: { rollNumber: 'asc' } }, { id: 'asc' }],
        // Labels come from this row's own quiz/student relations, so they stay right after a quiz is detached.
        include: {
          quiz: { select: { title: true, subject: { select: { code: true } } } },
          student: { select: { name: true, rollNumber: true, batch: { select: { year: true, section: true, subsection: true } } } },
        },
        ...cursorFindManyArgs(params.cursor, limit),
      }),
      this.prisma.quizStudentAssignment.groupBy({
        by: ['status'],
        where: { examSessionId },
        _count: { _all: true },
      }),
    ]);
    const detainedCount = await this.prisma.quizStudentAssignment.count({
      where: { examSessionId, status: QuizStudentAssignmentStatus.ASSIGNED, detainedAt: { not: null } },
    });
    const countOf = (status: QuizStudentAssignmentStatus) => grouped.find((g) => g.status === status)?._count._all ?? 0;
    const removed = countOf(QuizStudentAssignmentStatus.CANCELLED);
    const all = grouped.reduce((sum, g) => sum + g._count._all, 0) - removed;

    // Seats from the seating generated so far (validated or finalized), so faculty see where each student sits.
    const page = rows.slice(0, limit);
    const seated = page.filter((r) => r.status === QuizStudentAssignmentStatus.ASSIGNED && !r.detainedAt);
    const seats = seated.length
      ? await this.prisma.seatingAssignment.findMany({
          where: {
            studentId: { in: seated.map((r) => r.studentId) },
            seatingPlan: { examSessionId, status: { in: [SeatingPlanStatus.VALIDATED, SeatingPlanStatus.FINALIZED] } },
          },
          select: {
            studentId: true,
            quizId: true,
            seat: { select: { seatLabel: true } },
            seatingPlan: { select: { status: true, room: { select: { building: true, roomNumber: true } } } },
          },
        })
      : [];
    const seatFor = new Map(seats.map((s) => [`${s.quizId}|${s.studentId}`, s]));

    const withLabels = rows.map((row) => {
      const { quiz, student, ...assignment } = row;
      const seat = assignment.detainedAt ? undefined : seatFor.get(`${row.quizId}|${row.studentId}`);
      return {
        ...assignment,
        quizTitle: quiz.title,
        subjectCode: quiz.subject.code,
        studentName: student.name,
        studentRollNumber: student.rollNumber,
        batchLabel: batchLabel(student.batch),
        seat: seat
          ? {
              room: roomLabel(seat.seatingPlan.room),
              seatLabel: seat.seat.seatLabel,
              finalized: seat.seatingPlan.status === SeatingPlanStatus.FINALIZED,
            }
          : null,
      };
    });

    return { ...toPaginatedResult(withLabels, limit), counts: { all, active: all - detainedCount, detained: detainedCount, removed } };
  }

  /**
   * `GET /exam-sessions/{id}/roster/candidates?quiz_id=` — who could be added to one attached quiz: every student eligible
   * for it (BR-005), grouped by section, each flagged when already on this quiz's roster or sitting another quiz of this
   * session. Clashes with other exams are only found when adding (they are skipped and reported then).
   */
  async getRosterCandidates(examSessionId: string, quizId: string, actor: AuthenticatedUser): Promise<RosterCandidates> {
    await this.examSessionsService.findById(examSessionId);
    if (!(await this.examSessionOwnershipService.isOwnerOrCoInstructor(examSessionId, actor))) {
      throw new NotFoundException();
    }
    const attachment = await this.prisma.examSessionQuiz.findFirst({ where: { examSessionId, quizId, isActiveAttachment: true } });
    if (!attachment) {
      throw new NotFoundException('Quiz is not actively attached to this exam session.');
    }
    const quiz = await this.quizzesService.findById(quizId);
    const batchIds = await this.quizzesService.getBatchIds(quizId);
    const eligibleIds = await this.enrollmentsService.findEligibleStudentIds(quiz.subjectId, batchIds, quiz.academicYear, quiz.semester);

    const [students, sitting] = await Promise.all([
      eligibleIds.length
        ? this.prisma.student.findMany({
            where: { id: { in: eligibleIds } },
            orderBy: { rollNumber: 'asc' },
            select: { id: true, name: true, rollNumber: true, batchId: true, batch: { select: { year: true, section: true, subsection: true } } },
          })
        : Promise.resolve([]),
      this.prisma.quizStudentAssignment.findMany({
        where: { examSessionId, status: QuizStudentAssignmentStatus.ASSIGNED },
        select: { studentId: true, quizId: true, quiz: { select: { title: true } } },
      }),
    ]);
    const sittingByStudent = new Map(sitting.map((s) => [s.studentId, s]));

    const batches = new Map<string, { id: string; label: string; total: number; onRoster: number }>();
    const items = students.map((s) => {
      const label = batchLabel(s.batch);
      const entry = batches.get(s.batchId) ?? { id: s.batchId, label, total: 0, onRoster: 0 };
      const here = sittingByStudent.get(s.id);
      const onRoster = here?.quizId === quizId;
      entry.total += 1;
      if (onRoster) entry.onRoster += 1;
      batches.set(s.batchId, entry);
      return {
        id: s.id,
        name: s.name,
        rollNumber: s.rollNumber,
        batchId: s.batchId,
        batchLabel: label,
        onRoster,
        otherQuizTitle: here && !onRoster ? here.quiz.title : null,
      };
    });

    return { batches: [...batches.values()].sort((a, b) => a.label.localeCompare(b.label)), students: items };
  }

  /**
   * `POST /exam-sessions/{id}/roster` — add many students to one attached quiz at once. Same rules as the single add
   * (eligibility, BR-019 clashes with other exams and with this session's other quizzes, room space, seating cleared),
   * but students who can't be added are skipped and reported instead of failing the whole request.
   */
  async addRosterEntries(examSessionId: string, dto: AddRosterEntriesDto, actor: AuthenticatedUser): Promise<AddRosterEntriesResult> {
    const session = await this.examSessionsService.findById(examSessionId);
    if (!(await this.examSessionOwnershipService.isOwnerOrCoInstructor(examSessionId, actor))) {
      throw new NotFoundException();
    }
    if (session.status === ExamSessionStatus.CANCELLED) {
      throw new ConflictException('Exam session is CANCELLED and its roster cannot be modified.');
    }
    if (!ROSTER_CHANGEABLE_STATUSES.includes(session.status)) {
      throw new ConflictException('Students can only be added before seating is finalized. This session is already past that step.');
    }
    const attachment = await this.prisma.examSessionQuiz.findFirst({
      where: { examSessionId, quizId: dto.quiz_id, isActiveAttachment: true },
    });
    if (!attachment) {
      throw new NotFoundException('Quiz is not actively attached to this exam session.');
    }

    const quiz = await this.quizzesService.findById(dto.quiz_id);
    const batchIds = await this.quizzesService.getBatchIds(dto.quiz_id);
    const eligible = new Set(
      await this.enrollmentsService.findEligibleStudentIds(quiz.subjectId, batchIds, quiz.academicYear, quiz.semester),
    );
    const students = await this.prisma.student.findMany({
      where: { id: { in: dto.student_ids } },
      select: { id: true, name: true, rollNumber: true },
    });
    const studentById = new Map(students.map((s) => [s.id, s]));
    const skipped: RosterSkip[] = [];
    const skip = (studentId: string, reason: RosterSkip['reason'], message: string) => {
      const s = studentById.get(studentId);
      skipped.push({ student_id: studentId, name: s?.name ?? null, roll_number: s?.rollNumber ?? null, reason, message });
    };

    const existing = await this.prisma.quizStudentAssignment.findMany({
      where: { quizId: dto.quiz_id, studentId: { in: dto.student_ids } },
    });
    const existingByStudent = new Map(existing.map((e) => [e.studentId, e]));
    let alreadyOnRoster = 0;
    const candidates: string[] = [];
    for (const id of dto.student_ids) {
      if (!studentById.has(id)) skip(id, 'NOT_FOUND', 'Student not found.');
      else if (!eligible.has(id)) skip(id, 'NOT_ELIGIBLE', `Not enrolled in the subject or sections of "${quiz.title}" (BR-005).`);
      else if (existingByStudent.get(id)?.status === QuizStudentAssignmentStatus.ASSIGNED && existingByStudent.get(id)?.examSessionId === examSessionId)
        alreadyOnRoster += 1;
      else candidates.push(id);
    }

    const added = candidates.length
      ? await runSerializable(
          this.prisma,
          async (tx) => {
            const conflicts = await this.conflictEngine.checkSessionAssembly(
              { examSessionId, quizIds: [dto.quiz_id], sessionDate: session.sessionDate, startTime: session.startTime, endTime: session.endTime },
              tx,
            );
            const clashMessage = new Map(
              conflicts.hard.filter((d) => d.type === 'STUDENT_OVERLAP' && d.studentId).map((d) => [d.studentId!, d.message]),
            );
            const otherHere = await tx.quizStudentAssignment.findMany({
              where: { examSessionId, studentId: { in: candidates }, status: QuizStudentAssignmentStatus.ASSIGNED, quizId: { not: dto.quiz_id } },
              select: { studentId: true, quiz: { select: { title: true } } },
            });
            const otherQuizOf = new Map(otherHere.map((o) => [o.studentId, o.quiz.title]));
            const toAdd: string[] = [];
            for (const id of candidates) {
              const clash = clashMessage.get(id);
              const other = otherQuizOf.get(id);
              if (clash) skip(id, 'CLASH', clash);
              else if (other) skip(id, 'OTHER_QUIZ', `Already sits "${other}" in this exam session (BR-019).`);
              else toAdd.push(id);
            }
            if (toAdd.length === 0) return 0;

            await assertNoFinalizedSeating(tx, examSessionId, 'students can no longer be added');
            await reserveRoomSpace(tx, this.roomHolds, examSessionId, toAdd.map((studentId) => ({ quizId: dto.quiz_id, studentId })), 'added');
            for (const studentId of toAdd) {
              const before = existingByStudent.get(studentId);
              const created = await this.upsertAssignment(dto.quiz_id, examSessionId, studentId, tx);
              await this.auditHook.record(
                {
                  actor,
                  action: before ? 'REACTIVATE' : 'CREATE',
                  entityType: 'QuizStudentAssignment',
                  entityId: created.id,
                  oldValue: before ?? undefined,
                  newValue: created,
                },
                tx,
              );
            }
            await clearGeneratedSeating(tx, examSessionId);
            return toAdd.length;
          },
          { maxWait: 10_000, timeout: 60_000 },
        )
      : 0;

    return { added, already_on_roster: alreadyOnRoster, skipped };
  }

  /**
   * `POST /exam-sessions/{id}/roster/{student_id}` — ADMIN only. Manual
   * add (EC-015: late arrival / waitlist promotion). Still enforces BR-005
   * eligibility (enrolled in the target quiz's subject, within one of its
   * batches, for that quiz's academic_year/semester) — "manual" means
   * admin-triggered, not a bypass of eligibility itself; nothing in the
   * documentation suggests an admin can assign an ineligible student.
   * Idempotent: re-adding an already-ASSIGNED pair is a no-op; a
   * previously-CANCELLED pair is reactivated (EC-015's own "recovery path
   * for late additions" framing).
   */
  async addRosterEntry(
    examSessionId: string,
    studentId: string,
    dto: AddRosterEntryDto,
    actor: AuthenticatedUser,
  ): Promise<QuizStudentAssignment> {
    const session = await this.examSessionsService.findById(examSessionId);
    if (!(await this.examSessionOwnershipService.isOwnerOrCoInstructor(examSessionId, actor))) {
      throw new NotFoundException(); // IDOR-safe — mirrors quizzes.service.ts's own PATCH convention.
    }
    if (session.status === ExamSessionStatus.CANCELLED) {
      throw new ConflictException('Exam session is CANCELLED and its roster cannot be modified.');
    }
    // A student added once seating is finalized (or the exam has started) would have no seat.
    if (!ROSTER_CHANGEABLE_STATUSES.includes(session.status)) {
      throw new ConflictException('Students can only be added before seating is finalized. This session is already past that step.');
    }

    const activeAttachment = await this.prisma.examSessionQuiz.findFirst({
      where: { examSessionId, quizId: dto.quiz_id, isActiveAttachment: true },
    });
    if (!activeAttachment) {
      throw new NotFoundException('Quiz is not actively attached to this exam session.');
    }

    const student = await this.studentsService.findById(studentId);
    const quiz = await this.quizzesService.findById(dto.quiz_id);
    const batchIds = await this.quizzesService.getBatchIds(dto.quiz_id);
    const eligibleStudentIds = await this.enrollmentsService.findEligibleStudentIds(
      quiz.subjectId,
      batchIds,
      quiz.academicYear,
      quiz.semester,
    );
    if (!eligibleStudentIds.includes(student.id)) {
      throw new ConflictException(
        `${student.name} (${student.rollNumber}) is not eligible for quiz "${quiz.title}" (not ENROLLED in its subject/batch for this academic_year/semester — BR-005).`,
      );
    }

    const existing = await this.prisma.quizStudentAssignment.findUnique({
      where: { quizId_studentId: { quizId: dto.quiz_id, studentId: student.id } },
    });

    if (existing?.status === QuizStudentAssignmentStatus.ASSIGNED) {
      return existing; // Idempotent no-op — already actively assigned.
    }

    // BR-019 check-then-write, atomically (same reasoning as
    // `assignStudents` — this is the other place a new
    // `quiz_student_assignment` row gets created).
    const assignment = await runSerializable(this.prisma, async (tx) => {
      const conflictResult = await this.conflictEngine.checkSessionAssembly(
        {
          examSessionId,
          quizIds: [dto.quiz_id],
          sessionDate: session.sessionDate,
          startTime: session.startTime,
          endTime: session.endTime,
        },
        tx,
      );
      const conflicted = conflictResult.hard.find(
        (d) => d.type === 'STUDENT_OVERLAP' && d.studentId === student.id,
      );
      if (conflicted) {
        throw new ConflictException({ message: conflicted.message, details: [conflicted] });
      }
      // BR-019 inside this session: they can't also sit another of its quizzes at the same time.
      const otherQuizHere = await tx.quizStudentAssignment.findFirst({
        where: { examSessionId, studentId: student.id, status: QuizStudentAssignmentStatus.ASSIGNED, quizId: { not: dto.quiz_id } },
        select: { quiz: { select: { title: true } } },
      });
      if (otherQuizHere) {
        throw new ConflictException(
          `${student.name} (${student.rollNumber}) already sits "${otherQuizHere.quiz.title}" in this exam session and cannot also sit "${quiz.title}" at the same time (BR-019).`,
        );
      }
      // Rooms already allocated are sized for who sits: the new student needs space for this quiz, and seating that
      // was generated without them is cleared so it is generated again.
      await assertNoFinalizedSeating(tx, examSessionId, 'students can no longer be added');
      await reserveRoomSpace(tx, this.roomHolds, examSessionId, [{ quizId: dto.quiz_id, studentId: student.id }], 'added');

      const created = await this.upsertAssignment(dto.quiz_id, examSessionId, student.id, tx);
      await clearGeneratedSeating(tx, examSessionId);

      await this.auditHook.record(
        {
          actor,
          action: existing ? 'REACTIVATE' : 'CREATE',
          entityType: 'QuizStudentAssignment',
          entityId: created.id,
          oldValue: existing ?? undefined,
          newValue: created,
        },
        tx,
      );

      return created;
    });

    return assignment;
  }

  /**
   * `DELETE /exam-sessions/{id}/roster/{student_id}` — ADMIN only, reason
   * required (EC-016: "cancels assignment", status -> CANCELLED, never a
   * physical delete — BR-006's "not deleted" and this table's schema
   * comment mirroring `ExamSessionQuiz.detachedAt`).
   */
  async removeRosterEntry(
    examSessionId: string,
    studentId: string,
    dto: RemoveRosterEntryDto,
    actor: AuthenticatedUser,
  ): Promise<QuizStudentAssignment> {
    await this.examSessionsService.findById(examSessionId); // 404 if the session itself doesn't exist
    if (!(await this.examSessionOwnershipService.isOwnerOrCoInstructor(examSessionId, actor))) {
      throw new NotFoundException(); // IDOR-safe — mirrors quizzes.service.ts's own PATCH convention.
    }

    const existing = await this.prisma.quizStudentAssignment.findUnique({
      where: { quizId_studentId: { quizId: dto.quiz_id, studentId } },
    });
    if (!existing || existing.examSessionId !== examSessionId) {
      throw new NotFoundException();
    }
    if (existing.status === QuizStudentAssignmentStatus.CANCELLED) {
      throw new ConflictException('This assignment is already cancelled.');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      // A finalized seat cannot silently lose its student; seating not yet finalized is cleared and generated again.
      await assertNoFinalizedSeating(tx, examSessionId, 'students can no longer be removed');
      const changed = await tx.quizStudentAssignment.update({
        where: { id: existing.id },
        data: { status: QuizStudentAssignmentStatus.CANCELLED, cancelledAt: new Date() },
      });
      await releaseListedPlace(tx, examSessionId, dto.quiz_id, studentId);
      await clearGeneratedSeating(tx, examSessionId);

      await this.auditHook.record(
        {
          actor,
          action: 'DEACTIVATE',
          entityType: 'QuizStudentAssignment',
          entityId: changed.id,
          oldValue: existing,
          newValue: changed,
          reason: dto.reason,
        },
        tx,
      );

      return changed;
    });

    return updated;
  }

  /**
   * Create-or-reactivate a single (quiz, student) assignment.
   * `UNIQUE(quiz_id, student_id)` (ADR-003 item (b)) is the actual
   * duplicate-assignment guard under concurrency — this upsert relies on
   * it rather than a separate app-level lock, translating a genuine race
   * (two concurrent calls for the same pair) into a `ConflictException`
   * instead of an unhandled 500.
   */
  private async upsertAssignment(
    quizId: string,
    examSessionId: string,
    studentId: string,
    client: PrismaOrTx = this.prisma,
  ): Promise<QuizStudentAssignment> {
    try {
      return await client.quizStudentAssignment.upsert({
        where: { quizId_studentId: { quizId, studentId } },
        create: { quizId, examSessionId, studentId, status: QuizStudentAssignmentStatus.ASSIGNED },
        // `(quizId, studentId)` is globally unique (schema.prisma), not
        // scoped per exam session — a quiz that was attached, cancelled,
        // and re-attached to a NEW exam session already has a row here
        // from the OLD one. Without repointing `examSessionId` on the
        // update path too, this would silently reactivate the assignment
        // under the STALE (cancelled) session while the new session's
        // roster stayed empty — exactly the "student allocation broken
        // after re-creating a cancelled session" failure mode.
        update: {
          examSessionId,
          status: QuizStudentAssignmentStatus.ASSIGNED,
          assignedAt: new Date(),
          cancelledAt: null,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        // Rare race-backstop path (concurrent duplicate upsert) — only
        // IDs are in scope here, so resolve names just for this message
        // rather than threading them through every caller.
        const [student, quiz] = await Promise.all([
          this.studentsService.findById(studentId).catch(() => null),
          this.quizzesService.findById(quizId).catch(() => null),
        ]);
        throw new ConflictException(
          `${student ? `${student.name} (${student.rollNumber})` : `Student "${studentId}"`} is already assigned to quiz "${quiz?.title ?? quizId}".`,
        );
      }
      throw err;
    }
  }

  private chunk<T>(items: T[], size: number): T[][] {
    const chunks: T[][] = [];
    for (let i = 0; i < items.length; i += size) {
      chunks.push(items.slice(i, i + size));
    }
    return chunks;
  }
}
