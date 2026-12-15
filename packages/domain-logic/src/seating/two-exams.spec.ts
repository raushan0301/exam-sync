import { generateSeating } from './generate-seating';
import { validateSeating } from './validate-seating';
import { SeatAssignment, SeatInput, StudentToSeatInput } from './types';

const room = (rows: number, cols: number): SeatInput[] =>
  Array.from({ length: rows * cols }, (_, i) => ({ id: `s${i}`, rowIndex: Math.floor(i / cols), colIndex: i % cols, isActive: true, isAccessible: false }));
const group = (key: string, n: number): StudentToSeatInput[] =>
  Array.from({ length: n }, (_, i) => ({ studentId: `${key}${i}`, quizId: `q${key}`, subjectId: `sub${key}`, batchId: `b${key}`, rollNumber: `${key}${i}`, requiresAccessibleSeat: false }));
const paperClashes = (seats: SeatInput[], assignments: SeatAssignment[], students: StudentToSeatInput[]) =>
  validateSeating({ seats, assignments, students }).softViolations.filter((v) => v.type === 'QUIZ_ADJACENCY').length;

describe('two exams of one room seated together', () => {
  it.each(['ALTERNATE_SUBJECT', 'ALTERNATE_BATCH'] as const)('%s: A, B, A, B — 25 and 30 students in a 60-seat room never sit beside or behind their own paper', (strategy) => {
    const seats = room(6, 10);
    const students = [...group('A', 25), ...group('B', 30)];
    const { assignments, unseated } = generateSeating({ seats, students, strategy });
    expect(unseated).toEqual([]);
    expect(new Set(assignments.map((a) => a.seatId)).size).toBe(55);
    expect(paperClashes(seats, assignments, students)).toBe(0);
  });

  it('a finalized class never moves and the other one is fitted around it', () => {
    const seats = room(4, 6);
    const a = group('A', 12);
    const b = group('B', 12);
    // A holds one colour of the chessboard, as after an alternate arrangement.
    const black = seats.filter((s) => (s.rowIndex + s.colIndex) % 2 === 0);
    const occupied = a.map((student, i) => ({ seatId: black[i].id, student }));
    const { assignments, unseated, fallbackReason } = generateSeating({ seats, students: b, strategy: 'ALTERNATE_SUBJECT', occupied });
    expect(unseated).toEqual([]);
    expect(fallbackReason).toBeUndefined();
    expect(assignments.every((x) => x.quizId === 'qB' && !occupied.some((o) => o.seatId === x.seatId))).toBe(true);
    const all = [...assignments, ...occupied.map((o) => ({ seatId: o.seatId, studentId: o.student.studentId, quizId: 'qA' }))];
    expect(paperClashes(seats, all, [...a, ...b])).toBe(0);
  });

  it('SEQUENTIAL around taken seats only uses the free ones, and reports who does not fit', () => {
    const seats = room(2, 2);
    const occupied = [{ seatId: 's0', student: group('A', 1)[0] }];
    const { assignments, unseated } = generateSeating({ seats, students: group('B', 4), strategy: 'SEQUENTIAL', occupied });
    expect(assignments.map((x) => x.seatId)).toEqual(['s1', 's2', 's3']);
    expect(unseated).toHaveLength(1);
  });
});
