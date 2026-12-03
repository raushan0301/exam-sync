/**
 * Exam dates and times are stored as the wall-clock time faculty typed (India time) in UTC-typed columns
 * (`session_date` at midnight UTC, `start_time` on 1970-01-01). The server itself runs in UTC, so turning them into a
 * real instant needs the institution's UTC offset — India by default, overridable with EXAM_UTC_OFFSET_MINUTES.
 */
export function examUtcOffsetMinutes(): number {
  const raw = Number(process.env.EXAM_UTC_OFFSET_MINUTES);
  return Number.isFinite(raw) && process.env.EXAM_UTC_OFFSET_MINUTES !== '' && process.env.EXAM_UTC_OFFSET_MINUTES !== undefined ? raw : 330;
}

/** How early an exam may be started before its scheduled start (invigilators settle students in first). */
export const EARLY_START_MINUTES = 30;

/** Shortest allowed exam, for a quiz's duration and an exam session's start→end. */
export const MIN_EXAM_MINUTES = 10;

/** The real instant an exam session is scheduled to start. */
export function scheduledStartInstant(session: { sessionDate: Date; startTime: Date }): Date {
  const day = Date.UTC(session.sessionDate.getUTCFullYear(), session.sessionDate.getUTCMonth(), session.sessionDate.getUTCDate());
  const wallClockMs = day + session.startTime.getUTCHours() * 3_600_000 + session.startTime.getUTCMinutes() * 60_000;
  return new Date(wallClockMs - examUtcOffsetMinutes() * 60_000);
}

/** The earliest instant the exam may be started. */
export function earliestStartInstant(session: { sessionDate: Date; startTime: Date }): Date {
  return new Date(scheduledStartInstant(session).getTime() - EARLY_START_MINUTES * 60_000);
}

/** "5:10 PM" / "4:40 PM" style local wall-clock label for an instant, in the exam time zone. */
export function wallClockLabel(instant: Date): string {
  const local = new Date(instant.getTime() + examUtcOffsetMinutes() * 60_000);
  const h = local.getUTCHours();
  const m = String(local.getUTCMinutes()).padStart(2, '0');
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h >= 12 ? 'PM' : 'AM'}`;
}

/** "2026-12-04" date of an instant in the exam time zone. */
export function wallClockDate(instant: Date): string {
  return new Date(instant.getTime() + examUtcOffsetMinutes() * 60_000).toISOString().slice(0, 10);
}
