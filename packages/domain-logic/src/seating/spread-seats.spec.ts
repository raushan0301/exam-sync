import { generateSeating } from './generate-seating';
import { SeatInput, SeatingStrategyName, StudentToSeatInput } from './types';

function grid(rows: number, cols: number, accessible: (r: number, c: number) => boolean = () => false): SeatInput[] {
  return Array.from({ length: rows * cols }, (_, k) => {
    const r = Math.floor(k / cols);
    const c = k % cols;
    return { id: `r${r}c${c}`, rowIndex: r, colIndex: c, isActive: true, isAccessible: accessible(r, c) };
  });
}

function roster(count: number, quizzes = ['qa', 'qb'], needAccess = 0): StudentToSeatInput[] {
  return Array.from({ length: count }, (_, i) => ({
    studentId: `s${String(i).padStart(3, '0')}`,
    quizId: quizzes[i % quizzes.length],
    subjectId: `subj-${quizzes[i % quizzes.length]}`,
    batchId: 'B1',
    rollNumber: `R${i + 1}`,
    requiresAccessibleSeat: i < needAccess,
  }));
}

function positions(result: ReturnType<typeof generateSeating>, seats: SeatInput[]) {
  const byId = new Map(seats.map((s) => [s.id, s]));
  return result.assignments.map((a) => byId.get(a.seatId)!);
}

/** Students (any paper) touching each other: side/front/back, and diagonal. */
function touching(used: SeatInput[]) {
  const at = new Set(used.map((s) => `${s.rowIndex}:${s.colIndex}`));
  let ortho = 0;
  let diag = 0;
  for (const s of used) {
    if (at.has(`${s.rowIndex}:${s.colIndex + 1}`)) ortho++;
    if (at.has(`${s.rowIndex + 1}:${s.colIndex}`)) ortho++;
    if (at.has(`${s.rowIndex + 1}:${s.colIndex + 1}`)) diag++;
    if (at.has(`${s.rowIndex + 1}:${s.colIndex - 1}`)) diag++;
  }
  return { ortho, diag };
}

const STRATEGIES: SeatingStrategyName[] = ['SEQUENTIAL', 'ALTERNATE_SUBJECT', 'ALTERNATE_BATCH'];

describe('Spreading students over a room with many spare seats', () => {
  it.each(STRATEGIES)('%s: 10 students in 50 seats use the whole room, front to back, and nobody touches anybody', (strategy) => {
    const seats = grid(5, 10);
    const result = generateSeating({ seats, students: roster(10), strategy, seed: 'x' });
    expect(result.unseated).toEqual([]);
    const used = positions(result, seats);
    expect(used).toHaveLength(10);
    expect(touching(used)).toEqual({ ortho: 0, diag: 0 });
    // Not packed at the front: the first and the last row of the room are both used.
    expect(Math.min(...used.map((s) => s.rowIndex))).toBe(0);
    expect(Math.max(...used.map((s) => s.rowIndex))).toBe(4);
  });

  it('up to half full: a checkerboard — nobody side by side or one behind the other', () => {
    const seats = grid(6, 8); // 48 seats
    const result = generateSeating({ seats, students: roster(22), strategy: 'ALTERNATE_SUBJECT' });
    const used = positions(result, seats);
    expect(used).toHaveLength(22);
    expect(touching(used).ortho).toBe(0);
    expect(Math.max(...used.map((s) => s.rowIndex))).toBe(5);
  });

  it('more than half full: every seat stays available, as before', () => {
    const seats = grid(6, 8);
    const result = generateSeating({ seats, students: roster(40), strategy: 'SEQUENTIAL' });
    expect(positions(result, seats).map((s) => s.id)).toEqual(seats.slice(0, 40).map((s) => s.id));
  });

  it('a student who needs an accessible seat still gets one when the room is spread out', () => {
    const seats = grid(5, 10, (r, c) => r === 0 && c >= 8);
    const students = roster(8, ['qa', 'qb'], 1);
    const result = generateSeating({ seats, students, strategy: 'ALTERNATE_SUBJECT' });
    expect(result.unseated).toEqual([]);
    const seatOf = new Map(result.assignments.map((a) => [a.studentId, seats.find((s) => s.id === a.seatId)!]));
    expect(seatOf.get('s000')!.isAccessible).toBe(true);
    expect(touching(positions(result, seats)).ortho).toBe(0);
  });

  it.each([[5, 10, 10], [5, 10, 15], [6, 8, 18], [8, 10, 30]])(
    '%ix%i room, %i students: the same gap between students in every row, and no same-paper students touch',
    (rows, cols, count) => {
      const seats = grid(rows, cols);
      const result = generateSeating({ seats, students: roster(count), strategy: 'ALTERNATE_SUBJECT' });
      const byId = new Map(seats.map((s) => [s.id, s]));
      const perRow = new Map<number, { col: number; quiz: string }[]>();
      for (const a of result.assignments) {
        const seat = byId.get(a.seatId)!;
        perRow.set(seat.rowIndex, [...(perRow.get(seat.rowIndex) ?? []), { col: seat.colIndex, quiz: a.quizId }]);
      }
      const gaps = new Set<number>();
      for (const list of perRow.values()) {
        list.sort((x, y) => x.col - y.col);
        if (list.length < Math.max(...[...perRow.values()].map((l) => l.length))) continue; // a partly filled last row
        for (let i = 1; i < list.length; i++) {
          gaps.add(list[i].col - list[i - 1].col);
        }
      }
      expect(gaps.size).toBe(1);
      // Two papers: nobody shares a paper with anyone touching them (beside, in front, behind or diagonal).
      const quizAt = new Map(result.assignments.map((a) => [`${byId.get(a.seatId)!.rowIndex}:${byId.get(a.seatId)!.colIndex}`, a.quizId]));
      for (const [key, quiz] of quizAt) {
        const [r, c] = key.split(':').map(Number);
        for (const [dr, dc] of [[0, 1], [1, -1], [1, 0], [1, 1]]) expect(quizAt.get(`${r + dr}:${c + dc}`)).not.toBe(quiz);
      }
    },
  );
});
