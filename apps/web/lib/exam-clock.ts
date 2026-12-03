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

/** The instant the exam may first be started (30 minutes before its scheduled start). */
export function earliestStartInstant(sessionDate: string, startTime: string): Date | null {
  const t = hhmm(startTime);
  const day = sessionDate.slice(0, 10).split('-').map(Number);
  if (!t || day.length !== 3) return null;
  const wallClock = Date.UTC(day[0], day[1] - 1, day[2], t.h, t.m);
  return new Date(wallClock - (EXAM_UTC_OFFSET_MINUTES + EARLY_START_MINUTES) * 60_000);
}

/** "4:40 PM on 2026-12-04" for an instant, in exam time. */
export function examWallClock(instant: Date): string {
  const local = new Date(instant.getTime() + EXAM_UTC_OFFSET_MINUTES * 60_000);
  const h = local.getUTCHours();
  const m = String(local.getUTCMinutes()).padStart(2, '0');
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h >= 12 ? 'PM' : 'AM'} on ${local.toISOString().slice(0, 10)}`;
}
