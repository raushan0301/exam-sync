import { generateSeating } from './generate-seating';
import { SeatAssignment, SeatInput, SeatingStrategyName, StudentToSeatInput } from './types';

function seat(rowIndex: number, colIndex: number, overrides: Partial<SeatInput> = {}): SeatInput {
  return { id: `r${rowIndex}c${colIndex}`, rowIndex, colIndex, isActive: true, isAccessible: false, ...overrides };
}

/** A room from a picture: one string per row, 'S' = seat, 'x' = disabled seat, '.' = no seat (aisle / short row). */
function room(...rows: string[]): SeatInput[] {
  return rows.flatMap((line, r) =>
    [...line].flatMap((ch, c) => (ch === 'S' ? [seat(r, c)] : ch === 'x' ? [seat(r, c, { isActive: false })] : [])),
  );
}

function students(count: number, quiz: string, batch = 'B1'): StudentToSeatInput[] {
  return Array.from({ length: count }, (_, i) => ({
    studentId: `${quiz}-${String(i).padStart(3, '0')}`,
    quizId: quiz,
    subjectId: `subj-${quiz}`,
    batchId: batch,
    requiresAccessibleSeat: false,
  }));
}

/** Same-quiz students sitting directly next to (left/right) or in front of/behind each other — physical adjacency only. */
function clashes(assignments: SeatAssignment[], seats: SeatInput[]): number {
  const byId = new Map(seats.map((s) => [s.id, s]));
  const quizAt = new Map(assignments.map((a) => [`${byId.get(a.seatId)!.rowIndex}:${byId.get(a.seatId)!.colIndex}`, a.quizId]));
  let count = 0;
  for (const [pos, quiz] of quizAt) {
    const [r, c] = pos.split(':').map(Number);
    if (quizAt.get(`${r}:${c + 1}`) === quiz) count++;
    if (quizAt.get(`${r + 1}:${c}`) === quiz) count++;
  }
  return count;
}

function checkBasics(result: ReturnType<typeof generateSeating>, seats: SeatInput[], studentCount: number) {
  const active = new Set(seats.filter((s) => s.isActive).map((s) => s.id));
  expect(result.unseated).toEqual([]);
  expect(result.assignments).toHaveLength(studentCount);
  expect(result.assignments.every((a) => active.has(a.seatId))).toBe(true); // never a disabled seat
  expect(new Set(result.assignments.map((a) => a.seatId)).size).toBe(studentCount); // one student per seat
  expect(new Set(result.assignments.map((a) => a.studentId)).size).toBe(studentCount); // one seat per student
}

const STRATEGY: SeatingStrategyName = 'ALTERNATE_SUBJECT';

