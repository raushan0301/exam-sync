import { describe, expect, it } from 'vitest';
import { sharedRoomBalance } from '@/lib/shared-room-balance';

const seats = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, rowIndex: Math.floor(i / 4), colIndex: i % 4, isActive: true }));
const plan = (own: number[], other: number[]) =>
  ({
    assignments: own.map((i) => ({ seatId: `s${i}` })),
    takenByOthers: other.map((i) => ({ seatId: `s${i}`, quizTitle: 'A', examSessionId: 'a' })),
  }) as never;

describe('sharedRoomBalance', () => {
  it('two classes of six fill a 12-seat room as A, B, A, B: nothing to report', () => {
    expect(sharedRoomBalance(seats, plan([1, 3, 4, 6, 9, 11], [0, 2, 5, 7, 8, 10]))).toEqual({ seats: 12, own: 6, other: 6, mostPerClass: 6, otherPairs: 0 });
  });
  it('a class bigger than half the room is counted with its own pairs, which the other plan\'s score cannot see', () => {
    expect(sharedRoomBalance(seats, plan([3, 4, 6, 9, 11], [0, 1, 2, 5, 7, 8, 10]))).toMatchObject({ other: 7, mostPerClass: 6, otherPairs: 3 });
  });
  it('not a shared room: null', () => expect(sharedRoomBalance(seats, plan([0], []))).toBeNull());
});
