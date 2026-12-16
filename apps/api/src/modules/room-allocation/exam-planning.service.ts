import { BadRequestException, Injectable } from '@nestjs/common';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { CalendarEntryDto } from '../../common/academic-calendar/academic-calendar.service';
import { HoldWindow, quizWindow } from '../../common/room-holds/room-holds.service';
import { CalendarExam, ExamCalendarService } from '../exam-session';
import { ExamPlanningQueryDto } from './dto/exam-planning-query.dto';
import { RoomSuggestionService, SlotCapacity } from './room-suggestion.service';

/** From this many exams in one Monday–Sunday week, a batch's week counts as busy. */
export const BUSY_WEEK_EXAMS = 2;
export const BEST_DATES = 3;
/** Dates looked at around the chosen one. */
const DAYS_BEFORE = 14;
const DAYS_AFTER = 30;
/** Each date needs its own room check: stop after this many, a few at a time. */
const MAX_ROOM_CHECKS = 12;
const CHECKS_AT_ONCE = 3;
/** Exams run on India time, whatever the server's own clock zone is. */
const EXAM_UTC_OFFSET_MS = 330 * 60_000;

/** YES: rooms nobody else uses are enough. SHARED_ONLY: only together with rooms another exam uses. NO: not even then. */
export type SeatsEnough = 'YES' | 'SHARED_ONLY' | 'NO';

export interface PlannedSlot extends SlotCapacity {
  date: string;
  enough: SeatsEnough;
}

export interface BusyWeek {
  batchId: string;
  label: string;
  exams: { date: string; subjectCode: string }[];
}

export interface BestDate extends SlotCapacity {
  date: string;
  /** Other exams in the whole system that day. */
  otherExams: number;
  /** Exams the busiest chosen batch already has that week. */
  weekExams: number;
  /** Exam period (MST, EST) covering the date. */
  period: string | null;
}

export interface ExamPlan {
  /** Rooms on the chosen date and time; null without a date. */
  slot: PlannedSlot | null;
  /** Chosen batches that already have BUSY_WEEK_EXAMS or more in the chosen date's week. */
  busyWeeks: BusyWeek[];
  /** The best other dates, nearest to the chosen one first. */
  bestDates: BestDate[];
}

const DAY_MS = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayMs = (iso: string) => Date.parse(`${iso}T00:00:00.000Z`);
const addDays = (iso: string, n: number) => isoDay(dayMs(iso) + n * DAY_MS);
/** Monday of the date's week. */
export const weekStart = (iso: string) => addDays(iso, -((new Date(dayMs(iso)).getUTCDay() + 6) % 7));
const isSunday = (iso: string) => new Date(dayMs(iso)).getUTCDay() === 0;

/** Exams per chosen batch in the week of a date. */
export function weekLoad(exams: CalendarExam[], batchIds: string[], date: string): BusyWeek[] {
  const from = weekStart(date);
  const to = addDays(from, 6);
  const inWeek = exams.filter((e) => e.date >= from && e.date <= to);
  return batchIds.map((batchId) => {
    const own = inWeek.filter((e) => e.batches.some((b) => b.id === batchId));
    return {
      batchId,
      label: own[0]?.batches.find((b) => b.id === batchId)?.label ?? '',
      exams: own.map((e) => ({ date: e.date, subjectCode: e.subjectCode })),
    };
  });
}

/**
 * Dates worth checking for rooms, best first: never Sundays, holidays or days a chosen batch already has an exam; weeks
 * that are not busy for the batches first; then the nearest to the chosen date (the later one on a tie).
 */
export function rankDates(params: {
  anchor: string;
  from: string;
  to: string;
  skip?: string;
  exams: CalendarExam[];
  entries: CalendarEntryDto[];
  batchIds: string[];
}): { date: string; otherExams: number; weekExams: number; period: string | null }[] {
  const { anchor, from, to, skip, exams, entries, batchIds } = params;
  const chosen = new Set(batchIds);
  const result = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    if (date === skip || isSunday(date)) continue;
    const covering = entries.filter((e) => e.startDate <= date && date <= e.endDate);
    if (covering.some((e) => e.kind === 'HOLIDAY')) continue;
    const that = exams.filter((e) => e.date === date);
    if (that.some((e) => e.batches.some((b) => chosen.has(b.id)))) continue;
    result.push({
      date,
      otherExams: that.length,
      weekExams: Math.max(0, ...weekLoad(exams, batchIds, date).map((w) => w.exams.length)),
      period: covering[0]?.title ?? null,
    });
  }
  const distance = (iso: string) => Math.abs(dayMs(iso) - dayMs(anchor));
  const busy = (n: number) => (n >= BUSY_WEEK_EXAMS ? 1 : 0);
  return result.sort((a, b) => busy(a.weekExams) - busy(b.weekExams) || distance(a.date) - distance(b.date) || b.date.localeCompare(a.date));
}

