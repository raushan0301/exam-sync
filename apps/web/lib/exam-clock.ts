/**
 * Mirrors apps/api/src/common/exam-clock.ts: exam dates/times are the wall-clock time faculty typed (India time),
 * so the browser turns them into a real instant with the same UTC offset as the API, whatever the viewer's own zone.
 */
export const EXAM_UTC_OFFSET_MINUTES = 330;
export const EARLY_START_MINUTES = 30;
export const MIN_EXAM_MINUTES = 10;

function hhmm(raw: string): { h: number; m: number } | null {
  const match = raw.match(/T(\d{2}):(\d{2})/) ?? raw.match(/^(\d{2}):(\d{2})/);
  return match ? { h: Number(match[1]), m: Number(match[2]) } : null;
}

/** Minutes from start to end ("09:00" / ISO time strings); null if either can't be read. */
export function minutesBetween(start: string, end: string): number | null {
  const a = hhmm(start);
  const b = hhmm(end);
  return a && b ? b.h * 60 + b.m - (a.h * 60 + a.m) : null;
}

/** The real instant of an exam wall-clock time ("09:00" or an ISO time) on the session's date. */
export function examInstant(sessionDate: string, time: string): Date | null {
  const t = hhmm(time);
  const day = sessionDate.slice(0, 10).split('-').map(Number);
  if (!t || day.length !== 3 || day.some(Number.isNaN)) return null;
  return new Date(Date.UTC(day[0], day[1] - 1, day[2], t.h, t.m) - EXAM_UTC_OFFSET_MINUTES * 60_000);
}

/** The instant the exam may first be started (30 minutes before its scheduled start). */
export function earliestStartInstant(sessionDate: string, startTime: string): Date | null {
  const start = examInstant(sessionDate, startTime);
  return start ? new Date(start.getTime() - EARLY_START_MINUTES * 60_000) : null;
}

/** "01:12:40" for a number of milliseconds (never negative); a day or more reads "13d 18h". */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  if (total >= 86_400) return `${Math.floor(total / 86_400)}d ${Math.floor((total % 86_400) / 3600)}h`;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}

/** "4:40 PM on 2026-12-04" for an instant, in exam time. */
export function examWallClock(instant: Date): string {
  const local = new Date(instant.getTime() + EXAM_UTC_OFFSET_MINUTES * 60_000);
  const h = local.getUTCHours();
  const m = String(local.getUTCMinutes()).padStart(2, '0');
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h >= 12 ? 'PM' : 'AM'} on ${local.toISOString().slice(0, 10)}`;
}
