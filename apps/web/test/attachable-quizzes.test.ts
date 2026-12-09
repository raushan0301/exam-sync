import { describe, expect, it } from 'vitest';
import { attachableQuizzes, examToday } from '@/lib/attachable-quizzes';

const q = (id: string, over: Record<string, unknown> = {}) =>
  ({ id, title: id, status: 'APPROVED', preferredDate: '2026-12-20', examSession: null, ...over }) as never;

describe('attachableQuizzes', () => {
  it('keeps only approved, unscheduled quizzes whose date has not passed, soonest first', () => {
    const list = [
      q('later', { preferredDate: '2026-12-25' }),
      q('soon', { preferredDate: '2026-12-10' }),
      q('today', { preferredDate: '2026-12-09' }),
      q('no-date', { preferredDate: null }),
      q('past', { preferredDate: '2026-12-05' }),
      q('in-other-session', { examSession: { id: 's2', status: 'FINALIZED' } }),
      q('completed', { examSession: { id: 's3', status: 'COMPLETED' } }),
      q('submitted', { status: 'SUBMITTED' }),
      q('here-already'),
    ];
    const ids = attachableQuizzes(list, new Set(['here-already']), '2026-12-09').map((x: { id: string }) => x.id);
    expect(ids).toEqual(['today', 'soon', 'later', 'no-date']);
  });

  it('uses India time for "today"', () => {
    // 20:00 UTC on 8 Dec is already 01:30 on 9 Dec in India.
    expect(examToday(Date.parse('2026-12-08T20:00:00Z'))).toBe('2026-12-09');
  });
});