describe('Mixed seating in irregular rooms', () => {
  it('never uses a disabled seat, and does not count students on either side of one as neighbours', () => {
    const seats = room(
      'SSxSS',
      'SSxSS',
      'SSxSS',
    );
    const all = [...students(6, 'qa'), ...students(6, 'qb')];
    const result = generateSeating({ seats, students: all, strategy: STRATEGY });
    checkBasics(result, seats, 12);
    expect(clashes(result.assignments, seats)).toBe(0);
  });

  it('handles an aisle column (no seats) — two blocks of desks', () => {
    const seats = room(
      'SSS.SSS',
      'SSS.SSS',
      'SSS.SSS',
      'SSS.SSS',
    );
    const all = [...students(12, 'qa'), ...students(12, 'qb')];
    const result = generateSeating({ seats, students: all, strategy: STRATEGY });
    checkBasics(result, seats, 24);
    expect(clashes(result.assignments, seats)).toBe(0);
  });

  it('handles rows of different lengths (a tapered lecture hall)', () => {
    const seats = room(
      'SSSS',
      'SSSSSS',
      'SSSSSSSS',
      'SSSSSSSS',
    );
    const all = [...students(13, 'qa'), ...students(13, 'qb')];
    const result = generateSeating({ seats, students: all, strategy: STRATEGY });
    checkBasics(result, seats, 26);
    expect(clashes(result.assignments, seats)).toBe(0);
  });

  it('treats rows on either side of a missing row as NOT neighbours (there is a gap between them)', () => {
    // Row 1 is entirely missing: rows 0 and 2 are not front/back neighbours, so a full room of one row pattern is fine.
    const seats = [...room('SSSS'), ...room('', '', 'SSSS').filter((s) => s.rowIndex === 2)];
    const all = [...students(4, 'qa'), ...students(4, 'qb')];
    const result = generateSeating({ seats, students: all, strategy: STRATEGY });
    checkBasics(result, seats, 8);
    expect(clashes(result.assignments, seats)).toBe(0);
  });

  it('spreads a small group so none of its students sit together, even with disabled seats around', () => {
    const seats = room(
      'SSSSSS',
      'SxSSxS',
      'SSSSSS',
      'SxSSxS',
    );
    const all = [...students(17, 'qa'), ...students(3, 'qb')];
    const result = generateSeating({ seats, students: all, strategy: STRATEGY });
    checkBasics(result, seats, 20);
    const qbSeats = result.assignments.filter((a) => a.quizId === 'qb');
    expect(clashes(qbSeats, seats)).toBe(0);
  });

  it('seats everyone in a full irregular room even when some clashes cannot be avoided', () => {
    const seats = room(
      'SSS',
      'SxS',
      'SSSS',
    );
    const all = [...students(8, 'qa'), ...students(1, 'qb')]; // 9 seats, 9 students, mostly one quiz
    const result = generateSeating({ seats, students: all, strategy: STRATEGY });
    checkBasics(result, seats, 9);
  });

  it('is deterministic in an irregular room', () => {
    const seats = room('SS.SS', 'SxSSS', 'SSS');
    const all = [...students(5, 'qa'), ...students(5, 'qb')];
    expect(generateSeating({ seats, students: all, strategy: STRATEGY })).toEqual(
      generateSeating({ seats, students: all, strategy: STRATEGY }),
    );
  });

  it.each(['ALTERNATE_SUBJECT', 'ALTERNATE_BATCH'] as const)('%s also avoids neighbours across an aisle room', (strategy) => {
    const seats = room('SS.SS', 'SS.SS', 'SS.SS');
    const all = [...students(6, 'qa', 'B1'), ...students(6, 'qb', 'B2')];
    const result = generateSeating({ seats, students: all, strategy });
    checkBasics(result, seats, 12);
    expect(clashes(result.assignments, seats)).toBe(0);
  });
});

/** Count same-key pairs by kind of contact: side/front/back, or diagonal. */
function contacts(assignments: SeatAssignment[], seats: SeatInput[], keyOfStudent: (id: string) => string) {
  const byId = new Map(seats.map((s) => [s.id, s]));
  const at = new Map(assignments.map((a) => [`${byId.get(a.seatId)!.rowIndex}:${byId.get(a.seatId)!.colIndex}`, a.studentId]));
  let ortho = 0;
  let diag = 0;
  for (const [pos, id] of at) {
    const [r, c] = pos.split(':').map(Number);
    const same = (dr: number, dc: number) => {
      const other = at.get(`${r + dr}:${c + dc}`);
      return other !== undefined && keyOfStudent(other) === keyOfStudent(id);
    };
    ortho += (same(0, 1) ? 1 : 0) + (same(1, 0) ? 1 : 0);
    diag += (same(1, 1) ? 1 : 0) + (same(1, -1) ? 1 : 0);
  }
  return { ortho, diag };
}

function grid(rows: number, cols: number): SeatInput[] {
  return Array.from({ length: rows * cols }, (_, k) => seat(Math.floor(k / cols), k % cols));
}

function rollStudents(count: number, quiz: string, batch: string): StudentToSeatInput[] {
  return Array.from({ length: count }, (_, i) => ({
    studentId: `${quiz}-${batch}-${String(i + 1).padStart(3, '0')}`,
    quizId: quiz,
    subjectId: `subj-${quiz}`,
    batchId: batch,
    rollNumber: `${batch}${String(i + 1).padStart(3, '0')}`,
    requiresAccessibleSeat: false,
  }));
}

