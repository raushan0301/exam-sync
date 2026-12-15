import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SeatPlanGrid } from '@/components/seating/SeatPlanGrid';
import { outOfUseLabel, outOfUseSummary } from '@/lib/seat-out-of-use';

const seat = (id: string, rowIndex: number, colIndex: number, extra: { isActive?: boolean; inactiveReason?: string | null } = {}) => ({
  id,
  rowIndex,
  colIndex,
  seatLabel: `R${rowIndex}C${colIndex}`,
  isActive: true,
  isAccessible: false,
  ...extra,
});

describe('out-of-use seats', () => {
  it('names the reason, and falls back to "Inactive" for seats switched off without one', () => {
    expect(outOfUseLabel('DAMAGED')).toBe('Damaged');
    expect(outOfUseLabel('MAINTENANCE')).toBe('Maintenance');
    expect(outOfUseLabel('RESERVED')).toBe('Reserved');
    expect(outOfUseLabel('OTHER')).toBe('Inactive');
    expect(outOfUseLabel(null)).toBe('Inactive');
  });

  it('summarises a room by reason', () => {
    expect(outOfUseSummary([seat('a', 0, 0)])).toBe('');
    expect(
      outOfUseSummary([
        seat('a', 0, 0, { isActive: false, inactiveReason: 'DAMAGED' }),
        seat('b', 0, 1, { isActive: false, inactiveReason: 'DAMAGED' }),
        seat('c', 0, 2, { isActive: false, inactiveReason: 'MAINTENANCE' }),
        seat('d', 0, 3),
      ]),
    ).toBe('3 out of use (2 damaged, 1 maintenance)');
  });

  it('the seating grid draws an out-of-use seat with its reason instead of leaving a gap', () => {
    render(
      <SeatPlanGrid
        seats={[seat('a', 0, 0), seat('b', 0, 1, { isActive: false, inactiveReason: 'DAMAGED' })]}
        assignments={[]}
        subjectStyles={new Map()}
      />,
    );
    expect(screen.getByRole('img', { name: 'Row 1 · Column 2, out of use: Damaged' })).toHaveTextContent('Damaged');
    expect(screen.getByTestId('seat-summary')).toHaveTextContent('1 out of use (1 damaged)');
  });
});
