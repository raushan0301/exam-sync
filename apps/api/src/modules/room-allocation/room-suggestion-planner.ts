/**
 * Pure planning functions for room suggestions (no database): which rooms to use for N students.
 *
 * The default rule is "stay together": use ONE building if it can hold everyone, fill its floors from the
 * ground up one at a time (a floor is used up before the next one starts), and only spread over several
 * buildings when no single building is big enough. "Fewest rooms" ignores location entirely and is only
 * offered as an ALTERNATIVE when it needs fewer rooms than staying together — the person then chooses.
 * Only building and floor numbers are used; there is no notion of walking distance.
 */
export interface PoolRoom {
  roomId: string;
  building: string;
  floor: number;
  roomNumber: string;
  /** Seats that can actually be used (active seats not held by other exams). */
  capacity: number;
}

export interface PlannedRoom extends PoolRoom {
  allocated: number;
}

export interface RoomPlan {
  rooms: PlannedRoom[];
  /** "Building B · floors 0–1" — a short, human summary of where the rooms are. */
  location: string;
  spansBuildings: boolean;
}

const naturalRoomNumber = (a: PoolRoom, b: PoolRoom) => a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true });

/**
 * Fills rooms in the given order until `students` are placed (each room to capacity). Stops as soon as everyone is placed.
 * For the last few students it takes the SMALLEST room that still holds them all among the rooms `interchangeable` with
 * the next one in order (e.g. on the same floor) — not a 40-seat room for 5 students when a 10-seat room is free.
 */
export function greedyFill(
  ordered: PoolRoom[],
  students: number,
  interchangeable: (next: PoolRoom, other: PoolRoom, chosen: PlannedRoom[]) => boolean = () => true,
): PlannedRoom[] {
  const rooms: PlannedRoom[] = [];
  const left = ordered.filter((r) => r.capacity > 0);
  let remaining = students;
  while (remaining > 0 && left.length > 0) {
    let pick = 0;
    if (left[0].capacity >= remaining) {
      // Everyone left fits in the next room: use the smallest equivalent room that also fits them (first in order on ties).
      for (let i = 1; i < left.length; i++) {
        if (interchangeable(left[0], left[i], rooms) && left[i].capacity >= remaining && left[i].capacity < left[pick].capacity) pick = i;
      }
    }
    const [r] = left.splice(pick, 1);
    const allocated = Math.min(remaining, r.capacity);
    rooms.push({ ...r, allocated });
    remaining -= allocated;
  }
  return rooms;
}

const sameFloor = (a: PoolRoom, b: PoolRoom) => a.building === b.building && a.floor === b.floor;

/** Fewest rooms possible: biggest rooms first, wherever they are. */
export function fewestRoomsPlan(pool: PoolRoom[], students: number): RoomPlan {
  const rooms = greedyFill(
    [...pool].sort((a, b) => b.capacity - a.capacity || a.building.localeCompare(b.building) || a.floor - b.floor || naturalRoomNumber(a, b)),
    students,
  );
  return withLocation(rooms);
}

/** Order inside one building: lowest floor first; within a floor the biggest rooms first, then room number. */
function buildingOrder(rooms: PoolRoom[]): PoolRoom[] {
  return [...rooms].sort((a, b) => a.floor - b.floor || b.capacity - a.capacity || naturalRoomNumber(a, b));
}

/** Stay together: one building if it fits (the one needing the fewest rooms, then the fewest floors, then by name), floors filled one by one. */
export function togetherPlan(pool: PoolRoom[], students: number): RoomPlan {
  const byBuilding = new Map<string, PoolRoom[]>();
  for (const room of pool) {
    const list = byBuilding.get(room.building);
    if (list) list.push(room);
    else byBuilding.set(room.building, [room]);
  }
  const capacityOf = (rooms: PoolRoom[]) => rooms.reduce((sum, r) => sum + r.capacity, 0);

  const fitting = [...byBuilding.entries()]
    .filter(([, rooms]) => capacityOf(rooms) >= students)
    .map(([building, rooms]) => {
      const planned = greedyFill(buildingOrder(rooms), students, sameFloor);
      return { building, planned, floors: new Set(planned.map((r) => r.floor)).size };
    })
    .sort((a, b) => a.planned.length - b.planned.length || a.floors - b.floors || a.building.localeCompare(b.building));

  if (fitting.length > 0) return withLocation(fitting[0].planned);

  // No single building is big enough: take the biggest building first, then the next, each filled floor by floor. The last
  // few students may go to a smaller room in ANOTHER not-yet-used building (same number of buildings, less waste).
  const buildingsBySize = [...byBuilding.entries()].sort(
    ([nameA, a], [nameB, b]) => capacityOf(b) - capacityOf(a) || nameA.localeCompare(nameB),
  );
  const startsNewBuilding = (next: PoolRoom, other: PoolRoom, chosen: PlannedRoom[]) =>
    !chosen.some((r) => r.building === next.building) && !chosen.some((r) => r.building === other.building);
  return withLocation(
    greedyFill(
      buildingsBySize.flatMap(([, rooms]) => buildingOrder(rooms)),
      students,
      (next, other, chosen) => sameFloor(next, other) || startsNewBuilding(next, other, chosen),
    ),
  );
}

