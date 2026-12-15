/** "Ground", "1st Floor", "2nd Floor", "Basement 1" — how the admin rooms pages name a floor number. */
export function floorLabel(floor: number): string {
  if (floor === 0) return 'Ground';
  if (floor < 0) return `Basement ${-floor}`;
  const suffix = floor % 100 >= 11 && floor % 100 <= 13 ? 'th' : (({ 1: 'st', 2: 'nd', 3: 'rd' }) as Record<number, string>)[floor % 10] ?? 'th';
  return `${floor}${suffix} Floor`;
}

/**
 * One name for a room inside a sentence: "B-107" when the number is plain digits; "A-101 (Academic Block A)" when the
 * number already carries letters, so it never reads as "Academic Block A-A-101". Same rule as the API's
 * common/room-label.ts.
 */
export function roomLabel(room: { building: string; roomNumber: string }): string {
  const building = room.building.trim();
  const number = room.roomNumber.trim();
  if (!/[a-z]/i.test(number)) return `${building}-${number}`;
  return number.toLowerCase().startsWith(building.toLowerCase()) ? number : `${number} (${building})`;
}
