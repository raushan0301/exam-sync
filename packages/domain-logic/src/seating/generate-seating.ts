import { byRollNumber, generateMixedPlacement } from './mixed-placement';
import { generateSingleSubjectSpread } from './single-subject-spread';
import { spreadSeats } from './spread-seats';
import {
  GenerateSeatingInput,
  GenerateSeatingResult,
  SeatAssignment,
  SeatingStrategyName,
  SeatInput,
  StudentToSeatInput,
} from './types';

/**
 * Seating generation (pure, framework-independent). Three strategies, each a disclosed interpretation of
 * its name; all are deterministic — same (seats, students, strategy, seed) in ⇒ same assignments out.
 *
 *  - SEQUENTIAL: roster order, row by row.
 *  - ALTERNATE_SUBJECT (papers apart first, batches second) / ALTERNATE_BATCH (batches apart first, papers second): fill row by row, each seat taking the group
 *    that clashes least with the seat to its left and the seat in front (so rows flip instead of repeating),
 *    with uneven groups spread out and, if spare seats exist, empty seats instead of same-group neighbours
 *    (see mixed-placement.ts). When that dimension has nothing to mix in the room (one
 *    subject, one batch, or both), the roll-number / batch / staggered-row spread is used instead and
 *    reported through `fallbackReason`.
 *
 * Pipeline: accessibility-required students are placed first into accessible seats (BR-028, HARD), then
 * everyone else fills the remaining active seats. Anyone who does not fit is returned in `unseated`,
 * never silently dropped — `validateSeating` turns that into a HARD violation.
 */
export function generateSeating(input: GenerateSeatingInput): GenerateSeatingResult {
  const usableSeats = input.seats.filter((s) => s.isActive);
  // A room with far more seats than students: use a spaced-out set of seats spread over the whole room, instead of
  // packing everyone into the front rows (see spread-seats.ts).
  const accessibleNeeded = input.students.filter((s) => s.requiresAccessibleSeat).length;
  // Around students who cannot move, every seat is a candidate: the pattern has to fit theirs, not a fresh one.
  const occupied = input.occupied ?? [];
  const taken = new Set(occupied.map((o) => o.seatId));
  const activeSeats = occupied.length > 0 ? rowMajor(usableSeats) : spreadSeats(usableSeats, input.students.length, accessibleNeeded);
  const accessibleSeats = rowMajor(activeSeats.filter((s) => s.isAccessible && !taken.has(s.id)));
  const nonAccessibleSeats = rowMajor(activeSeats.filter((s) => !s.isAccessible));

  const accessibilityRequired = input.students.filter((s) => s.requiresAccessibleSeat);
  const everyoneElse = input.students.filter((s) => !s.requiresAccessibleSeat);

  const assignments: SeatAssignment[] = [];
  const unseated: StudentToSeatInput[] = [];

  // A mixing strategy whose dimension has nothing to mix in this room (one subject / one batch) would do
  // nothing useful, so it uses the roll-number / batch / staggered-row spread instead. SEQUENTIAL and
  // RANDOMIZED stay exactly as asked.
  const everyone = [...input.students, ...occupied.map((o) => o.student)];
  const oneSubject = new Set(everyone.map((s) => s.subjectId)).size <= 1;
  const oneBatch = new Set(everyone.map((s) => s.batchId)).size <= 1;
  const mixingHasNothingToMix =
    // One subject but several batches: Alternate Subject still keeps the batches apart (its second rule), no fallback.
    (input.strategy === 'ALTERNATE_SUBJECT' && oneSubject && oneBatch) ||
    // One batch but several papers: Alternate Batch still keeps the papers apart (below), it does not fall back.
    (input.strategy === 'ALTERNATE_BATCH' && oneBatch && oneSubject);
  if (mixingHasNothingToMix && occupied.length === 0) {
    const seed = input.seed ?? '';
    const accessibleResult = generateSingleSubjectSpread(accessibleSeats, accessibilityRequired, `${seed}:accessible`);
    assignments.push(...accessibleResult.assignments);
    unseated.push(...accessibleResult.unseated);

    const usedAccessibleSeatIds = new Set(accessibleResult.assignments.map((a) => a.seatId));
    const remainingSeats = rowMajor([
      ...accessibleSeats.filter((s) => !usedAccessibleSeatIds.has(s.id)),
      ...nonAccessibleSeats,
    ]);
    const restResult = generateSingleSubjectSpread(remainingSeats, everyoneElse, seed);
    assignments.push(...restResult.assignments);
    unseated.push(...restResult.unseated);

    return { assignments, unseated, fallbackReason: 'SINGLE_SUBJECT_SPREAD' };
  }

  const accessiblePlacement = place(accessibilityRequired, accessibleSeats, input.strategy, new Map(), oneBatch);
  assignments.push(...accessiblePlacement.placed);
  unseated.push(...accessiblePlacement.leftoverStudents);

  // Everyone else fills the whole room around them: the accessibility seats already taken stay put but count as
  // neighbours, so nobody with the same paper is seated next to them.
  const studentById = new Map(accessibilityRequired.map((s) => [s.studentId, s]));
  const fixed = new Map([
    ...occupied.map((o) => [o.seatId, o.student] as const),
    ...accessiblePlacement.placed.map((a) => [a.seatId, studentById.get(a.studentId)!] as const),
  ]);
  const restPlacement = place(everyoneElse, rowMajor(activeSeats), input.strategy, fixed, oneBatch);
  assignments.push(...restPlacement.placed);
  unseated.push(...restPlacement.leftoverStudents);

  return { assignments, unseated };
}

