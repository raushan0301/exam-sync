import type { CalendarEntry, CalendarExam } from './queries/types';

/**
 * PAST: gone. HOLIDAY: no exam may be planned. CLASH: a chosen batch already has an exam that day. BUSY: other exams
 * only. FREE: none.
 */
export type DayState = 'PAST' | 'HOLIDAY' | 'CLASH' | 'BUSY' | 'FREE';

/** How a day is coloured: an exam period (Mid Sem, End Sem) has its own colour, unless something matters more that day. */
export type DayTone = DayState | 'PERIOD';

const pad = (n: number) => String(n).padStart(2, '0');

/** Every date of a month ("2026-12" → "2026-12-01" … "2026-12-31"). */
export function monthDays(month: string): string[] {
  const [y, m] = month.split('-').map(Number);
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => `${month}-${pad(i + 1)}`);
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

/** Empty cells before the 1st, with Monday as the first column. */
export function leadingBlanks(month: string): number {
  return (new Date(`${month}-01T00:00:00Z`).getUTCDay() + 6) % 7;
}

/** The exams that share at least one batch with the quiz being planned. */
export function batchClashes(exams: CalendarExam[], batchIds: string[]): CalendarExam[] {
  const chosen = new Set(batchIds);
  return exams.filter((e) => e.batches.some((b) => chosen.has(b.id)));
}

/** The holidays and exam periods covering a date. */
export function entriesOn(entries: CalendarEntry[], date: string): CalendarEntry[] {
  return entries.filter((e) => e.startDate <= date && date <= e.endDate);
}

export function holidayOn(entries: CalendarEntry[], date: string): CalendarEntry | undefined {
  return entriesOn(entries, date).find((e) => e.kind === 'HOLIDAY');
}

export function periodOn(entries: CalendarEntry[], date: string): CalendarEntry | undefined {
  return entriesOn(entries, date).find((e) => e.kind === 'EXAM_PERIOD');
}

export function dayTone(state: DayState, date: string, entries: CalendarEntry[]): DayTone {
  return (state === 'FREE' || state === 'BUSY') && periodOn(entries, date) ? 'PERIOD' : state;
}

/** Exams grouped by their date. */
export function byDate(exams: CalendarExam[]): Map<string, CalendarExam[]> {
  const map = new Map<string, CalendarExam[]>();
  for (const e of exams) map.set(e.date, [...(map.get(e.date) ?? []), e]);
  return map;
}

export function dayState(date: string, exams: CalendarExam[], batchIds: string[], today: string, entries: CalendarEntry[] = []): DayState {
  if (date < today) return 'PAST';
  if (holidayOn(entries, date)) return 'HOLIDAY';
  if (batchClashes(exams, batchIds).length > 0) return 'CLASH';
  return exams.length > 0 ? 'BUSY' : 'FREE';
}

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Whether an exam overlaps a start time + duration; false while either side is not known yet. */
export function overlapsSlot(exam: CalendarExam, time: string, durationMinutes: number): boolean {
  if (!/^\d{2}:\d{2}/.test(time) || !(durationMinutes > 0) || !exam.startTime || !exam.endTime) return false;
  const start = minutes(time);
  return start < minutes(exam.endTime) && minutes(exam.startTime) < start + durationMinutes;
}
