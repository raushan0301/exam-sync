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

  it.each(['ALTERNATE_BATCH', 'SUBJECT_BATCH_MIX'] as const)('%s also avoids neighbours across an aisle room', (strategy) => {
    const seats = room('SS.SS', 'SS.SS', 'SS.SS');
    const all = [...students(6, 'qa', 'B1'), ...students(6, 'qb', 'B2')];
    const result = generateSeating({ seats, students: all, strategy });
    checkBasics(result, seats, 12);
    expect(clashes(result.assignments, seats)).toBe(0);
  });
});
