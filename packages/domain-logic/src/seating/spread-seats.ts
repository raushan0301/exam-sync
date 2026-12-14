import { SeatInput } from './types';

/**
 * Picks WHICH seats to use when the room has more seats than students, so students sit in a regular, evenly spaced
 * pattern over the whole room — the same gap between any two students in a row and the same gap between used rows —
 * instead of being packed into the front rows with the back left empty.
 *
 * How: try every column gap (every seat, every 2nd, every 3rd, ...). For each, work out how many rows are needed and
 * spread those rows evenly from the front of the room to the back. When used rows end up directly behind each other,
 * alternate rows are shifted by half a gap (a brick pattern), so nobody sits right behind anybody. Keep the pattern
 * with the largest distance between neighbouring students; ties go to the one that wastes the fewest seats. Only the
 * last used row may be partly filled (its students are centred in it).
 *
 * Returns the chosen seats with COMPACT coordinates (rowIndex = which used row, colIndex = position in that row), so the
 * placement that follows treats neighbouring students of the pattern as neighbours and alternates papers evenly over
 * it. Seat ids are unchanged. If the room is too full for any gap, every seat is returned unchanged.
 *
 * `accessibleNeeded` accessibility seats are always kept (the front-most ones), so students who need one get one.
 * `seats` must be active-only. Deterministic.
 */
export function spreadSeats(seats: SeatInput[], studentCount: number, accessibleNeeded: number): SeatInput[] {
  const rowMajor = [...seats].sort((a, b) => a.rowIndex - b.rowIndex || a.colIndex - b.colIndex);
  if (studentCount <= 0 || studentCount >= rowMajor.length) return rowMajor;

  // Positions ranked among the seats that exist, so aisles / missing rows don't break the pattern.
  const rowValues = distinct(rowMajor.map((s) => s.rowIndex));
  const colValues = distinct(rowMajor.map((s) => s.colIndex));
  const R = rowValues.length;
  const C = colValues.length;
  const rowRank = new Map(rowValues.map((v, i) => [v, i]));
  const colRank = new Map(colValues.map((v, i) => [v, i]));
  const seatAt = new Map(rowMajor.map((s) => [`${rowRank.get(s.rowIndex)}:${colRank.get(s.colIndex)}`, s]));

  const keepAccessible = rowMajor.filter((s) => s.isAccessible).slice(0, accessibleNeeded);
  const kept = new Set(keepAccessible.map((s) => s.id));
  const needed = studentCount - keepAccessible.length;
  if (needed <= 0) return compact(keepAccessible, []);
  const usable = (s: SeatInput | undefined): s is SeatInput =>
    !!s &&
    !kept.has(s.id) &&
    !keepAccessible.some((k) => Math.abs(k.rowIndex - s.rowIndex) <= 1 && Math.abs(k.colIndex - s.colIndex) <= 1);

  type Plan = { rows: SeatInput[][]; distance: number; waste: number; area: number; stagger: boolean };
  let best: Plan | null = null;
  for (let colGap = 1; colGap <= C; colGap++) {
    const perRow = Math.floor((C - 1) / colGap) + 1;
    const rowsNeeded = Math.ceil(needed / perRow);
    if (rowsNeeded > R) continue;
    const rowGap = rowsNeeded === 1 ? R : Math.floor((R - 1) / (rowsNeeded - 1));
    const stagger = rowsNeeded > 1 && perRow > 1 && rowGap === 1 && colGap >= 2;
    const rowSpan = rowsNeeded === 1 ? 0 : (rowsNeeded - 1) * rowGap;
    const rowStart = Math.floor((R - 1 - rowSpan) / 2);
    const colSpan = (perRow - 1) * colGap + (stagger ? Math.floor(colGap / 2) : 0);
    const colStart = Math.floor((C - 1 - colSpan) / 2);

    const rows: SeatInput[][] = [];
    for (let k = 0; k < rowsNeeded; k++) {
      const r = rowStart + k * (rowsNeeded === 1 ? 0 : rowGap);
      const shift = stagger && k % 2 === 1 ? Math.floor(colGap / 2) : 0;
      const row: SeatInput[] = [];
      for (let p = 0; p < perRow; p++) {
        const seat = seatAt.get(`${r}:${colStart + shift + p * colGap}`);
        if (usable(seat)) row.push(seat);
      }
      rows.push(row);
    }
    const capacity = rows.reduce((n, row) => n + row.length, 0);
    if (capacity < needed) continue;

    // Distance between nearest students of the pattern (in seats): along a row, and to the next used row.
    const along = perRow > 1 ? colGap : Infinity;
    const across = rowsNeeded > 1 ? (stagger ? Math.hypot(rowGap, Math.floor(colGap / 2)) : rowGap) : Infinity;
    const plan: Plan = { rows, distance: Math.min(along, across), waste: capacity - needed, area: colGap * rowGap, stagger };
    const better =
      !best ||
      plan.distance > best.distance + 1e-9 ||
      (Math.abs(plan.distance - best.distance) < 1e-9 &&
        (plan.waste < best.waste || (plan.waste === best.waste && plan.area > best.area)));
    if (better) best = plan;
  }
  // Too full to leave a gap (neighbours would touch side by side or front to back): use every seat, as before.
  if (!best || best.distance <= 1) return rowMajor;

  // Fill the pattern front to back; only the last row may be partly filled — its students are centred in it.
  const chosen: SeatInput[][] = [];
  let left = needed;
  for (const row of best.rows) {
    if (left <= 0) break;
    chosen.push(row.length <= left ? row : centred(row, left));
    left -= Math.min(row.length, left);
  }
  return compact(keepAccessible, chosen, best.stagger);
}

/** `count` seats from the row, evenly spread and centred. */
function centred(row: SeatInput[], count: number): SeatInput[] {
  if (count === 1) return [row[Math.floor((row.length - 1) / 2)]];
  const step = (row.length - 1) / (count - 1);
  const out: SeatInput[] = [];
  for (let k = 0; k < count; k++) out.push(row[Math.round(k * step)]);
  return out;
}

/**
 * Seats re-numbered as a compact grid so the placement sees the pattern's nearest students as neighbours:
 *  - plain grid: used row k → rowIndex k, i-th seat → colIndex i (beside / in front = neighbours, so papers alternate
 *    like a chessboard);
 *  - brick pattern: colIndex 2i (+1 on shifted rows), so a student's nearest students — the two in the next row — are
 *    diagonal neighbours and the ones along the row are not (papers then alternate row by row).
 * Accessibility seats kept outside the pattern get far-away rows of their own, so they are nobody's neighbour.
 */
function compact(accessible: SeatInput[], rows: SeatInput[][], stagger = false): SeatInput[] {
  const out: SeatInput[] = accessible.map((seat, i) => ({ ...seat, rowIndex: -1000 - 2 * i, colIndex: 0 }));
  rows.forEach((row, k) =>
    row.forEach((seat, i) => out.push({ ...seat, rowIndex: k, colIndex: stagger ? 2 * i + (k % 2) : i })),
  );
  return out.sort((a, b) => a.rowIndex - b.rowIndex || a.colIndex - b.colIndex);
}

function distinct(values: number[]): number[] {
  return [...new Set(values)].sort((a, b) => a - b);
}
