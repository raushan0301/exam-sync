/** "Ground", "1st Floor", "2nd Floor", "Basement 1" — how the admin rooms pages name a floor number. */
export function floorLabel(floor: number): string {
  if (floor === 0) return 'Ground';
  if (floor < 0) return `Basement ${-floor}`;
  const suffix = floor % 100 >= 11 && floor % 100 <= 13 ? 'th' : (({ 1: 'st', 2: 'nd', 3: 'rd' }) as Record<number, string>)[floor % 10] ?? 'th';
  return `${floor}${suffix} Floor`;
}
