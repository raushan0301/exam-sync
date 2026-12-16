import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@exam-sync/db';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AcademicCalendarService, CalendarEntryDto } from '../../common/academic-calendar/academic-calendar.service';
import { AuthenticatedUser } from '../../common/auth/auth.types';

/** About a semester: enough to check a long break, small enough to stay one quick read. */
export const CALENDAR_MAX_DAYS = 184;

export interface CalendarExam {
  quizId: string;
  /** PLANNED: in an exam session, or approved and not in one yet (its preferred slot). WAITING: submitted, not approved yet. */
  state: 'PLANNED' | 'WAITING';
  date: string;
  startTime: string | null;
  endTime: string | null;
  subjectCode: string;
  subjectName: string;
  departmentId: string;
  quizType: string | null;
  batches: { id: string; label: string }[];
  facultyName: string;
  mine: boolean;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const parseDay = (iso: string | undefined): Date | null => {
  if (!iso || !ISO_DATE.test(iso)) return null;
  const d = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : d;
};
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const minutesOf = (t: Date) => t.getUTCHours() * 60 + t.getUTCMinutes();

const QUIZ_SELECT = {
  id: true,
  quizType: true,
  subject: { select: { code: true, name: true, departmentId: true } },
  createdByFaculty: { select: { name: true, userId: true } },
  batches: { select: { batch: { select: { id: true, year: true, section: true, subsection: true } } } },
} satisfies Prisma.QuizSelect;
type CalendarQuiz = Prisma.QuizGetPayload<{ select: typeof QUIZ_SELECT }>;

/**
 * `GET /exam-sessions/calendar` — every exam in the system between two dates, for faculty choosing a date. Unlike the
 * board this is deliberately NOT scoped to the caller's own exams, so it returns only what is needed to avoid a clash:
 * subject, batches, time and teacher, plus the admin's holidays and exam periods. No quiz titles, instructions, rooms or students, and nobody's drafts.
 */
@Injectable()
export class ExamCalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly academicCalendar: AcademicCalendarService,
  ) {}

  async getCalendar(actor: AuthenticatedUser, fromIso?: string, toIso?: string): Promise<{ items: CalendarExam[]; entries: CalendarEntryDto[] }> {
    const from = parseDay(fromIso);
    const to = parseDay(toIso);
    if (!from || !to) throw new BadRequestException('from and to must be dates (YYYY-MM-DD)');
    const days = (to.getTime() - from.getTime()) / 86_400_000 + 1;
    if (days < 1 || days > CALENDAR_MAX_DAYS) throw new BadRequestException(`Ask for 1 to ${CALENDAR_MAX_DAYS} days`);
    const range = { gte: from, lte: to };

    const [scheduled, unscheduled, entries] = await Promise.all([
      this.prisma.examSessionQuiz.findMany({
        where: { isActiveAttachment: true, examSession: { sessionDate: range, status: { not: 'CANCELLED' } } },
        select: { examSession: { select: { sessionDate: true, startTime: true, endTime: true } }, quiz: { select: QUIZ_SELECT } },
      }),
      // Not in a session: the faculty's preferred slot is what we know. An attached quiz counts on its session's date only.
      this.prisma.quiz.findMany({
        where: {
          preferredDate: range,
          status: { in: ['SUBMITTED', 'APPROVED'] },
          sessionAttachments: { none: { isActiveAttachment: true, examSession: { status: { not: 'CANCELLED' } } } },
        },
        select: { ...QUIZ_SELECT, status: true, preferredDate: true, preferredTime: true, durationMinutes: true },
      }),
      this.academicCalendar.list(from, to),
    ]);

    const base = (q: CalendarQuiz) => ({
      quizId: q.id,
      subjectCode: q.subject.code,
      subjectName: q.subject.name,
      departmentId: q.subject.departmentId,
      quizType: q.quizType,
      batches: q.batches.map(({ batch }) => ({ id: batch.id, label: `${batch.year} ${batch.section}${batch.subsection && batch.subsection !== batch.section ? `/${batch.subsection}` : ''}` })),
      facultyName: q.createdByFaculty.name,
      mine: q.createdByFaculty.userId === actor.id,
    });
    const items: CalendarExam[] = [
      ...scheduled.map(({ examSession, quiz }) => ({
        ...base(quiz),
        state: 'PLANNED' as const,
        date: isoDay(examSession.sessionDate),
        startTime: hhmm(minutesOf(examSession.startTime)),
        endTime: hhmm(minutesOf(examSession.endTime)),
      })),
      ...unscheduled.map((q) => {
        const start = q.preferredTime ? minutesOf(q.preferredTime) : null;
        return {
          ...base(q),
          state: q.status === 'APPROVED' ? ('PLANNED' as const) : ('WAITING' as const),
          date: isoDay(q.preferredDate!),
          startTime: start === null ? null : hhmm(start),
          endTime: start === null || !q.durationMinutes ? null : hhmm(Math.min(start + q.durationMinutes, 23 * 60 + 59)),
        };
      }),
    ];
    items.sort(
      (a, b) =>
        a.date.localeCompare(b.date) || (a.startTime ?? '99').localeCompare(b.startTime ?? '99') || a.subjectCode.localeCompare(b.subjectCode),
    );
    return { items, entries };
  }
}