describe('Mixed seating — weighted neighbours (same paper > diagonal > batch), roll-number order inside', () => {
  it('ALTERNATE_SUBJECT never seats the same paper side by side just because the batches differ', () => {
    const seats = grid(10, 10);
    const all = [...rollStudents(25, 'qa', 'X'), ...rollStudents(25, 'qa', 'Y'), ...rollStudents(25, 'qb', 'X'), ...rollStudents(25, 'qb', 'Y')];
    const quizOf = new Map(all.map((s) => [s.studentId, s.quizId]));
    const result = generateSeating({ seats, students: all, strategy: 'ALTERNATE_SUBJECT' });
    checkBasics(result, seats, 100);
    expect(contacts(result.assignments, seats, (id) => quizOf.get(id)!).ortho).toBe(0);
  });

  it('with four or more papers, keeps the same paper off the diagonals too', () => {
    const seats = grid(8, 8);
    const all = ['qa', 'qb', 'qc', 'qd'].flatMap((q) => rollStudents(16, q, 'X'));
    const quizOf = new Map(all.map((s) => [s.studentId, s.quizId]));
    const result = generateSeating({ seats, students: all, strategy: 'ALTERNATE_SUBJECT' });
    checkBasics(result, seats, 64);
    expect(contacts(result.assignments, seats, (id) => quizOf.get(id)!)).toEqual({ ortho: 0, diag: 0 });
  });

  it.each(['ALTERNATE_SUBJECT', 'ALTERNATE_BATCH'] as const)(
    '%s: each paper and batch is seated in roll-number order, front to back',
    (strategy) => {
      const seats = grid(6, 10);
      // Roll numbers given out of order on purpose, and compared naturally (X2 before X10).
      const all = [...rollStudents(32, 'qa', 'X'), ...rollStudents(24, 'qb', 'Y')].reverse();
      const result = generateSeating({ seats, students: all, strategy });
      checkBasics(result, seats, 56);
      const student = new Map(all.map((s) => [s.studentId, s]));
      const order = new Map(seats.map((s, i) => [s.id, i])); // grid() is row-major
      const rollsAlongSeats = (quizId: string) =>
        result.assignments
          .filter((x) => student.get(x.studentId)!.quizId === quizId)
          .sort((x, y) => order.get(x.seatId)! - order.get(y.seatId)!)
          .map((x) => Number(student.get(x.studentId)!.rollNumber!.slice(1)));
      for (const quiz of ['qa', 'qb']) {
        const rolls = rollsAlongSeats(quiz);
        expect(rolls).toEqual([...rolls].sort((x, y) => x - y));
      }
    },
  );

  it('treats students already in accessibility seats as neighbours — nobody with their paper sits next to them', () => {
    const seats = grid(8, 8).map((s) => (s.rowIndex === 0 && s.colIndex < 4 ? { ...s, isAccessible: true } : s));
    const needs = (list: StudentToSeatInput[], n: number) => list.map((s, i) => (i < n ? { ...s, requiresAccessibleSeat: true } : s));
    const all = [...needs(rollStudents(30, 'qa', 'X'), 2), ...needs(rollStudents(30, 'qb', 'X'), 2)];
    const quizOf = new Map(all.map((s) => [s.studentId, s.quizId]));
    const result = generateSeating({ seats, students: all, strategy: 'ALTERNATE_SUBJECT' });
    checkBasics(result, seats, 60);
    const accessible = new Set(seats.filter((s) => s.isAccessible).map((s) => s.id));
    for (const a of result.assignments.filter((x) => all.find((s) => s.studentId === x.studentId)!.requiresAccessibleSeat)) {
      expect(accessible.has(a.seatId)).toBe(true);
    }
    expect(contacts(result.assignments, seats, (id) => quizOf.get(id)!).ortho).toBe(0);
  });

  it('stays fast in a 600-seat hall', () => {
    const seats = grid(25, 25);
    const all = ['B1', 'B2', 'B3'].flatMap((b) => rollStudents(200, 'qa', b));
    const start = Date.now();
    const result = generateSeating({ seats, students: all, strategy: 'ALTERNATE_BATCH' });
    expect(Date.now() - start).toBeLessThan(5000);
    checkBasics(result, seats, 600);
  });
});
