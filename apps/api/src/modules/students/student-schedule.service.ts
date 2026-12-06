import { Injectable, NotFoundException } from '@nestjs/common';
import { AttendanceStatus, DetainReason, ExamSessionStatus, QuizStudentAssignmentStatus, SeatingPlanStatus } from '@exam-sync/db';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthenticatedUser } from '../../common/auth/auth.types';

/** How many exams the schedule returns at most (newest first) — a student sits a handful per term. */
export const STUDENT_SCHEDULE_LIMIT = 100;

export interface StudentScheduleEntry {
  examSessionId: string;
  sessionName: string;
  /** "YYYY-MM-DD" */
  sessionDate: string;
  /** "HH:MM" */
  startTime: string;
  /** "HH:MM" */
  endTime: string;
  sessionStatus: ExamSessionStatus;
  quiz: {
    id: string;
    title: string;
    durationMinutes: number | null;
    subjectCode: string;
    subjectName: string;
    /** The teacher's free-text instructions, if any. */
    instructions: string | null;
    academicYear: string;
    semester: number;
  };
  /** WAITLISTED students have no seat yet. */
  assignmentStatus: QuizStudentAssignmentStatus;
  /** Only from a FINALIZED seating plan — a draft plan can still change, so it is never shown. */
  room: { building: string; roomNumber: string; floor: number; rows: number; columns: number } | null;
  seatLabel: string | null;
  /**
   * 0-based row/column of the student's own seat, for the small room map. Only their own seat — the map never says
   * who sits anywhere else.
   */
  seatPosition: { row: number; col: number } | null;
  /** Set once an invigilator has marked it. */
  attendanceStatus: AttendanceStatus | null;
  detained: { reason: DetainReason | null; note: string | null } | null;
}

/**
 * `GET /me/exam-schedule` — the logged-in student's own exams: every quiz they are assigned to (not cancelled) on a
 * session that is not cancelled, with date/time, room and seat once seating is finalized, attendance once marked, and
 * whether they were detained. Self-scoped by construction (looked up from the caller's own Student row), so there is
 * no id to tamper with; a non-student caller simply gets an empty list.
 */
@Injectable()
export class StudentScheduleService {
  constructor(private readonly prisma: PrismaService) {}

  async listMine(actor: AuthenticatedUser): Promise<StudentScheduleEntry[]> {
    const student = await this.prisma.student.findUnique({ where: { userId: actor.id }, select: { id: true } });
    if (!student) return [];
    return this.listForStudent(student.id);
  }

  /** `GET /students/{id}/exam-schedule` (ADMIN) — the same rows the student sees. 404 for an unknown student. */
  async listForStudentId(studentId: string): Promise<StudentScheduleEntry[]> {
    const student = await this.prisma.student.findUnique({ where: { id: studentId }, select: { id: true } });
    if (!student) throw new NotFoundException();
    return this.listForStudent(student.id);
  }

  private async listForStudent(studentId: string): Promise<StudentScheduleEntry[]> {
    const student = { id: studentId };

    const rows = await this.prisma.quizStudentAssignment.findMany({
      where: {
        studentId: student.id,
        status: { not: QuizStudentAssignmentStatus.CANCELLED },
        examSession: { status: { not: ExamSessionStatus.CANCELLED } },
      },
      include: {
        examSession: { select: { id: true, name: true, sessionDate: true, startTime: true, endTime: true, status: true } },
        quiz: {
          select: {
            id: true,
            title: true,
            durationMinutes: true,
            instructions: true,
            academicYear: true,
            semester: true,
            subject: { select: { code: true, name: true } },
            sessionAttachments: { where: { isActiveAttachment: true }, select: { examSessionId: true } },
          },
        },
        attendance: { select: { status: true } },
      },
      orderBy: [{ examSession: { sessionDate: 'desc' } }, { examSession: { startTime: 'desc' } }],
      take: STUDENT_SCHEDULE_LIMIT,
    });
    // Only quizzes still attached to THIS session — a detached quiz's old assignment rows don't count.
    const assignments = rows.filter((a) => a.quiz.sessionAttachments.some((att) => att.examSessionId === a.examSessionId));
    if (assignments.length === 0) return [];

    const seats = await this.prisma.seatingAssignment.findMany({
      where: {
        studentId: student.id,
        seatingPlan: { status: SeatingPlanStatus.FINALIZED, examSessionId: { in: [...new Set(assignments.map((a) => a.examSessionId))] } },
      },
      select: {
        quizId: true,
        seat: { select: { seatLabel: true, rowIndex: true, colIndex: true } },
        seatingPlan: {
          select: { examSessionId: true, room: { select: { building: true, roomNumber: true, floor: true, rows: true, columns: true } } },
        },
      },
    });
    const seatFor = new Map(seats.map((s) => [`${s.seatingPlan.examSessionId}|${s.quizId}`, s]));

    return assignments.map((a) => {
      const seat = a.detainedAt ? undefined : seatFor.get(`${a.examSessionId}|${a.quizId}`);
      return {
        examSessionId: a.examSession.id,
        sessionName: a.examSession.name,
        sessionDate: a.examSession.sessionDate.toISOString().slice(0, 10),
        startTime: a.examSession.startTime.toISOString().slice(11, 16),
        endTime: a.examSession.endTime.toISOString().slice(11, 16),
        sessionStatus: a.examSession.status,
        quiz: {
          id: a.quiz.id,
          title: a.quiz.title,
          durationMinutes: a.quiz.durationMinutes,
          subjectCode: a.quiz.subject.code,
          subjectName: a.quiz.subject.name,
          instructions: a.quiz.instructions,
          academicYear: a.quiz.academicYear,
          semester: a.quiz.semester,
        },
        assignmentStatus: a.status,
        room: seat ? seat.seatingPlan.room : null,
        seatLabel: seat ? seat.seat.seatLabel : null,
        seatPosition: seat ? { row: seat.seat.rowIndex, col: seat.seat.colIndex } : null,
        attendanceStatus: a.attendance?.status ?? null,
        detained: a.detainedAt ? { reason: a.detainReason, note: a.detainNote } : null,
      };
    });
  }
}
