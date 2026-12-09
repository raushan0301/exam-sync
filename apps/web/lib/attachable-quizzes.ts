import { EXAM_UTC_OFFSET_MINUTES } from './exam-clock';
import type { Quiz } from './queries/types';

/** Today's date ("YYYY-MM-DD") on the exam clock (India time), whatever the viewer's own zone. */
export function examToday(now: number = Date.now()): string {
  return new Date(now + EXAM_UTC_OFFSET_MINUTES * 60_000).toISOString().slice(0, 10);
}

/**
 * Quizzes that can still be attached to an exam session: APPROVED, not already in this session, not running or done
 * in another session (an active attachment — scheduled, in progress or completed), and not planned for a day that
 * has already passed. Soonest planned date first; quizzes without a date last.
 */
export function attachableQuizzes<Q extends Pick<Quiz, 'id' | 'status' | 'preferredDate' | 'examSession' | 'title'>>(
  quizzes: Q[],
  alreadyInSession: Set<string>,
  today: string = examToday(),
): Q[] {
  return quizzes
    .filter(
      (q) =>
        q.status === 'APPROVED' &&
        !alreadyInSession.has(q.id) &&
        !q.examSession &&
        (!q.preferredDate || q.preferredDate.slice(0, 10) >= today),
    )
    .sort(
      (a, b) =>
        (a.preferredDate ?? '9999').slice(0, 10).localeCompare((b.preferredDate ?? '9999').slice(0, 10)) || a.title.localeCompare(b.title),
    );
}