/**
 * `GET /exam-planning` — for a faculty choosing a date on the quiz form: rooms and seats free then, whether the batches'
 * week is already busy, and the best other dates. Advice only: nothing is held, and the room request checks again.
 */
@Injectable()
export class ExamPlanningService {
  constructor(
    private readonly calendar: ExamCalendarService,
    private readonly rooms: RoomSuggestionService,
  ) {}

  async plan(query: ExamPlanningQueryDto, actor: AuthenticatedUser, now = Date.now()): Promise<ExamPlan> {
    const { date, student_count: students } = query;
    if (date && (Number.isNaN(dayMs(date)) || isoDay(dayMs(date)) !== date)) throw new BadRequestException('date must be a real date (YYYY-MM-DD)');
    const batchIds = [...new Set(query.batch_ids)];
    const today = isoDay(now + EXAM_UTC_OFFSET_MS);
    const tomorrow = addDays(today, 1);
    const anchor = date && date >= today ? date : tomorrow;
    const before = addDays(anchor, -DAYS_BEFORE);
    const from = before > tomorrow ? before : tomorrow;
    const to = addDays(anchor, DAYS_AFTER);

    // Whole weeks, so a week at either end is counted in full.
    const { items, entries } = await this.calendar.getCalendar(actor, weekStart(from < anchor ? from : anchor), addDays(weekStart(to), 6));
    const exams = items.filter((e) => e.quizId !== query.ignore_quiz_id);
    const chosenDate = date && date >= today ? date : null; // a past date has no rooms to offer

    const windowOn = (iso: string): HoldWindow =>
      quizWindow({
        preferredDate: new Date(dayMs(iso)),
        preferredTime: new Date(`1970-01-01T${query.time}:00.000Z`),
        durationMinutes: query.duration_minutes,
      })!;
    const own = query.ignore_quiz_id ? [query.ignore_quiz_id] : [];
    const capacity = (iso: string) => this.rooms.slotCapacity(windowOn(iso), own);

    const [slot, bestDates] = await Promise.all([
      chosenDate ? capacity(chosenDate).then((c) => ({ date: chosenDate, ...c, enough: enoughSeats(c, students) })) : null,
      this.firstWithRoom(rankDates({ anchor, from, to, skip: chosenDate ?? undefined, exams, entries, batchIds }), capacity, students),
    ]);
    return {
      slot,
      busyWeeks: chosenDate ? weekLoad(exams, batchIds, chosenDate).filter((w) => w.exams.length >= BUSY_WEEK_EXAMS) : [],
      bestDates,
    };
  }

  /** Walks the ranked dates until enough of them can seat everyone in rooms nobody else uses. */
  private async firstWithRoom(
    ranked: ReturnType<typeof rankDates>,
    capacity: (iso: string) => Promise<SlotCapacity>,
    students: number,
  ): Promise<BestDate[]> {
    const found: BestDate[] = [];
    for (let i = 0; i < Math.min(ranked.length, MAX_ROOM_CHECKS) && found.length < BEST_DATES; i += CHECKS_AT_ONCE) {
      const group = ranked.slice(i, i + CHECKS_AT_ONCE);
      const capacities = await Promise.all(group.map((d) => capacity(d.date)));
      group.forEach((d, j) => {
        if (found.length < BEST_DATES && enoughSeats(capacities[j], students) === 'YES') found.push({ ...d, ...capacities[j] });
      });
    }
    return found;
  }
}

function enoughSeats(c: SlotCapacity, students: number): SeatsEnough {
  if (c.freeSeats >= students) return 'YES';
  return c.freeSeats + c.sharedSeats >= students ? 'SHARED_ONLY' : 'NO';
}
