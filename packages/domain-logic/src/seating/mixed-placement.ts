import { SeatAssignment, SeatInput, StudentToSeatInput } from './types';

/**
 * What "the same kind" means for a mixing strategy.
 *  - `primary`: the thing that must never sit together (ALTERNATE_SUBJECT: the paper/quiz; ALTERNATE_BATCH: the batch).
 *  - `secondary` (optional): a weaker "keep apart if you can" (the other dimension), so that among equally good layouts the one that also separates batches / papers wins.
 */
export interface MixingRule {
  primary: (s: StudentToSeatInput) => string;
  secondary?: (s: StudentToSeatInput) => string;
}

/*
 * Pair costs, ranked by how easy it is to copy. Each tier outweighs everything below it that a single swap can change
 * (a swap touches two seats x 8 neighbours = 16 pairs at most), so the search never trades a worse thing for many
 * smaller ones:
 *   same primary, side/front/back      1000   (16 x 50 = 800 diagonals < 1000)
 *   same primary, diagonal               50   (16 x 3  = 48 secondary < 50)
 *   same secondary, side/front/back       3
 * Who sits where WITHIN a group is not part of the cost: once the groups' seats are settled, each group takes its seats
 * in roll-number order (see the end of generateMixedPlacement).
 */
const ORTHO_PRIMARY = 1000;
const DIAG_PRIMARY = 50;
const ORTHO_SECONDARY = 3;
/**
 * Upper bound on swaps tried per starting layout, so a 600-seat hall stays well under a second. Rooms up to ~120 seats
 * never reach it (the search ends on its own first).
 */
const SWAP_BUDGET = 150_000;
/** Tiny pull towards the front of the room, so equal arrangements are packed from the front, never scattered. */
const FRONT_PULL = 0.0001;

/**
 * Placement for the three mixing strategies (Alternate Subject / Alternate Batch).
 *
 * 1. Starting layouts: a greedy row-by-row fill (each seat takes the group that clashes least with the seat to its
 *    left and in front), the same but leaving a seat empty rather than clash while spare seats remain, a 2-colour
 *    checkerboard (best for two groups) and a 2x2 tile (best for three or four groups — it also separates diagonals).
 * 2. Improvement: a bounded, deterministic local search moves or swaps students (into free seats too) whenever that
 *    lowers the weighted cost above: same paper next to / in front of each other first, then same paper on a
 *    diagonal, then same secondary (e.g. batch) side by side.
 * 3. Roll-number order: the students of each group (same paper and batch) are given that group's seats in roll-number
 *    order, front to back and left to right — so a seating plan reads roll-wise, and nearby roll numbers sit near each
 *    other (never side by side with the same paper: those seats belong to other papers).
 * The cheapest result wins (ties keep the earlier, more compact one). With no spare seats everyone is still seated.
 *
 * `seats` must be active-only and row-major sorted. Deterministic for the same inputs.
 */
