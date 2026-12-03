import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { SessionStatusProgress } from '@/components/exam-session/SessionStatusProgress';

function stepDone(label: string): boolean {
  const item = screen.getByText(label).closest('li')!;
  return within(item).queryByText('✓') !== null;
}

describe('SessionStatusProgress — Assign Invigilator step', () => {
  it('is not done while any room still has no invigilator, even if other rooms have one', () => {
    render(<SessionStatusProgress status="SEATING_GENERATION" invigilatorCount={3} seatingReady allRoomsInvigilated={false} />);
    expect(stepDone('Assign Invigilator')).toBe(false);
    expect(stepDone('Seating Generation')).toBe(true); // seating is finished; invigilators are what is left
  });

  it('is done once every room has one', () => {
    render(<SessionStatusProgress status="SEATING_GENERATION" invigilatorCount={4} seatingReady={false} allRoomsInvigilated />);
    expect(stepDone('Assign Invigilator')).toBe(true);
  });

  it('is done for any session past Seating Generation', () => {
    render(<SessionStatusProgress status="READY_FOR_FINALIZATION" invigilatorCount={0} />);
    expect(stepDone('Assign Invigilator')).toBe(true);
  });
});
