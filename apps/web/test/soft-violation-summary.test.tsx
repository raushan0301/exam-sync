import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SoftViolationSummary } from '@/components/exam-session/SoftViolationSummary';

const seats = [
  { id: 's1', rowIndex: 0, colIndex: 0 },
  { id: 's2', rowIndex: 0, colIndex: 1 },
  { id: 's3', rowIndex: 1, colIndex: 0 },
];
const v = (type: string, a: string, b: string) => ({ type, seatIdA: a, seatIdB: b, message: `${type} ${a} ${b}` });

describe('SoftViolationSummary', () => {
  it('groups the findings per neighbour pair, counts each kind, and names seats by row and seat', () => {
    render(
      <SoftViolationSummary
        strategy="SEQUENTIAL"
        seats={seats}
        violations={[
          v('SUBJECT_ADJACENCY', 's1', 's2'),
          v('BATCH_ADJACENCY', 's1', 's2'),
          v('QUIZ_ADJACENCY', 's1', 's2'),
          v('SUBJECT_ADJACENCY', 's1', 's3'),
        ]}
      />,
    );
    const box = screen.getByTestId('soft-violations');
    expect(box).toHaveTextContent('2 neighbour pairs share something');
    const kinds = within(box).getByRole('list', { name: 'By kind' });
    expect(kinds).toHaveTextContent('Same subject 2');
    expect(kinds).toHaveTextContent('Same quiz 1');
    expect(kinds).toHaveTextContent('Same batch 1');
    expect(box).toHaveTextContent(/Expected with Sequential/);
    expect(box).toHaveTextContent('Row 1 · Column 1 & Row 1 · Column 2');
    expect(box).toHaveTextContent('Row 1 · Column 1 & Row 2 · Column 1');
    expect(box).toHaveTextContent('Show the 2 pairs');
  });
});
