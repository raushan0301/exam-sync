import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AllocatedRoomsCard } from '@/components/exam-session/AllocatedRoomsCard';
import { roomLabel } from '@/lib/room-labels';
import type { ExamSessionDetail, ExamSessionOverview } from '@/lib/queries/types';

const session = {
  rooms: [
    { id: 'r1', building: 'Academic Block A', floor: 1, roomNumber: 'A-101', capacity: 48, allocatedCapacity: 45 },
    { id: 'r2', building: 'Academic Block A', floor: 1, roomNumber: 'A-102', capacity: 40, allocatedCapacity: 37 },
  ],
} as unknown as ExamSessionDetail;
const overview = { roomSeating: [{ roomId: 'r1', status: 'VALIDATED', softConstraintScore: null }] } as unknown as ExamSessionOverview;

describe('AllocatedRoomsCard', () => {
  it('counts seats as filled only once seating exists, and shows the real capacity in the header', () => {
    render(<AllocatedRoomsCard session={session} overview={overview} />);
    expect(screen.getByText('2 rooms · 82 of 88 seats')).toBeInTheDocument();
    const [seated, unseated] = screen.getAllByTestId('allocated-room');
    expect(seated).toHaveTextContent('45 / 48 seats filled');
    expect(seated).not.toHaveTextContent('planned');
    expect(unseated).toHaveTextContent('Unseated');
    expect(unseated).toHaveTextContent('0 / 40 seats filled · 37 students planned');
  });
});

describe('roomLabel', () => {
  it('never repeats the block', () => {
    expect(roomLabel({ building: 'B', roomNumber: '107' })).toBe('B-107');
    expect(roomLabel({ building: 'Academic Block A', roomNumber: 'A-101' })).toBe('A-101 (Academic Block A)');
    expect(roomLabel({ building: 'A', roomNumber: 'A-101' })).toBe('A-101');
  });
});