/**
 * Same rooms, students spread so every room is filled to about the SAME SHARE of its seats (a 60-seat and a 20-seat room
 * both end up ~75% full) instead of filling each to the brim — never above a room's capacity.
 */
export function spreadEvenly(plan: RoomPlan, students: number): RoomPlan {
  if (plan.rooms.length === 0) return plan;
  const total = plan.rooms.reduce((sum, r) => sum + r.capacity, 0);
  const toPlace = Math.min(students, total);
  const exact = plan.rooms.map((r) => (toPlace * r.capacity) / total);
  const rooms = plan.rooms.map((r, i) => ({ ...r, allocated: Math.floor(exact[i]) }));
  let remaining = toPlace - rooms.reduce((sum, r) => sum + r.allocated, 0);
  // The few left over go to the rooms with the largest remainders, ties to the earlier room — the same rule the real
  // allocation uses (`packMixed`), so the card shows exactly the counts the rooms will get.
  const byRemainder = exact.map((x, i) => ({ i, rest: x - Math.floor(x) })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of byRemainder) {
    if (remaining <= 0) break;
    if (rooms[i].allocated < rooms[i].capacity) {
      rooms[i].allocated += 1;
      remaining -= 1;
    }
  }
  return { ...plan, rooms };
}

function withLocation(rooms: PlannedRoom[]): RoomPlan {
  return { rooms, location: describeLocation(rooms), spansBuildings: new Set(rooms.map((r) => r.building)).size > 1 };
}

/** "Building B · floors 0–1", or "Building B · floor 2 + Building C · floor 0" when it spans buildings. */
export function describeLocation(rooms: PoolRoom[]): string {
  if (rooms.length === 0) return '';
  const floorsByBuilding = new Map<string, Set<number>>();
  for (const r of rooms) {
    const floors = floorsByBuilding.get(r.building) ?? new Set<number>();
    floors.add(r.floor);
    floorsByBuilding.set(r.building, floors);
  }
  return [...floorsByBuilding.entries()]
    .map(([building, floors]) => `Building ${building} · ${describeFloors([...floors].sort((a, b) => a - b))}`)
    .join(' + ');
}

function describeFloors(floors: number[]): string {
  if (floors.length === 1) return `floor ${floors[0]}`;
  const contiguous = floors.every((f, i) => i === 0 || f === floors[i - 1] + 1);
  return contiguous ? `floors ${floors[0]}–${floors[floors.length - 1]}` : `floors ${floors.join(', ')}`;
}

/**
 * Extra rooms for a session that already has rooms: the free rooms CLOSEST to the ones it uses — same building and floor
 * first, then the same building (nearest floor first, ground floor first on ties), then other buildings (by name) — each
 * tier biggest room first, taking rooms until `seatsNeeded` seats are covered. Only building and floor numbers count.
 */
export function nearestToExistingPlan(
  pool: PoolRoom[],
  existing: { building: string; floor: number }[],
  seatsNeeded: number,
): RoomPlan {
  const floorsByBuilding = new Map<string, number[]>();
  for (const e of existing) floorsByBuilding.set(e.building, [...(floorsByBuilding.get(e.building) ?? []), e.floor]);

  const tierOf = (room: PoolRoom): [number, number] => {
    const floors = floorsByBuilding.get(room.building);
    if (!floors) return [2, 0];
    if (floors.includes(room.floor)) return [0, 0];
    return [1, Math.min(...floors.map((f) => Math.abs(f - room.floor)))];
  };

  const ordered = [...pool].sort((a, b) => {
    const [tierA, distA] = tierOf(a);
    const [tierB, distB] = tierOf(b);
    return (
      tierA - tierB ||
      distA - distB ||
      (tierA === 2 ? a.building.localeCompare(b.building) : 0) ||
      a.floor - b.floor ||
      b.capacity - a.capacity ||
      naturalRoomNumber(a, b)
    );
  });
  return withLocation(greedyFill(ordered, Math.max(0, seatsNeeded), sameFloor));
}
