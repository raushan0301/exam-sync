import { describe, expect, it } from 'vitest';
import { describeFinalizeAll } from '@/components/exam-session/SeatingPanel';

describe('Finalize all validated — says which rooms are left out', () => {
  it('every open room ready: the usual wording, naming the rooms', () => {
    const t = describeFinalizeAll([
      { roomNumber: 'LT-101', status: 'VALIDATED' },
      { roomNumber: 'B-208', status: 'VALIDATED' },
    ]);
    expect(t.title).toBe('Finalize seating for all validated rooms?');
    expect(t.description).toContain('locks seating for Room LT-101, Room B-208');
    expect(t.description).not.toContain('Not included');
  });

  it('some rooms not ready: the title counts them and each is named with why', () => {
    const t = describeFinalizeAll([
      { roomNumber: 'LT-101', status: 'VALIDATED' },
      { roomNumber: 'B-208' },
      { roomNumber: 'C-12', status: 'FAILED' },
      { roomNumber: 'D-1', status: 'FINALIZED' },
    ]);
    expect(t.title).toBe('Finalize seating for 1 of 3 rooms?');
    expect(t.description).toContain('locks seating for Room LT-101 ');
    expect(t.description).toContain(
      'Not included: Room B-208 (seating not generated yet), Room C-12 (has problems to fix — generate it again) — finalize them separately once ready.',
    );
    expect(t.description).not.toContain('D-1'); // already finalized
  });
});
