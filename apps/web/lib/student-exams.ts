/**
 * Shared helpers for the student pages (screens 26–30): what state an exam is in, how to word its date, time and
 * countdown, and where the seat is. Pure functions over `GET /me/exam-schedule` rows so they are easy to unit-test.
 */
import { examInstant, EXAM_UTC_OFFSET_MINUTES } from './exam-clock';
import { DETAIN_REASON_LABELS, type AttendanceStatus, type StudentScheduleEntry } from './queries/types';

export type StudentExamState = 'NOT_PERMITTED' | 'IN_PROGRESS' | 'COMPLETED' | 'SEAT_ASSIGNED' | 'SEAT_PENDING' | 'WAITLISTED';

export const examKey = (e: StudentScheduleEntry) => `${e.examSessionId}:${e.quiz.id}`;
export const examHref = (e: StudentScheduleEntry) => `/student/exams/${e.examSessionId}`;

export const hasSeat = (e: StudentScheduleEntry) => !e.detained && !!e.room && !!e.seatLabel;

/** Over: the session is marked completed, or its end time has passed. */
export function isPastExam(e: StudentScheduleEntry, now: number): boolean {
  if (e.sessionStatus === 'COMPLETED') return true;
  const end = examInstant(e.sessionDate, e.endTime);
  return !!end && end.getTime() <= now;
}

export function isInProgress(e: StudentScheduleEntry, now: number): boolean {
  if (e.sessionStatus === 'IN_PROGRESS') return true;
  const start = examInstant(e.sessionDate, e.startTime);
  const end = examInstant(e.sessionDate, e.endTime);
  return !!start && !!end && start.getTime() <= now && now < end.getTime();
}

export function examState(e: StudentScheduleEntry, now: number): StudentExamState {
  if (e.detained) return 'NOT_PERMITTED';
  if (isPastExam(e, now)) return 'COMPLETED';
  if (isInProgress(e, now)) return 'IN_PROGRESS';
  if (e.assignmentStatus === 'WAITLISTED') return 'WAITLISTED';
  return hasSeat(e) ? 'SEAT_ASSIGNED' : 'SEAT_PENDING';
}

/** Upcoming exams soonest first, past exams newest first. The API returns newest first. */
export function splitSchedule(entries: StudentScheduleEntry[], now: number) {
  const startOf = (e: StudentScheduleEntry) => examInstant(e.sessionDate, e.startTime)?.getTime() ?? 0;
  const upcoming = entries.filter((e) => !isPastExam(e, now)).sort((a, b) => startOf(a) - startOf(b));
  const past = entries.filter((e) => isPastExam(e, now)).sort((a, b) => startOf(b) - startOf(a));
  return { upcoming, past };
}

/** The exam's calendar day in exam time (IST), as a Date at UTC midnight — for weekday/day/month formatting. */
function examDay(date: string): Date {
  return new Date(`${date.slice(0, 10)}T00:00:00Z`);
}

/** Today's date in exam time, "YYYY-MM-DD". */
export function examToday(now: number): string {
  return new Date(now + EXAM_UTC_OFFSET_MINUTES * 60_000).toISOString().slice(0, 10);
}

/** "Sun, 06 Dec 2026" / "06 Dec" / "DEC" pieces. */
export function formatExamDate(date: string, style: 'long' | 'short' | 'medium' = 'long'): string {
  const d = examDay(date);
  if (Number.isNaN(d.getTime())) return date;
  const opts: Intl.DateTimeFormatOptions =
    style === 'long'
      ? { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }
      : style === 'medium'
        ? { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }
        : { day: '2-digit', month: 'short', timeZone: 'UTC' };
  return d.toLocaleDateString('en-GB', opts);
}

export function dateBlock(date: string): { day: string; month: string } {
  const d = examDay(date);
  return {
    day: d.toLocaleDateString('en-GB', { day: '2-digit', timeZone: 'UTC' }),
    month: d.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }).toUpperCase(),
  };
}

/** "December 2026" — the month a past exam is grouped under. */
export function monthLabel(date: string): string {
  return examDay(date).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** "10:00 – 12:00" (24h, as the API sends it). */
export function timeRange(e: Pick<StudentScheduleEntry, 'startTime' | 'endTime'>): string {
  return `${e.startTime.slice(0, 5)} – ${e.endTime.slice(0, 5)}`;
}

/** Minutes between start and end, else the quiz's duration. */
export function durationMinutes(e: StudentScheduleEntry): number | null {
  const start = examInstant(e.sessionDate, e.startTime);
  const end = examInstant(e.sessionDate, e.endTime);
  if (start && end && end > start) return Math.round((end.getTime() - start.getTime()) / 60_000);
  return e.quiz.durationMinutes;
}

function hm(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`;
}

/** "Today · starts in 1h 20m", "Tomorrow · 10:00", "In 3 days", "In progress · ends 12:00", or null once over. */
export function countdownLabel(e: StudentScheduleEntry, now: number): string | null {
  const start = examInstant(e.sessionDate, e.startTime);
  if (!start) return null;
  if (isPastExam(e, now)) return null;
  if (isInProgress(e, now)) return `In progress · ends ${e.endTime.slice(0, 5)}`;
  const today = examToday(now);
  const minutes = Math.ceil((start.getTime() - now) / 60_000);
  if (e.sessionDate.slice(0, 10) === today) return `Today · starts in ${hm(Math.max(minutes, 1))}`;
  const days = Math.round((examDay(e.sessionDate).getTime() - examDay(today).getTime()) / 86_400_000);
  if (days === 1) return `Tomorrow · ${e.startTime.slice(0, 5)}`;
  return `In ${days} days`;
}

/** "B" for row 1 — the same lettering the API uses for seat labels (A…Z, then AA…). */
export function rowLetter(rowIndex: number): string {
  let n = rowIndex;
  let out = '';
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

function ordinal(n: number): string {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
}

/** "row B, 4th from the left when facing the board" — or null without a position. */
export function seatDirections(position: { row: number; col: number } | null | undefined): string | null {
  if (!position) return null;
  return `row ${rowLetter(position.row)}, ${ordinal(position.col + 1)} from the left when facing the board`;
}

export function detainReasonText(e: StudentScheduleEntry): string | null {
  return e.detained?.reason ? DETAIN_REASON_LABELS[e.detained.reason] : null;
}

/** Present/Absent only, per the product decision; anything else reads as not marked. */
export function attendanceResult(status: AttendanceStatus | null): 'PRESENT' | 'ABSENT' | null {
  if (status === 'PRESENT' || status === 'LATE') return 'PRESENT';
  if (status === 'ABSENT') return 'ABSENT';
  return null;
}

/** An .ics file for "Add to calendar" — times in UTC, built from the exam's IST wall clock. */
export function examIcs(e: StudentScheduleEntry): string | null {
  const start = examInstant(e.sessionDate, e.startTime);
  const end = examInstant(e.sessionDate, e.endTime);
  if (!start || !end) return null;
  const stamp = (d: Date) =>
    d
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}/, '');
  const esc = (s: string) => s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
  const where = e.room ? `${e.room.roomNumber}, ${e.room.building}${e.seatLabel ? ` — seat ${e.seatLabel}` : ''}` : '';
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Exam-Sync//Student//EN',
    'BEGIN:VEVENT',
    `UID:${e.examSessionId}-${e.quiz.id}@exam-sync`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${esc(`${e.quiz.subjectCode} · ${e.quiz.title}`)}`,
    ...(where ? [`LOCATION:${esc(where)}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}
