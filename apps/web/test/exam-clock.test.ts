import { describe, expect, it } from 'vitest';
import { earliestStartInstant, examInstant, formatCountdown } from '@/lib/exam-clock';

describe('exam clock', () => {
  it('turns an India-time wall clock into the real instant', () => {
    expect(examInstant('2026-12-21', '10:00')?.toISOString()).toBe('2026-12-21T04:30:00.000Z');
    expect(examInstant('2026-12-21T00:00:00.000Z', '1970-01-01T12:15:00.000Z')?.toISOString()).toBe('2026-12-21T06:45:00.000Z');
    expect(examInstant('bad', '10:00')).toBeNull();
  });

  it('opens the start 30 minutes early', () => {
    expect(earliestStartInstant('2026-12-21', '10:00')?.toISOString()).toBe('2026-12-21T04:00:00.000Z');
  });

  it('formats countdowns as hh:mm:ss, or days and hours past a day', () => {
    expect(formatCountdown((1 * 3600 + 12 * 60 + 40) * 1000)).toBe('01:12:40');
    expect(formatCountdown(-5000)).toBe('00:00:00');
    expect(formatCountdown((13 * 86_400 + 18 * 3600 + 59) * 1000)).toBe('13d 18h');
  });
});
