import type { InvigilatorDuty } from './queries/types';

export interface DutyGroup {
  key: string;
  /** One duty normally; two when another exam session shares the same room at an overlapping time. */
  duties: InvigilatorDuty[];
}

function minutes(t: string): number {
  // Accepts "HH:MM", "HH:MM:SS" or an ISO timestamp (time-of-day columns come back as 1970-01-01T…).
  const m = /(\d{2}):(\d{2})/.exec(t.includes('T') ? t.split('T')[1] : t);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

function overlaps(a: InvigilatorDuty, b: InvigilatorDuty): boolean {
  if (a.roomId !== b.roomId) return false;
  if (a.examSession.sessionDate.slice(0, 10) !== b.examSession.sessionDate.slice(0, 10)) return false;
  return minutes(a.examSession.startTime) < minutes(b.examSession.endTime) && minutes(b.examSession.startTime) < minutes(a.examSession.endTime);
}

/**
 * Groups duties so a room shared by two exam sessions at overlapping times
 * shows as ONE entry listing both. Order follows the input's first duty of
 * each group.
 */
export function groupDutiesByRoom(duties: InvigilatorDuty[]): DutyGroup[] {
  const groups: DutyGroup[] = [];
  for (const d of duties) {
    const group = groups.find((g) => g.duties.some((other) => other.examSessionId !== d.examSessionId && overlaps(other, d)));
    if (group) group.duties.push(d);
    else groups.push({ key: d.id, duties: [d] });
  }
  return groups;
}
