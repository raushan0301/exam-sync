import { alternationExcess, balanceSharedRooms, seatColours, SharedRoomCounts } from './balance-shared-rooms';
import { generateSeating } from './generate-seating';
import { SeatInput } from './types';

const grid = (rows: number, columns: number): SeatInput[] =>
  Array.from({ length: rows * columns }, (_, i) => ({ id: `s${i}`, rowIndex: Math.floor(i / columns), colIndex: i % columns, isActive: true, isAccessible: false }));
const room = (roomId: string, own: number, other: number, rows: number, columns: number): SharedRoomCounts => ({
  roomId,
  own,
  other,
  free: rows * columns - own - other,
  colours: seatColours(grid(rows, columns)),
});

/** Same-class pairs side by side or front to back once the two classes are really seated. */
function sameClassPairs(rows: number, columns: number, own: number, other: number): number {
  const students = (key: string, n: number) =>
    Array.from({ length: n }, (_, i) => ({ studentId: `${key}${i}`, quizId: key, subjectId: key, batchId: `${key}${i % 3}`, rollNumber: `${key}${i}`, requiresAccessibleSeat: false }));
  const seated = generateSeating({ seats: grid(rows, columns), students: [...students('T', own), ...students('A', other)], strategy: 'ALTERNATE_SUBJECT' });
  expect(seated.unseated).toHaveLength(0);
  const at = new Map(seated.assignments.map((a) => [Number(a.seatId.slice(1)), a.quizId]));
  let pairs = 0;
  for (const [i, quiz] of at) {
    if ((i + 1) % columns !== 0 && at.get(i + 1) === quiz) pairs += 1;
    if (at.get(i + columns) === quiz) pairs += 1;
  }
  return pairs;
}

describe('balanceSharedRooms', () => {
  it('a full room with 72 + 98: swaps 13 with the other shared room, and both rooms then seat A, B, A, B', () => {
    const [big, small] = balanceSharedRooms([room('big', 72, 98, 10, 17), room('small', 60, 20, 8, 10)], 'big');
    expect(big).toMatchObject({ own: 85, other: 85, free: 0 });
    expect(small).toMatchObject({ own: 47, other: 33, free: 0 });
    expect(alternationExcess(small)).toBe(7); // was 20: that class is still bigger than half of the small room
    expect(sameClassPairs(10, 17, big.own, big.other)).toBe(0);
  });

  it('uses free seats first: only the 13 who are too many move, nobody comes back', () => {
    const [big, small] = balanceSharedRooms([room('big', 72, 98, 10, 17), room('small', 10, 10, 8, 10)], 'big');
    expect(big).toMatchObject({ own: 72, other: 85, free: 13 });
    expect(small).toMatchObject({ own: 10, other: 23 });
    expect(sameClassPairs(10, 17, 72, 85) + sameClassPairs(8, 10, 10, 23)).toBe(0);
  });

  it('changes nothing when the room can already alternate, has no second shared room, or nothing gets better', () => {
    const fine = [room('a', 85, 85, 10, 17), room('b', 1, 70, 8, 10)];
    expect(balanceSharedRooms(fine, 'a')).toEqual(fine);
    const alone = [room('a', 72, 98, 10, 17)];
    expect(balanceSharedRooms(alone, 'a')).toEqual(alone);
    const bothFullOfOthers = [room('a', 20, 80, 10, 10), room('b', 20, 80, 10, 10)];
    expect(balanceSharedRooms(bothFullOfOthers, 'a')).toEqual(bothFullOfOthers);
  });

  it('never loses a student, overfills a room or empties a class out of one (random rooms)', () => {
    let seed = 7;
    const next = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let run = 0; run < 500; run += 1) {
      const rooms = Array.from({ length: 2 + next(3) }, (_, i) => {
        const [rows, columns] = [2 + next(8), 2 + next(12)];
        const own = 1 + next(rows * columns - 1);
        return room(`r${i}`, own, 1 + next(rows * columns - own), rows, columns);
      });
      const after = balanceSharedRooms(rooms, 'r0');
      const sum = (list: SharedRoomCounts[], f: (r: SharedRoomCounts) => number) => list.reduce((t, r) => t + f(r), 0);
      expect(sum(after, (r) => r.own)).toBe(sum(rooms, (r) => r.own));
      expect(sum(after, (r) => r.other)).toBe(sum(rooms, (r) => r.other));
      expect(sum(after, alternationExcess)).toBeLessThanOrEqual(sum(rooms, alternationExcess));
      after.forEach((r, i) => {
        expect(r.own >= 1 && r.other >= 1 && r.free >= 0).toBe(true);
        expect(r.own + r.other + r.free).toBe(rooms[i].own + rooms[i].other + rooms[i].free);
      });
    }
  });

  it('whenever the count says a room can alternate, the seats really do', () => {
    for (const [rows, columns, own, other] of [[10, 17, 85, 85], [10, 17, 80, 85], [9, 9, 41, 40], [9, 9, 40, 41], [8, 10, 40, 33], [6, 7, 5, 21], [5, 5, 12, 13]]) {
      expect(alternationExcess(room('x', own, other, rows, columns))).toBe(0);
      expect(sameClassPairs(rows, columns, own, other)).toBe(0);
    }
  });
});
