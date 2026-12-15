import { SeatInput } from './types';

/** One room two exams share: how many of each class sit there, and its layout. */
export interface SharedRoomCounts {
  roomId: string;
  own: number;
  other: number;
  /** Seats nobody has been given. */
  free: number;
  /** Seats of the two "chessboard colours": no seat touches another of its own colour sideways or front to back. */
  colours: [number, number];
}

export function seatColours(seats: SeatInput[]): [number, number] {
  const active = seats.filter((s) => s.isActive);
  const even = active.filter((s) => (s.rowIndex + s.colIndex) % 2 === 0).length;
  return [even, active.length - even];
}

/** Students too many for A, B, A, B: with each class on its own colour, those who do not fit on it. 0 = it can fully alternate. */
export function alternationExcess(room: Pick<SharedRoomCounts, 'own' | 'other' | 'colours'>): number {
  const over = (a: number, b: number) => Math.max(0, room.own - a) + Math.max(0, room.other - b);
  const [x, y] = room.colours;
  return Math.min(over(x, y), over(y, x));
}

/**
 * Evens out two classes between the rooms they share, so that `focusRoomId` can alternate A, B, A, B. Only moves into or
 * out of that room, as few students as possible, and only while the rooms together get better (another room is never made
 * worse by more than this one gains). A student moves to a free seat, or swaps with one of the other class. Every room
 * keeps at least one student of each class. Returns the new counts of every room given (unchanged ones included).
 */
export function balanceSharedRooms(rooms: SharedRoomCounts[], focusRoomId: string): SharedRoomCounts[] {
  const result = rooms.map((r) => ({ ...r }));
  const focus = result.find((r) => r.roomId === focusRoomId);
  if (!focus) return result;
  const partners = result.filter((r) => r !== focus);

  while (alternationExcess(focus) > 0) {
    let best: { gain: number; moved: number; headroom: number; apply: () => void } | null = null;
    for (const room of partners) {
      for (const out of ['own', 'other'] as const) {
        const back = out === 'own' ? 'other' : 'own';
        for (const swap of [false, true]) {
          if (focus[out] <= 1 || (swap ? room[back] <= 1 : room.free <= 0)) continue;
          const nextFocus = { ...focus, [out]: focus[out] - 1, [back]: focus[back] + (swap ? 1 : 0), free: focus.free + (swap ? 0 : 1) };
          const nextRoom = { ...room, [out]: room[out] + 1, [back]: room[back] - (swap ? 1 : 0), free: room.free - (swap ? 0 : 1) };
          const gain = alternationExcess(focus) + alternationExcess(room) - alternationExcess(nextFocus) - alternationExcess(nextRoom);
          if (gain <= 0) continue;
          const moved = swap ? 2 : 1;
          const headroom = Math.max(...room.colours) - nextRoom[out];
          const better = !best || gain > best.gain || (gain === best.gain && (moved < best.moved || (moved === best.moved && headroom > best.headroom)));
          if (better) {
            best = {
              gain,
              moved,
              headroom,
              apply: () => {
                Object.assign(focus, nextFocus);
                Object.assign(room, nextRoom);
              },
            };
          }
        }
      }
    }
    if (!best) break;
    best.apply();
  }
  return result;
}