/** SEQUENTIAL fills in roster order; the other three use the neighbour-aware mixed placement. */
function place(
  students: StudentToSeatInput[],
  seats: SeatInput[],
  strategy: SeatingStrategyName,
  fixed: Map<string, StudentToSeatInput> = new Map(),
  /** The whole room is one batch: "alternate batch" has nothing to alternate, so it separates the papers instead. */
  oneBatch = false,
): { placed: SeatAssignment[]; leftoverStudents: StudentToSeatInput[] } {
  switch (strategy) {
    case 'SEQUENTIAL':
      return zip(canonicalOrder(students), seats.filter((s) => !fixed.has(s.id)));
    // Primary = what must never sit together; secondary = what should also be kept apart when there is a choice.
    case 'ALTERNATE_SUBJECT':
      // Each quiz = one paper in this session.
      return generateMixedPlacement(seats, students, { primary: (s) => s.quizId, secondary: (s) => s.batchId }, fixed);
    case 'ALTERNATE_BATCH':
      if (oneBatch) return generateMixedPlacement(seats, students, { primary: (s) => s.quizId, secondary: (s) => s.batchId }, fixed);
      return generateMixedPlacement(seats, students, { primary: (s) => s.batchId, secondary: (s) => s.quizId }, fixed);
    default: {
      const exhaustive: never = strategy;
      throw new Error(`Unknown seating strategy: ${String(exhaustive)}`);
    }
  }
}

function rowMajor(seats: SeatInput[]): SeatInput[] {
  return [...seats].sort((a, b) => a.rowIndex - b.rowIndex || a.colIndex - b.colIndex);
}

function zip(
  students: StudentToSeatInput[],
  seats: SeatInput[],
): { placed: SeatAssignment[]; leftoverStudents: StudentToSeatInput[] } {
  const placed: SeatAssignment[] = [];
  const count = Math.min(students.length, seats.length);
  for (let i = 0; i < count; i++) {
    placed.push({ seatId: seats[i].id, studentId: students[i].studentId, quizId: students[i].quizId });
  }
  return { placed, leftoverStudents: students.slice(count) };
}

/** SEQUENTIAL order: paper by paper, and roll-number-wise inside each paper. Deterministic. */
function canonicalOrder(students: StudentToSeatInput[]): StudentToSeatInput[] {
  return [...students].sort((a, b) => a.quizId.localeCompare(b.quizId) || byRollNumber(a, b));
}