export function generateMixedPlacement(
  seats: SeatInput[],
  students: StudentToSeatInput[],
  rule: MixingRule | ((s: StudentToSeatInput) => string),
  /**
   * Students already seated (accessibility seats placed in an earlier pass), by seat id. Their seats must be in
   * `seats`; they never move and are not returned, but count as neighbours — so nobody of the same paper is put
   * next to them.
   */
  fixed: Map<string, StudentToSeatInput> = new Map(),
): { placed: SeatAssignment[]; leftoverStudents: StudentToSeatInput[] } {
  const { primary, secondary } = typeof rule === 'function' ? { primary: rule, secondary: undefined } : rule;
  const canonical = [...students].sort(
    (a, b) => a.quizId.localeCompare(b.quizId) || a.studentId.localeCompare(b.studentId),
  );

  // Per-student facts the cost needs, precomputed once.
  type Info = { key: string; sec: string; student: StudentToSeatInput };
  const info = (s: StudentToSeatInput): Info => ({ key: primary(s), sec: secondary ? secondary(s) : '', student: s });

  const groups = new Map<string, Info[]>();
  for (const student of canonical) {
    const item = info(student);
    const group = groups.get(item.key);
    if (group) group.push(item);
    else groups.set(item.key, [item]);
  }
  const groupList = [...groups.entries()].map(([key, queue]) => ({ key, queue }));

  // Neighbours by real position: a gap (disabled/missing seat, aisle, missing row) means the seats on either side are
  // NOT neighbours. Orthogonal = left/right/front/back; diagonal = the four corners.
  const indexAt = new Map<string, number>();
  seats.forEach((s, i) => indexAt.set(`${s.rowIndex}:${s.colIndex}`, i));
  const look = (s: SeatInput, dr: number, dc: number) => indexAt.get(`${s.rowIndex + dr}:${s.colIndex + dc}`);
  const ortho: number[][] = seats.map((s) =>
    [look(s, 0, -1), look(s, 0, 1), look(s, -1, 0), look(s, 1, 0)].filter((j): j is number => j !== undefined),
  );
  const diag: number[][] = seats.map((s) =>
    [look(s, -1, -1), look(s, -1, 1), look(s, 1, -1), look(s, 1, 1)].filter((j): j is number => j !== undefined),
  );

  type Layout = (Info | null)[];
  const total = seats.length;
  const isFixed = seats.map((s) => fixed.has(s.id));
  const fixedInfo = seats.map((s) => (fixed.has(s.id) ? info(fixed.get(s.id)!) : null));
  const count = Math.min(students.length, total - fixed.size);
  /** An empty layout with the fixed students already in their seats. */
  const blank = (): Layout => fixedInfo.map((f) => f);
  const freshQueues = () => groupList.map((g) => ({ key: g.key, queue: [...g.queue] }));

  const pairCostOrtho = (a: Info, b: Info): number =>
    (a.key === b.key ? ORTHO_PRIMARY : 0) + (secondary && a.sec === b.sec ? ORTHO_SECONDARY : 0);
  const pairCostDiag = (a: Info, b: Info): number => (a.key === b.key ? DIAG_PRIMARY : 0);

  /** Everything seat i's occupant pays for its neighbours (excluding the front pull). */
  const penaltyAt = (layout: Layout, i: number): number => {
    const here = layout[i];
    if (!here) return 0;
    let cost = 0;
    for (const j of ortho[i]) if (layout[j]) cost += pairCostOrtho(here, layout[j]!);
    for (const j of diag[i]) if (layout[j]) cost += pairCostDiag(here, layout[j]!);
    return cost;
  };
  const costOf = (layout: Layout, i: number): number => (layout[i] ? FRONT_PULL * i + penaltyAt(layout, i) : 0);
  /** Each neighbour pair counted once, plus the front pull. Pairs with a fixed student count in full (they can't move). */
  const totalCost = (layout: Layout) =>
    layout.reduce((sum, _, i) => {
      if (!layout[i]) return sum;
      if (isFixed[i]) return sum + penaltyAt(layout, i) / 2;
      return sum + FRONT_PULL * i + penaltyAt(layout, i) / 2;
    }, 0);

  /** Greedy row-by-row fill. `spread` leaves a seat empty (while spare seats remain) rather than create a clash. */
  function greedyStart(spread: boolean): Layout {
    const layout = blank();
    const queues = freshQueues();
    let waiting = count;
    const freeAfter = (i: number) => isFixed.slice(i + 1).filter((f) => !f).length;
    for (let i = 0; i < total && waiting > 0; i++) {
      if (isFixed[i]) continue;
      const left = layout[ortho[i].find((j) => seats[j].rowIndex === seats[i].rowIndex && j < i) ?? -1]?.key;
      const front = layout[ortho[i].find((j) => seats[j].rowIndex !== seats[i].rowIndex && j < i) ?? -1]?.key;
      const corners = diag[i].filter((j) => j < i).map((j) => layout[j]?.key);
      let best: (typeof queues)[number] | undefined;
      let bestScore = Infinity;
      for (const group of queues) {
        if (group.queue.length === 0) continue;
        const score =
          ((left === group.key ? 1 : 0) + (front === group.key ? 1 : 0)) * ORTHO_PRIMARY +
          corners.filter((k) => k === group.key).length * DIAG_PRIMARY;
        if (score < bestScore || (score === bestScore && best && group.queue.length > best.queue.length)) {
          best = group;
          bestScore = score;
        }
      }
      if (!best) break;
      if (spread && bestScore >= ORTHO_PRIMARY && freeAfter(i) >= waiting) continue;
      layout[i] = best.queue.shift()!;
      waiting -= 1;
    }
    return layout;
  }

  /** Seats ranked by row/column position among the seats that exist (so gaps don't break the pattern). */
  const rowRank = rankMap(seats.map((s) => s.rowIndex));
  const colRank = rankMap(seats.map((s) => s.colIndex));
  /** Fill seat classes in order with the groups, biggest first. */
  function patternStart(classOf: (i: number) => number, classes: number): Layout {
    const layout = blank();
    const slots: number[] = [];
    for (let c = 0; c < classes; c++) for (let i = 0; i < total; i++) if (!isFixed[i] && classOf(i) === c) slots.push(i);
    const ordered = freshQueues()
      .sort((a, b) => b.queue.length - a.queue.length || a.key.localeCompare(b.key))
      .flatMap((g) => g.queue);
    ordered.slice(0, count).forEach((seated, k) => {
      layout[slots[k]] = seated;
    });
    return layout;
  }
  const r = (i: number) => rowRank.get(seats[i].rowIndex)!;
  const c = (i: number) => colRank.get(seats[i].colIndex)!;
  /** Two colours: the biggest group takes one colour of the board, the rest the other. */
  const checkerboardStart = () => patternStart((i) => (r(i) + c(i)) % 2, 2);
  /** Four colours (2x2 tile): no two seats of a colour touch, diagonals included. */
  const tileStart = () => patternStart((i) => (r(i) % 2) * 2 + (c(i) % 2), 4);

  /** Bounded, deterministic local search: swap or move students (into free seats too) while it lowers the cost. */
  function improve(layout: Layout): Layout {
    const pairBetween = (i: number, j: number): number => {
      const a = layout[i];
      const b = layout[j];
      if (!a || !b) return 0;
      if (ortho[i].includes(j)) return pairCostOrtho(a, b);
      if (diag[i].includes(j)) return pairCostDiag(a, b);
      return 0;
    };
    // Swapping i and j: their shared pair is counted in both seat costs, so subtract it once.
    const energy = (i: number, j: number) => costOf(layout, i) + costOf(layout, j) - pairBetween(i, j);
    let budget = SWAP_BUDGET;
    for (let pass = 0; pass < 20 && budget > 0; pass++) {
      let improved = false;
      for (let i = 0; i < total && budget > 0; i++) {
        if (!layout[i] || isFixed[i] || penaltyAt(layout, i) === 0) continue;
        for (let j = 0; j < total; j++) {
          if (j === i || isFixed[j] || (!layout[j] && !layout[i])) continue;
          budget -= 1;
          const before = energy(i, j);
          [layout[i], layout[j]] = [layout[j], layout[i]];
          if (energy(i, j) < before - 1e-9) {
            improved = true;
            break; // seat i now holds someone else — move on
          }
          [layout[i], layout[j]] = [layout[j], layout[i]];
        }
      }
      if (!improved) break;
    }
    return layout;
  }

  // Several starting points; keep the cheapest result (ties keep the earlier, more compact one).
  let occupant: Layout = improve(greedyStart(false));
  let best = totalCost(occupant);
  for (const start of [greedyStart(true), checkerboardStart(), tileStart()]) {
    const candidate = improve(start);
    const cost = totalCost(candidate);
    if (cost < best - 1e-9) {
      occupant = candidate;
      best = cost;
    }
  }
  // Roll-number order inside each group: the cost only depends on which GROUP sits in a seat, so handing a group's
  // seats (front to back, left to right — `seats` is row-major) to its students in roll order changes nothing else.
  const seatsOfGroup = new Map<string, number[]>();
  occupant.forEach((o, i) => {
    if (!o || isFixed[i]) return;
    const g = `${o.key}\u0000${o.sec}`;
    seatsOfGroup.set(g, [...(seatsOfGroup.get(g) ?? []), i]);
  });
  for (const seatIndexes of seatsOfGroup.values()) {
    const people = seatIndexes.map((i) => occupant[i]!).sort((a, b) => byRollNumber(a.student, b.student));
    seatIndexes.forEach((i, k) => {
      occupant[i] = people[k];
    });
  }

  const seatedIds = new Set(occupant.filter((o): o is Info => o !== null).map((o) => o.student.studentId));
  const leftoverStudents = canonical.filter((s) => !seatedIds.has(s.studentId));

  const placed: SeatAssignment[] = [];
  occupant.forEach((o, i) => {
    if (o && !isFixed[i]) placed.push({ seatId: seats[i].id, studentId: o.student.studentId, quizId: o.student.quizId });
  });
  return { placed, leftoverStudents };
}

function rankMap(values: number[]): Map<number, number> {
  const distinct = [...new Set(values)].sort((a, b) => a - b);
  return new Map(distinct.map((v, i) => [v, i]));
}

/** Roll-number order: numbers inside roll numbers compare as numbers ("CS2" before "CS10"); ties by student id. */
export function byRollNumber(a: StudentToSeatInput, b: StudentToSeatInput): number {
  return (
    (a.rollNumber ?? '').localeCompare(b.rollNumber ?? '', undefined, { numeric: true }) ||
    a.studentId.localeCompare(b.studentId)
  );
}
